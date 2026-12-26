/**
 * The description a v2 component's body states beside its payload, from each
 * place the site reads it to the More Info panel. `fixtures/descriptions-v2/`
 * holds descriptions dfo-apis composed for cards on real data. A name with
 * `plain` is of a card that draws a dataset, and any other of one that draws a
 * calculation. The `older-*` ones are of versions built before descriptions
 * were stored, `component-plain.json` is a whole component, and
 * `component-drawing.json` is the drawing of a saved line card.
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

import type { CardInfo } from '../../chat/widgets.ts';
import { describedCredit } from '../../chat/widgets.ts';
import { readComponentChart, readSharedComponent } from '../../components/shareChart.ts';
import { CACHE, COMPONENT_BASE, componentJson } from '../../test/contractBodies.ts';
import { contractExempt } from '../../test/contractReplies.ts';
import { lineDrawing } from '../../test/lineDrawing.ts';
import { readDescription } from '../description.ts';
import { describedPanel, type DescribedView } from '../descriptionBlocks.ts';
import { panelViewOf } from '../infoPanel.ts';
import { faceCaveatsOf, liveCardValuesOf, widgetFromLiveCard } from '../liveCards.ts';
import { readComponent } from '../studioClient.ts';
import { reviseWidget, widgetFromComponent } from '../widgets.ts';
import type { ComponentCreated } from '../wire.ts';

type Json = Record<string, unknown>;

const FIXTURES = new URL('./fixtures/descriptions-v2/', import.meta.url);
const NAMES = readdirSync(FIXTURES)
    .map((file) => file.replace(/\.json$/, ''))
    .filter((name) => !name.startsWith('component-'));
const example = (name: string): Json =>
    JSON.parse(readFileSync(new URL(`${name}.json`, FIXTURES), 'utf8'));

const ID = 'comp_00000000000000000000000001';
const VERSION = 'cv_00000000000000000000000000000001';
const DAY = '2026-12-25';
const INTERNAL = /observationAbout|"(?:dcid|country|spec_|cv_)/;

const panelOf = (description: Json): DescribedView => {
    const read = readDescription(description);

    assert.ok('description' in read, JSON.stringify(read));

    return describedPanel(read.description, { retrievedOn: DAY });
};

// Every sentence and label of a panel, without its keys and page addresses.
const wordsOf = (view: DescribedView): string =>
    JSON.stringify(view, (key, value) => (key === 'key' || key === 'page' ? undefined : value));

const drawing = () => lineDrawing(ID, { revision: 1, version: VERSION });

const bodyWith = (description: unknown, rows: Json[] = []): Response =>
    componentJson(
        {
            ...COMPONENT_BASE,
            id: ID,
            kind: 'line',
            revision: 1,
            drawn_on: { version: VERSION, since: '2026-12-17T01:00:00Z' },
            payload: { rows, chart: drawing() },
            ...(description === undefined ? {} : { description }),
        },
        { headers: { 'cache-control': CACHE.noStore } },
    );

const frameWith = (description: unknown): ComponentCreated => {
    const { resolved_payload, fact_summary } = drawing();

    return {
        event: 'component.created',
        seq: 1,
        component_id: ID,
        revision: 1,
        type: 'line_chart',
        catalog_version: 'v1',
        min_catalog_version: 'v1',
        payload: resolved_payload,
        fact_summary: {
            ...fact_summary,
            attribution: { label: 'World Bank', source_count: 1, indicator_count: 1 },
        } as unknown as ComponentCreated['fact_summary'],
        provenance: { inputs: [] } as unknown as ComponentCreated['provenance'],
        description,
    };
};

const infoOn = (widget: ReturnType<typeof widgetFromComponent>): CardInfo => {
    assert.ok(widget && widget.kind !== 'text' && widget.info);

    return widget.info;
};

const infoFrom = async (reply: Response): Promise<CardInfo> => {
    const read = await readComponentChart(
        { base: 'https://apis.example.org', fetch: async () => reply },
        {
            id: ID,
            revision: 1,
            kind: 'line',
            selection: { intent: {} },
            drawnVersion: VERSION,
            since: null,
            warnings: [],
        },
    );

    assert.ok(read && read !== 'withdrawn' && read.info);

    return read.info;
};

const pageInfo = (description: unknown, rows?: Json[]): Promise<CardInfo> =>
    infoFrom(bodyWith(description, rows));

test('each description opens a full panel, with no gap shown as a name, a zero or a notice', () => {
    assert.equal(NAMES.length, 12);

    for (const name of NAMES) {
        const description = example(name);
        const view = panelOf(description);

        assert.equal(view.title, description['title'], name);
        assert.equal(view.made?.steps.length, (description['steps'] as Json[]).length, name);
        assert.ok(view.sources.length > 0 && view.sources.every(({ page }) => page), name);
        assert.ok(view.cite.full.includes('[dataset]'), name);
        assert.ok(
            view.rows.every(({ value }) => value && value !== '0'),
            name,
        );
        assert.doesNotMatch(wordsOf(view), INTERNAL, name);
    }
});

test('a calculation is named as one, with what it read, on the panel and on the face', () => {
    for (const name of NAMES) {
        const computed = !name.endsWith('plain') && !name.startsWith('plain');
        const description = example(name);
        const view = panelOf(description);

        assert.equal(view.from !== null, computed, name);
        assert.equal(view.inputs.length > 0, computed, name);
        assert.equal(describedCredit(description)?.computed, computed, name);
    }
});

test('an input without a name leaves a calculation computed, and its id unsaid', () => {
    const description = example('sum');
    const cite = description['cite'] as Json;
    const [input] = cite['inputs'] as Json[];
    const viewOf = (inputs: Json[], gaps: string[]) =>
        panelOf({ ...description, cite: { ...cite, inputs }, gaps });

    for (const view of [
        viewOf([{ ...input, label: undefined }], []),
        viewOf([{ ...input, label: VERSION }], ['cite.inputs.0.label']),
    ]) {
        assert.ok(view.from);
        assert.deepEqual(view.inputs, []);
    }
});

test('a name in the gaps is left out, and the unit it hides is said to be unknown', () => {
    const description = example('plain');
    const about = description['about'] as Json;
    const [dimension] = (about['drawn'] as Json)['dimensions'] as Json[];
    const property = { ref: 'observationAbout', label: 'observationAbout' };
    const view = panelOf({
        ...description,
        about: {
            ...about,
            unit: { ref: 'dcid:Unit', label: 'dcid:Unit' },
            drawn: {
                series: 1,
                dimensions: [
                    dimension,
                    { ...dimension, property },
                    { property, count: 7 },
                    { property: { ref: 'sector', label: 'sector' }, count: null, of: null },
                    { property: { ref: 'channel', label: 'channel' }, count: 3 },
                ],
            },
        },
        gaps: [
            'about.unit.label',
            'about.drawn.dimensions.1.property.label',
            'about.drawn.dimensions.2.property.label',
            'about.drawn.dimensions.3.count',
        ],
    });

    assert.doesNotMatch(wordsOf(view), /observationAbout|dcid:/);
    assert.deepEqual(
        view.rows.map(({ label }) => label),
        ['Channels'],
    );
    assert.deepEqual(
        view.terms.map(({ label }) => label),
        ['Providers', 'Shows', 'Within'],
    );
    assert.equal(view.keepInMind.length, panelOf(description).keepInMind.length + 1);
});

test('steps nobody counted are listed, and steps that are unknown are said to be', () => {
    const notes = NAMES.filter((name) => panelOf(example(name)).made?.notes.length);

    assert.deepEqual(notes, ['older-growth-open']);
    assert.equal(panelOf(example('older-sum')).made?.steps.length, 3);
});

test('a page card, a Studio frame, its revision and a Studio read open the same panel', async (t) => {
    const description = example('share');
    const created = frameWith(description);
    const bare = { ...created, description: undefined };
    const plain = widgetFromComponent(bare)!;

    t.mock.method(globalThis, 'fetch', async () => bodyWith(description));

    const read = await readComponent(ID, 1);
    const infos = [
        await pageInfo(description),
        infoOn(widgetFromComponent(created)),
        infoOn(reviseWidget(plain, { ...created, event: 'component.revised', changed: [] })),
        infoOn(widgetFromComponent({ ...bare, payload: read!.payload })),
    ];
    const expected = panelOf(description);

    for (const info of infos) {
        const view = panelViewOf(info, { retrievedOn: DAY });

        assert.ok(view.kind === 'described');
        assert.equal(view.title, expected.title);
        assert.equal(view.from, expected.from);
        assert.deepEqual(view.made, expected.made);
        assert.deepEqual(view.cite, expected.cite);
    }
});

test('a card whose data declares no unit names the one its rows name, unless they name several', async (t) => {
    const description = example('plain');
    const about = { ...(description['about'] as Json), unit: null };
    const [row] = (example('component-plain')['payload'] as { rows: Json[] }).rows;
    const rows = [{ ...row, unit: null, unit_label: 'Births per 1,000 people' }];

    for (const [gaps, units, sentences] of [
        [[], ['Births per 1,000 people'], 0],
        [['about.unit'], [], 1],
    ] as const) {
        const stated = { ...description, about, gaps };

        t.mock.method(globalThis, 'fetch', async () => bodyWith(stated, rows));

        const read = await readComponent(ID, 1);
        const bare = { ...frameWith(undefined), payload: read!.payload };

        for (const info of [await pageInfo(stated, rows), infoOn(widgetFromComponent(bare))]) {
            const view = panelViewOf(info, { retrievedOn: DAY });

            assert.ok(view.kind === 'described');
            assert.deepEqual(
                view.rows.filter(({ label }) => label === 'Unit').map(({ value }) => value),
                units,
            );
            assert.equal(
                view.keepInMind.filter((said) => said === 'The unit is not known.').length,
                sentences,
            );
        }
    }
});

test('a card without a description, or with one that does not read, keeps the panel of facts', async () => {
    const malformed = bodyWith({ ...example('plain'), steps: undefined });

    contractExempt(malformed, 'the description lacks the steps the contract requires');

    const infos = [
        await pageInfo(undefined),
        await infoFrom(malformed),
        infoOn(widgetFromComponent(frameWith(undefined))),
        infoOn(widgetFromComponent(frameWith(null))),
    ];

    for (const info of infos) {
        const view = panelViewOf(info, { retrievedOn: DAY });

        assert.ok(view.kind === 'legacy');
        assert.ok(view.blocks.every(({ rows }) => rows.length > 0));
        assert.ok(view.sources.length > 0);
    }
});

test('a warning the description repeats is said once, in the panel and on the face', async () => {
    const component = example('component-plain');
    const description = component['description'] as Json;
    const [warning] = component['warnings'] as { code: string; detail: string }[];
    const codes = [
        warning!.code,
        'deflator_projected',
        'currency_unmapped_omitted',
        'withheld_by_registry',
        'a_code_added_later',
    ];

    for (const code of codes) {
        const reply = bodyWith({
            ...description,
            caveats: [{ kind: code, text: warning!.detail, severity: 'warn' }],
        });

        if (code === 'a_code_added_later') {
            contractExempt(reply, 'the contract does not list the kind');
        }

        const info = {
            ...(await infoFrom(reply)),
            warnings: [{ ...warning, code }],
        } as CardInfo;
        const view = panelViewOf(info, { retrievedOn: DAY });

        assert.ok(view.kind === 'described');
        assert.deepEqual(view.keepInMind, [warning!.detail], code);
        assert.deepEqual(faceCaveatsOf(info), [warning!.detail], code);
    }
});

test('a whole component read and its drawing join into one card with its panel and its warning', async () => {
    const body = example('component-plain');
    const id = body['id'] as string;
    const { version } = body['drawn_on'] as { version: string };
    const chart = lineDrawing(id, { revision: 1, version });
    const { component } = chart.resolved_payload as unknown as { component: Json };
    const drawn = {
        ...body,
        payload: {
            ...(body['payload'] as Json),
            chart: {
                ...chart,
                resolved_payload: {
                    ...chart.resolved_payload,
                    component: { ...component, type: 'bar_chart' },
                },
            },
        },
    };
    const backend = (reply: Json) => ({
        base: 'https://apis.example.org',
        fetch: async () => componentJson(reply, { headers: { 'cache-control': CACHE.noStore } }),
    });
    const card = await readSharedComponent(backend(body), backend(drawn), id);

    assert.ok(card && card !== 'withdrawn' && card.chart?.info);

    const view = panelViewOf(card.chart.info, { retrievedOn: DAY });

    assert.ok(view.kind === 'described');
    assert.equal(view.title, (body['description'] as Json)['title']);
    assert.deepEqual(faceCaveatsOf(card.chart.info), view.keepInMind);
    assert.equal(view.keepInMind.length, 1);
});

test('a v2 revision without a description drops the one its card holds, and an /api card keeps its own', () => {
    const { id, payload, warnings } = example('component-drawing') as {
        id: string;
        payload: { chart: ReturnType<typeof lineDrawing> };
        warnings: Json[];
    };
    const { resolved_payload: drawn, fact_summary } = payload.chart;
    const { inputs, execution_ref } = drawn.provenance;
    const lineage = { ...drawn, provenance: { inputs, execution_ref } };
    const infosOf = (cardId: string, revised: Json) => {
        const facts = {
            ...fact_summary,
            attribution: { label: 'World Bank', source_count: 1, indicator_count: 1 },
        } as unknown as ComponentCreated['fact_summary'];
        const created = {
            ...frameWith(example('sum')),
            component_id: cardId,
            payload: drawn,
            fact_summary: { ...facts, window: { start: '2001', end: '2002' } },
        };
        const held = widgetFromComponent(created)!;
        const card = {
            component_id: cardId,
            revision: 2,
            payload: revised,
            fact_summary: fact_summary as never,
            warnings: warnings as never,
        };

        assert.ok(infoOn(held).description);

        return [
            infoOn(
                reviseWidget(held, {
                    event: 'component.revised',
                    seq: 2,
                    changed: ['frame_ref'],
                    component_id: cardId,
                    revision: 2,
                    payload: revised,
                    fact_summary: facts,
                    warnings: card.warnings,
                }),
            ),
            infoOn(widgetFromLiveCard(held, card)),
            liveCardValuesOf(held, card)!.info!,
        ];
    };

    for (const revised of [drawn, lineage]) {
        for (const info of infosOf(id, revised)) {
            assert.equal(info.description, undefined);
            assert.equal(panelViewOf(info, { retrievedOn: DAY }).kind, 'legacy');
            assert.deepEqual(info.years, { start: '2015', end: '2025' });
            assert.equal(info.unit, null);
            assert.deepEqual(info.warnings, warnings);
        }
    }

    for (const info of infosOf('cmp_000000000000000000000001', lineage)) {
        assert.ok(info.description);
    }
});

test('a caution that both the payload and the description state stays on the face', () => {
    const text = 'No source DFO admits has this series.';
    const caution = { code: 'withheld_by_registry', severity: 'warn', detail: text };
    const frame = frameWith({
        ...example('plain-gdp'),
        caveats: [{ kind: caution.code, text }],
    });
    const provenance = frame.payload['provenance'] as Json;
    const info = infoOn(
        widgetFromComponent({
            ...frame,
            payload: {
                ...frame.payload,
                provenance: { ...provenance, warnings: [{ ...caution, kind: 'coverage_gap' }] },
            },
            warnings: [caution],
        }),
    );

    assert.deepEqual(faceCaveatsOf(info), [text]);
});
