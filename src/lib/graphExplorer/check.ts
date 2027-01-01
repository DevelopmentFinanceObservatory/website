import { plural } from './counts.ts';
import {
    bounded,
    GraphFailure,
    requestGraph,
    SCHEMA_URL,
    type FailureReason,
    type RequestOptions,
    type WaitCause,
} from './load.ts';
import { KIND_WORDS, openLiterals, type Model } from './model.ts';
import { findingColumn, sheetRow, type Mapping, type PrefixFinding } from './pasted.ts';
import { columnName } from './seed.ts';
import type { SentencePart } from './sentence.ts';
import {
    CHECK_DEADLINE_MS,
    CHECK_MAX_ROWS,
    isCheckField,
    isFindingCode,
    readCheckResponse,
    type CheckField,
    type FindingCode,
    type FindingValue,
    type SchemaCheckRequest,
    type SchemaCheckResponse,
    type SchemaCheckRow,
    type SchemaFinding,
} from './wire.ts';

export const CHECK_URL = `${SCHEMA_URL}/check`;

/**
 * The Graph API's deadline, then time for its 503 or 504 to come back through the site's proxy, so
 * the reader sees why it stopped.
 */
export const CHECK_REQUEST_TIMEOUT_MS = CHECK_DEADLINE_MS + 10_000;

export const CHECK_LIMIT_MS = 5 * 60_000;

/**
 * `rows_checked` is an answer that does not fit the rows sent, and `pointer` a refusal naming no
 * row that was sent.
 */
export type CheckFailureReason = FailureReason | 'rows_checked' | 'pointer';

export class CheckError extends GraphFailure<CheckFailureReason> {
    override name = 'CheckError';
}

export type RowFinding = { readonly index: number; readonly finding: SchemaFinding };

export type RefusedRow = { readonly index: number; readonly detail: string };

export type CheckResult = {
    readonly generations: readonly string[];
    readonly rowCount: number;
    readonly findings: readonly RowFinding[];
    readonly refused: readonly RefusedRow[];
};

export type CheckProgress = { readonly checked: number; readonly total: number };

export type CheckOptions = {
    readonly signal?: AbortSignal;
    readonly onProgress?: (progress: CheckProgress) => void;
    readonly onWait?: (retryInMs: number, cause: WaitCause) => void;
    readonly requestTimeoutMs?: number;
    readonly limitMs?: number;
    readonly fetch?: typeof fetch;
    readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
    readonly now?: () => number;
};

type Answer =
    | { readonly kind: 'checked'; readonly body: SchemaCheckResponse }
    | { readonly kind: 'refused'; readonly row: number; readonly detail: string };

const ROW_POINTER = /^\/rows\/(\d+)(?:\/|$)/;

/**
 * Null when `body` fits a request of `sent` rows. An answer checking no row would never finish the
 * check, and one checking more rows than sent, or with a finding past the rows checked, names rows
 * that cannot be placed.
 */
const misfit = (body: SchemaCheckResponse, sent: number): string | null => {
    const count = body.rows_checked;
    if (count < 1 || count > sent) return `it checked ${count} of ${sent} rows sent`;
    const stray = body.findings.find((finding) => finding.row >= count);
    return stray === undefined ? null : `a finding names row ${stray.row} of ${count} checked`;
};

/**
 * An answer can check only the first rows sent, and the next request starts after them. A 400 whose
 * pointer names one row refuses that row, and the check goes on without it. A 503 or 429 with
 * `Retry-After` waits and asks again, for up to a minute per request, unless the problem says
 * `retryable: false`. Anything else stops the check with a CheckError, and an abort rejects with
 * the signal's reason.
 */
