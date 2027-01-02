/**
 * A card's stored description through the More Info panel's view: the
 * reader, the block adapters, and the choice between a described and a
 * legacy panel. `fixtures/descriptions/` holds every accepting description
 * vector of dfo-spec-kit's `dfo_descriptions/vectors` and the kit's
 * described `line_chart` envelope
 * (`dfo_spec_kit_components/catalogue/fixtures/line_chart/payload_description.json`),
 * copied verbatim from dfo-spec-kit 894c2ff; a sync may overwrite them. Two
 * computed vectors are this site's own and no sync touches them:
 * `description-computed-quotient-credited.json`, the kit's quotient vector
 * with its inputs' sources credited ahead of the inputs, as dfo-apis serves
 * a computed description (the kit's `description-computed-quotient.json`
 * holds the inputs alone, the shape of an older save), and
 * `description-computed-share.json`, a share of a total whose two sides name
 * the same input.
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

import { type CardInfo, type ChartWidget, sourceLine, type Widget } from '../../chat/widgets.ts';
import { readDescription, type Description } from '../description.ts';
import {
    citeForms,
    describedPanel as describedPanelOn,
    type DescribedView,
    type LegacyView,
    type PanelOptions,
    type PanelView,
    documentedSource,
    snapshotAsOfOf,
    utcDay,
} from '../descriptionBlocks.ts';
import {
    cardDescription,
    citeLinkKey,
    type CiteLink,
    citeLinkOf,
    citeLinkOnce,
    logRefusedDescriptions,
    panelViewOf as panelViewOn,
} from '../infoPanel.ts';
import { faceCaveatsOf, faceTextOf, widgetFromLiveCard } from '../liveCards.ts';
import { describedBy, payloadDescription } from '../payload.ts';
import { reviseWidget, widgetFromComponent } from '../widgets.ts';
import type { ComponentCreated, ComponentRevised, FactSummary } from '../wire.ts';

const FIXTURES = new URL('./fixtures/descriptions/', import.meta.url);

const readFixture = (name: string): Record<string, unknown> =>
    JSON.parse(readFileSync(new URL(name, FIXTURES), 'utf8'));

// The day the reader opens the card, which a citation naming an address gives.
const TODAY = '2026-10-12';

const describedPanel = (description: Description, options: Partial<PanelOptions> = {}) =>
    describedPanelOn(description, { retrievedOn: TODAY, ...options });
const panelViewOf = (info: CardInfo) => panelViewOn(info, { retrievedOn: TODAY });

const VECTORS = readdirSync(FIXTURES).filter((name) => name.startsWith('description-'));

// The card vectors' one caveat, as the composer words it.
const CAVEAT_TEXT = 'Values of infectious disease control in 2024 are provisional.';
// The card vectors' line for their 2 of 3 series that reach the latest period.
const REACH_TEXT = '2 of 3 series reach 2024.';

// Fixed values of a CRS card, as the graph describes them: a provider, which
// has no definition, and a type of flow, which has one.
const PROVIDER_FIXED = {
    property: { ref: 'financingProvider', label: 'provider' },
    value: { ref: 'country/DEU', label: 'Germany' },
};
const FLOW_FIXED = {
    property: { ref: 'crsTypeOfFlow', label: 'flow' },
    value: {
        ref: 'CRSTypeOfFlow10',
        label: 'official development assistance',
        definition:
            'Concessional financing from official providers with development as its primary objective, reported to the OECD DAC under the CRS framework.',
    },
};

const vectorInput = (name: string): Record<string, unknown> =>
    readFixture(name)['input'] as Record<string, unknown>;

const ENVELOPE = readFixture('envelope-line-chart-described.json');

// A description read from an untyped value, or undefined when it is refused.
const asDescription = (value: unknown): Description | undefined => {
    const read = readDescription(value);

    return 'description' in read ? read.description : undefined;
};

const described = (input: Record<string, unknown>): Description => {
    const description = asDescription(input);

    assert.ok(description, 'the description reads');

    return description;
};

// A legacy view, or a failed test.
const legacy = (view: PanelView): LegacyView => {
    assert.equal(view.kind, 'legacy');

    return view as LegacyView;
};

const rowsOf = (view: PanelView, key: string): Record<string, string> =>
    Object.fromEntries(
        (legacy(view).blocks.find((block) => block.key === key)?.rows ?? []).map((row) => [
            row.label,
            row.value,
        ]),
    );

// Every text a described view shows a reader.
const shownTexts = (view: DescribedView): string[] =>
    [
        view.title,
        view.live,
        view.calculation?.numerator,
        view.calculation?.denominator,
        view.measure?.label,
        view.measure?.definition,
        ...view.rows.flatMap((row) => [row.label, row.value]),
        ...view.terms.flatMap((list) => [
            list.label,
            ...list.terms.flatMap((term) => [term.name, term.definition]),
        ]),
        ...view.keepInMind,
        view.from,
        ...view.sources.flatMap((source) => [source.name, source.meta]),
        ...view.inputs,
        view.cite.short,
        view.cite.full,
        view.cite.offer?.note,
        ...(view.made?.steps.flatMap((step) => [step.verb, step.object, step.detail]) ?? []),
        ...(view.made?.notes ?? []),
        ...(view.made?.pages.map((page) => page.name) ?? []),
    ].filter((text) => typeof text === 'string');

const facts: FactSummary = {
    component_id: 'cmp_Ab3dE5gH7k',
    revision: 2,
    series: [{ id: 'nga_health_policy', label: 'Health policy', point_count: 15 }],
    attribution: { label: 'OECD CRS · 3 indicator(s)', source_count: 1, indicator_count: 3 },
    window: { start: '2010', end: '2024' },
};

const createdFrame = (payload: Record<string, unknown>): ComponentCreated => ({
    event: 'component.created',
    seq: 1,
    component_id: 'cmp_Ab3dE5gH7k',
    revision: 2,
    type: 'line_chart',
    catalog_version: '2026.10.0',
    min_catalog_version: '2026.10.0',
    payload,
    fact_summary: facts,
    provenance: {
        inputs: [
            {
                spec_id: 'spec_91d7345eec81a029629938b3d0ffd775',
                content_version: 'cv_b785befb9f87471de96eb31cd7c56f5c',
            },
        ],
        sources: [],
        freshness: { data_through: '', last_refreshed: '', partial_period: false },
        warnings: [],
        generated_at: '2026-09-28T09:14:00Z',
        citation: '',
    },
});

// Runs `body` with a `fetch` that fails the test when anything calls it.
const withoutFetch = (body: () => void): void => {
    const original = globalThis.fetch;
    let calls = 0;

    globalThis.fetch = (() => {
        calls += 1;

        throw new Error('the described panel made a request');
    }) as typeof fetch;

    try {
        body();
    } finally {
        globalThis.fetch = original;
    }

    assert.equal(calls, 0);
};

// What `body` logs as refused, by component, revision and reason.
const refusalsIn = (body: () => void): unknown[] => {
    const logged: unknown[] = [];
    const original = console.warn;

    console.warn = (...args: unknown[]) => {
        logged.push(args[1]);
    };

    try {
        body();
    } finally {
        console.warn = original;
    }

    return logged;
};

// The envelope's description without its `cite`, which the reader refuses.
const withoutCite = (): Record<string, unknown> => {
    const description = { ...(ENVELOPE['description'] as Record<string, unknown>) };

    delete description['cite'];

    return description;
};

const revisedFrame = (revision: number, payload: Record<string, unknown>): ComponentRevised => ({
    event: 'component.revised',
    seq: revision,
    component_id: 'cmp_Ab3dE5gH7k',
    revision,
    changed: ['payload'],
    fact_summary: { ...facts, revision },
    payload: { ...payload, revision },
});

// A live share's held card, which keeps nothing it showed.
const heldChart = (): ChartWidget => ({
    kind: 'chart',
    id: 'cmp_Ab3dE5gH7k',
    chartType: 'line',
    title: '',
    categories: [],
    series: [],
});

const liveCard = (revision: number, payload: Record<string, unknown>) => ({
    component_id: 'cmp_Ab3dE5gH7k',
    revision,
    payload: { ...payload, revision },
    fact_summary: {
        series: [],
        series_cut: 0,
        window: { start: '2010', end: '2024' },
        unit: null,
    },
});

test('every accepting kit description vector reads and builds a panel view', () => {
    assert.ok(VECTORS.length >= 8, `found ${VECTORS.length} vectors`);

    for (const name of VECTORS) {
        const input = vectorInput(name);
        const description = described(input);
        const view = describedPanel(description, { canShare: true });
        const shown = shownTexts(view);

        assert.equal(view.title, input['title'], name);
        assert.equal(description.sources.length, (input['sources'] as unknown[]).length, name);
        assert.equal(
            description.caveats.length,
            (input['caveats'] as unknown[]).length,
            `${name}: the reader keeps every caveat`,
        );
        assert.ok(
            description.caveats.every((caveat) => view.keepInMind.includes(caveat.text)),
            `${name}: Keep in mind shows every caveat`,
        );
        assert.ok(
            view.sources.every((source) => source.lookup === null),
            `${name}: no source is looked up`,
        );
        // No identifier, and nothing shown reads 0, None or Unknown.
        assert.doesNotMatch(shown.join('\n'), /\b(spec|cv|ops|ocv|cmp|voc)_[0-9a-zA-Z]/, name);
        assert.deepEqual(
            shown.filter((text) => ['0', 'None', 'Unknown'].includes(text)),
            [],
            name,
        );
        // A saved card's description reads back as it was stored.
        assert.deepEqual(
            cardDescription({ description: JSON.parse(JSON.stringify(description)) }),
            description,
            name,
        );
    }
});

test('the card vector shows what it draws, what it is within, its source, citation and steps', () => {
    const view = describedPanel(described(vectorInput('description-card-revision.json')));
    const termsOf = ({ terms }: DescribedView) =>
        terms.map(({ label, terms: listed }) => [
            label,
            listed.map(({ name, definition }) => [name, definition]),
        ]);
    const definitionOf = (label: string): string => {
        const value = (
            (vectorInput('description-card-revision.json')['about'] as Description['about']).drawn
                ?.dimensions?.[0]?.values ?? []
        ).find((entry) => entry.label === label);

        assert.ok(value?.definition);

        return value.definition;
    };

    assert.deepEqual(
        { ...view, sources: undefined, terms: undefined },
        {
            kind: 'described',
            title: 'Gross disbursements to Nigeria for health, 2010 to 2024',
            live: null,
            calculation: null,
            // The measure has no definition, so it has no line.
            measure: null,
            // Its variables carry no publisher code, so none is named.
            codes: null,
            rows: [
                { label: 'Years', value: '2010–2024' },
                { label: 'Unit', value: 'US dollars, current prices' },
            ],
            recency: [
                { label: 'Data through', value: '2024' },
                { label: 'Last refreshed', value: '28 September 2026' },
            ],
            keepInMind: [CAVEAT_TEXT, REACH_TEXT],
            from: null,
            inputs: [],
            cite: {
                short: 'OECD Creditor Reporting System (CRS) (2026), via the Development Finance Observatory',
                full: 'OECD Creditor Reporting System (CRS) (2026), via the Development Finance Observatory. "Gross disbursements to Nigeria for health" [dataset]. Retrieved 28 September 2026.',
                // Only the card's owner is offered a link.
                offer: null,
            },
            made: {
                steps: [
                    {
                        key: 's1',
                        verb: 'Show',
                        object: '2010–2024',
                        detail: 'Drew 3 series of gross disbursements to Nigeria for health, 2010 to 2024.',
                        givesCard: true,
                    },
                ],
                // The source does not count estimates, which changes nothing a reader does.
                notes: [],
                pages: [
                    {
                        key: 'provenance/OECDCreditorReportingSystem#0',
                        name: 'How OECD Creditor Reporting System (CRS) data is processed',
                        page: 'provenance/OECDCreditorReportingSystem',
                    },
                ],
            },
            sources: undefined,
            terms: undefined,
        },
    );
    // The vector fixes only the recipient, which has no definition, so there is no "Within".
    assert.deepEqual(termsOf(view), [
        [
            'Shows',
            [
                ['basic health care', definitionOf('basic health care')],
                [
                    'health policy and administrative management',
                    definitionOf('health policy and administrative management'),
                ],
                ['infectious disease control', definitionOf('infectious disease control')],
            ],
        ],
    ]);
    assert.ok(view.terms.every((list) => list.terms.every((term) => term.codes === null)));
    // "Within" names only the fixed values a definition explains, so not the recipient or provider.
    const about = vectorInput('description-card-revision.json')['about'] as Description['about'];
    const within = describedPanel(
        described({
            ...vectorInput('description-card-revision.json'),
            about: { ...about, fixed: [...(about.fixed ?? []), PROVIDER_FIXED, FLOW_FIXED] },
        }),
    );

    assert.deepEqual(termsOf(within).at(-1), [
        'Within',
        [[FLOW_FIXED.value.label, FLOW_FIXED.value.definition]],
    ]);
    assert.deepEqual(view.sources, [
        {
            key: 'provenance/OECDCreditorReportingSystem#0',
            name: 'OECD Creditor Reporting System (CRS)',
            url: null,
            page: 'provenance/OECDCreditorReportingSystem',
            meta: 'OECD Terms and Conditions',
            lookup: null,
        },
    ]);

    // A source that two series cite is listed once.
    const input = vectorInput('description-card-revision.json');
    const sources = input['sources'] as object[];

    assert.deepEqual(
        describedPanel(described({ ...input, sources: [...sources, ...sources] })).sources,
        view.sources,
    );
});

// The kit's card vector whose drawn values each carry their World Bank code.
const CODES_VECTOR = 'description-card-source-codes.json';
const IDS = 'provenance/WorldBankInternationalDebtStatistics';

test('each value the card shows names its own exact code, and the full list is not repeated', () => {
    const view = describedPanel(described(vectorInput(CODES_VECTOR)));

    assert.deepEqual(
        view.terms.map(({ label, terms }) => [
            label,
            terms.map(({ name, codes }) => [name, codes]),
        ]),
        [
            [
                'Shows',
                [
                    [
                        'bilateral',
                        {
                            exact: true,
                            publishers: [
                                { publisher: 'World Bank', codes: ['DT.DIS.BLAT.CB.CD'], more: 0 },
                            ],
                        },
                    ],
                    [
                        'multilateral',
                        {
                            exact: true,
                            publishers: [
                                { publisher: 'World Bank', codes: ['DT.DIS.MLAT.CB.CD'], more: 0 },
                            ],
                        },
                    ],
                ],
            ],
        ],
    );
    assert.equal(view.codes, null);
});

test('a card code that no shown value carries is still named once', () => {
    const input = vectorInput(CODES_VECTOR);
    const about = input['about'] as Record<string, unknown> & Description['about'];
    const dimension = about.drawn?.dimensions?.[0];

    assert.ok(dimension?.values);

    const multilateral = { ...dimension.values[1], source_codes: undefined };
    const view = describedPanel(
        described({
            ...input,
            about: {
                ...about,
                drawn: {
                    ...about.drawn,
                    dimensions: [{ ...dimension, values: [dimension.values[0], multilateral] }],
                },
            },
        }),
    );

    assert.deepEqual(view.codes, {
        exact: false,
        publishers: [{ publisher: 'World Bank', codes: ['DT.DIS.MLAT.CB.CD'], more: 0 }],
    });
});

test('a card of one series names its exact code once, with its publisher from the source credited', () => {
    const input = vectorInput(CODES_VECTOR);
    const about = input['about'] as Description['about'];
    const oneSeries = (sources: unknown[]) =>
        describedPanel(
            described({
                ...input,
                about: {
                    measure: {
                        label: 'debt service',
                        definition: 'Repayments of principal and interest.',
                    },
                    drawn: { series: 1, period: about.drawn?.period },
                    unit: about.unit,
                    source_codes: [{ provenance: IDS, code: 'DT.TDS.DEGG.CD', exact: true }],
                },
                sources,
            }),
        );
    const ids = (input['sources'] as Record<string, unknown>[])[0];

    assert.deepEqual(oneSeries(input['sources'] as unknown[]).codes, {
        exact: true,
        publishers: [{ publisher: 'World Bank', codes: ['DT.TDS.DEGG.CD'], more: 0 }],
    });
    // A source without its publisher names the code by the source's name.
    assert.deepEqual(oneSeries([{ ...ids, publisher: null }]).codes?.publishers, [
        { publisher: 'International Debt Statistics', codes: ['DT.TDS.DEGG.CD'], more: 0 },
    ]);
});

test("a computed card's codes read as what it is built from, by each input's publisher", () => {
    const input = vectorInput('description-computed-quotient-credited.json');
    const view = describedPanel(
        described({
            ...input,
            about: {
                ...(input['about'] as Record<string, unknown>),
                source_codes: [
                    { provenance: 'provenance/OECDCreditorReportingSystem', code: 'CRS.ODA.GROSS' },
                    { provenance: 'provenance/Unlisted', code: 'X1' },
                    {
                        provenance: 'provenance/WorldBankWorldDevelopmentIndicators',
                        code: 'NY.GNP.MKTP.CD',
                    },
                ],
            },
        }),
    );

    // A provenance no source credits is named as Get Data names it, never by its ref.
    assert.deepEqual(view.codes, {
        exact: false,
        publishers: [
            { publisher: 'OECD', codes: ['CRS.ODA.GROSS'], more: 0 },
            { publisher: 'Source', codes: ['X1'], more: 0 },
            { publisher: 'World Bank', codes: ['NY.GNP.MKTP.CD'], more: 0 },
        ],
    });
});

test('a malformed code list is left out, and the description still reads', () => {
    const input = vectorInput(CODES_VECTOR);
    const about = input['about'] as Record<string, unknown> & Description['about'];
    const dimension = about.drawn?.dimensions?.[0];

    assert.ok(dimension?.values);

    const description = described({
        ...input,
        about: {
            ...about,
            drawn: {
                ...about.drawn,
                dimensions: [
                    {
                        ...dimension,
                        values: [
                            { ...dimension.values[0], source_codes: [{ provenance: IDS }] },
                            { ...dimension.values[1], source_codes: 'DT.DIS.MLAT.CB.CD' },
                        ],
                    },
                ],
            },
            source_codes: [{ code: 'DT.DIS.BLAT.CB.CD' }],
        },
    });
    const view = describedPanel(description);

    assert.equal(description.about.source_codes, undefined);
    assert.deepEqual(
        view.terms[0]?.terms.map(({ name, codes }) => [name, codes]),
        [
            ['bilateral', null],
            ['multilateral', null],
        ],
    );
    assert.equal(view.codes, null);
});

test('a drawn dimension without its values reads its count, and several dimensions read by name', () => {
    const input = vectorInput('description-card-revision.json');
    const about = input['about'] as {
        fixed: Record<string, unknown>[];
        drawn: { dimensions: Record<string, unknown>[] };
    };
    const [sector] = about.drawn.dimensions;
    const provider = {
        property: { ref: 'financingProvider', label: 'provider' },
        count: 2,
        of: 63,
        values: [
            { ref: 'country/USA', label: 'United States', definition: 'A donor.' },
            { ref: 'GlobalFund', label: 'Global Fund' },
        ],
    };
    const country = { property: { ref: 'country', label: 'country' }, count: 60, of: 60 };
    const viewOf = (dimensions: unknown[]) =>
        describedPanel(
            described({
                ...input,
                about: {
                    ...about,
                    fixed: [...about.fixed, FLOW_FIXED],
                    drawn: { ...about.drawn, dimensions },
                },
            }),
        );
    const labels = (view: DescribedView) => [
        view.rows.map((row) => `${row.label}: ${row.value}`),
        view.terms.map(
            (list) => `${list.label}: ${list.terms.map((term) => term.name).join(', ')}`,
        ),
    ];

    // A card with no values listed.
    assert.deepEqual(
        labels(describedPanel(described(vectorInput('description-card-without-measure.json')))),
        [['Sectors: 3', 'Years: 2010–2024', 'Unit: US dollars, current prices'], []],
    );
    // More than 50 values leave the list out, and a count of 0 reads nothing.
    assert.deepEqual(labels(viewOf([{ ...sector }, country, { ...country, count: 0 }]))[0], [
        'Countries: 60',
        'Years: 2010–2024',
        'Unit: US dollars, current prices',
    ]);
    assert.deepEqual(labels(viewOf([sector, provider]))[1], [
        'Sectors: basic health care, health policy and administrative management, infectious disease control',
        'Providers: United States, Global Fund',
        `Within: ${FLOW_FIXED.value.label}`,
    ]);

    // A list that disagrees with its count shows only the count row, and no
    // value is listed.
    const values = sector['values'] as { ref: string }[];

    assert.equal(sector['count'], 3);
    for (const [why, listed] of [
        ['short', values.slice(0, 2)],
        ['empty', []],
        ['duplicate refs', [values[0], values[1], values[0]]],
    ] as const) {
        assert.deepEqual(
            labels(viewOf([{ ...sector, values: listed }])),
            [
                ['Sectors: 3', 'Years: 2010–2024', 'Unit: US dollars, current prices'],
                [`Within: ${FLOW_FIXED.value.label}`],
            ],
            why,
        );
    }
});

test('a source with no document has no page link', () => {
    const input = vectorInput('description-card-revision.json');
    const [source] = input['sources'] as Record<string, unknown>[];
    const undocumented = { ...source };

    delete undocumented['documentation'];
    const view = describedPanel(described({ ...input, sources: [undocumented] }));

    assert.equal(view.sources[0]?.page, null);
    assert.equal(view.made?.pages.length, 0);
});

test('a live rendering names its frame, defines its measure, and says it is live only as its slot does', () => {
    const description = described(vectorInput('description-card-live-rendering.json'));
    const view = describedPanel(description);

    assert.equal(description.rendering, 'live');
    assert.deepEqual(description.frame, {
        id: 'spec_91d7345eec81a029629938b3d0ffd775',
        content_version: 'cv_b785befb9f87471de96eb31cd7c56f5c',
    });
    // A page that does not know the slot's freshness says nothing of it.
    assert.equal(view.live, null);
    assert.deepEqual(view.measure, {
        label: 'Gross disbursements',
        definition:
            'Funds released to a recipient, or spent on goods and services for it, counted in full before any repayments are deducted.',
    });
});

test("the card's owner is offered a snapshot link until the citation names one", () => {
    const offerOf = (name: string, options: Partial<PanelOptions>) =>
        describedPanel(described(vectorInput(name)), options).cite.offer;
    const link = 'https://dfo.one.org/s/abc123';

    assert.deepEqual(
        [
            offerOf('description-card-revision.json', { canShare: true }),
            offerOf('description-card-live-rendering.json', { canShare: true }),
            offerOf('description-card-revision.json', { canShare: false }),
            offerOf('description-card-live-rendering.json', { canShare: false }),
            offerOf('description-card-revision.json', { canShare: true, snapshotUrl: link }),
        ],
        [{ note: null }, { note: 'A live link can show new numbers later.' }, null, null, null],
    );
});

test('a snapshot made for the citation is read from the share it came to', () => {
    const cards = [{ id: 'w1', title: 'Gross ODA' }];

    assert.deepEqual(
        [
            citeLinkOf({ id: 'abc123', cards }),
            citeLinkOf({ id: 'comp_1', shareCode: 'abc123', cards }),
            citeLinkOf({ id: 'abc123', servedAt: '2026-10-31T09:15:00Z', cards }),
            citeLinkOf({ refusal: { code: 'share_limit' }, cards }),
            citeLinkOf({ refusal: { code: 'failed' } }),
            citeLinkOf({ refusal: { code: 'payload_too_large' }, cards }),
            citeLinkOf({ refusal: { code: 'share_data_withdrawn' }, cards }),
            citeLinkOf({
                refusal: {
                    code: 'share_cards_refused',
                    cards: [{ cause: 'unavailable', title: 'Gross ODA' }],
                },
                cards,
            }),
        ],
        [
            { id: 'abc123' },
            { id: 'abc123' },
            { id: 'abc123', servedAt: '2026-10-31T09:15:00Z' },
            { refusal: 'limited' },
            { refusal: 'failed' },
            { refusal: 'failed' },
            { refusal: 'refused' },
            { refusal: 'refused' },
        ],
    );
});

test('a cite link in flight is reused for its key and made again once it settles', async () => {
    const inFlight = new Map<string, Promise<CiteLink>>();
    const made: string[] = [];
    const settle: Array<(link: CiteLink) => void> = [];
    const make = (key: string) => () => {
        made.push(key);

        return new Promise<CiteLink>((resolve) => settle.push(resolve));
    };

    // A second ask for the same card, as from More Info opened again, joins
    // the first; another card makes its own.
    const first = citeLinkOnce(inFlight, 'w1', make('w1'));
    const again = citeLinkOnce(inFlight, 'w1', make('w1'));
    const other = citeLinkOnce(inFlight, 'w2', make('w2'));

    assert.equal(again, first);
    assert.notEqual(other, first);
    assert.deepEqual(made, ['w1', 'w2']);

    settle[0]({ refusal: 'failed' });
    assert.deepEqual(await first, { refusal: 'failed' });

    // Settled, the card can be tried again; the other card's ask is untouched.
    void citeLinkOnce(inFlight, 'w1', make('w1'));
    assert.deepEqual(made, ['w1', 'w2', 'w1']);
    assert.deepEqual([...inFlight.keys()], ['w2', 'w1']);
});

test('a cite link is kept per card, revision and frame version', () => {
    const card: ChartWidget = {
        kind: 'chart',
        id: 'w1',
        chartType: 'line',
        title: 'Gross ODA',
        categories: [],
        series: [],
        ref: { component_id: 'cmp_1', revision: 2 },
        frame: { spec_id: 'ops_1', content_version: 'ocv_1' },
    };
    const keys = [
        card,
        { ...card },
        { ...card, ref: { component_id: 'cmp_1', revision: 3 } },
        { ...card, frame: { spec_id: 'ops_1', content_version: 'ocv_2' } },
        { ...card, id: 'w2' },
    ].map(citeLinkKey);

    // An equal card keeps its key; an edit, new data or another card does not.
    assert.equal(keys[1], keys[0]);
    assert.equal(new Set(keys).size, 4);
});

test('a citation retrieves an address today, and dates the data by the day it was read', () => {
    const input = vectorInput('description-card-revision.json');
    const read = described(input);
    const unread = described({ ...input, cite: { ...(input['cite'] as object), retrieved: 'x' } });
    const cited =
        'OECD Creditor Reporting System (CRS) (2026), via the Development Finance Observatory. "Gross disbursements to Nigeria for health" [dataset].';
    const link = 'https://dfo.one.org/s/abc123';
    const snapshot = { snapshotUrl: link, snapshotAsOf: '2026-10-05' };

    for (const [name, description, options, expected] of [
        [
            'a snapshot',
            read,
            snapshot,
            `${cited} Retrieved 12 October 2026 from ${link} (snapshot, data as of 28 Sep 2026).`,
        ],
        [
            'a snapshot of a card with no read date',
            unread,
            snapshot,
            `${cited} Retrieved 12 October 2026 from ${link} (snapshot of 5 Oct 2026).`,
        ],
        [
            'a snapshot with neither date',
            unread,
            { snapshotUrl: link },
            `${cited} Retrieved 12 October 2026 from ${link} (snapshot).`,
        ],
        [
            'a live address',
            read,
            { pageUrl: link },
            `${cited} Retrieved 12 October 2026 from ${link} (data as of 28 Sep 2026).`,
        ],
        [
            'a live address of a card with no read date',
            unread,
            { pageUrl: link },
            `${cited} Retrieved 12 October 2026 from ${link}.`,
        ],
        ['no address', read, {}, `${cited} Retrieved 28 September 2026.`],
        ['no address and no read date', unread, {}, cited],
    ] satisfies [string, Description, Partial<PanelOptions>, string][]) {
        const forms = citeForms(description, { retrievedOn: TODAY, ...options });

        assert.equal(forms.full, expected, name);
        assert.equal(
            forms.short,
            'snapshotUrl' in options || 'pageUrl' in options
                ? `${description.cite.text}. ${link}`
                : description.cite.text,
            name,
        );
    }
});

test('more info says how recent the data is only as far as the description does', () => {
    const input = vectorInput('description-card-revision.json');
    const { recency } = describedPanel(
        described({
            ...input,
            cite: { ...(input['cite'] as object), retrieved: undefined },
            freshness: { ...(input['freshness'] as object), latest_period: '2018/2022' },
        }),
    );

    assert.deepEqual(recency, [{ label: 'Data through', value: '2022' }]);
});

test("a citation's days are UTC days, the snapshot's from when its slot began to show the data", () => {
    // 5 January still in New York, the 6th in UTC.
    const late = '2026-01-05T23:30:00-05:00';

    assert.equal(utcDay(new Date(late)), '2026-01-06');
    assert.equal(snapshotAsOfOf({ servedAt: late }), '2026-01-06');
    assert.equal(snapshotAsOfOf({ servedAt: 'not a date' }), null);
    assert.equal(snapshotAsOfOf({}), null);
});

test('a lead reads through as a string, and any other value is left out', () => {
    const input = vectorInput('description-card-revision.json');

    assert.equal(
        described({ ...input, lead: 'Health spending, 2023.' }).lead,
        'Health spending, 2023.',
    );
    assert.equal(described({ ...input, lead: null }).lead, null);
    assert.equal('lead' in described({ ...input, lead: 7 }), false);
    assert.equal('lead' in described(input), false);
});

test('a rendering without its frame, or a frame without its rendering, is refused', () => {
    const live = vectorInput('description-card-live-rendering.json');
    const withoutFrame = { ...live };
    const withoutRendering = { ...live };

    delete withoutFrame['frame'];
    delete withoutRendering['rendering'];

    assert.deepEqual(readDescription(withoutFrame), { refused: 'rendering without frame' });
    assert.deepEqual(readDescription(withoutRendering), { refused: 'frame without rendering' });
    assert.deepEqual(readDescription({ ...live, frame: { id: 'spec_x' } }), {
        refused: 'rendering or frame unreadable',
    });
});

test('a computed card leads with its calculation, then its sources, steps and what it leaves out', () => {
    const view = describedPanel(
        described(vectorInput('description-computed-quotient-credited.json')),
    );
    const unknownInput = describedPanel(
        described(vectorInput('description-computed-input-without-id.json')),
    );
    const inputsOnly = describedPanel(described(vectorInput('description-computed-quotient.json')));
    const uncalculated = describedPanel(described(vectorInput('description-unknown-op-gap.json')));

    assert.deepEqual(view.rows, [
        { label: 'Years', value: '2010–2024' },
        { label: 'Unit', value: 'Ratio' },
    ]);
    assert.deepEqual(view.calculation, {
        numerator: 'Gross ODA disbursements',
        denominator: 'Gross national income',
    });
    assert.equal(view.measure, null);
    assert.deepEqual(view.terms, []);
    assert.equal(view.from, 'Computed by the Development Finance Observatory.');
    // It credits its inputs' sources, publisher first. The calculation names
    // its inputs, so no list repeats them.
    assert.deepEqual(
        view.sources.map(({ name, page, meta }) => [name, page, meta]),
        [
            [
                'OECD Creditor Reporting System (CRS)',
                'provenance/OECDCreditorReportingSystem',
                'OECD Terms and Conditions',
            ],
            [
                'World Bank World Development Indicators',
                'provenance/WorldBankWorldDevelopmentIndicators',
                'CC BY 4.0',
            ],
        ],
    );
    assert.deepEqual(view.inputs, []);
    // A computed description saved before it credited sources holds its
    // inputs alone, which credit no one.
    assert.deepEqual(
        [inputsOnly.sources, inputsOnly.inputs, inputsOnly.from],
        [[], [], 'Computed by the Development Finance Observatory.'],
    );
    // With no calculation to name them, its inputs are listed.
    assert.deepEqual(
        [uncalculated.calculation, uncalculated.sources, uncalculated.inputs],
        [null, [], ['Gross ODA disbursements', 'Gross national income']],
    );
    assert.deepEqual(
        view.made?.steps.map(({ key, verb, object, detail, givesCard }) => [
            key,
            verb,
            object,
            detail !== null,
            givesCard,
        ]),
        [
            ['s1', 'Get', 'Gross ODA disbursements', false, false],
            ['s2', 'Get', 'Gross national income', false, false],
            ['s3', 'Divide', 'Gross ODA disbursements ÷ Gross national income', true, true],
        ],
    );
    assert.deepEqual(view.made?.notes, []);
    // Its one caveat, then the series short of the latest period.
    assert.deepEqual(view.keepInMind.slice(1), ['32 of 38 series reach 2024.']);
    assert.match(view.cite.short, /processed by the Development Finance Observatory$/);
    // An input whose id is unknown stays by its label.
    assert.deepEqual(unknownInput.inputs, ['Gross ODA disbursements', 'Gross national income']);
    // A card drawn from a computed version is computed too, and one drawn from a
    // dataset version is not.
    const card = vectorInput('description-card-revision.json');
    const fromOf = (id: string) =>
        describedPanel(described({ ...card, cite: { ...(card['cite'] as object), id } })).from;

    assert.deepEqual(
        [fromOf('ops_3c9e1f7a2b8d4e6f'), fromOf('spec_91d7345eec81a029629938b3d0ffd775')],
        ['Computed by the Development Finance Observatory.', null],
    );
});

test('each division names its own sides, and a card made by two divisions states no single calculation', () => {
    // The quotient vector with a third input and a share of the quotient in
    // it: Get A, Get B, Get C, A ÷ B, then that quotient as a share of C.
    const input = vectorInput('description-computed-quotient-credited.json');
    const [getA, getB, quotient] = input['steps'] as Record<string, unknown>[];
    const getC = {
        id: 's3',
        op: 'retrieve',
        input: { id: 'spec_c', content_version: 'cv_c', label: 'Total ODA' },
        options: {},
        text: 'Retrieved total ODA.',
    };
    const share = {
        id: 's5',
        op: 'share',
        inputs: { numerator: 's4', denominator: 's3' },
        text: 'Took the ratio as a share of total ODA.',
    };
    const view = describedPanel(
        described({
            ...input,
            sources: [
                ...(input['sources'] as object[]),
                { ref: 'spec_c', label: 'Total ODA', content_version: 'cv_c' },
            ],
            steps: [getA, getB, getC, { ...quotient, id: 's4' }, share],
        }),
    );

    assert.equal(view.calculation, null);
    assert.deepEqual(
        view.made?.steps.map(({ key, verb, object }) => [key, verb, object]),
        [
            ['s1', 'Get', 'Gross ODA disbursements'],
            ['s2', 'Get', 'Gross national income'],
            ['s3', 'Get', 'Total ODA'],
            ['s4', 'Divide', 'Gross ODA disbursements ÷ Gross national income'],
            // One side is the quotient, which no input names.
            ['s5', null, 'Took the ratio as a share of total ODA.'],
        ],
    );
    // With no calculation to name them, all three inputs are listed beside
    // the sources they credit.
    assert.deepEqual(view.inputs, [
        'Gross ODA disbursements',
        'Gross national income',
        'Total ODA',
    ]);
    assert.deepEqual(
        view.sources.map(({ name }) => name),
        ['OECD Creditor Reporting System (CRS)', 'World Bank World Development Indicators'],
    );
});

test('an unknown unit has no row and a sentence in Keep in mind; a unit of none has neither', () => {
    const input = vectorInput('description-card-revision.json');
    const about = input['about'] as Record<string, unknown>;
    const view = (gaps: string[]) =>
        describedPanel(described({ ...input, about: { ...about, unit: null }, gaps }));

    assert.deepEqual(
        [view(['about.unit']), view([])].map(({ rows, keepInMind }) => [
            rows.map((row) => row.label),
            keepInMind,
        ]),
        [
            [['Years'], [CAVEAT_TEXT, REACH_TEXT, 'The unit is not known.']],
            [['Years'], [CAVEAT_TEXT, REACH_TEXT]],
        ],
    );
});

test('how a card was made says when its steps are unknown, and not that counts are', () => {
    const input = vectorInput('description-card-revision.json');
    const notesOf = (gaps: string[], steps: unknown = input['steps']) =>
        describedPanel(described({ ...input, steps, gaps })).made?.notes;
    const cases: [string[], unknown, string[]][] = [
        [['freshness.estimated_values', 'freshness.provisional_values'], input['steps'], []],
        [[], input['steps'], []],
        [['steps'], null, ['The steps behind these figures are not known.']],
        [['steps.source_pipeline'], [], ['The steps behind these figures are not known.']],
    ];

    assert.deepEqual(
        cases.map(([gaps, steps]) => notesOf(gaps, steps)),
        cases.map(([, , notes]) => notes),
    );
    assert.deepEqual(
        describedPanel(described(vectorInput('description-steps-null.json'))).made?.notes,
        ['The steps behind these figures are not known.'],
    );
});

test('keep in mind counts estimated and provisional values no caveat tells, and series short of the latest period', () => {
    const input = vectorInput('description-card-revision.json');
    // The vector's three series all reach 2024, so only the counts speak.
    const freshness = { ...(input['freshness'] as Record<string, unknown>), series_reaching_it: 3 };
    const estimatedCaveat = {
        kind: 'estimated',
        periods: ['2024'],
        text: 'Values in 2024 are estimates.',
    };
    const provisionalCaveat = {
        kind: 'provisional',
        periods: ['2024'],
        text: 'Values in 2024 are provisional.',
    };
    const cases: [Record<string, unknown>, unknown[], string[], string[]][] = [
        [{ estimated_values: 2 }, [], [], ['2 values are estimates.']],
        [{ estimated_values: 1 }, [], [], ['1 value is an estimate.']],
        [{ estimated_values: 0 }, [], [], []],
        [{ estimated_values: null }, [], [], []],
        [{ estimated_values: 2 }, [estimatedCaveat], [], ['Values in 2024 are estimates.']],
        [{ provisional_values: 4 }, [], [], ['4 values are provisional.']],
        [{ provisional_values: 1 }, [], [], ['1 value is provisional.']],
        [{ provisional_values: 0 }, [], [], []],
        [{ provisional_values: 4 }, [provisionalCaveat], [], ['Values in 2024 are provisional.']],
        // Series short of the latest period, as the vector serves them, 2 of its 3.
        [{ series_reaching_it: 2 }, [], [], ['2 of 3 series reach 2024.']],
        [{ series_reaching_it: 1 }, [], [], ['1 of 3 series reaches 2024.']],
        [{ series_reaching_it: null }, [], ['freshness.series_reaching_it'], []],
        [{ series_reaching_it: 2, latest_period: null }, [], ['freshness.latest_period'], []],
    ];

    assert.deepEqual(
        cases.map(
            ([change, caveats, gaps]) =>
                describedPanel(
                    described({
                        ...input,
                        freshness: { ...freshness, ...change },
                        caveats,
                        gaps,
                    }),
                ).keepInMind,
        ),
        cases.map(([, , , expected]) => expected),
    );
});

test("the reader keeps a step's input label and a quotient's sides", () => {
    const { steps } = described(vectorInput('description-computed-quotient.json'));

    assert.deepEqual(
        steps?.map((step) => [step.id, step.input?.label ?? null, step.inputs ?? null]),
        [
            ['s1', 'Gross ODA disbursements', null],
            ['s2', 'Gross national income', null],
            ['s3', null, { numerator: 's1', denominator: 's2' }],
        ],
    );
});

test('a share card shows what it divides by what, unless both sides name one input, when its rail reads the sentence', () => {
    const input = vectorInput('description-computed-share.json');
    const steps = input['steps'] as Record<string, unknown>[];
    const share = steps.find((step) => step['op'] === 'share');
    const total = 'Gross ODA disbursements to all sectors';
    // The vector's share, its denominator retrieved from another input.
    const twoInputs = describedPanel(
        described({
            ...input,
            steps: steps.map((step) =>
                step['id'] === 's2'
                    ? { ...step, input: { ...(step['input'] as object), label: total } }
                    : step,
            ),
        }),
    );
    const sameInput = describedPanel(described(input));
    const lastRow = (view: DescribedView) => {
        const row = view.made?.steps.at(-1);

        return [row?.key, row?.verb, row?.object, row?.detail];
    };

    assert.deepEqual(
        [sameInput.calculation, lastRow(sameInput)],
        [null, ['s3', null, share?.['text'], null]],
    );
    assert.deepEqual(
        [twoInputs.calculation, lastRow(twoInputs)],
        [
            { numerator: 'Gross ODA disbursements', denominator: total },
            ['s3', 'Share', `Gross ODA disbursements of ${total}`, share?.['text']],
        ],
    );
});

test('a step whose operation the panel cannot name reads its sentence, and no calculation shows', () => {
    const input = vectorInput('description-unknown-op-gap.json');
    const view = describedPanel(described(input));
    const unknown = (input['steps'] as { op: string; text: string }[]).find(
        (step) => step.op === 'quotient_v2',
    );

    assert.equal(view.calculation, null);
    assert.deepEqual(view.made?.steps.at(-1), {
        key: 's3',
        verb: null,
        object: unknown?.text,
        detail: null,
        givesCard: true,
    });
});

test("how a card was made holds the card's own steps and not the source pipeline's", () => {
    const pipeline = describedPanel(
        described(vectorInput('description-served-labels-over-steps-bound.json')),
    );
    const input = vectorInput('description-served-labels-over-steps-bound.json');
    const own = (input['steps'] as { id: string; op: string }[])
        .filter((step) => step.op !== 'source_step')
        .map((step) => step.id);

    assert.ok(own.length > 0);
    assert.deepEqual(
        pipeline.made?.steps.map((step) => step.key),
        own,
    );
    assert.deepEqual(
        describedPanel(described(vectorInput('description-source-pipeline-steps.json'))).made
            ?.steps,
        [],
    );
});

test('a unit reads in words, a composed one by its sides, and one unit over itself reads Ratio', () => {
    const quotient = vectorInput('description-computed-quotient.json');
    const about = quotient['about'] as Record<string, unknown>;
    const usd = { ref: 'USDollar', label: 'US dollars' };
    const unitOf = (unit: unknown): string | undefined =>
        describedPanel(described({ ...quotient, about: { ...about, unit } })).rows.find(
            (row) => row.label === 'Unit',
        )?.value;
    const year = { ref: 'Year', label: 'Year' };
    const cases: [unknown, string][] = [
        [year, 'Years'],
        [{ numerator: usd, denominator: year }, 'US dollars per Year'],
        [{ numerator: usd, denominator: usd }, 'Ratio'],
        [
            {
                numerator: { stat_var: 'Count_Person', label: 'population' },
                denominator: { stat_var: 'Count_Person', label: 'people' },
            },
            'Ratio',
        ],
        [
            { numerator: { ...usd, prices: 'constant', base_year: 2021 }, denominator: usd },
            'US dollars (constant 2021 prices) per US dollars',
        ],
        [
            {
                currency: 'NGN',
                label: 'Nigerian naira',
                prices: 'constant',
                base_year: 2024,
                deflation_basis: 'donor',
            },
            'Nigerian naira, constant 2024 prices, donor prices',
        ],
        [
            {
                currency: 'USD',
                label: 'Constant 2024 US dollars, donor prices',
                prices: 'constant',
                base_year: 2024,
                deflation_basis: 'donor',
            },
            'Constant 2024 US dollars, donor prices',
        ],
        [
            {
                numerator: {
                    currency: 'NGN',
                    label: 'Nigerian naira',
                    prices: 'constant',
                    base_year: 2024,
                    deflation_basis: 'donor',
                },
                denominator: {
                    currency: 'NGN',
                    label: 'Nigerian naira',
                    prices: 'constant',
                    base_year: 2024,
                    deflation_basis: 'recipient',
                },
            },
            'Nigerian naira (constant 2024 prices, donor prices) per Nigerian naira (constant 2024 prices, recipient prices)',
        ],
        [
            { numerator: usd, denominator: { stat_var: 'Count_Person', label: 'population' } },
            'US dollars per population',
        ],
    ];

    assert.deepEqual(
        cases.map(([unit]) => unitOf(unit)),
        cases.map(([, words]) => words),
    );
    assert.equal(
        describedPanel(described(vectorInput('description-unit-variable-side.json'))).rows.find(
            (row) => row.label === 'Unit',
        )?.value,
        'US dollars (current prices) per population',
    );
});

test('a caveat without its sentence refuses the description', () => {
    const input = vectorInput('description-card-revision.json');
    const caveats = (input['caveats'] as Record<string, unknown>[]).map((caveat) => {
        const untold = { ...caveat };

        delete untold['text'];

        return untold;
    });

    assert.deepEqual(readDescription({ ...input, caveats }), { refused: 'unreadable caveats' });
});

test('a caveat of a kind the reader does not list shows by its sentence', () => {
    const input = vectorInput('description-card-revision.json');
    const caveat = { kind: 'seasonally_adjusted', text: 'Values are seasonally adjusted.' };
    const description = described({
        ...input,
        caveats: [...(input['caveats'] as unknown[]), caveat],
    });

    assert.deepEqual(describedPanel(description).keepInMind, [
        CAVEAT_TEXT,
        'Values are seasonally adjusted.',
        REACH_TEXT,
    ]);
});

test('a malformed source refuses the description, so no gap path shifts', () => {
    const input = vectorInput('description-card-revision.json');
    const [source] = input['sources'] as Record<string, unknown>[];

    assert.deepEqual(
        readDescription({
            ...input,
            sources: [
                { ...source, label: 7 },
                { ...source, licence: null },
            ],
            gaps: ['sources.1.licence'],
        }),
        { refused: 'unreadable sources' },
    );
});

test('a malformed value list or fixed value is left out, and the description still reads', () => {
    const input = vectorInput('description-card-revision.json');
    const about = input['about'] as {
        fixed: Record<string, unknown>[];
        drawn: { dimensions: Record<string, unknown>[] };
    };
    const [dimension] = about.drawn.dimensions;
    const [recipient] = about.fixed;
    const flowTerm = [FLOW_FIXED.value.label, FLOW_FIXED.value.definition];
    const termsOf = (aboutChange: Record<string, unknown>) =>
        describedPanel(described({ ...input, about: { ...about, ...aboutChange } })).terms.map(
            ({ label, terms }) => [label, terms.map((term) => [term.name, term.definition])],
        );

    // A value without its label drops the list, and the dimension stays drawn.
    assert.deepEqual(
        termsOf({
            drawn: {
                ...about.drawn,
                dimensions: [{ ...dimension, values: [{ ref: 'CRSPurposeCode12220' }] }],
            },
            fixed: [],
        }),
        [],
    );
    // A malformed fixed value drops the fixed list.
    assert.deepEqual(
        termsOf({
            drawn: { ...about.drawn, dimensions: [{ ...dimension, values: undefined }] },
            fixed: [
                recipient,
                FLOW_FIXED,
                { ...PROVIDER_FIXED, value: { ref: PROVIDER_FIXED.value.ref } },
            ],
        }),
        [],
    );
    // An empty definition is no definition, so the value is not listed.
    assert.deepEqual(
        termsOf({
            drawn: { ...about.drawn, dimensions: [{ ...dimension, values: undefined }] },
            fixed: [
                recipient,
                FLOW_FIXED,
                { ...PROVIDER_FIXED, value: { ...PROVIDER_FIXED.value, definition: '' } },
            ],
        }),
        [['Within', [flowTerm]]],
    );
});

test('a source links to the page of the source its document route names', () => {
    const input = vectorInput('description-card-revision.json');
    const [source] = input['sources'] as Record<string, unknown>[];
    const pages = (documentation: string) =>
        describedPanel(
            described({
                ...input,
                sources: [{ ...source, ref: 'dc/base/WorldBank_IDS', documentation }],
            }),
        ).sources[0]?.page;

    assert.equal(
        pages('/api/graph/documentation/dc/d/WorldBank_InternationalDebtStatistics'),
        'dc/d/WorldBank_InternationalDebtStatistics',
    );
    assert.equal(pages('/api/graph/documentation/dc/d/A%20b%26c'), 'dc/d/A b&c');
    assert.equal(pages('/api/graph/other/dc/d/WorldBank_IDS'), null);
    assert.equal(pages('/api/graph/documentation/dc/d/%E0%A4%A'), null);
});

test('a value missing a required block is no description', () => {
    const withoutCite = vectorInput('description-card-revision.json');

    delete withoutCite['cite'];

    assert.equal(asDescription(withoutCite), undefined);
    assert.deepEqual(readDescription(withoutCite), { refused: 'unreadable cite' });
    assert.equal(asDescription(null), undefined);
    assert.equal(payloadDescription({ provenance: {} }), undefined);
});

test('a refused description is logged once per frame and the card falls back', () => {
    const payload = { ...ENVELOPE, description: withoutCite() };
    let widget: ChartWidget | undefined;
    const logged = refusalsIn(() => {
        widget = widgetFromComponent(createdFrame(payload)) as ChartWidget;
    });

    assert.deepEqual(logged, [
        { componentId: 'cmp_Ab3dE5gH7k', revision: 2, reason: 'unreadable cite' },
    ]);
    assert.equal(widget?.info?.description, undefined);
    assert.equal(panelViewOf(widget!.info!).kind, 'legacy');
    assert.deepEqual(
        refusalsIn(() => payloadDescription({ ...ENVELOPE, description: undefined })),
        [],
    );
});

test('payloadDescription reads the kit envelope', () => {
    assert.equal(
        describedBy(payloadDescription(ENVELOPE))?.title,
        'Gross disbursements to Nigeria for health, 2010 to 2024',
    );
});

test('a described created card needs no request for its panel', () => {
    withoutFetch(() => {
        const widget = widgetFromComponent(createdFrame(ENVELOPE)) as ChartWidget;
        const info = widget.info!;
        const view = panelViewOf(info);

        assert.equal(view.kind === 'described' && view.title, cardDescription(info)?.title);
        assert.ok(view.sources.length > 0);
        assert.ok(view.sources.every((source) => source.lookup === null));
        // The card face and Download Data name the description's sources.
        assert.deepEqual(
            info.sources?.map((source) => [source.id, source.name]),
            [['provenance/OECDCreditorReportingSystem', 'OECD Creditor Reporting System (CRS)']],
        );
        // The description's cite date is when the version was prepared, so no
        // source carries it as a retrieval date.
        assert.ok(info.sources?.every((source) => source.retrieved === null));
    });
});

test("a card's source id is its first source with a known ref, or none, and no input is a source", () => {
    const input = vectorInput('description-computed-input-without-id.json');
    // The vector's two inputs, one with no known ref, read as credited sources
    // once they name no content version.
    const [known, unknown] = (input['sources'] as Record<string, unknown>[]).map((source) => {
        const credited = { ...source };

        delete credited['content_version'];

        return credited;
    });
    const infoWith = (sources: Record<string, unknown>[]) =>
        (
            widgetFromComponent(
                createdFrame({ ...ENVELOPE, description: { ...input, sources } }),
            ) as ChartWidget
        ).info;
    const unknownFirst = infoWith([unknown!, known!]);
    const inputsOnly = infoWith(input['sources'] as Record<string, unknown>[]);

    assert.deepEqual(
        unknownFirst?.sources?.map((source) => [source.id, source.name]),
        [
            [null, 'Gross national income'],
            ['spec_4b1f0c2d9e8a7b6c5d4e3f2a1b0c9d8e', 'Gross ODA disbursements'],
        ],
    );
    assert.equal(unknownFirst?.sourceId, 'spec_4b1f0c2d9e8a7b6c5d4e3f2a1b0c9d8e');
    assert.equal(infoWith([unknown!])?.sourceId, null);
    assert.deepEqual(
        [inputsOnly?.sources, inputsOnly?.sourceName, inputsOnly?.sourceId],
        [[], null, null],
    );
});

test("a computed card's face credits its inputs' sources, else DFO, and never its inputs", () => {
    const infoOf = (name: string) =>
        (
            widgetFromComponent(
                createdFrame({ ...ENVELOPE, description: vectorInput(name) }),
            ) as ChartWidget
        ).info!;
    const current = infoOf('description-computed-quotient-credited.json');
    const older = infoOf('description-computed-quotient.json');
    // A card saved before inputs were kept out of its sources holds them.
    const olderSave = {
        ...older,
        sources: ['Gross ODA disbursements', 'Gross national income'].map((name) => ({
            id: null,
            name,
            licence: null,
            url: null,
            retrieved: null,
        })),
    };

    assert.deepEqual(
        current.sources?.map((source) => source.name),
        ['OECD Creditor Reporting System (CRS)', 'World Development Indicators'],
    );
    assert.deepEqual(
        [current, older, olderSave].map((info) => sourceLine(info)),
        [
            {
                lead: 'Sources:',
                first: 'OECD Creditor Reporting System (CRS)',
                more: 1,
            },
            { lead: 'Source: DFO calculation', first: null, more: 0 },
            { lead: 'Source: DFO calculation', first: null, more: 0 },
        ],
    );
});

test('a revised card keeps its description under lineage-only provenance', () => {
    const held = widgetFromComponent(
        createdFrame({ ...ENVELOPE, description: undefined }),
    ) as ChartWidget;
    const revised = reviseWidget(held, {
        event: 'component.revised',
        seq: 2,
        component_id: 'cmp_Ab3dE5gH7k',
        revision: 2,
        changed: ['title'],
        fact_summary: facts,
        payload: ENVELOPE,
    });

    assert.equal(cardDescription(revised.info!)?.describes.kind, 'card_revision');
    const view = panelViewOf(revised.info!);

    assert.equal(
        view.kind === 'described' && view.title,
        describedBy(payloadDescription(ENVELOPE))?.title,
    );
});

test('a refused revision drops the previous revision description', () => {
    // Revision 2 is described; revision 3's description is refused, and its
    // provenance holds lineage only.
    const refused = { ...ENVELOPE, description: withoutCite() };
    const live = { ...ENVELOPE, description: vectorInput('description-card-live-rendering.json') };
    const held = widgetFromComponent(createdFrame(ENVELOPE)) as ChartWidget;
    const redrawn = {
        revised: () =>
            reviseWidget(reviseWidget(held, revisedFrame(2, ENVELOPE)), revisedFrame(3, refused)),
        live: () =>
            widgetFromLiveCard(
                widgetFromLiveCard(heldChart(), liveCard(2, live))!,
                liveCard(3, refused),
            ),
    };

    for (const [path, draw] of Object.entries(redrawn)) {
        let widget: ReturnType<typeof draw>;
        const logged = refusalsIn(() => {
            widget = draw();
        });
        const view = legacy(panelViewOf(widget!.info!));

        assert.deepEqual(
            logged,
            [{ componentId: 'cmp_Ab3dE5gH7k', revision: 3, reason: 'unreadable cite' }],
            path,
        );
        assert.equal(widget!.info?.description, undefined, path);
        assert.equal(view.citation, null, path);
        assert.deepEqual(view.sources, [], path);
    }
});

test('a live card carries its live description to the panel', () => {
    const live = { ...ENVELOPE, description: vectorInput('description-card-live-rendering.json') };
    const drawn = widgetFromLiveCard(heldChart(), liveCard(2, live));

    assert.equal(cardDescription(drawn!.info!)?.rendering, 'live');
    // Its provenance holds lineage only, so the attribution counts the
    // description's sources.
    assert.equal(drawn?.info?.sourceCount, 1);
    assert.equal(drawn?.info?.label, 'OECD Creditor Reporting System (CRS)');
    assert.equal(panelViewOf(drawn!.info!).kind, 'described');
});

test('an undescribed card renders the legacy rows', () => {
    const widget = widgetFromComponent(
        createdFrame({ ...ENVELOPE, description: undefined }),
    ) as ChartWidget;
    const view = panelViewOf(widget.info!);

    assert.equal(widget.info?.description, undefined);
    assert.deepEqual(rowsOf(view, 'facts'), { Years: '2010–2024', Indicators: '3' });
});

test('a saved card without a description renders the legacy rows', () => {
    // The info of eight cards saved before descriptions existed.
    const infos = JSON.parse(
        readFileSync(new URL('./fixtures/legacy-card-infos.json', import.meta.url), 'utf8'),
    ) as CardInfo[];

    assert.equal(infos.length, 8);

    const views = infos.map((info) => legacy(panelViewOf(info)));

    assert.ok(views.every((view) => view.blocks[0]?.key === 'facts'));

    const [first] = views;

    assert.equal(
        first?.citation,
        'World Bank International Debt Statistics (IDS) via ONE DFO, retrieved 2026-10-05',
    );
    assert.deepEqual(rowsOf(first!, 'facts'), {
        Years: '1970–2024',
        Indicators: '1',
        'Data through': '2024',
        'Last refreshed': infos[0]!.lastRefreshed!,
    });
    assert.deepEqual(first?.sources, [
        {
            key: 'provenance/WorldBankInternationalDebtStatistics',
            name: 'World Bank International Debt Statistics (IDS)',
            url: 'https://datacatalog.worldbank.org/search/dataset/0038015/international-debt-statistics',
            page: null,
            meta: 'Creative Commons Attribution License · retrieved 2026-10-05',
            lookup: 'provenance/WorldBankInternationalDebtStatistics',
        },
    ]);
    assert.deepEqual(first?.indicators, [
        {
            key: 'dcid:Amount_FinancialPosition_AmountOutstanding_Nominal',
            name: 'Outstanding external debt (current US$)',
            id: 'Amount_FinancialPosition_AmountOutstanding_Nominal',
            description: null,
        },
    ]);
    // The machine-shaped indicator description stays hidden.
    assert.equal(views[2]?.indicators[0]?.description, null);
});

test("the card face reads a described card's coverage gaps and a legacy card's left out", () => {
    const quotient = vectorInput('description-computed-quotient.json');
    const [coverageGap] = quotient['caveats'] as { text: string }[];

    assert.deepEqual(
        faceTextOf({ description: described(quotient), leftOut: ['ignored'] }).cautions,
        [coverageGap!.text],
    );
    assert.deepEqual(faceCaveatsOf({ leftOut: ['No 2024 value for Ghana.'] }), [
        'No 2024 value for Ghana.',
    ]);
    assert.deepEqual(faceCaveatsOf(null), []);
});

test('the card face adds the label of a served partial or projected period, and none for a held-back one', () => {
    const entry = {
        status: 'partial' as const,
        start: '2025',
        end: '2025',
        served: true,
        source_name: null,
        share: 0.001,
        basis: 'value' as const,
        against: '2024',
    };

    assert.deepEqual(
        faceCaveatsOf({
            leftOut: ['No 2024 value for Ghana.'],
            held: [entry],
            dataThrough: '2024',
        }),
        ['2025 partial: 0.1% of 2024 value reported', 'No 2024 value for Ghana.'],
    );
    assert.deepEqual(
        faceCaveatsOf({
            held: [{ ...entry, status: 'projected', start: '2026', end: '2030' }],
            dataThrough: '2025',
        }),
        ['Reported to 2025 · projected 2026 to 2030'],
    );
    assert.deepEqual(
        faceCaveatsOf({ held: [{ ...entry, served: false }], dataThrough: '2024' }),
        [],
    );
});

test('a saved card whose description the reader refuses shows the legacy panel', () => {
    // A saved widget is stored verbatim, so its description can be any JSON.
    const malformed = { ...vectorInput('description-card-revision.json'), caveats: 'none' };
    const info: CardInfo = {
        label: 'OECD CRS · 3 indicator(s)',
        sourceId: null,
        sourceName: null,
        sourceCount: 1,
        indicatorCount: 3,
        years: { start: '2010', end: '2024' },
        unit: null,
        licence: null,
        dataThrough: null,
        lastRefreshed: null,
        leftOut: ['No 2024 value for Ghana.'],
        description: malformed,
    };

    assert.equal(cardDescription(info), undefined);
    assert.deepEqual(faceCaveatsOf(info), ['No 2024 value for Ghana.']);
    assert.deepEqual(rowsOf(panelViewOf(info), 'facts'), { Years: '2010–2024', Indicators: '3' });
});

test('loading saved cards logs each refused description once per revision', () => {
    const accepted = vectorInput('description-card-revision.json');
    const refused = { ...accepted, caveats: 'none' };
    const info = (description?: unknown): CardInfo => ({
        label: 'OECD CRS · 3 indicator(s)',
        sourceId: null,
        sourceName: null,
        sourceCount: 1,
        indicatorCount: 3,
        years: null,
        unit: null,
        licence: null,
        dataThrough: null,
        lastRefreshed: null,
        description,
    });
    const keyNumber = (id: string, revision: number, description: unknown): Widget => ({
        kind: 'key_number',
        id,
        label: '',
        value: '',
        ref: { component_id: 'cmp_Ab3dE5gH7k', revision },
        info: info(description),
    });
    const logged = refusalsIn(() =>
        logRefusedDescriptions([
            keyNumber('a', 2, refused),
            keyNumber('b', 2, refused),
            keyNumber('c', 3, refused),
            keyNumber('d', 4, accepted),
            { kind: 'key_number', id: 'e', label: '', value: '', info: info() },
            { kind: 'text', id: 'f', title: '', body: '' },
        ]),
    );

    assert.deepEqual(logged, [
        { componentId: 'cmp_Ab3dE5gH7k', revision: 2, reason: 'unreadable caveats' },
        { componentId: 'cmp_Ab3dE5gH7k', revision: 3, reason: 'unreadable caveats' },
    ]);
});

test("a described source card lists its description's sources", () => {
    const input = vectorInput('description-card-revision.json');
    const [source] = input['sources'] as Record<string, unknown>[];
    const sourceCard = (payload: Record<string, unknown>) =>
        widgetFromComponent({ ...createdFrame(payload), type: 'source_card' });
    const described = sourceCard({
        description: {
            ...input,
            sources: [
                { ...source, publisher: 'OECD', licence: 'OECD Terms and Conditions' },
                {
                    ref: 'dc/base/WorldDevelopmentIndicators',
                    label: 'World Development Indicators',
                    licence: null,
                },
                { ref: 'provenance/Other', label: 'Other source', licence: null },
            ],
            gaps: ['sources.1.licence'],
        },
    });

    assert.equal(
        described?.kind === 'text' && described.body,
        [
            'OECD Creditor Reporting System (CRS) — OECD (OECD Terms and Conditions)',
            'World Development Indicators (licence unknown)',
            'Other source (no licence)',
        ].join('\n'),
    );
});

test('documentation links resolve both graph paths to the same source page id', () => {
    assert.equal(documentedSource('/api/graph/documentation/dc/d/A'), 'dc/d/A');
    assert.equal(documentedSource('/v2/graph/node/detail?id=dc%2Fd%2FA'), 'dc/d/A');
    assert.equal(documentedSource('/v2/graph/node/detail?id=a&id=b'), null);
    assert.equal(documentedSource('/v2/graph/node/detail?id=dc%2Fa%3Fother'), null);
});

test('a card states first that its series count amounts twice, before what its data leaves out', () => {
    const detail = 'The first includes the second, so the figure counts the same amounts twice.';
    const warnings = [
        { code: 'empty_result', severity: 'warn', detail: 'No value for 2022.' },
        { code: 'amounts_overlap', severity: 'warn', detail },
    ];

    assert.deepEqual(faceCaveatsOf({ leftOut: ['No 2024 value for Ghana.'], warnings }), [
        detail,
        'No 2024 value for Ghana.',
        'No value for 2022.',
    ]);
});

test('every warning and caveat but an info one is a caution, and one that repeats another is said once', () => {
    const quotient = vectorInput('description-computed-quotient.json');
    const warning = (code: string, severity: string) => ({ code, severity, detail: `${code}.` });
    const caveat = (kind: string, severity?: string) => ({ kind, text: `${kind}.`, severity });
    const face = (caveats: object[], warnings: ReturnType<typeof warning>[]) =>
        faceTextOf({ description: described({ ...quotient, caveats }), warnings });

    assert.deepEqual(
        face(
            [
                caveat('official_donors_read', 'info'),
                caveat('estimated', 'warn'),
                caveat('some_repeated', 'warn'),
                caveat('some_later_caveat', 'grave'),
            ],
            [
                warning('official_donors_read', 'info'),
                warning('some_info', 'info'),
                warning('some_repeated', 'warn'),
                warning('some_degraded', 'degraded'),
                warning('some_later_severity', 'grave'),
                warning('amounts_overlap', 'warn'),
            ],
        ),
        {
            cautions: [
                'amounts_overlap.',
                'estimated.',
                'some_repeated.',
                'some_later_caveat.',
                'some_degraded.',
                'some_later_severity.',
            ],
            notes: ['official_donors_read.', 'some_info.'],
        },
    );

    // The severity sent decides, whatever the kind.
    assert.deepEqual(face([caveat('reporters_summed', 'info')], []), {
        cautions: [],
        notes: ['reporters_summed.'],
    });

    // A caveat with none takes its warning's, and is a caution without one. The heavier of two holds.
    for (const [own, sent, caution] of [
        [undefined, undefined, true],
        [undefined, 'info', false],
        [undefined, 'warn', true],
        ['info', 'warn', true],
        ['warn', 'info', true],
    ] as const) {
        const { cautions, notes } = face(
            [caveat('late', own)],
            sent ? [warning('late', sent)] : [],
        );

        assert.deepEqual(caution ? cautions : notes, ['late.'], `${own} ${sent}`);
        assert.equal(cautions.length + notes.length, 1);
    }
});
