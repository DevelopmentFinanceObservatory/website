/**
 * The v2 view over every generated v2 fixture, in two tiers.
 *
 * Tier 1: each surface builds for every part, and every action it offers
 * fits the contract (a dataset id as `SpecId`, an edit as `Edit`, an ask as
 * `AnswerRequest`).
 *
 * Tier 2: for each fixture part, the keys a surface offers in v2 equal the
 * keys the v1 view offers for the v1 envelope the manifest names. The keys
 * are the ones apis's `offered_sets` defines for the four surfaces this site
 * reads (`scripts/consumer_equality.py`, `scripts/consumer_equality_register.csv`):
 *
 * - measure_menu: ("measure", dataset id), first 3
 * - also_available: ("related", dataset id), first 5
 * - no_data_callout: ("refusal", code), then ("nearest", id) and ("alternate", id)
 * - why_panel: ("node", token node), ("assumption", code), ("departure", code),
 *   ("source", option node)
 *
 * The differences this test finds on each surface equal, key for key, the
 * ones apis approved and recorded for that surface in `equality.json`; an
 * unrecorded difference fails, and so does a recorded one that no longer
 * occurs. Hand-written fixtures (`recorded: false` in the manifest) are not
 * judged. Counts per surface in the manifest's `surfaces` for this consumer
 * are compared with this test's own.
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- the v1 side reads the flat spec shape normalizeResponse returns, as v1 view.ts does */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