export async function checkRows(
    rows: readonly SchemaCheckRow[],
    options: CheckOptions = {},
): Promise<CheckResult> {
    const { signal, onProgress } = options;
    const bounds = bounded(signal, {
        limitMs: options.limitMs ?? CHECK_LIMIT_MS,
        requestMs: options.requestTimeoutMs ?? CHECK_REQUEST_TIMEOUT_MS,
    });
    const requestOptions: RequestOptions = {
        ...options,
        bounds,
        words: {
            stopped: 'The check stopped',
            unsent: 'The check could not be sent',
            answered: 'The check answered',
        },
        fail: (message, details) => new CheckError(message, details),
    };

    const send = (chunk: readonly SchemaCheckRow[]): Promise<Answer> =>
        requestGraph<Answer>(
            {
                url: CHECK_URL,
                init: {
                    method: 'POST',
                    headers: { 'content-type': 'application/json', accept: 'application/json' },
                    body: JSON.stringify({ rows: chunk } satisfies SchemaCheckRequest),
                },
                read: (body) => ({ kind: 'checked', body: readCheckResponse(body) }),
                refusal: (status, { text, pointer }) => {
                    const named = status === 400 ? ROW_POINTER.exec(pointer ?? '') : null;
                    if (named === null) return null;
                    return {
                        kind: 'refused',
                        row: Number(named[1]),
                        detail: text ?? 'The Graph API refused the row.',
                    };
                },
            },
            requestOptions,
        );

    const findings: RowFinding[] = [];
    const refused: RefusedRow[] = [];
    const skipped = new Set<number>();
    const generations = new Set<string>();
    let rowCount = 0;
    let start = 0;

    onProgress?.({ checked: 0, total: rows.length });
    while (start < rows.length) {
        const sent: number[] = [];
        for (let at = start; at < rows.length && sent.length < CHECK_MAX_ROWS; at += 1) {
            if (!skipped.has(at)) sent.push(at);
        }
        if (sent.length === 0) break;
        const answer = await send(sent.map((at) => rows[at]!));
        if (signal?.aborted) throw signal.reason;

        if (answer.kind === 'refused') {
            const index = sent[answer.row];
            if (index === undefined) {
                throw new CheckError(
                    `The check stopped: the Graph API refused row ${answer.row} of ${sent.length} sent.`,
                    { reason: 'pointer', status: 400, detail: answer.detail },
                );
            }
            refused.push({ index, detail: answer.detail });
            skipped.add(index);
        } else {
            const { body } = answer;
            const why = misfit(body, sent.length);
            if (why !== null) {
                throw new CheckError(`The check stopped: the Graph API answered, but ${why}.`, {
                    reason: 'rows_checked',
                    detail: why,
                });
            }
            for (const finding of body.findings) {
                findings.push({ index: sent[finding.row]!, finding });
            }
            if (body.generation !== null) generations.add(body.generation);
            rowCount += body.rows_checked;
            start = sent[body.rows_checked - 1]! + 1;
        }
        while (skipped.has(start)) start += 1;
        onProgress?.({ checked: rowCount + refused.length, total: rows.length });
    }
    return { generations: [...generations], rowCount, findings, refused };
}

export type MessagePart = SentencePart | { readonly kind: 'value'; readonly text: string };

const FIELD_NAMES: Readonly<Record<CheckField, string>> = {
    dcid: 'dcid',
    population_type: 'population type',
    measured_property: 'measured property',
    stat_type: 'stat type',
    measurement_qualifier: 'measurement qualifier',
    measurement_denominator: 'measurement denominator',
    constraint_properties: 'constraint properties',
    observation_properties: 'observation properties',
};

const fieldWords = (field: string): string => (isCheckField(field) ? FIELD_NAMES[field] : field);

export const severityOf = (finding: SchemaFinding): 'error' | 'warning' =>
    finding.severity === 'error' ? 'error' : 'warning';

export const valueText = (value: FindingValue): string => {
    if (Array.isArray(value)) return value.join(', ');
    return value === null ? '' : String(value);
};

type MessageContext = {
    readonly model: Model;
    readonly finding: SchemaFinding;
    readonly value: string;
    readonly text: (text: string) => MessagePart;
    readonly term: (id: string) => MessagePart;
    readonly valueLists: readonly string[];
};

