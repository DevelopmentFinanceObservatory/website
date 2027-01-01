/**
 * `widgets.ts` against resolved component payloads: a card draws the
 * component the platform resolved, carries the values it shows as `data`
 * and the revision it draws as `ref`, and its More Info cites every source.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
    chartFromTable,
    type ChartWidget,
    type KeyNumberWidget,
    sourceLine,
    type TableWidget,
    type TextWidget,
    type Widget,
} from '../../chat/widgets.ts';
import { legacyPanel } from '../infoPanel.ts';
import { faceCaveatsOf } from '../liveCards.ts';
import { periodRow } from '../period.ts';
import { figureText, keyNumberFace } from '../statFace.ts';
import { tableDisplay } from '../tableFit.ts';
import { reviseWidget, widgetFromComponent } from '../widgets.ts';
import type { ComponentCreated, ComponentRevised, ComponentType, FactSummary } from '../wire.ts';
import {
    composedUnit,
    envelopeComposedUnit,
    envelopeComposedUnitTable,
} from './fixtures/envelope-composed-unit.ts';
import { envelopeCreated, envelopeCreatedFrameProvenance } from './fixtures/envelope-created.ts';
import { oldCreated } from './fixtures/old-created.ts';

const SOURCE = 'src_oecd_crs_1a2b3c4d';

const facts: FactSummary = {
    component_id: 'cmp_test',
    revision: 1,
    series: [
        { id: 's_a', label: 'United States', point_count: 1, first: 60_000, last: 64_000 },
        { id: 's_b', label: 'Germany', point_count: 1, first: 30_000, last: 37_000 },
    ],
    attribution: { label: 'OECD CRS · 1 indicator(s)', source_count: 1, indicator_count: 1 },
    window: { start: '2015', end: '2023' },
};

const SERIES_COLUMNS = [
    { key: 'series', label: 'Series' },
    { key: 'period', label: 'Period' },
    { key: 'value', label: 'Value' },
    { key: 'unit', label: 'Unit' },
];

const frame = (type: ComponentType, payload: Record<string, unknown>): ComponentCreated => ({
    event: 'component.created',
    seq: 1,
    component_id: 'cmp_test',
    revision: 1,
    type,
    catalog_version: '2026.8.0',
    min_catalog_version: '2026.8.0',
    payload,
    fact_summary: facts,
    provenance: {
        inputs: [{ spec_id: 'ops_1a2b', content_version: 'ocv_3c4d' }],
        sources: [{ id: SOURCE, name: 'OECD CRS', licence: 'CC BY 4.0' }],
        freshness: { data_through: '2023', last_refreshed: '2026-09-01', partial_period: false },
        warnings: [],
        generated_at: '2026-10-03T00:00:00Z',
        citation: 'OECD CRS via ONE DFO',
    },
});

const envelope = (component: Record<string, unknown>) => ({
    schema_version: 1,
    catalog_version: '2026.8.0',
    component_id: 'cmp_test',
    revision: 1,
    provenance: { inputs: [{ spec_id: 'ops_1a2b', content_version: 'ocv_3c4d' }] },
    component,
});

const series = (label: string, points: Record<string, unknown>[]) => ({
    id: `s_${label.toLowerCase().replace(/\W/g, '')}`,
    label,
    unit: 'USD',
    source_ref: SOURCE,
    points,
});

const title = { text: 'Top 10 donors', authorship: 'model' };
const range = { min: null, max: null };

const asChart = (widget: unknown): ChartWidget => {
    assert.equal((widget as ChartWidget | null)?.kind, 'chart');

    return widget as ChartWidget;
};

const asTable = (widget: unknown): TableWidget => {
    assert.equal((widget as TableWidget | null)?.kind, 'table');

    return widget as TableWidget;
};

const asStat = (widget: unknown): KeyNumberWidget => {
    assert.equal((widget as KeyNumberWidget | null)?.kind, 'key_number');

    return widget as KeyNumberWidget;
};

const revisedFrame = (revision: number, payload?: Record<string, unknown> | null) => ({
    event: 'component.revised' as const,
    seq: revision,
    component_id: 'cmp_test',
    revision,
    changed: ['title'],
    fact_summary: facts,
    payload,
});

// Ranked by value, which is neither alphabetical nor id order.
const DONORS: [string, number][] = [
    ['United States', 64_000],
    ['Germany', 37_000],
    ['EU Institutions', 26_000],
    ['United Kingdom', 15_000],
    ['Japan', 19_000],
    ['France', 15_500],
    ['Canada', 6_000],
    ['Netherlands', 6_500],
    ['Sweden', 5_600],
    ['Italy', 6_200],
];

const entityBarChart = envelope({
    type: 'bar_chart',
    title,
    series: DONORS.map(([label, value]) => series(label, [{ period: '2023', value }])),
    category_axis: { mode: 'entity', category_dimension: 'donor', period: '2023' },
    value_axis: { label: 'ODA disbursements', scale: 'linear', range },
});

test('entity-mode bar chart: one bar per series, labelled, in payload order', () => {
    const widget = asChart(widgetFromComponent(frame('bar_chart', entityBarChart)));

    assert.equal(widget.chartType, 'bar');
    assert.deepEqual(
        widget.categories,
        DONORS.map(([label]) => label),
    );
    assert.deepEqual(widget.series, [{ label: '2023', values: DONORS.map(([, value]) => value) }]);
});

test('span period: an entity bar, a table and a stat card read 2018–2022, their data keeps 2018/2022', () => {
    const span = '2018/2022';
    const bar = asChart(
        widgetFromComponent(
            frame(
                'bar_chart',
                envelope({
                    type: 'bar_chart',
                    title,
                    series: [series('Germany', [{ period: span, value: 37_000 }])],
                    category_axis: { mode: 'entity', category_dimension: 'donor', period: span },
                    value_axis: { label: 'ODA disbursements', scale: 'linear', range },
                }),
            ),
        ),
    );

    assert.deepEqual(bar.series, [{ label: '2018–2022', values: [37_000] }]);
    assert.deepEqual(bar.data?.rows, [['Germany', span, 37_000, 'USD']]);

    const table = asTable(
        widgetFromComponent(
            frame(
                'table',
                envelope({
                    type: 'table',
                    title,
                    columns: [
                        { key: 'donor', label: 'Donor' },
                        { key: 'period', label: 'Period' },
                        { key: 'value', label: 'Value' },
                    ],
                    rows: [
                        {
                            series_id: 's_x',
                            dimensions: { donor: 'Germany' },
                            period: span,
                            source_ref: SOURCE,
                            unit: 'USD',
                            value: 37_000,
                        },
                    ],
                }),
            ),
        ),
    );

    assert.deepEqual(table.rows, [['Germany', '2018–2022', { text: '37.0 K', value: 37000 }]]);
    assert.equal(table.data?.rows[0]?.[1], span);

    const stat = asStat(
        widgetFromComponent(
            frame(
                'stat_card',
                envelope({
                    type: 'stat_card',
                    title,
                    value: 37_000,
                    label: 'Germany',
                    period: span,
                }),
            ),
        ),
    );

    assert.equal(keyNumberFace(stat).caption, '2018–2022');
    assert.equal(stat.data?.rows[0]?.[1], span);
});

test('one span across two donors: the title that words it gains nothing', () => {
    const span = '2015/2024';
    const payload = envelope({
        type: 'bar_chart',
        title: { text: 'Health aid by donor, 2015 to 2024', authorship: 'model' },
        series: [
            series('Germany', [{ period: span, value: 37_000 }]),
            series('Japan', [{ period: span, value: 19_000 }]),
        ],
        value_axis: { label: 'ODA disbursements', scale: 'linear', range },
    });
    const widget = asChart(widgetFromComponent(frame('bar_chart', payload)));

    assert.equal(widget.title, 'Health aid by donor, 2015 to 2024');
    assert.equal(widget.series[0]!.label, '2015–2024');
});

test('period-mode bar chart: one series across its periods, a status point left empty', () => {
    const payload = envelope({
        type: 'bar_chart',
        title,
        series: [
            series('United States', [
                { period: '2021', value: 47_800 },
                { period: '2022', status: 'missing' },
                { period: '2023', value: 64_000 },
            ]),
        ],
        category_axis: { mode: 'period', window: { start: '2021', end: '2023' } },
        value_axis: { label: 'ODA disbursements', scale: 'linear', range },
    });
    const widget = asChart(widgetFromComponent(frame('bar_chart', payload)));

    assert.deepEqual(widget.categories, ['2021', '2022', '2023']);
    assert.deepEqual(widget.series, [{ label: 'United States', values: [47_800, null, 64_000] }]);
});

test('multi-series line chart: every series across the union of its periods', () => {
    const payload = envelope({
        type: 'line_chart',
        title,
        series: [
            series('United States', [
                { period: '2021', value: 47_800 },
                { period: '2022', value: 60_500 },
            ]),
            series('Germany', [
                { period: '2022', value: 35_000 },
                { period: '2023', value: 37_000 },
            ]),
        ],
        x_axis: { window: { start: '2021', end: '2023' } },
        y_axis: { label: 'ODA disbursements', scale: 'linear', range },
    });
    const widget = asChart(widgetFromComponent(frame('line_chart', payload)));

    assert.equal(widget.chartType, 'line');
    assert.deepEqual(widget.categories, ['2021', '2022', '2023']);
    assert.deepEqual(widget.series, [
        { label: 'United States', values: [47_800, 60_500, null] },
        { label: 'Germany', values: [null, 35_000, 37_000] },
    ]);
});

test('table: the payload columns and rows, a status cell named by its status', () => {
    const row = (donor: string, period: string, point: Record<string, unknown>) => ({
        series_id: 's_x',
        dimensions: { donor, stat_var: 'ODA disbursements' },
        period,
        source_ref: SOURCE,
        unit: 'USD',
        ...point,
    });
    const payload = envelope({
        type: 'table',
        title,
        columns: [
            { key: 'donor', label: 'Donor' },
            { key: 'period', label: 'Period' },
            { key: 'value', label: 'Value' },
        ],
        rows: [
            row('Germany', '2022', { value: 35_000 }),
            row('Germany', '2023', { status: 'suppressed' }),
            row('Japan', '2022', { status: 'not_applicable' }),
            row('Japan', '2023', { value: 19_000 }),
            row('Japan', '2024', {}),
        ],
    });
    const widget = asTable(widgetFromComponent(frame('table', payload)));

    assert.deepEqual(widget.columns, ['Donor', 'Period', 'Value']);
    // A payload table's headers name its dimensions.
    assert.equal(widget.series, undefined);
    assert.deepEqual(widget.rows, [
        ['Germany', '2022', { text: '35.0 K', value: 35000 }],
        ['Germany', '2023', 'Suppressed'],
        ['Japan', '2022', 'Not applicable'],
        ['Japan', '2023', { text: '19.0 K', value: 19000 }],
        ['Japan', '2024', '—'],
    ]);
});

test('data: an entity-mode bar chart has one row per bar, ref names the revision and frame its frame', () => {
    const drawn = asChart(widgetFromComponent(frame('bar_chart', entityBarChart)));

    assert.deepEqual(drawn.ref, { component_id: 'cmp_test', revision: 1 });
    assert.deepEqual(drawn.data, {
        columns: SERIES_COLUMNS,
        rows: DONORS.map(([label, value]) => [label, '2023', value, 'USD']),
    });
    assert.deepEqual(drawn.frame, { spec_id: 'ops_1a2b', content_version: 'ocv_3c4d' });
});

test('data: a line chart has every valued point, a status point left out', () => {
    const periods = Array.from({ length: 10 }, (_, index) => String(2014 + index));
    const payload = envelope({
        type: 'line_chart',
        title,
        series: ['United States', 'Germany'].map((label) =>
            series(label, [
                ...periods.map((period, index) => ({ period, value: 1_000 * (index + 1) })),
                { period: '2024', status: 'missing' },
            ]),
        ),
        x_axis: { window: { start: '2014', end: '2024' } },
        y_axis: { label: 'ODA disbursements', scale: 'linear', range },
    });
    const rows = asChart(widgetFromComponent(frame('line_chart', payload))).data?.rows;

    assert.equal(rows?.length, 2 * 10);
    assert.equal(rows?.filter((row) => row[0] === 'Germany').length, 10);
    assert.deepEqual(rows?.[0], ['United States', '2014', 1_000, 'USD']);
});

test('data: a table has its payload rows unrounded, and a revision rebuilds them', () => {
    const rows = (values: number[]) =>
        values.map((value, index) => ({
            series_id: 's_x',
            dimensions: { donor: 'Germany, "Federal" Republic' },
            period: String(2020 + index),
            source_ref: SOURCE,
            unit: 'USD',
            value,
        }));
    const columns = [
        { key: 'donor', label: 'Donor' },
        { key: 'period', label: 'Period' },
        { key: 'value', label: 'Value' },
    ];
    const tableOf = (values: number[]) =>
        envelope({ type: 'table', title, columns, rows: rows(values) });
    const drawn = asTable(widgetFromComponent(frame('table', tableOf([35_123, 37_456]))));

    assert.deepEqual(drawn.data, {
        columns: [...columns, { key: 'unit', label: 'Unit' }],
        rows: [
            ['Germany, "Federal" Republic', '2020', 35_123, 'USD'],
            ['Germany, "Federal" Republic', '2021', 37_456, 'USD'],
        ],
    });

    const revised = asTable(reviseWidget(drawn, { ...revisedFrame(2), payload: tableOf([1]) }));

    assert.deepEqual(revised.data?.rows, [['Germany, "Federal" Republic', '2020', 1, 'USD']]);
    assert.deepEqual(revised.ref, { component_id: 'cmp_test', revision: 2 });
});

const eurosPerPerson = {
    numerator: { currency: 'EUR', prices: 'constant', base_year: 2020 },
    denominator: { stat_var: 'dcid:Count_Person', label: 'Total population' },
};

test("a table names each row's unit when units mix, and charts with it when the unit is constant", () => {
    const columns = [
        { key: 'stat_var', label: 'Indicator' },
        { key: 'period', label: 'Period' },
        { key: 'value', label: 'Value' },
    ];
    const row = (statVar: string, unit: unknown) => ({
        series_id: 's_x',
        dimensions: { stat_var: statVar },
        period: '2023',
        source_ref: SOURCE,
        unit,
        value: 5,
    });
    const tableOf = (rows: unknown[]) => envelope({ type: 'table', title, columns, rows });
    const dollars = { currency: 'USD', magnitude: 'millions', prices: 'constant', base_year: 2023 };
    const naira = { currency: 'NGN', prices: 'constant', base_year: 2024 };
    const mixed = asTable(
        widgetFromComponent(
            frame(
                'table',
                tableOf([
                    row('ODA', dollars),
                    row('Aid to Nigeria', { ...naira, deflation_basis: 'donor' }),
                    row('Debt service', { ...naira, deflation_basis: 'recipient' }),
                    row('Share of GNI', 'percent'),
                    row('ODA per person', composedUnit),
                    row('ODA per person, euros', eurosPerPerson),
                    row('Unreadable', { numerator: 'USDollar' }),
                ]),
            ),
        ),
    );
    const unitTexts = [
        'USD millions (constant 2023)',
        'NGN (constant 2024, donor prices)',
        'NGN (constant 2024, recipient prices)',
        'percent',
        'US Dollar per Total population',
        'Euro (constant 2020 prices) per Total population',
    ];

    assert.deepEqual(
        mixed.data?.rows.map((cells) => cells.at(-1)),
        [...unitTexts, null],
    );
    assert.deepEqual(mixed.columns, ['Indicator', 'Period', 'Unit', 'Value']);
    assert.equal(mixed.namesColumn, 0);
    assert.deepEqual(mixed.rows, [
        ['ODA', '2023', 'USD millions (constant 2023)', { text: '5', value: 5 }],
        ['Aid to Nigeria', '2023', 'NGN (constant 2024, donor prices)', { text: '5', value: 5 }],
        ['Debt service', '2023', 'NGN (constant 2024, recipient prices)', { text: '5', value: 5 }],
        ['Share of GNI', '2023', 'percent', { text: '5%', value: 5 }],
        ['ODA per person', '2023', 'US Dollar per Total population', { text: '5', value: 5 }],
        [
            'ODA per person, euros',
            '2023',
            'Euro (constant 2020 prices) per Total population',
            { text: '5', value: 5 },
        ],
        ['Unreadable', '2023', '—', { text: '5', value: 5 }],
    ]);

    const byRecipient = asTable(
        reviseWidget(mixed, {
            ...revisedFrame(2),
            payload: envelope({
                type: 'table',
                title,
                columns: [
                    { key: 'recipient', label: 'Recipient' },
                    { key: 'value', label: 'Value' },
                ],
                rows: ['South Sudan', 'South Africa'].map((recipient) => ({
                    series_id: 's_x',
                    dimensions: { recipient },
                    period: '2023',
                    source_ref: SOURCE,
                    unit: 'USD',
                    value: 5,
                })),
            }),
        }),
    );

    assert.equal(byRecipient.namesColumn, undefined);

    const constant = asTable(
        widgetFromComponent(frame('table', tableOf([row('ODA', 'USD'), row('Grants', 'USD')]))),
    );

    assert.deepEqual(constant.columns, ['Indicator', 'Period', 'Value']);
    assert.equal(chartFromTable(constant)?.unit, 'USD');

    const perPerson = asTable(
        widgetFromComponent(
            frame('table', tableOf([row('ODA', composedUnit), row('Grants', composedUnit)])),
        ),
    );

    assert.deepEqual(perPerson.columns, ['Indicator', 'Period', 'Value']);
    assert.equal(chartFromTable(perPerson)?.unit, 'US Dollar per Total population');

    const inMillions = {
        numerator: { currency: 'EUR', magnitude: 'millions', prices: null, base_year: null },
        denominator: composedUnit.denominator,
    };
    const scaled = asTable(
        widgetFromComponent(
            frame('table', tableOf([row('ODA', inMillions), row('Grants', inMillions)])),
        ),
    );

    assert.equal(chartFromTable(scaled)?.unit, 'Euro (millions) per Total population');
});

// A stat card and its fact summary carry the same unit.
const statWithUnit = (unit: unknown, payload: Record<string, unknown> = statCard({ unit })) => {
    const created = frame('stat_card', payload);

    return asStat(
        widgetFromComponent({
            ...created,
            fact_summary: { ...facts, unit: unit as FactSummary['unit'] },
        }),
    );
};

test('stat card: a composed unit reads on the face, in the data and in More Info', () => {
    const widget = statWithUnit(composedUnit, envelopeComposedUnit);

    assert.equal(widget.unit, 'US Dollar per Total population');
    assert.deepEqual(keyNumberFace(widget), {
        amount: '3.34',
        suffix: '',
        caption: 'US Dollar per Total population · 2024',
    });
    assert.deepEqual(widget.data?.rows, [
        [
            'Malaria grant disbursements to Ethiopia per person',
            '2024',
            3.34,
            'US Dollar per Total population',
        ],
    ]);
    assert.equal(widget.info?.unit, 'US Dollar per Total population');

    const euros = statWithUnit(eurosPerPerson);

    assert.equal(
        keyNumberFace(euros).caption,
        'Euro (constant 2020 prices) per Total population · 2024 · +1.9% from 2023',
    );
    assert.equal(euros.data?.rows[0]?.at(-1), 'Euro (constant 2020 prices) per Total population');
    assert.equal(euros.info?.unit, 'Euro (constant 2020 prices) per Total population');
});

// What a stat card shows that depends on its unit.
const statView = (widget: KeyNumberWidget) => ({
    value: widget.value,
    unit: widget.unit,
    stat: widget.stat,
    face: keyNumberFace(widget),
    data: widget.data,
    info: widget.info?.unit,
});

// A revision takes the unit of its own frame: each view matches a card created
// with that unit.
test('stat card: a revision to another unit reads as a card created with it', () => {
    for (const [from, to] of [
        [undefined, eurosPerPerson],
        [eurosPerPerson, composedUnit],
        [composedUnit, 'USD'],
        [composedUnit, null],
    ]) {
        const drawn = statWithUnit(from);
        const revised = asStat(
            reviseWidget(drawn, {
                ...revisedFrame(2, {
                    ...statCard({ unit: to }),
                    provenance: envelopeCreated.provenance,
                }),
                fact_summary: { ...facts, unit: to as FactSummary['unit'] },
            }),
        );

        assert.deepEqual(statView(revised), statView(statWithUnit(to)));

        // Without provenance in the payload the panel keeps what it held and
        // still names the revised unit.
        const bare = asStat(
            reviseWidget(drawn, {
                ...revisedFrame(2, statCard({ unit: to })),
                fact_summary: { ...facts, unit: to as FactSummary['unit'] },
            }),
        );

        assert.equal(bare.info?.unit, statWithUnit(to).info?.unit);
        assert.deepEqual({ ...bare.info, unit: null }, { ...drawn.info, unit: null });
    }
});

test('table: a revision to another unit reads as a table created with it', () => {
    const tableWith = (unit: unknown) => ({
        ...envelopeComposedUnitTable,
        component: {
            ...envelopeComposedUnitTable.component,
            rows: envelopeComposedUnitTable.component.rows.map((row) => ({ ...row, unit })),
        },
    });
    const view = (widget: TableWidget) => ({
        columns: widget.columns,
        rows: widget.rows,
        data: widget.data,
        info: widget.info?.unit,
    });
    const created = (payload: Record<string, unknown>, unit: unknown) =>
        asTable(
            widgetFromComponent({
                ...frame('table', payload),
                fact_summary: { ...facts, unit: unit as FactSummary['unit'] },
            }),
        );

    for (const [from, to] of [
        ['USD', composedUnit],
        [composedUnit, eurosPerPerson],
        [eurosPerPerson, 'USD'],
    ]) {
        const revised = asTable(
            reviseWidget(created(tableWith(from), from), {
                ...revisedFrame(2, tableWith(to)),
                fact_summary: { ...facts, unit: to as FactSummary['unit'] },
            }),
        );

        assert.deepEqual(view(revised), view(created(tableWith(to), to)));

        const bare = asTable(
            reviseWidget(created(tableWith(from), from), {
                ...revisedFrame(2, { ...tableWith(to), provenance: null }),
                fact_summary: { ...facts, unit: to as FactSummary['unit'] },
            }),
        );

        assert.equal(bare.info?.unit, created(tableWith(to), to).info?.unit);
    }

    // The catalogue's own table fixture.
    const fixture = created(envelopeComposedUnitTable, composedUnit);

    assert.equal(
        fixture.data?.rows[0]?.at(-1),
        'US Dollar (constant 2023 prices) per Total population',
    );
});

const INFO_UNITS: [string, unknown, string | null][] = [
    ['a label', 'USDollar', 'US Dollar'],
    [
        'a structured unit',
        { currency: 'USD', magnitude: 'millions', prices: 'constant', base_year: 2023 },
        'US Dollar, millions, constant 2023 prices',
    ],
    ['a malformed composed unit', { numerator: 'USDollar', denominator: null }, null],
    ['none', null, null],
];

for (const [name, unit, expected] of INFO_UNITS) {
    test(`More Info: the fact summary's unit, ${name}`, () => {
        assert.equal(statWithUnit(unit).info?.unit, expected);
    });
}

const statCard = (component: Record<string, unknown> = {}) =>
    envelope({
        type: 'stat_card',
        title: { text: 'Malaria grants to Ethiopia', authorship: 'model' },
        value: 441.9,
        label: 'Malaria grant disbursements to Ethiopia',
        period: '2024',
        unit: { currency: 'USD', magnitude: 'millions', prices: 'constant', base_year: 2023 },
        change: { derivation: 'percent_change', basis: ['2023', '2024'], value: 1.89 },
        ...component,
    });

test('stat card: value, unit, period and change come from the payload', () => {
    const widget = asStat(widgetFromComponent(frame('stat_card', statCard())));

    assert.equal(widget.label, 'Malaria grants to Ethiopia');
    assert.equal(widget.value, '441.9M');
    assert.equal(widget.unit, 'US Dollar');
    assert.deepEqual(keyNumberFace(widget), {
        amount: '441.9M',
        suffix: '',
        caption: 'US Dollar · constant 2023 prices · 2024 · +1.9% from 2023',
    });
    assert.deepEqual(widget.ref, { component_id: 'cmp_test', revision: 1 });
    assert.deepEqual(widget.data, {
        columns: SERIES_COLUMNS,
        rows: [
            [
                'Malaria grant disbursements to Ethiopia',
                '2024',
                441.9,
                'USD millions (constant 2023)',
            ],
        ],
    });
});

test('stat card: a difference change, and a card that asked for none', () => {
    const difference = asStat(
        widgetFromComponent(
            frame(
                'stat_card',
                statCard({
                    value: 1_250_000,
                    unit: 'Person',
                    change: { derivation: 'difference', basis: ['2020', '2024'], value: -40_000 },
                }),
            ),
        ),
    );

    assert.deepEqual(
        [difference.value, difference.unit, keyNumberFace(difference).caption],
        ['1.3M', 'Person', 'Person · 2024 · −40.0K from 2020'],
    );

    const plain = asStat(widgetFromComponent(frame('stat_card', statCard({ change: undefined }))));

    assert.equal(keyNumberFace(plain).caption, 'US Dollar · constant 2023 prices · 2024');
});

test('stat card: the older payload falls back to the fact summary headline', () => {
    const widget = asStat(widgetFromComponent(frame('stat_card', oldCreated)));

    assert.equal(widget.value, '64.0K');
    assert.deepEqual(keyNumberFace(widget), { amount: '64.0K', suffix: '', caption: '' });
});

test('a payload without a resolved component draws the fact-summary sketch', () => {
    const widget = asChart(widgetFromComponent(frame('line_chart', oldCreated)));

    assert.deepEqual(widget.categories, ['2015', '2023']);
    assert.deepEqual(widget.series, [
        { label: 'United States', values: [60_000, 64_000] },
        { label: 'Germany', values: [30_000, 37_000] },
    ]);
    assert.deepEqual(widget.data?.rows, [
        ['United States', '2015', 60_000, null],
        ['United States', '2023', 64_000, null],
        ['Germany', '2015', 30_000, null],
        ['Germany', '2023', 37_000, null],
    ]);

    // As a table the sketch runs periods down and series across, and says so.
    const table = asTable(widgetFromComponent(frame('table', oldCreated)));

    assert.deepEqual(table.columns, ['Period', 'United States', 'Germany']);
    assert.equal(table.series, true);

    // Redrawn from a payload table, the sketch's series flag goes with its
    // cells: the payload's dimension columns stay across and its period
    // stays a period.
    const columns = [
        { key: 'donor', label: 'Donor' },
        { key: 'recipient', label: 'Recipient' },
        { key: 'sector', label: 'Sector' },
        { key: 'channel', label: 'Channel of delivery' },
        { key: 'period', label: 'Period' },
        { key: 'value', label: 'Value' },
    ];
    const redrawn = asTable(
        reviseWidget(table, {
            ...revisedFrame(2),
            payload: envelope({
                type: 'table',
                title,
                columns,
                rows: [
                    {
                        series_id: 's_x',
                        dimensions: {
                            donor: 'United States',
                            recipient: 'Democratic Republic of the Congo',
                            sector: 'Basic health care',
                            channel: 'Multilateral organisations',
                        },
                        period: '2023',
                        source_ref: SOURCE,
                        unit: 'USD',
                        value: 64_000,
                    },
                ],
            }),
        }),
    );

    assert.equal(redrawn.series, undefined);
    assert.deepEqual(
        redrawn.columns,
        columns.map(({ label }) => label),
    );
    assert.equal(tableDisplay(redrawn).transposed, false);
});

test('a revision redraws from its payload', () => {
    const drawn = asChart(widgetFromComponent(frame('bar_chart', entityBarChart)));
    const narrowed = envelope({
        ...entityBarChart.component,
        title: { text: 'Top 3 donors', authorship: 'model' },
        series: DONORS.slice(0, 3).map(([label, value]) =>
            series(label, [{ period: '2023', value }]),
        ),
    });
    const revised = asChart(reviseWidget(drawn, revisedFrame(2, narrowed)));

    // A comparison names its period in the title: the axis carries the
    // places, so the moment has nowhere else to go (see studio/comparison).
    assert.equal(revised.title, 'Top 3 donors, 2023');
    assert.equal(revised.horizontal, true);
    assert.deepEqual(revised.categories, ['United States', 'Germany', 'EU Institutions']);
    assert.deepEqual(revised.series, [{ label: '2023', values: [64_000, 37_000, 26_000] }]);
    assert.equal(revised.data?.rows.length, 3);
    assert.deepEqual(revised.ref, { component_id: 'cmp_test', revision: 2 });
});

test('a chart of ranks is marked as one, and a revision whose payload does not say so clears it', () => {
    const ranks = { ...entityBarChart, ordinal: true };
    const drawn = asChart(widgetFromComponent(frame('bar_chart', ranks)));
    const amounts = reviseWidget(drawn, revisedFrame(2, entityBarChart));

    assert.equal(drawn.ordinal, true);
    assert.equal('ordinal' in asChart(amounts), false);
    assert.equal(asChart(reviseWidget(amounts, revisedFrame(3, ranks))).ordinal, true);
});

test('a chart keeps the log scale and the bounds its author fixed, and a revision without them clears them', () => {
    const axis = (stated: object) =>
        envelope({
            type: 'line_chart',
            title,
            series: [series('Kenya', [{ period: '2023', value: 40 }])],
            y_axis: { label: 'ODA', ...stated },
        });
    const drawn = asChart(
        widgetFromComponent(
            frame('line_chart', axis({ scale: 'log', range: { min: 10, max: null } })),
        ),
    );

    assert.deepEqual(drawn.valueAxis, { log: true, min: 10 });
    assert.equal(
        'valueAxis' in
            reviseWidget(
                drawn,
                revisedFrame(2, axis({ scale: 'linear', range: { min: null, max: null } })),
            ),
        false,
    );

    const { component } = entityBarChart;
    const bars = envelope({
        ...component,
        value_axis: { scale: 'linear', range: { min: 0, max: 100_000 } },
    });

    assert.deepEqual(asChart(reviseWidget(drawn, revisedFrame(3, bars))).valueAxis, {
        min: 0,
        max: 100_000,
    });
});

test('a revised chart takes its unit from the revised frame', () => {
    const drawn = asChart(
        widgetFromComponent({
            ...frame('bar_chart', entityBarChart),
            fact_summary: { ...facts, unit: 'USD' },
        }),
    );

    assert.equal(drawn.unit, 'USD');

    const revised = asChart(
        reviseWidget(drawn, {
            ...revisedFrame(2, entityBarChart),
            fact_summary: { ...facts, unit: eurosPerPerson as FactSummary['unit'] },
        }),
    );

    assert.equal(revised.unit, 'Euro (constant 2020 prices) per Total population');
});

test('a revision without a payload keeps the title, drawing, values and ref it holds', () => {
    const drawn = asChart(widgetFromComponent(frame('bar_chart', entityBarChart)));
    // A fact summary whose first series label would read as a title.
    const renamed = { ...facts, series: [{ ...facts.series[0]!, label: 'Germany' }] };

    for (const payload of [null, undefined]) {
        const kept = reviseWidget(drawn, { ...revisedFrame(2, payload), fact_summary: renamed });

        assert.equal(kept, drawn);
    }

    const stat = asStat(widgetFromComponent(frame('stat_card', statCard())));

    assert.equal(reviseWidget(stat, revisedFrame(2, null)), stat);
});

test('a revised stat card takes its new value and change from the payload', () => {
    const stat = asStat(widgetFromComponent(frame('stat_card', statCard())));
    const revised = asStat(
        reviseWidget(
            stat,
            revisedFrame(
                2,
                statCard({
                    period: '2023',
                    value: 433.7,
                    change: { derivation: 'percent_change', basis: ['2022', '2023'], value: -2 },
                }),
            ),
        ),
    );

    assert.deepEqual(
        [revised.value, keyNumberFace(revised).caption],
        ['433.7M', 'US Dollar · constant 2023 prices · 2023 · −2% from 2022'],
    );
    assert.deepEqual(revised.data?.rows[0]?.slice(1, 3), ['2023', 433.7]);
    assert.deepEqual(revised.ref, { component_id: 'cmp_test', revision: 2 });
});

test('More Info: the citation and every source, licence normalised', () => {
    const created = frame('line_chart', entityBarChart);

    created.provenance.sources = [
        { id: SOURCE, name: 'OECD CRS', licence: 'CC BY 4.0', url: 'https://oecd.org/crs' },
        { id: 'src_wdi', name: 'World Bank WDI', licence: 'Not stated', retrieved: '2026-09-28' },
        { id: 'src_dc', name: 'dc/base/X', licence: 'unknown', url: '' },
    ];

    const { info } = asChart(widgetFromComponent(created));

    assert.equal(info?.citation, 'OECD CRS via ONE DFO');
    assert.deepEqual(info?.sources, [
        {
            id: SOURCE,
            name: 'OECD CRS',
            licence: 'CC BY 4.0',
            url: 'https://oecd.org/crs',
            retrieved: null,
        },
        {
            id: 'src_wdi',
            name: 'World Bank WDI',
            licence: null,
            url: null,
            retrieved: '2026-09-28',
        },
        { id: 'src_dc', name: 'dc/base/X', licence: null, url: null, retrieved: null },
    ]);
    assert.deepEqual([info?.sourceId, info?.licence], [SOURCE, 'CC BY 4.0']);
    assert.deepEqual(sourceLine(info!), { lead: 'Sources:', first: 'OECD CRS', more: 2 });
});

test('More Info: a new card carries no indicators, even from a fact summary that lists them', () => {
    const created = frame('line_chart', entityBarChart);
    const indicator = { id: 'dcid:Amount_Debt', name: 'Debt', description: 'Debt stocks.' };

    created.fact_summary = { ...facts, indicators: [indicator] } as FactSummary;

    const { info } = asChart(widgetFromComponent(created));

    assert.ok(info);
    assert.equal('indicators' in info, false);
});

test('a share card: its Percent unit puts "%" on the value axis, and it names both sources', () => {
    const created = {
        ...frame('line_chart', entityBarChart),
        fact_summary: {
            ...facts,
            unit: 'Percent',
            attribution: {
                label: 'World Bank IDS; World Development Indicators · 1 indicator(s)',
                source_count: 2,
                indicator_count: 1,
            },
        },
    };

    created.provenance.sources = [
        { id: 'provenance/WorldBankInternationalDebtStatistics', name: 'World Bank IDS' },
        { id: 'dc/base/WorldDevelopmentIndicators', name: 'World Development Indicators' },
    ].map((source) => ({ ...source, licence: 'CC BY 4.0' }));

    const chart = asChart(widgetFromComponent(created));

    assert.equal(figureText(5.333, chart.unit), '5.33%');
    assert.deepEqual(sourceLine(chart.info!), {
        lead: 'Sources:',
        first: 'World Bank IDS',
        more: 1,
    });
});

const CRS_DCID = 'dc/base/OECD_CRS';

// The platform's provenance names each source by a minted `src_` id and the
// graph dcid as `ref`; the harness's names it by the dcid alone.
const platformProvenance = {
    inputs: [{ spec_id: 'ops_1a2b', content_version: 'ocv_3c4d' }],
    sources: [
        {
            id: SOURCE,
            ref: CRS_DCID,
            name: 'OECD CRS',
            licence: 'OECD Terms and Conditions',
            url: 'https://oecd.org/crs',
        },
    ],
    freshness: { data_through: '2024', last_refreshed: '2026-10-01' },
    citation: 'OECD CRS, platform citation',
};

const harnessSources = [{ id: CRS_DCID, name: 'OECD_CRS', licence: 'not stated by the platform' }];

test('More Info: a created card reads the payload provenance when its sources carry a ref', () => {
    const created = frame('bar_chart', { ...entityBarChart, provenance: platformProvenance });

    created.provenance.sources = harnessSources;

    const { info } = asChart(widgetFromComponent(created));

    assert.equal(info?.citation, 'OECD CRS, platform citation');
    assert.deepEqual(
        [info?.sourceId, info?.licence, info?.dataThrough, info?.lastRefreshed],
        [CRS_DCID, 'OECD Terms and Conditions', '2024', '2026-10-01'],
    );
    assert.deepEqual(
        info?.sources?.map((source) => [source.id, source.licence, source.url]),
        [[CRS_DCID, 'OECD Terms and Conditions', 'https://oecd.org/crs']],
    );
});

test('More Info: a source card lists the payload provenance sources with their licence', () => {
    const created = frame('source_card', {
        ...envelope({ type: 'source_card' }),
        provenance: platformProvenance,
    });

    created.provenance.sources = harnessSources;

    assert.equal(
        (widgetFromComponent(created) as TextWidget).body,
        'OECD CRS (OECD Terms and Conditions)',
    );
});

// The recorded WDI card: payload sources without a ref, null payload freshness.
const recordedCreated = (payloadProvenance: Record<string, unknown>): ComponentCreated => ({
    ...frame('line_chart', { ...envelopeCreated, provenance: payloadProvenance }),
    provenance: envelopeCreatedFrameProvenance,
});

test('More Info: payload sources without a ref keep the frame provenance and its dcids', () => {
    const { info } = asChart(widgetFromComponent(recordedCreated(envelopeCreated.provenance)));

    assert.equal(info?.citation, 'WorldDevelopmentIndicators');
    assert.deepEqual(
        info?.sources?.map((source) => [source.id, source.name]),
        [['dc/base/WorldDevelopmentIndicators', 'WorldDevelopmentIndicators']],
    );
    assert.deepEqual([info?.dataThrough, info?.lastRefreshed], ['2023', '2026-09-28']);
});

test("More Info: a payload provenance with null freshness keeps the frame's freshness", () => {
    const [source] = envelopeCreated.provenance.sources;
    const { info } = asChart(
        widgetFromComponent(
            recordedCreated({
                ...envelopeCreated.provenance,
                sources: [{ ...source, ref: 'dc/base/WorldDevelopmentIndicators' }],
            }),
        ),
    );

    assert.equal(info?.citation, envelopeCreated.provenance.citation);
    assert.deepEqual(
        info?.sources?.map((source) => [source.id, source.name]),
        [['dc/base/WorldDevelopmentIndicators', 'dc/base/WorldDevelopmentIndicators']],
    );
    assert.deepEqual([info?.dataThrough, info?.lastRefreshed], ['2023', '2026-09-28']);
});

test('More Info: a revised payload brings its own citation and sources', () => {
    const drawn = asChart(widgetFromComponent(frame('bar_chart', entityBarChart)));
    const revised = asChart(
        reviseWidget(
            drawn,
            revisedFrame(2, { ...entityBarChart, provenance: envelopeCreated.provenance }),
        ),
    );

    assert.equal(revised.info?.citation, envelopeCreated.provenance.citation);
    assert.deepEqual(
        revised.info?.sources?.map((source) => [source.id, source.licence, source.url]),
        [['src_dc_base_worlddevelopmentindicators_9957fdf7', null, null]],
    );
});

test('warnings: a card states those of its version, an overlap first, on its face and in More Info', () => {
    const overlap = {
        code: 'places_or_donors_overlap',
        severity: 'warn',
        detail: 'Kenya is counted twice: World includes it.',
    };
    const official = { code: 'official_donors_read', severity: 'info', detail: 'Donors: some.' };
    const other = { code: 'some_new_code', severity: 'info', detail: 'Read this with care.' };
    const gap = { ...official, kind: 'coverage_gap', detail: 'Donors: some, for Kenya.' };
    const payload = {
        ...entityBarChart,
        provenance: { ...entityBarChart.provenance, sources: [], warnings: [gap] },
    };
    const created = frame('bar_chart', payload);
    const drawn = widgetFromComponent({ ...created, warnings: [other, official, overlap] })!;
    const face = (widget: Widget) => faceCaveatsOf((widget as ChartWidget).info);
    const stated = face(drawn);

    // The gap the payload words is stated once, in the payload's words.
    assert.deepEqual(stated, [overlap.detail, gap.detail, other.detail]);

    const panel = legacyPanel(asChart(drawn).info!);

    assert.deepEqual(panel.blocks.flatMap(({ items }) => items).toSorted(), stated.toSorted());

    // A revision's list replaces the card's; an empty or absent one clears it.
    const revised = (warnings?: ComponentRevised['warnings']) =>
        face(reviseWidget(drawn, { ...revisedFrame(2, payload), ...(warnings && { warnings }) }));

    assert.deepEqual(revised([overlap]), stated.slice(0, 2));
    assert.deepEqual(revised([]), [gap.detail]);
    assert.deepEqual(revised(), [gap.detail]);

    // A card saved with no such field draws as its gaps alone.
    assert.deepEqual(face(widgetFromComponent(created)!), [gap.detail]);
});

test('unit change: the offer goes when the redrawn frame reads another spec than the offer', () => {
    const offer = {
        currencies: [{ code: 'USD', name: 'US dollars', prices: ['current' as const] }],
        presets: ['USD'],
        start: { currency: 'USD', prices: 'current' as const },
    };
    const table = (spec_id: string) => ({
        ...envelope({
            type: 'table',
            title,
            columns: [{ key: 'period', label: 'Period' }],
            rows: [{ series_id: 's_x', period: '2020', source_ref: SOURCE, value: 1 }],
        }),
        provenance: { inputs: [{ spec_id, content_version: 'cv_1' }] },
    });
    const drawn = asTable(
        widgetFromComponent({
            ...frame('table', table('spec_a')),
            unit_change: { spec_id: 'spec_b', offer },
        }),
    );

    assert.equal(
        asTable(reviseWidget(drawn, revisedFrame(2, table('spec_a')))).unitChange,
        undefined,
    );
    assert.ok(asTable(reviseWidget(drawn, revisedFrame(2, table('spec_b')))).unitChange);
});

test('card offers: a revision that names card_changes sets that offer, null removes it, and one that names none keeps the created offers while they read its frame', () => {
    const offer = {
        currencies: [{ code: 'USD', name: 'US dollars', prices: ['current' as const] }],
        presets: ['USD'],
        start: { currency: 'USD', prices: 'current' as const },
    };
    const table = (spec_id: string) => ({
        ...envelope({
            type: 'table',
            title,
            columns: [{ key: 'period', label: 'Period' }],
            rows: [{ series_id: 's_x', period: '2020', source_ref: SOURCE, value: 1 }],
        }),
        provenance: { inputs: [{ spec_id, content_version: 'cv_1' }] },
    });
    const drawn = asTable(
        widgetFromComponent({
            ...frame('table', table('spec_a')),
            unit_change: { spec_id: 'spec_a', offer },
            card_changes: { spec_id: 'spec_a' },
        }),
    );

    assert.deepEqual(drawn.unitChange, { spec_id: 'spec_a', offer });
    assert.deepEqual(drawn.cardChanges, { spec_id: 'spec_a' });
    assert.equal(
        asTable(widgetFromComponent(frame('table', table('spec_a')))).unitChange,
        undefined,
    );

    for (const [name, reads, members, unitChange, cardChanges] of [
        ['absent, same spec', 'spec_a', {}, drawn.unitChange, drawn.cardChanges],
        ['absent, another spec', 'spec_b', {}, undefined, undefined],
        [
            'present',
            'spec_b',
            { card_changes: { spec_id: 'spec_b' } },
            undefined,
            { spec_id: 'spec_b' },
        ],
        // `null` removes the years and places offer and leaves the unit offer.
        ['null', 'spec_a', { card_changes: null }, drawn.unitChange, undefined],
        // A card_changes without a spec_id, as read off the wire, narrows to
        // none, so it removes the offer.
        [
            'malformed',
            'spec_a',
            JSON.parse('{"card_changes": {"window": {}}}'),
            drawn.unitChange,
            undefined,
        ],
    ] as const) {
        const revised = asTable(
            reviseWidget(drawn, { ...revisedFrame(2, table(reads)), ...members }),
        );

        assert.deepEqual(revised.unitChange, unitChange, name);
        assert.deepEqual(revised.cardChanges, cardChanges, name);
    }
});

test("a revise takes its period fields from the frame's fact summary", () => {
    const latestFive: FactSummary = {
        ...facts,
        window: null,
        period_mode: 'rolling',
        period_start: '2020',
        period_end: '2024',
        latest_periods: 5,
        period_grain: 'year',
    };
    const fixed: FactSummary = {
        ...facts,
        window: null,
        period_mode: 'fixed',
        period_start: '2015',
        period_end: '2024',
        period_grain: 'year',
    };
    const columns = [
        { key: 'donor', label: 'Donor' },
        { key: 'period', label: 'Period' },
        { key: 'value', label: 'Value' },
    ];
    const table = envelope({
        type: 'table',
        title,
        columns,
        rows: [{ dimensions: { donor: 'Germany' }, period: '2024', unit: 'USD', value: 1 }],
    });
    const drawn = asTable(
        widgetFromComponent({ ...frame('table', table), fact_summary: latestFive }),
    );

    assert.deepEqual(drawn.info && periodRow(drawn.info), {
        label: 'Years',
        value: 'Latest 5 years (2020–2024)',
    });

    // The revise's payload carries no provenance, so the card keeps its info
    // with the new frame's period fields in place of its own.
    const revised = asTable(
        reviseWidget(drawn, { ...revisedFrame(2, table), fact_summary: fixed }),
    );

    assert.equal(revised.info?.latestPeriods, undefined);
    assert.deepEqual(revised.info && periodRow(revised.info), {
        label: 'Years',
        value: '2015–2024',
    });

    const back = asTable(
        reviseWidget(revised, { ...revisedFrame(3, table), fact_summary: latestFive }),
    );

    assert.deepEqual(back.info && periodRow(back.info), {
        label: 'Years',
        value: 'Latest 5 years (2020–2024)',
    });
});
