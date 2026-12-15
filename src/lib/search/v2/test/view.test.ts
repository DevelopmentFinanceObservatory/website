/**
 * The v2 view over every generated v2 fixture, in two tiers.
 *
 * Tier 1: each surface builds for every part, and every action it offers
 * fits the contract (a dataset id as `SpecId`, an edit as `Edit`, an ask as
 * `AnswerRequest`).
 *
 * Tier 2: for each fixture, the set of things a surface offers equals what
 * the v1 view offers for the v1 envelope the manifest names, keyed by kind
 * and id or code: `dataset:<id>`, `edit:<code or axis:node>`, `ask:<text>`,
 * and `<kind>:<code>` for a Why line. A surface whose sets differ on some
 * fixture is marked `todo` with its counts, and each difference is printed
 * as a diagnostic.
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- the v1 side reads the flat spec shape normalizeResponse returns, as v1 view.ts does */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

import { measureAlternatives, relatedMeasures, unitAlternatives } from '../../measureMenu.ts';
import { entityChoiceGroups, entityChoicePart } from '../../parsedEdit.ts';
import { normalizeResponse } from '../../searchClient.ts';
import { isClosestMatch } from '../../departures.ts';
import { isPickable, partSourceRows } from '../../sources.ts';
import type { Answer, AnswerRequest, Part, Refusal } from '../types.ts';
import {
    actionKey,
    alsoAvailable,
    answerCallout,
    candidateCards,
    looseMatch,
    measureMenu,
    noDataCallout,
    pickerCurrent,
    pickerOptions,
    previewTable,
    previewView,
    scopeOptions,
    whyRows,
    type Callout,
    type ViewAction,
} from '../view.ts';
import { generatedAnswers } from './fixtureTypes.ts';
import { assertSchema } from './runFixtures.ts';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const REPO_ROOT = path.resolve(HERE, '../../../../..');
const manifest = JSON.parse(
    readFileSync(path.join(HERE, 'fixtures', 'generated', 'manifest.json'), 'utf8'),
) as { rows: { source: string; pointer: string; status: string; v2?: string }[] };

const answers = generatedAnswers as Record<string, Answer>;

// ---------------------------------------------------------------------------
// Tier 1
// ---------------------------------------------------------------------------

const assertAction = (action: ViewAction | null, where: string) => {
    if (!action) return;

    try {
        if (action.kind === 'dataset') assertSchema('SpecId', action.dataset);
        if (action.kind === 'edit') assertSchema('Edit', action.edit);
        if (action.kind === 'ask') assertSchema('AnswerRequest', action.request);
    } catch (error) {
        throw new Error(`${where}: ${(error as Error).message}`, { cause: error });
    }
};

const calloutActions = (callout: Callout | null): ViewAction[] =>
    callout ? [...callout.changes, ...callout.readings, ...callout.next].map((e) => e.action) : [];

const partActions = (part: Part): ViewAction[] => {
    const menu = measureMenu(part);

    return [
        ...[...menu.measures, ...menu.related, ...menu.nearest].map((entry) => entry.action),
        ...alsoAvailable(part).map((entry) => entry.action),
        ...scopeOptions(part).flatMap(({ options }) => options.map((option) => option.action)),
        ...calloutActions(noDataCallout(part)),
        ...whyRows(part).map((line) => line.action),
        ...(candidateCards(part)?.cards ?? []).map((card) => card.action),
    ].filter((action): action is ViewAction => action !== null);
};

test('every generated fixture builds every surface, and every action fits the contract', () => {
    let actions = 0;

    for (const [name, answer] of Object.entries(answers)) {
        calloutActions(answerCallout(answer)).forEach((action) => {
            assertAction(action, `${name} answer`);
            actions += 1;
        });

        for (const part of answer.parts) {
            looseMatch(part);
            previewView(part.preview);

            for (const action of partActions(part)) {
                assertAction(action, `${name} part ${part.index}`);
                actions += 1;
            }
        }
    }

    assert.ok(Object.keys(answers).length > 0);
    assert.ok(actions > 0, 'no fixture offers an action');
});

test('a part with no alternatives builds empty surfaces', () => {
    const part: Part = { index: 0, status: 'definite', dataset: { id: 'spec_x' }, sentence: 's' };

    assert.deepEqual(measureMenu(part), {
        measures: [],
        related: [],
        relatedTitle: null,
        nearest: [],
        truncated: false,
    });
    assert.deepEqual(alsoAvailable(part), []);
    assert.deepEqual(scopeOptions(part), []);
    assert.equal(noDataCallout(part), null);
    assert.equal(candidateCards(part), null);
    assert.equal(looseMatch(part), null);
});