const shown = (text: string): MessagePart => ({ kind: 'value', text });

const kindAside = ({ model, value, text }: MessageContext): MessagePart[] => {
    const kind = model.kind(value);
    return kind === undefined ? [] : [text(` (it is a ${KIND_WORDS[kind].toLowerCase()})`)];
};

const termList = (
    { text, term }: MessageContext,
    ids: readonly string[],
    last: string,
): MessagePart[] =>
    ids.flatMap((id, at) => [
        ...(at === 0 ? [] : [text(at === ids.length - 1 ? ` ${last} ` : ', ')]),
        term(id),
    ]);

const chooseFrom = (context: MessageContext, fallback: string): MessagePart[] =>
    context.valueLists.length === 0
        ? [context.text(fallback)]
        : [
              context.text('Choose a value from '),
              ...termList(context, context.valueLists, 'or'),
              context.text('.'),
          ];

const fieldName = ({ finding }: MessageContext): string =>
    finding.property ?? fieldWords(finding.field);

const MESSAGES: Readonly<Record<FindingCode, (context: MessageContext) => MessagePart[]>> = {
    node_not_held: (context) => {
        const { finding, value, text } = context;
        if (finding.subject === 'property') {
            return [
                text('The graph has no property '),
                shown(value),
                text('. Check the spelling, or set the column to Ignored.'),
            ];
        }
        if (finding.property !== null) {
            return [
                text('The graph has no value '),
                shown(value),
                text('. Check the spelling. '),
                ...chooseFrom(context, ''),
            ];
        }
        return [
            text('The graph has no node '),
            shown(value),
            text(`. Check the spelling of the ${fieldName(context)}.`),
        ];
    },
    node_untyped: (context) => [
        context.term(context.value),
        context.text(' is on the graph with no type, so nothing says what kind of value it is. '),
        ...chooseFrom(context, 'Choose a value the model declares.'),
    ],
    node_provisional: (context) => [
        context.term(context.value),
        context.text(' is only a provisional node on the graph. '),
        ...chooseFrom(context, 'Choose a value the model declares.'),
    ],
    value_missing: ({ finding, term, text }) =>
        finding.property === null
            ? [
                  text(
                      `This row has no ${fieldWords(finding.field)}, and every row needs one. Fill the cell, or add a ${finding.field} column if the sheet has none.`,
                  ),
              ]
            : [
                  term(finding.property),
                  text(' has no value. Fill the cell, or set the column to Ignored.'),
              ],
    not_a_property: (context) => [
        context.term(context.value),
        context.text(' is not a property'),
        ...kindAside(context),
        context.text('. Use a property in this column, or set the column to Ignored.'),
    ],
    not_a_class: (context) => [
        context.term(context.value),
        context.text(' is not a class'),
        ...kindAside(context),
        context.text('. The population type must be a class.'),
    ],
    value_outside_range: (context) => {
        const { finding, value, valueLists, text, term } = context;
        if (valueLists.length > 0) {
            return [
                shown(value),
                text(
                    valueLists.length === 1
                        ? ' is not in the value list '
                        : ' is not in the value lists ',
                ),
                ...termList(context, valueLists, 'and'),
                text('.'),
            ];
        }
        return finding.property === null
            ? [shown(value), text(` is not a value the ${fieldName(context)} allows.`)]
            : [shown(value), text(' is not a value '), term(finding.property), text(' allows.')];
    },
    property_outside_domain: (context) => [
        context.term(context.finding.property ?? context.value),
        context.text(
            ' is declared for other kinds of thing than the row’s population type. Check the population type, or use a property declared for it.',
        ),
    ],
    definition_differs: (context) => [
        context.text(
            `The graph holds a StatVar with this dcid and a different ${fieldName(context)}: `,
        ),
        shown(valueText(context.finding.served) || 'none'),
        context.text('. Match the graph’s definition, or give the row a new dcid.'),
    ],
    not_a_node: (context) => [
        shown(context.value),
        context.text(
            ` is not an id, and the ${fieldName(context)} takes a node on the graph by its dcid. Write the dcid in place of the text or number.`,
        ),
    ],
    origin_not_served: (context) => [
        shown(context.value),
        context.text(
            ' comes from a source this deployment of the graph does not serve. Use a term from a source it serves.',
        ),
    ],
    range_not_judged: (context) => [
        shown(context.value),
        context.text(
            context.finding.property === null
                ? ` was not fully checked: the check could not confirm it fits what the ${fieldName(context)} allows. Look at the value yourself.`
                : ' was not fully checked: the check could not confirm it fits the range of ',
        ),
        ...(context.finding.property === null
            ? []
            : [
                  context.term(context.finding.property),
                  context.text('. Look at the value yourself.'),
              ]),
    ],
};

