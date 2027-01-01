/**
 * Finds the component revision a stored Studio card draws, for a card saved without `ref`. A card's
 * `id` is its Presentation component id, so the candidates are that component's revisions.
 * A revision reproduces a card when it gives the card's title and the card's values, line for line.
 * Exactly one reproducing revision is a match, and only when every revision could be read.
 * The chart type is not compared, because a card keeps the type it was created with when a later
 * revision changes it.
 */

import { asRecord } from '../asRecord.ts';
import {
    type CardData,
    type CardRef,
    type FrameRef,
    sameFrame,
    type Widget,
} from '../chat/widgets.ts';
import { payloadFrameRef, payloadTitle } from './payload.ts';
import { widgetFromComponent } from './widgets.ts';
import type { ComponentCreated, ComponentType, FactSummary, Provenance } from './wire';

export type ComponentRead = {
    component_id: string;
    revision: number;
    catalog_version: string;
    stored_intent: Record<string, unknown>;
    fact_summary: FactSummary;
    resolved_payload: Record<string, unknown>;
};

export type ReadComponent = (
    componentId: string,
    revision?: number,
) => Promise<ComponentRead | null>;

type DataWidget = Exclude<Widget, { kind: 'text' }>;

/** A data card as stored. One saved before `ref` has its values as `csv`, the text Download Data
 *  served, and no `data`. */
export type StoredCard = DataWidget & { csv?: string };

const DATA_KINDS = new Set(['key_number', 'chart', 'table']);

export const isStoredCard = (value: unknown): value is StoredCard => {
    const record = asRecord(value);

    return (
        typeof record?.['id'] === 'string' &&
        record['id'] !== '' &&
        typeof record['kind'] === 'string' &&
        DATA_KINDS.has(record['kind'])
    );
};

const namesRevision = (record: Record<string, unknown>): boolean =>
    typeof record['component_id'] === 'string' && Number.isInteger(record['revision']);

const isCardRef = (value: unknown): value is CardRef => {
    const record = asRecord(value);

    return record !== undefined && namesRevision(record);
};

export const asComponentRead = (body: unknown): ComponentRead | undefined => {
    const record = asRecord(body);

    return record &&
        namesRevision(record) &&
        typeof record['catalog_version'] === 'string' &&
        asRecord(record['stored_intent']) &&
        asRecord(record['fact_summary']) &&
        asRecord(record['resolved_payload'])
        ? (record as ComponentRead)
        : undefined;
};

// A statistics upgrade replaced a stat card's `csv` with the first, latest, minimum and maximum of
// its whole series, which no component revision has.
const STATISTICS_HEADER = 'metric,period,value';

const csvCell = (text: string): string => (text.includes(',') ? `"${text}"` : text);

// The header is lower-cased, because `csv` names a chart's columns `series,period,value` and `data`
// labels them `Series`, `Period`, `Value`. A chart's rows are sorted, because `csv` lists each
// series' points by period and `data` in payload order.
const comparable = (kind: StoredCard['kind'], header: string, rows: string[]): string =>
    [header.toLowerCase(), ...(kind === 'chart' ? [...rows].sort() : rows)].join('\n');

const dataLines = (kind: StoredCard['kind'], data: CardData): string | undefined => {
    if (!Array.isArray(data.columns) || !Array.isArray(data.rows) || data.rows.length === 0) {
        return undefined;
    }

    // `data` ends with each row's unit, which `csv` never had.
    const width = data.columns.at(-1)?.key === 'unit' ? data.columns.length - 1 : undefined;

    return comparable(
        kind,
        data.columns
            .slice(0, width)
            .map(({ label }) => csvCell(label))
            .join(','),
        data.rows.map((row) =>
            row
                .slice(0, width)
                .map((cell) => (cell == null ? '' : csvCell(String(cell))))
                .join(','),
        ),
    );
};

/** A card's values as the text two cards are compared by. A number is written as JavaScript prints
 *  it, which is how `csv` had it, so two values are equal only when they are the same number.
 *  Undefined for a card with no values. */
export const valueLines = (card: StoredCard): string | undefined => {
    const { data } = card;

    if (data && asRecord(data)) {
        return dataLines(card.kind, data);
    }

    if (typeof card.csv !== 'string' || !card.csv.includes('\n')) {
        return undefined;
    }

    const [header = '', ...rows] = card.csv.split('\n');

    return comparable(card.kind, header, rows);
};

const titleOf = (card: DataWidget): string =>
    card.kind === 'key_number' ? card.label : card.title;

// A read has no frame-level provenance. Only a card's More Info reads it, which the match does not
// compare.
const NO_PROVENANCE: Provenance = {
    inputs: [],
    sources: [],
    freshness: { data_through: '', last_refreshed: '', partial_period: false },
    warnings: [],
    generated_at: '',
    citation: '',
};

const createdFrame = (read: ComponentRead, payload: Record<string, unknown>): ComponentCreated => ({
    event: 'component.created',
    seq: 0,
    component_id: read.component_id,
    revision: read.revision,
    type: read.stored_intent['type'] as ComponentType,
    catalog_version: read.catalog_version,
    min_catalog_version: read.catalog_version,
    payload,
    fact_summary: read.fact_summary,
    provenance: NO_PROVENANCE,
});

const intentPayload = (read: ComponentRead): Record<string, unknown> => ({
    stored_intent: read.stored_intent,
});

const drawings = (read: ComponentRead): DataWidget[] =>
    [read.resolved_payload, intentPayload(read)]
        .map((payload) => widgetFromComponent(createdFrame(read, payload)))
        .filter((widget): widget is DataWidget => widget !== null && widget.kind !== 'text');