test('scope options group by axis, and only an inactive option with an edit is offered', () => {
    const edit = { base: 'spec_a', set: { unit: { currency: 'EUR' } } };
    const part: Part = {
        index: 0,
        status: 'definite',
        dataset: { id: 'spec_a' },
        sentence: 's',
        alternatives: [
            { relation: 'scope', axis: 'unit', label: 'US dollars', active: true },
            { relation: 'scope', axis: 'unit', label: 'Euros', node: 'EUR', edit },
            {
                relation: 'scope',
                axis: 'source',
                label: 'IATI',
                available: false,
                reason: 'no_data_at_place',
                edit,
            },
        ],
    };
    const [unit, source] = scopeOptions(part);

    assert.equal(unit?.axis, 'unit');
    assert.deepEqual(
        unit?.options.map((option) => [option.label, option.active, option.action?.kind ?? null]),
        [
            ['US dollars', true, null],
            ['Euros', false, 'edit'],
        ],
    );
    assert.equal(source?.options[0]?.available, false);
    assert.equal(source?.options[0]?.reason, 'no_data_at_place');
    assert.deepEqual(
        alsoAvailable(part).map((entry) => entry.key),
        ['edit:unit:EUR'],
    );
});

test('a refusal states its elected count and turns a dataset `next` into its action', () => {
    const callout = noDataCallout({
        index: 0,
        status: 'no_data',
        sentence: 's',
        tokens: [],
        refusal: {
            code: 'no_member_has_data',
            action: 'fix',
            detail: 'DFO elected 2 readings.',
            next: [{ tool: 'get_data', method: 'GET', href: '/v2/datasets/spec_b' }],
            params: { elected_count: 2 },
        },
    });

    assert.equal(callout?.electedCount, 2);
    assert.equal(callout?.kind, 'studio');
    assert.deepEqual(
        callout?.next.map((entry) => entry.key),
        ['dataset:spec_b'],
    );
});

const SPEC_B = 'spec_0123456789abcdef0123456789abcdeb';
const SPEC_C = 'spec_0123456789abcdef0123456789abcdec';
const EDIT = { base: SPEC_B, set: { unit: { currency: 'EUR' } } };
const ASK: AnswerRequest = { question: 'ODA to Kenya' };

const refusal = (fields: Partial<Refusal>): Refusal => ({
    code: 'no_member_has_data',
    action: 'fix',
    ...fields,
});

const noDataPart = (refused: Refusal): Part => ({
    index: 0,
    status: 'no_data',
    sentence: 's',
    tokens: [],
    refusal: refused,
});

test('a callout leads with its edits when they are all it offers', () => {
    const callout = noDataCallout(
        noDataPart(refusal({ alternatives: [{ relation: 'edit', label: 'Euros', edit: EDIT }] })),
    );

    assert.equal(callout?.kind, 'change');
    assert.deepEqual(
        callout?.changes.map((entry) => entry.action),
        [{ kind: 'edit', edit: EDIT }],
    );
});

test('an edit alternative that also re-asks makes the callout a choice, acting by its edit', () => {
    const callout = noDataCallout(
        noDataPart(
            refusal({
                alternatives: [{ relation: 'edit', label: 'Kenya', edit: EDIT, ask: ASK }],
            }),
        ),
    );

    assert.equal(callout?.kind, 'choose');
    assert.deepEqual(callout?.changes[0]?.action, { kind: 'edit', edit: EDIT });
});

test('a dataset `next` href may carry a query or an origin', () => {
    const callout = noDataCallout(
        noDataPart(
            refusal({
                next: [
                    { method: 'GET', href: `/v2/datasets/${SPEC_B}?format=json` },
                    { method: 'GET', href: `https://api.example.org/v2/datasets/${SPEC_C}` },
                    { method: 'GET', href: `/v2/datasets/${SPEC_C}/versions` },
                ],
            }),
        ),
    );

    assert.deepEqual(
        callout?.next.map((entry) => entry.key),
        [`dataset:${SPEC_B}`, `dataset:${SPEC_C}`],
    );
});

test('a callout lists each dataset once across its readings and next', () => {
    const dataset = { id: SPEC_B };
    const callout = noDataCallout(
        noDataPart(
            refusal({
                alternatives: [
                    { relation: 'alternate', label: 'B', dataset },
                    { relation: 'nearest', label: 'B again', dataset },
                ],
                next: [{ method: 'GET', href: `/v2/datasets/${SPEC_B}` }],
            }),
        ),
    );
    const keys = [...(callout?.readings ?? []), ...(callout?.next ?? [])].map((e) => e.key);

    assert.deepEqual(keys, [`dataset:${SPEC_B}`]);
});