const unknownMessage = ({ finding, value, text }: MessageContext): MessagePart[] => [
    ...(value === ''
        ? [text('The check flagged this cell')]
        : [text('The check flagged '), shown(value)]),
    text(' with the code '),
    shown(finding.code),
    text(', which this page has no message for.'),
];

export function findingMessage(model: Model, finding: SchemaFinding): MessagePart[] {
    const held = (id: string) => model.node(id) !== undefined || model.dataset(id) !== undefined;
    const context: MessageContext = {
        model,
        finding,
        value: valueText(finding.value),
        text: (text) => ({ kind: 'text', text }),
        term: (id) =>
            held(id) ? { kind: 'term', id, label: model.label(id) } : { kind: 'value', text: id },
        valueLists:
            (finding.property === null ? undefined : model.valueListOfProperty(finding.property))
                ?.lists ?? [],
    };
    const message = isFindingCode(finding.code) ? MESSAGES[finding.code] : unknownMessage;
    return message(context).filter((part) => part.kind !== 'text' || part.text);
}

export function editDistance(a: string, b: string): number {
    return editDistanceWithin(a, b, Math.max(a.length, b.length));
}

let scratch = { previous: new Int32Array(64), row: new Int32Array(64) };

/** The Levenshtein distance when it is at most `bound`, else `bound + 1`. */
export function editDistanceWithin(a: string, b: string, bound: number): number {
    const over = bound + 1;
    if (Math.abs(a.length - b.length) > bound) return over;
    if (scratch.row.length <= b.length) {
        scratch = { previous: new Int32Array(b.length + 1), row: new Int32Array(b.length + 1) };
    }
    let { previous, row } = scratch;
    for (let j = 0; j <= b.length; j += 1) previous[j] = j < over ? j : over;
    for (let i = 1; i <= a.length; i += 1) {
        const from = Math.max(1, i - bound);
        const to = Math.min(b.length, i + bound);
        row[from - 1] = from === 1 ? (i < over ? i : over) : over;
        if (to < b.length) row[to + 1] = over;
        let least = row[from - 1]!;
        const char = a.charCodeAt(i - 1);
        for (let j = from; j <= to; j += 1) {
            let cell = previous[j - 1]! + (char === b.charCodeAt(j - 1) ? 0 : 1);
            if (previous[j]! + 1 < cell) cell = previous[j]! + 1;
            if (row[j - 1]! + 1 < cell) cell = row[j - 1]! + 1;
            if (cell > over) cell = over;
            row[j] = cell;
            if (cell < least) least = cell;
        }
        if (least > bound) return over;
        [previous, row] = [row, previous];
    }
    return previous[b.length]! < over ? previous[b.length]! : over;
}

const SUGGESTED: ReadonlySet<string> = new Set<FindingCode>([
    'node_not_held',
    'value_outside_range',
]);

const memberNames = new WeakMap<
    Model,
    Map<string, readonly (readonly [string, readonly string[]])[]>
>();