import { measureAlternatives, relatedMeasures } from '../../measureMenu.ts';
import { normalizeResponse } from '../../searchClient.ts';
import { partSourceRows } from '../../sources.ts';
import type { AlternativeScope, Answer, AnswerRequest, Part, Refusal } from '../types.ts';
import {
    alsoAvailable,
    answerCallout,
    candidateCards,
    looseMatch,
    measureMenu,
    noDataCallout,
    partAlternatives,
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
type Tally = { equal: number; different: number; not_evidenced: number };

const manifest = JSON.parse(
    readFileSync(path.join(HERE, 'fixtures', 'generated', 'manifest.json'), 'utf8'),
) as {
    rows: { source: string; pointer: string; status: string; v2?: string; recorded?: boolean }[];
    surfaces: Record<string, Tally>;
};

type EqualityItem =
    | { kind: 'row'; name: string; part: number | null; entry: string }
    | {
          kind: 'surface';
          name: string;
          part: number;
          v1_only: Record<string, string>;
          v2_only: Record<string, string>;
      };

const equality = JSON.parse(
    readFileSync(path.join(HERE, 'fixtures', 'generated', 'equality.json'), 'utf8'),
) as {
    format: number;
    consumer: string;
    entries: Record<string, string>;
    differences: Record<string, EqualityItem[]>;
};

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

test("a no-data callout reads the part's readings and the refusal's edits, under a gate code", () => {
    const part: Part = {
        ...noDataPart(
            refusal({
                code: 'only_alternate_has_data',
                alternatives: [{ relation: 'edit', label: 'Euros', edit: EDIT }],
            }),
        ),
        alternatives: [{ relation: 'alternate', label: 'B', dataset: { id: SPEC_B } }],
    };
    const callout = noDataCallout(part);

    assert.equal(callout?.code, 'only_alternate_has_data');
    assert.equal(callout?.kind, 'alternate');
    assert.deepEqual(
        callout?.readings.map((entry) => entry.key),
        [`dataset:${SPEC_B}`],
    );
    assert.deepEqual(
        callout?.changes.map((entry) => entry.key),
        ['edit:Euros'],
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

const SURFACES = ['measure_menu', 'also_available', 'no_data_callout', 'why_panel'] as const;

type Surface = (typeof SURFACES)[number];
type Offered = Record<Surface, string[]>;

const datasetKey = (kind: string, id: string | undefined) => (id ? [`${kind}:${id}`] : []);

const v2Offered = (part: Part): Offered => {
    const menu = measureMenu(part);
    const callout = noDataCallout(part);
    const nearest = new Set(menu.nearest.map((entry) => entry.key));
    const scope = partAlternatives(part).filter(
        (alternative): alternative is AlternativeScope =>
            alternative.relation === 'scope' && alternative.axis === 'source',
    );
    const ids = (entries: { key: string }[], kind: string) =>
        entries.map((entry) => `${kind}:${entry.key.replace(/^dataset:/, '')}`);

    return {
        measure_menu: ids(menu.measures, 'measure').slice(0, 3),
        also_available: ids(menu.related, 'related').slice(0, 5),
        no_data_callout: callout
            ? [
                  `refusal:${callout.code}`,
                  ...ids(menu.nearest, 'nearest'),
                  ...ids(
                      callout.readings.filter((entry) => !nearest.has(entry.key)),
                      'alternate',
                  ),
              ]
            : ids(menu.nearest, 'nearest'),
        why_panel: [
            ...new Set(
                [
                    ...(part.tokens ?? []).flatMap((token) =>
                        token.node ? [`node:${token.node}`] : [],
                    ),
                    ...whyRows(part)
                        .filter((line) => line.kind === 'assumption' || line.kind === 'departure')
                        .map((line) => `${line.kind}:${line.code}`),
                    ...scope.flatMap((alternative) =>
                        alternative.node ? [`source:${alternative.node}`] : [],
                    ),
                ].toSorted(),
            ),
        ],
    };
};

/** The node of an entity-like member: a bare ref, or an object's `ref`. */
const refOf = (value: any): string | undefined =>
    typeof value === 'string' ? value : (value?.ref ?? undefined);

/** The nodes apis's v1 panel names: sentence-plan refs, entities, groups,
 *  facets, the measured property, and the slots the sentence names. */
const v1Nodes = (raw: any): string[] => {
    const spec = raw?.spec ?? raw?.no_data?.flagged_match ?? {};
    const resolved = spec.resolved ?? {};
    const plan: any[] = resolved.sentence_plan ?? [];
    const nodes = new Set<string>();
    const slotKey = (slot: any) => `${slot.key?.axis}:${refOf(slot.key?.property) ?? ''}`;
    const named = new Set(plan.filter((token) => token.text).map((token) => token.binding_ref));

    for (const token of plan) for (const ref of token.entity_refs ?? []) nodes.add(ref);
    for (const entity of resolved.entities ?? []) if (entity.ref) nodes.add(entity.ref);
    for (const group of Object.values<any>(resolved.entity_groups ?? {})) {
        if (group?.ref) nodes.add(group.ref);
    }
    for (const facet of Object.values<any>(resolved.facets ?? {})) {
        if (facet?.ref) nodes.add(facet.ref);
    }
    const measured = refOf(resolved.shape?.measured_property);
    if (measured) nodes.add(measured);

    for (const slot of resolved.slots ?? []) {
        const binding = slot.binding ?? {};
        const node = binding.value?.ref ? refOf(binding.value.ref) : refOf(binding.set_ref);
        if (named.has(slotKey(slot)) && node) nodes.add(node);
    }

    return [...nodes].map((node) => `node:${node}`);
};

const v1Offered = (part: any, raw: any): Offered => {
    const spec = part.spec ?? {};
    const noData = part.no_data;
    const specId = (entry: any) => entry?.definition?.spec_id ?? entry?.spec_id;
    const sources = part.status === 'no_data' || part.status === 'definite' ? part : null;
    const code = noData?.reason ?? noData?.category ?? part.unsupported?.code;

    return {
        measure_menu: measureAlternatives(spec)
            .flatMap((a: any) => datasetKey('measure', specId(a)))
            .slice(0, 3),
        also_available: relatedMeasures(spec)
            .measures.flatMap((m: any) => datasetKey('related', specId(m)))
            .slice(0, 5),
        no_data_callout: [
            ...(code ? [`refusal:${code}`] : []),
            ...(noData?.nearest_real ?? [])
                .slice(0, 3)
                .flatMap((s: any) => datasetKey('nearest', specId(s))),
            ...datasetKey('alternate', specId(noData?.alternate_match)),
        ],
        why_panel: [
            ...new Set(
                [
                    ...v1Nodes(raw),
                    ...(part.assumptions ?? []).map((a: any) => `assumption:${a.kind}`),
                    ...(part.departures ?? []).map((d: any) => `departure:${d.code}`),
                    ...(sources
                        ? partSourceRows(sources).flatMap((row) =>
                              row.key ? [`source:${row.key}`] : [],
                          )
                        : []),
                ].toSorted(),
            ),
        ],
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

/** The differences apis recorded on `surface`, each approved by an entry. */
const recordedDifferences = (surface: Surface): Difference[] =>
    Object.entries(equality.differences).flatMap(([fixture, items]) =>
        items.flatMap((item) =>
            item.kind === 'surface' && item.name === surface
                ? [
                      {
                          fixture,
                          part: item.part,
                          onlyV1: Object.keys(item.v1_only),
                          onlyV2: Object.keys(item.v2_only),
                      },
                  ]
                : [],
        ),
    );

const sortedDifferences = (differences: Difference[]) =>
    differences
        .map((d) => ({ ...d, onlyV1: d.onlyV1.toSorted(), onlyV2: d.onlyV2.toSorted() }))
        .toSorted((a, b) => a.fixture.localeCompare(b.fixture) || a.part - b.part);

const found = new Map<Surface, Difference[]>(SURFACES.map((s) => [s, []]));
const tally = new Map<Surface, Tally>(
    SURFACES.map((s) => [s, { equal: 0, different: 0, not_evidenced: 0 }]),
);
const v1Total = new Map<Surface, number>(SURFACES.map((s) => [s, 0]));
const modules = new Map<string, Record<string, unknown>>();
let compared = 0;

for (const row of manifest.rows) {
    if (row.status !== 'valid' || !row.v2 || row.recorded === false) continue;

    if (!modules.has(row.source)) {
        modules.set(row.source, {
            ...(await import(pathToFileURL(path.join(REPO_ROOT, row.source)).href)),
        });
    }

    const raw = atPointer(modules.get(row.source), row.pointer) as any;
    const v1 = normalizeResponse(raw) as any;
    const v2 = answers[row.v2];

    assert.ok(v2, `${row.v2} is not in fixtureTypes.ts`);
    compared += 1;

    const v1Parts: any[] = v1.parts ?? [];
    const empty = Object.fromEntries(SURFACES.map((s) => [s, []])) as unknown as Offered;
    const count = Math.max(v1Parts.length, v2.parts.length);

    for (let index = 0; index < count; index += 1) {
        const v2Part = v2.parts[index];
        const theirs = v1Parts[index] ? v1Offered(v1Parts[index], raw.parts?.[index]) : empty;
        const ours = v2Part ? v2Offered(v2Part) : empty;

        for (const surface of SURFACES) {
            const a = theirs[surface];
            const b = ours[surface];
            const counts = tally.get(surface) as Tally;
            const ordered = surface !== 'why_panel';
            const same = ordered
                ? a.length === b.length && a.every((key, i) => key === b[i])
                : a.length === b.length && a.toSorted().every((key, i) => key === b.toSorted()[i]);

            v1Total.set(surface, (v1Total.get(surface) ?? 0) + a.length);

            if (a.length === 0 && b.length === 0) counts.not_evidenced += 1;
            else if (same) counts.equal += 1;
            else {
                counts.different += 1;
                found.get(surface)?.push({
                    fixture: row.v2,
                    part: index,
                    onlyV1: a.filter((key) => !b.includes(key)),
                    onlyV2: b.filter((key) => !a.includes(key)),
                });
            }
        }
    }
}

for (const surface of SURFACES) {
    test(`${surface} differs from the v1 view exactly as equality.json records`, (t) => {
        const differences = found.get(surface) ?? [];

        for (const d of differences) {
            t.diagnostic(
                `${d.fixture} part ${d.part}: only v1 [${d.onlyV1.join(', ')}] only v2 [${d.onlyV2.join(', ')}]`,
            );
        }

        t.diagnostic(`${v1Total.get(surface)} v1 keys across ${compared} fixtures`);
        t.diagnostic(`counts ${JSON.stringify(tally.get(surface))}`);
        assert.ok(compared > 0);
        assert.deepEqual(
            sortedDifferences(differences),
            sortedDifferences(recordedDifferences(surface)),
        );
    });
}

test("equality.json is the website's, and an entry approves every recorded difference", () => {
    assert.equal(equality.format, 2);
    assert.equal(equality.consumer, 'website');

    for (const [fixture, items] of Object.entries(equality.differences)) {
        for (const item of items) {
            const entries =
                item.kind === 'row'
                    ? [item.entry]
                    : [...Object.values(item.v1_only), ...Object.values(item.v2_only)];

            for (const entry of entries) {
                assert.ok(entry in equality.entries, `${fixture} ${item.name}: no entry ${entry}`);
            }
        }
    }
});

test('the surface counts equal the manifest counts for this consumer', () => {
    for (const surface of SURFACES) {
        const { equal, different, not_evidenced } = manifest.surfaces[surface] as Tally;

        assert.deepEqual(
            tally.get(surface),
            { equal, different, not_evidenced },
            `${surface} counts differ from the manifest`,
        );
    }
});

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