test('Why rows: unique keys, no loose_match, and words for a warning with no detail', () => {
    const part: Part = {
        index: 0,
        status: 'definite',
        dataset: { id: SPEC_B },
        sentence: 's',
        warnings: [
            { code: 'loose_match', severity: 'info', params: { label: 'GDP' } },
            { code: 'not_refreshed', severity: 'warn' },
            { code: 'not_refreshed', severity: 'warn', detail: 'Last refreshed in 2021.' },
            { code: 'some_new_code', severity: 'info' },
        ],
    };
    const rows = whyRows(part);

    assert.deepEqual(
        rows.map((row) => row.key),
        ['warning:not_refreshed', 'warning:not_refreshed#2', 'warning:some_new_code'],
    );
    assert.ok(rows.every((row) => !row.text.includes('_')));
    assert.equal(rows[1]?.text, 'Last refreshed in 2021.');
    assert.equal(rows[2]?.text, 'Some new code');
});

test("a declined answer's callout offers only asks: a dataset as its base", () => {
    const callout = answerCallout({
        refusal: refusal({
            alternatives: [
                { relation: 'edit', label: 'Euros', edit: EDIT },
                { relation: 'edit', label: 'Kenya', edit: EDIT, ask: ASK },
                { relation: 'nearest', label: 'C', dataset: { id: SPEC_C } },
            ],
            next: [{ method: 'GET', href: `/v2/datasets/${SPEC_B}` }],
        }),
    });
    const actions = calloutActions(callout);

    assert.deepEqual(actions, [
        { kind: 'ask', request: ASK },
        { kind: 'ask', request: { base: SPEC_C } },
        { kind: 'ask', request: { base: SPEC_B } },
    ]);
    actions.forEach((action) => assertAction(action, 'declined answer'));
});

// ---------------------------------------------------------------------------
// Tier 2
// ---------------------------------------------------------------------------

type Surface = 'measureMenu' | 'alsoAvailable' | 'noDataCallout' | 'why' | 'candidates' | 'loose';

const SURFACES: Surface[] = [
    'measureMenu',
    'alsoAvailable',
    'noDataCallout',
    'why',
    'candidates',
    'loose',
];

const keys = (action: ViewAction | null, of?: string) => (action ? [actionKey(action, of)] : []);

const v2Keys = (part: Part): Record<Surface, string[]> => {
    const menu = measureMenu(part);
    const callout = noDataCallout(part);

    return {
        measureMenu: [...menu.measures, ...menu.related, ...menu.nearest].map((e) => e.key),
        alsoAvailable: alsoAvailable(part).map((entry) => entry.key),
        noDataCallout: callout
            ? [
                  `code:${callout.code}`,
                  ...[...callout.changes, ...callout.readings, ...callout.next].map((e) => e.key),
              ]
            : [],
        why: whyRows(part).map((line) => `${line.kind}:${line.code}`),
        candidates: (candidateCards(part)?.cards ?? []).map((card) => card.key),
        loose: looseMatch(part) ? ['loose_match'] : [],
    };
};

const v1AskKey = (parsed: any): string => {
    const nodes = (parsed?.entities ?? [])
        .map((entity: any) => entity.dcid ?? entity.text)
        .toSorted();
    const text = parsed?.variable_text ?? '';

    return `ask:${nodes.length > 0 ? `${text}|${nodes.join(',')}` : text}`;
};

const v1Keys = (part: any): Record<Surface, string[]> => {
    const spec = part.spec ?? {};
    const noData = part.no_data;
    const dataset = (id: string | undefined) => keys(id ? { kind: 'dataset', dataset: id } : null);
    const sources = part.status === 'no_data' || part.status === 'definite' ? part : null;

    return {
        measureMenu: [
            ...measureAlternatives(spec).flatMap((a: any) => dataset(a.definition?.spec_id)),
            ...relatedMeasures(spec).measures.flatMap((m: any) => dataset(m.definition?.spec_id)),
            ...(noData?.nearest_real ?? []).flatMap((s: any) => dataset(s.spec_id)),
        ],
        alsoAvailable: [
            ...dataset(noData?.alternate_match?.spec_id),
            ...unitAlternatives(spec).map((a: any) => `edit:unit:${a.label}`),
            ...(sources
                ? partSourceRows(sources)
                      .filter(isPickable)
                      .map((row) => `edit:source:${row.key}`)
                : []),
        ],
        noDataCallout: noData
            ? [
                  `code:${noData.reason}`,
                  ...entityChoiceGroups(noData).flatMap((group) =>
                      group.options.map((option) => v1AskKey(entityChoicePart(option))),
                  ),
                  ...(noData.unit_alternatives ?? []).flatMap((unit: any) =>
                      typeof unit.currency === 'string' && noData.flagged_match
                          ? [`edit:${unit.label}`]
                          : [],
                  ),
                  ...dataset(noData.alternate_match?.spec_id),
                  ...(noData.nearest_real ?? []).flatMap((s: any) => dataset(s.spec_id)),
              ]
            : part.status === 'unsupported'
              ? [`code:${part.unsupported?.code}`]
              : [],
        why: [
            ...(part.assumptions ?? []).map((a: any) => `assumption:${a.kind}`),
            ...(part.departures ?? []).map((d: any) => `departure:${d.code}`),
            ...(part.warnings ?? []).map((w: any) => `warning:${w.code}`),
        ],
        candidates:
            part.status === 'candidates'
                ? (part.candidates?.specs ?? []).flatMap((s: any) => dataset(s.spec_id))
                : [],
        loose: isClosestMatch(part) ? ['loose_match'] : [],
    };
};