const namesOf = (
    model: Model,
    property: string,
    members: readonly string[],
): readonly (readonly [string, readonly string[]])[] => {
    let properties = memberNames.get(model);
    if (properties === undefined) {
        properties = new Map();
        memberNames.set(model, properties);
    }
    let named = properties.get(property);
    if (named === undefined) {
        named = members.map((id) => {
            const node = model.node(id);
            const names = [
                id,
                model.label(id),
                ...(node?.classification_code ?? []),
                ...openLiterals(node),
            ];
            return [id, names.map((name) => name.toLowerCase())] as const;
        });
        properties.set(property, named);
    }
    return named;
};

export function closestMembers(model: Model, finding: SchemaFinding, limit = 3): string[] {
    const { property } = finding;
    if (!SUGGESTED.has(finding.code) || property === null || finding.subject !== 'value') return [];
    if (typeof finding.value !== 'string') return [];
    const values = model.valueListOfProperty(property);
    if (values === undefined) return [];

    // A member is measured only as far as it could still beat the farthest of these, so most stop
    // after a few cells.
    const typed = finding.value.toLowerCase();
    const best: { id: string; score: number }[] = [];
    for (const [id, names] of namesOf(model, property, values.members)) {
        if (id === finding.value) continue;
        const full = best.length >= limit;
        let bound = full ? (best.at(-1)?.score ?? 0) - 1 : Infinity;
        if (bound < 0) break;
        let score = Infinity;
        for (const lower of names) {
            const cap = Math.min(bound, Math.max(typed.length, lower.length));
            const distance = editDistanceWithin(typed, lower, cap);
            if (distance <= cap) {
                score = Math.min(score, distance);
                bound = Math.min(bound, distance - 1);
            }
        }
        if (score === Infinity) continue;
        const at = best.findIndex((entry) => entry.score > score);
        best.splice(at === -1 ? best.length : at, 0, { id, score });
        if (best.length > limit) best.pop();
    }
    return best.map(({ id }) => id);
}

export type FindingPlace = {
    readonly row: number | null;
    readonly column: number | null;
    readonly columnLabel: string;
};

/** `mapping` is the one the sheet was checked with. */
export function findingPlace(
    mapping: Mapping,
    sheetRows: readonly number[],
    { index, finding }: RowFinding,
): FindingPlace {
    const column = findingColumn(mapping, finding);
    return {
        row: sheetRows[index] ?? null,
        column,
        columnLabel:
            (column === null ? undefined : mapping[column]?.header) ??
            finding.property ??
            finding.field,
    };
}

export type FindingLine = FindingPlace & {
    readonly finding: SchemaFinding;
    readonly parts: readonly MessagePart[];
};

export function findingLines(
    model: Model,
    mapping: Mapping,
    sheetRows: readonly number[],
    findings: readonly RowFinding[],
): FindingLine[] {
    return findings.map((found) => ({
        ...findingPlace(mapping, sheetRows, found),
        finding: found.finding,
        parts: findingMessage(model, found.finding),
    }));
}

/**
 * With a memory, since a sheet repeats source codes. Ask only for the lines on screen, so the cost
 * does not grow with the sheet.
 */
export function closestLookup(model: Model): (finding: SchemaFinding) => readonly string[] {
    const closest = new Map<string, readonly string[]>();
    return (finding) => {
        if (!SUGGESTED.has(finding.code)) return [];
        const key = JSON.stringify([finding.property, finding.subject, finding.value]);
        let members = closest.get(key);
        if (members === undefined) {
            members = closestMembers(model, finding);
            closest.set(key, members);
        }
        return members;
    };
}

export const cellKey = (row: number, column: number): string => `${row}:${column}`;

export type SheetMarks = {
    readonly cells: ReadonlyMap<string, 'error' | 'warning'>;
    readonly flaggedRows: ReadonlySet<number>;
};