const reproduces = (read: ComponentRead, card: StoredCard, shown: string): boolean => {
    const drawn = drawings(read).filter((widget) => widget.kind === card.kind);
    const titles = new Set([...drawn.map(titleOf), payloadTitle(read.resolved_payload)]);

    return titles.has(titleOf(card)) && drawn.some((widget) => valueLines(widget) === shown);
};

/** The resolved payload's first provenance input, else the stored intent's `frame_ref`, as
 *  `widgetFromComponent` derives it. */
export const frameOfRead = (read: ComponentRead): FrameRef | undefined =>
    payloadFrameRef(read.resolved_payload) ?? payloadFrameRef(intentPayload(read));

export type UnmatchedReason =
    | 'no_values'
    | 'statistics_csv'
    | 'component_not_found'
    | 'read_failed'
    | 'no_revision_reproduces'
    | 'several_revisions_reproduce'
    | 'no_frame';

export type MatchOutcome =
    | { status: 'matched'; ref: CardRef; frame: FrameRef }
    | { status: 'unmatched'; reason: UnmatchedReason };

const unmatched = (reason: UnmatchedReason): MatchOutcome => ({ status: 'unmatched', reason });

const readRevisions = async (
    componentId: string,
    read: ReadComponent,
): Promise<ComponentRead[] | undefined> => {
    const head = await read(componentId);

    if (!head) {
        return undefined;
    }

    const reads = [head];

    // One at a time, so a backfill over every stored card does not burst the Presentation API.
    for (let revision = head.revision - 1; revision >= 1; revision -= 1) {
        const earlier = await read(componentId, revision);

        if (earlier?.revision !== revision || earlier.component_id !== componentId) {
            throw new Error(`revision ${revision} of ${componentId} could not be read`);
        }

        reads.push(earlier);
    }

    return reads;
};

export const matchCardRef = async (
    card: StoredCard,
    read: ReadComponent,
): Promise<MatchOutcome> => {
    const shown = valueLines(card);

    if (shown === undefined) {
        return unmatched('no_values');
    }

    if (shown.startsWith(`${STATISTICS_HEADER}\n`)) {
        return unmatched('statistics_csv');
    }

    let reads: ComponentRead[] | undefined;

    try {
        reads = await readRevisions(card.id, read);
    } catch {
        return unmatched('read_failed');
    }

    if (!reads) {
        return unmatched('component_not_found');
    }

    const matches = reads.filter((one) => reproduces(one, card, shown));
    const [match] = matches;

    if (!match) {
        return unmatched('no_revision_reproduces');
    }

    if (matches.length > 1) {
        return unmatched('several_revisions_reproduce');
    }

    const frame = frameOfRead(match);

    return frame
        ? {
              status: 'matched',
              ref: { component_id: match.component_id, revision: match.revision },
              frame,
          }
        : unmatched('no_frame');
};

const cardsOf = (widgets: unknown): { index: number; card: StoredCard }[] =>
    Array.isArray(widgets)
        ? widgets.flatMap((card, index) => (isStoredCard(card) ? [{ index, card }] : []))
        : [];

export const cardsWithoutRef = (widgets: unknown): { index: number; card: StoredCard }[] =>
    cardsOf(widgets).filter(({ card }) => !('ref' in card));

/** Cards with both `ref` and `data`. A card the backfill gave its `ref` has `csv` and no `data`, so
 *  it cannot be validated against itself. */
export const cardsWithRef = (widgets: unknown): (StoredCard & { ref: CardRef })[] =>
    cardsOf(widgets).flatMap(({ card }) =>
        isCardRef(card.ref) && asRecord(card.data) ? [{ ...card, ref: card.ref }] : [],
    );

export type Verdict = 'correct' | 'wrong' | 'unmatched';

export type Validated = {
    card: StoredCard & { ref: CardRef };
    outcome: MatchOutcome;
    verdict: Verdict;
};

/** Runs the match on a card whose revision is known, with `ref` and `frame` taken off it. `correct`
 *  needs the card's own revision and, where the card has one, its own frame. */
export const validateCard = async (
    card: StoredCard & { ref: CardRef },
    read: ReadComponent,
): Promise<Validated> => {
    const { ref, frame, ...stripped } = card;
    const outcome = await matchCardRef(stripped as StoredCard, read);

    if (outcome.status === 'unmatched') {
        return { card, outcome, verdict: 'unmatched' };
    }

    const correct =
        outcome.ref.component_id === ref.component_id &&
        outcome.ref.revision === ref.revision &&
        (!frame || sameFrame(outcome.frame, frame));

    return { card, outcome, verdict: correct ? 'correct' : 'wrong' };
};

export type ValidationSummary = Record<Verdict, number> & { validated: number };

export const summarise = (results: Validated[]): ValidationSummary => ({
    validated: results.length,
    correct: results.filter(({ verdict }) => verdict === 'correct').length,
    wrong: results.filter(({ verdict }) => verdict === 'wrong').length,
    unmatched: results.filter(({ verdict }) => verdict === 'unmatched').length,
});

/** With no wrong match among 300 cards, the wrong-match rate is below 1% at 95% confidence (3 / n). */
export const MIN_VALIDATED = 300;

/** One wrong match refuses the write: a live share would redraw a card from a revision its author
 *  never saved, and nothing on the card shows it. An unmatched card only stays a snapshot, so it
 *  does not. */
export const validationAllowsWrite = (summary: ValidationSummary): boolean =>
    summary.wrong === 0 && summary.validated >= MIN_VALIDATED;