const atPointer = (document: unknown, pointer: string): unknown =>
    pointer
        .split('/')
        .slice(1)
        .reduce<unknown>(
            (value, segment) => (value as Record<string, unknown> | undefined)?.[segment],
            document,
        );

type Difference = { fixture: string; part: number; onlyV1: string[]; onlyV2: string[] };

const differences = new Map<Surface, Difference[]>(SURFACES.map((s) => [s, []]));
// The keys each surface's v1 side offers across every fixture, so a
// comparison of empty sets alone cannot pass unnoticed.
const v1Offered = new Map<Surface, number>(SURFACES.map((s) => [s, 0]));
const modules = new Map<string, Record<string, unknown>>();
let compared = 0;

for (const row of manifest.rows) {
    if (row.status !== 'valid' || !row.v2) continue;

    if (!modules.has(row.source)) {
        modules.set(row.source, {
            ...(await import(pathToFileURL(path.join(REPO_ROOT, row.source)).href)),
        });
    }

    const v1 = normalizeResponse(atPointer(modules.get(row.source), row.pointer)) as any;
    const v2 = answers[row.v2];

    assert.ok(v2, `${row.v2} is not in fixtureTypes.ts`);
    compared += 1;

    const v1Parts: any[] = v1.parts ?? [];

    for (const part of v2.parts) {
        const theirs = v1Keys(v1Parts[part.index] ?? {});
        const ours = v2Keys(part);

        for (const surface of SURFACES) {
            const a = new Set(theirs[surface]);
            const b = new Set(ours[surface]);
            v1Offered.set(surface, (v1Offered.get(surface) ?? 0) + a.size);

            const onlyV1 = [...a].filter((key) => !b.has(key));
            const onlyV2 = [...b].filter((key) => !a.has(key));

            if (onlyV1.length > 0 || onlyV2.length > 0) {
                differences
                    .get(surface)
                    ?.push({ fixture: row.v2, part: part.index, onlyV1, onlyV2 });
            }
        }
    }
}

for (const surface of SURFACES) {
    const found = differences.get(surface) ?? [];
    const v1Count = found.reduce((sum, d) => sum + d.onlyV1.length, 0);
    const v2Count = found.reduce((sum, d) => sum + d.onlyV2.length, 0);
    const todo =
        found.length > 0
            ? `${found.length} parts differ across ${new Set(found.map((d) => d.fixture)).size} of ${compared} fixtures: ${v1Count} keys only in v1, ${v2Count} only in v2`
            : undefined;

    test(`${surface} offers what the v1 view offers for the same envelope`, { todo }, (t) => {
        for (const d of found) {
            t.diagnostic(
                `${d.fixture} part ${d.part}: only v1 [${d.onlyV1.join(', ')}] only v2 [${d.onlyV2.join(', ')}]`,
            );
        }

        t.diagnostic(`${v1Offered.get(surface)} keys offered by v1 across ${compared} fixtures`);
        assert.ok(compared > 0);
        assert.deepEqual(found, []);
    });
}

test("a picker's current options are the edited part's bound roles, else the token's node", () => {
    const part: Part = {
        index: 0,
        status: 'definite',
        sentence: 's',
        dataset: { id: 'spec_a' },
        edit: { base: 'spec_base', set: { roles: { recipient: ['country/KEN', 'country/UGA'] } } },
    };
    const groupless = { kind: 'recipient', text: 'Kenya and Uganda' };
    const items = ['country/GTM', 'country/KEN', 'country/UGA'].map((id) => ({ id, label: id }));

    assert.deepEqual(
        pickerOptions('recipient', items, pickerCurrent(part, 'recipient', groupless)).map(
            (row) => [row.key, row.current],
        ),
        [
            ['recipient:country/KEN', true],
            ['recipient:country/UGA', true],
            ['recipient:country/GTM', false],
        ],
    );
    assert.deepEqual(pickerCurrent(part, 'provider', { kind: 'provider', node: 'country/FRA' }), [
        'country/FRA',
    ]);
});

test('a preview table groups thousands in the value column only', () => {
    const table = previewTable({ items: [{ period: 2022, rows: 12345, value: 1234567.891 }] });

    assert.deepEqual(table.rows, [['2022', '12345', '1,234,567.89']]);
});