export function sheetMarks(
    lines: readonly FindingLine[],
    refused: readonly RefusedRow[],
    sheetRows: readonly number[],
    prefix: readonly PrefixFinding[] = [],
): SheetMarks {
    const cells = new Map<string, 'error' | 'warning'>();
    const flaggedRows = new Set<number>();
    for (const { finding, row, column } of lines) {
        if (row === null) continue;
        flaggedRows.add(row);
        if (column === null) continue;
        const key = cellKey(row, column);
        if (cells.get(key) !== 'error') cells.set(key, severityOf(finding));
    }
    for (const { index } of refused) {
        const row = sheetRows[index];
        if (row !== undefined) flaggedRows.add(row);
    }
    for (const { row, column } of prefix) {
        flaggedRows.add(row);
        const key = cellKey(row, column);
        if (!cells.has(key)) cells.set(key, 'warning');
    }
    return { cells, flaggedRows };
}

export const QUIET_ROWS_STEP = 100;

export const FLAGGED_ROWS_STEP = 300;

export type ShownRow = { readonly dataIndex: number; readonly row: number };

export type ShownCounts = { readonly flagged: number; readonly quiet: number };

/**
 * In sheet order. The quiet rows include the `skipped` rows the check was not sent, and the hidden
 * counts are the rows of each kind left out.
 */
export function shownRows(
    dataRows: number,
    flaggedRows: ReadonlySet<number>,
    shown: ShownCounts,
    skipped: ReadonlySet<number> = new Set(),
): {
    readonly rows: readonly ShownRow[];
    readonly hiddenFlagged: number;
    readonly hiddenQuiet: number;
    readonly hiddenSkipped: number;
} {
    const rows: ShownRow[] = [];
    let flagged = 0;
    let other = 0;
    let hiddenQuiet = 0;
    let hiddenSkipped = 0;
    for (let dataIndex = 0; dataIndex < dataRows; dataIndex += 1) {
        const row = sheetRow(dataIndex);
        if (flaggedRows.has(row)) {
            if (flagged++ < shown.flagged) rows.push({ dataIndex, row });
        } else if (other++ < shown.quiet) rows.push({ dataIndex, row });
        else if (skipped.has(row)) hiddenSkipped += 1;
        else hiddenQuiet += 1;
    }
    return {
        rows,
        hiddenFlagged: Math.max(0, flagged - shown.flagged),
        hiddenQuiet,
        hiddenSkipped,
    };
}

/**
 * A whole number of FLAGGED_ROWS_STEP steps, at least `shown`, that brings `row` into the table.
 */
export function flaggedShownFor(
    flaggedRows: ReadonlySet<number>,
    row: number,
    shown: number,
): number {
    let rank = 0;
    for (const flagged of flaggedRows) if (flagged < row) rank += 1;
    return Math.max(shown, Math.ceil((rank + 1) / FLAGGED_ROWS_STEP) * FLAGGED_ROWS_STEP);
}

export const resultCounts = (
    result: Pick<CheckResult, 'findings' | 'refused'>,
): { readonly errors: number; readonly warnings: number } => ({
    errors:
        result.findings.filter(({ finding }) => severityOf(finding) === 'error').length +
        result.refused.length,
    warnings: result.findings.filter(({ finding }) => severityOf(finding) === 'warning').length,
});

const listed = (items: readonly string[]): string =>
    items.length < 2 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;

export const flaggedRowCount = (result: Pick<CheckResult, 'findings' | 'refused'>): number =>
    new Set([...result.findings, ...result.refused].map(({ index }) => index)).size;

/** With several generations it names each and says the graph changed during the check. */
export function resultSentence(result: CheckResult, rows: number): string {
    const { errors, warnings } = resultCounts(result);
    const flagged = flaggedRowCount(result);
    const { generations } = result;
    const against =
        generations.length === 0
            ? ''
            : generations.length === 1
              ? `, checked against the graph at generation ${generations[0]}`
              : `, checked against graph generations ${listed(generations)}. The graph changed during the check`;
    const problems = [
        ...(errors > 0 ? [plural(errors, 'error')] : []),
        ...(warnings > 0 ? [plural(warnings, 'warning')] : []),
    ];
    const where =
        problems.length === 0 || rows === 1
            ? plural(rows, 'row')
            : flagged >= rows
              ? `all ${plural(rows, 'row')}`
              : `${flagged.toLocaleString('en-GB')} of ${plural(rows, 'row')}`;
    const lead = problems.length === 0 ? 'No problems' : problems.join(' and ');
    return `${lead} in ${where}${against}.`;
}

export const messageText = (parts: readonly MessagePart[]): string =>
    parts
        .map((part) => (part.kind === 'term' ? part.id : part.text))
        .join('')
        .trim();

const prefixMessage = ({ value }: PrefixFinding): string =>
    `${value} has no dcid: prefix. Write dcid:${value} if it names a node of the graph.`;

export function findingsCsvRows(
    lines: readonly FindingLine[],
    refused: readonly RefusedRow[],
    sheetRows: readonly number[],
    prefix: readonly PrefixFinding[] = [],
): string[][] {
    return [
        ['row', 'column', 'value', 'code', 'message'],
        ...lines.map(({ finding, row, columnLabel, parts }) => [
            String(row ?? ''),
            columnLabel,
            valueText(finding.value),
            finding.code,
            messageText(parts),
        ]),
        ...refused.map(({ index, detail }) => [
            String(sheetRows[index] ?? ''),
            '',
            '',
            'request_invalid',
            detail,
        ]),
        ...prefix.map((found) => [
            String(found.row),
            found.header,
            found.value,
            found.code,
            prefixMessage(found),
        ]),
    ];
}

const misspell = (value: string): string | null => {
    for (let i = Math.floor(value.length / 2); i < value.length - 1; i += 1) {
        const [a, b] = [value.charAt(i), value.charAt(i + 1)];
        if (a !== b && /[a-z]/.test(a) && /[a-z]/.test(b)) {
            return value.slice(0, i) + b + a + value.slice(i + 2);
        }
    }
    return null;
};

export type ExampleSheet = {
    readonly text: string;
    readonly dataset: string;
    readonly misspelt: string;
};

export function exampleSheet(model: Model, count = 5): ExampleSheet | null {
    for (const dataset of model.datasets) {
        const used = new Map(
            dataset.constraint_values.map((entry) => [
                entry.property,
                entry.values.map(({ value }) => value),
            ]),
        );
        for (const pattern of dataset.patterns) {
            const properties = pattern.constraint_properties;
            if (properties.length === 0) continue;
            if (!properties.every((id) => (used.get(id)?.length ?? 0) > 0)) continue;

            const definition = [
                ['population_type', pattern.population_type],
                ['measured_property', pattern.measured_property],
                ['stat_type', pattern.stat_type],
                ['measurement_qualifier', pattern.measurement_qualifier],
            ].filter((entry): entry is [string, string] => entry[1] !== null);
            const rows = Array.from({ length: count }, (_, row) => [
                `EX${row + 1}`,
                `Example row ${row + 1}`,
                ...definition.map(([, value]) => `dcid:${value}`),
                ...properties.map((id) => {
                    const values = used.get(id) ?? [];
                    const value = values[row % values.length];
                    return value === undefined ? '' : `dcid:${value}`;
                }),
            ]);

            const typoCells = rows[Math.min(2, count - 1)] ?? [];
            const firstProperty = 2 + definition.length;
            const typo = properties
                .map((id, at) => ({
                    id,
                    column: firstProperty + at,
                    spelt: misspell((typoCells[firstProperty + at] ?? '').replace(/^dcid:/, '')),
                }))
                .find(
                    ({ id, spelt }) =>
                        spelt !== null &&
                        model.valueListOfProperty(id) !== undefined &&
                        model.node(spelt) === undefined,
                );
            if (typo === undefined || typo.spelt === null) continue;
            typoCells[typo.column] = `dcid:${typo.spelt}`;

            const header = [
                'source_code',
                'statvar_name',
                ...definition.map(([field]) => field),
                ...properties.map(columnName),
            ];
            return {
                text: [header, ...rows].map((cells) => cells.join('\t')).join('\n'),
                dataset: dataset.ref,
                misspelt: columnName(typo.id),
            };
        }
    }
    return null;
}
