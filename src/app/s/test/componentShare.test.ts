import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';
import { createElement, type FunctionComponent, useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { componentOf, type Component } from '../../../lib/components/client.ts';
import { SPAN_DEFAULT } from '../../../components/organisms/Studio/canvas/layout.ts';
import { DATASET_FORMATS } from '../../../lib/search/searchClient.ts';
import { warningsOf } from '../../../lib/search/v2/warnings.ts';
import type { componentEmbedOf as ComponentEmbedOf } from '../../../components/organisms/ComponentShare/ComponentEmbed.tsx';
import type { CardInfo, ChartWidget } from '../../../lib/chat/widgets.ts';
import { DEFAULT_THEME, deriveTheme } from '../../../lib/studio/theme.ts';

let cells = 24;
// Whether the page is past its server HTML, on a wide screen.
let mounted = false;
// The card whose More Info is open, which the board's own state holds in a browser.
let opened: string | null = null;
// Whether the More Info of a card in the column is open, which the card's own state holds.
let columnInfo = false;
let ComponentShare: FunctionComponent<{ component: Component }>;
let componentEmbedOf: typeof ComponentEmbedOf;
let ComponentEmbed: FunctionComponent<{
    component: Component;
    citeAs: string;
    footHost: boolean;
}>;

test.before(async () => {
    const { outputFiles } = await build({
        stdin: {
            contents: "export * from './ComponentShare'; export * from './ComponentEmbed';",
            resolveDir: fileURLToPath(
                new URL('../../../components/organisms/ComponentShare', import.meta.url),
            ),
        },
        bundle: true,
        write: false,
        platform: 'node',
        format: 'cjs',
        // The one React the renderer below uses too, since a hook needs its own.
        external: ['react', 'react/jsx-runtime'],
        jsx: 'automatic',
        loader: { '.scss': 'empty' },
        plugins: [
            {
                name: 'stub-cards-and-image',
                setup(build) {
                    build.onResolve(
                        {
                            filter: /^(?:next\/image|@\/components\/molecules\/Modal\/Modal|@\/components\/organisms\/Studio\/canvas\/Whiteboard|\.\/(?:ChartCard|TableCard|TextCard|LivePlaceholder))$/,
                        },
                        ({ path }) => ({
                            path,
                            namespace: 'stub',
                        }),
                    );
                    // The dot's classes are its colour.
                    build.onLoad({ filter: /LiveNote\.module\.scss$/ }, () => ({
                        contents: 'export default new Proxy({}, { get: (_, name) => name })',
                    }));
                    build.onLoad({ filter: /\.svg$/ }, () => ({
                        contents: 'export default () => null',
                    }));
                    // A card says which it is, and the columns of its table.
                    build.onLoad({ filter: /.*/, namespace: 'stub' }, ({ path }) => ({
                        resolveDir: import.meta.dirname,
                        contents: `import { createElement } from 'react';
                            export default ({ src, alt, line, spark, widget, open, children, ...board }) =>
                                ${JSON.stringify(path.endsWith('/Modal'))}
                                    ? open && createElement('dialog', null, children)
                                    : ${JSON.stringify(path.endsWith('/Whiteboard'))}
                                    ? ((globalThis.openCardInfo = board.onCardInfo),
                                      createElement('pre', null, JSON.stringify(board)))
                                    : ${JSON.stringify(path)} === 'next/image'
                                    ? createElement('img', { src, alt })
                                    : createElement(
                                          'figure',
                                          null,
                                          ${JSON.stringify(path)} === './TableCard'
                                              ? 'table:' + widget.columns.join()
                                              : (line ? 'line' : 'bar') + (spark ? ' spark' : ''),
                                      );`,
                    }));
                },
            },
        ],
    });
    const nodeRequire = createRequire(import.meta.url);
    // React, with the width a shared card starts at, in cells, set to `cells`.
    const react = {
        ...nodeRequire('react'),
        useState: (initial: unknown) => {
            const state = useState(initial === 24 ? cells : initial);

            if (initial === null) return [opened, (id: string | null) => (opened = id)];

            return initial === false && columnInfo ? [true, state[1]] : state;
        },
        useSyncExternalStore: (_: unknown, client: () => boolean, server: () => boolean) =>
            mounted ? client() : server(),
    };
    const built = {
        exports: {} as {
            ComponentShare: typeof ComponentShare;
            ComponentEmbed: typeof ComponentEmbed;
            componentEmbedOf: typeof ComponentEmbedOf;
        },
    };

    new Function('require', 'module', 'exports', outputFiles[0].text)(
        (id: string) => (id === 'react' ? react : nodeRequire(id)),
        built,
        built.exports,
    );
    ({ ComponentShare, ComponentEmbed, componentEmbedOf } = built.exports);
});

const common = { revision: 1, published: true, created_at: '2026-12-17T00:00:00Z' };
const rendered = (body: object): string => {
    const component = componentOf(body);

    assert.ok(component);

    return renderToStaticMarkup(createElement(ComponentShare, { component }));
};

test('an item served as an id says what a reader may do about it, each time the page shows it', () => {
    const [item, other] = ['comp_00000000000000000000000002', 'comp_00000000000000000000000003'];
    const items = [item, item, other, other, other];
    const page = componentOf({
        ...common,
        id: 'comp_00000000000000000000000001',
        kind: 'page',
        live: true,
        items,
        problems: [
            { pointer: '/items/0', code: 'service_unavailable', action: 'retry' },
            { pointer: '/items/1', code: 'select_limit_exceeded', action: 'fix' },
            { pointer: '/items/2', code: 'version_withdrawn', action: 'stop' },
            { pointer: '/items/3', code: 'not_found', action: 'stop' },
        ],
    });

    assert.ok(page);

    const html = renderToStaticMarkup(createElement(ComponentShare, { component: page }));
    const said = [...html.matchAll(/<p>([^<]+)<\/p>/g)].map(([, text]) => text);

    assert.equal(said.length, items.length);
    assert.match(said[0] ?? '', /try again/i);
    assert.match(said[1] ?? '', /too large/);
    // A reader does not learn which of these an item is.
    assert.equal(new Set(said.slice(2)).size, 1);
    assert.equal(new Set(said).size, 3);
});

test('an unavailable saved component occupies its page slot without exposing its ID', () => {
    const unavailableId = 'comp_00000000000000000000000002';
    const html = rendered({
        ...common,
        id: 'comp_00000000000000000000000001',
        kind: 'page',
        live: true,
        items: [
            { ...common, id: 'comp_00000000000000000000000003', kind: 'note', title: 'First card' },
            unavailableId,
            {
                ...common,
                id: 'comp_00000000000000000000000004',
                kind: 'table',
                title: 'Last card',
                source: { version: 'cv_a1' },
                payload: {
                    rows: [
                        { stat_var: 'sv1', stat_var_label: 'Aid', time_period: '2020', value: 42 },
                        { stat_var: 'sv2', stat_var_label: null, time_period: '2020', value: 7 },
                    ],
                },
            },
        ],
    });

    assert.ok(!html.includes(unavailableId));
    assert.match(html, /First card<\/h2><\/section><p>[^<]+<\/p><section><h2>Last card/);
    assert.match(html, /href="[^"]*slot=3"/);
    // A variable shows by its name, and by its id only where it has none.
    assert.match(html, /<td>Aid<\/td>/);
    assert.match(html, /<td>sv2<\/td>/);
    assert.ok(!html.includes('sv1'));
});

test('a component of a kind the site does not know shows its image, or its id without one', () => {
    const id = 'comp_00000000000000000000000005';
    const image = `/v2/components/${id}?format=png`;
    const unknown = { ...common, id, kind: 'map' };

    assert.match(
        rendered({ ...unknown, links: { image } }),
        new RegExp(`<img src="${image.replace('?', '\\?')}" alt="${id}"/>`),
    );
    assert.match(rendered(unknown), new RegExp(`<p>${id}</p>`));
    // A known kind shows its own members, and neither.
    const note = rendered({ ...unknown, kind: 'note', text: 'Notes', links: { image } });

    assert.ok(note.includes('Notes') && !note.includes(id));
});

test('a citation links the version it cites, at an http address alone', () => {
    const citation = { ...common, id: 'comp_00000000000000000000000006', kind: 'citation' };
    const cite = 'https://site.test/v/cv_a1';

    assert.ok(rendered({ ...citation, cite_as: cite }).includes(`<a href="${cite}">${cite}</a>`));
    assert.ok(!rendered({ ...citation, cite_as: 'javascript:alert(1)' }).includes('alert'));
});

const row = { stat_var: 'sv1', stat_var_label: 'Aid', time_period: '2020', value: 42 };
const drawn = (kind: string, rows: object[]) => ({
    ...common,
    id: 'comp_00000000000000000000000007',
    kind,
    source: { version: 'cv_a1' },
    payload: { rows },
});
const CSV_LINK = /data\.csv/;
const chartOf = (categories: string[]): ChartWidget => ({
    kind: 'chart',
    id: 'comp_00000000000000000000000007',
    chartType: 'line',
    title: 'Aid',
    categories,
    series: [{ label: 'Kenya', values: categories.map(() => 42) }],
});

test('a chart is drawn in its view, a line of one point as bars, and no image stands in for another view', () => {
    const image = `/v2/components/${chartOf([]).id}?format=png`;

    for (const [view, categories, card] of [
        [undefined, ['2019', '2020'], 'line'],
        ['line', ['2019', '2020'], 'line'],
        ['bar', ['2019', '2020'], 'bar'],
        ['table', ['2019', '2020'], 'table:,Kenya'],
        // A view the site does not know draws the kind.
        ['map', ['2019', '2020'], 'line'],
        [undefined, ['2020'], 'bar'],
        ['line', ['2020'], 'bar'],
    ] as const) {
        const component = componentOf({ ...drawn('line', [row]), view, links: { image } });

        assert.ok(component);

        const html = renderToStaticMarkup(
            createElement(ComponentShare, {
                component: { ...component, chart: chartOf([...categories]) },
            }),
        );

        assert.ok(html.includes(`<figure>${card}</figure>`), `${view} ${categories.length}`);

        const undrawn = renderToStaticMarkup(createElement(ComponentShare, { component }));

        assert.equal(undrawn.includes('<img'), view !== 'table' && view !== 'bar');
        assert.match(undrawn, /<table>/);
    }
});

test('a line keeps its axes and source on a narrow screen', (t) => {
    const component = componentOf(drawn('line', [row]));

    assert.ok(component);
    t.after(() => {
        cells = 24;
    });
    cells = 10;

    const html = renderToStaticMarkup(
        createElement(ComponentShare, {
            component: { ...component, chart: chartOf(['2019', '2020']) },
        }),
    );

    assert.match(html, /<figure>line</);
});

test('a card Studio draws has one heading, its first source and every gap on its face, and all in its More Info', (t) => {
    const component = componentOf({ ...drawn('key_number', [row]), title: 'Aid to Kenya' });
    const source = (name: string) => ({
        id: name,
        name,
        licence: null,
        url: null,
        retrieved: null,
    });

    assert.ok(component);

    const draw = () =>
        renderToStaticMarkup(
            createElement(ComponentShare, {
                component: {
                    ...component,
                    chart: {
                        kind: 'key_number',
                        id: component.id,
                        label: 'Aid to Kenya',
                        value: '42',
                        source: 'WDI, CRS, WDI',
                        info: {
                            label: 'WDI, CRS',
                            sourceId: 'WDI',
                            sourceName: 'WDI',
                            sourceCount: 2,
                            indicatorCount: 1,
                            years: null,
                            unit: null,
                            licence: null,
                            dataThrough: null,
                            lastRefreshed: null,
                            citation: null,
                            sources: [
                                source('WDI'),
                                source('CRS'),
                                { ...source('WDI'), id: 'WDI2' },
                            ],
                            leftOut: ['No data for 2019', 'No data for 2021'],
                        },
                    },
                },
            }),
        );

    const html = draw();

    assert.equal(html.match(/<h2[^>]*>Aid to Kenya<\/h2>/g)?.length, 1);
    assert.match(html, /<button[^>]*title="More Info">.*WDI<\/span> \+1 more</);
    assert.equal(html.match(/No data for 20(?:19|21)/g)?.length, 2);
    assert.doesNotMatch(html, /CRS|<dialog>/);

    columnInfo = true;
    t.after(() => {
        columnInfo = false;
    });

    const [, panel] = /<dialog>(.*)<\/dialog>/.exec(draw()) ?? [];

    for (const text of ['WDI', 'CRS', 'No data for 2019', 'No data for 2021']) {
        assert.equal(panel?.split(`>${text}<`).length, 2, text);
    }
});

test('a card links each format a Studio card offers, and the bundle', () => {
    const html = rendered({
        ...drawn('table', [row]),
        links: { version_data: '/v2/datasets/spec_a1/versions/cv_a1/data?format=csv' },
    });
    const links = [...html.matchAll(/<a href="([^"]*)" download="">([^<]*)/g)].map(
        ([, href, name]) => [
            name,
            new URLSearchParams(href!.split('?')[1]!.replaceAll('&amp;', '&')).get('format'),
        ],
    );

    assert.deepEqual(links, [
        ...DATASET_FORMATS.map(({ id, label }) => [`Data (${label})`, id === 'csv' ? null : id]),
        ['Version bundle', null],
    ]);
    // By the id, since the code answers with a redirect to it.
    const page = rendered({
        ...common,
        id: 'comp_00000000000000000000000008',
        kind: 'page',
        live: true,
        share_code: 'Code1234',
        items: [drawn('table', [row])],
    });

    assert.match(page, /\/s\/comp_00000000000000000000000008\/data\.csv/);
    assert.doesNotMatch(page, /Code1234/);
});

test('a card whose rows were not all read says so, and shows no table and no CSV link', () => {
    const unread = { ...row, time_period: undefined };
    const whole = rendered(drawn('table', [row]));

    assert.match(whole, /<table>/);
    assert.match(whole, CSV_LINK);
    assert.doesNotMatch(whole, /<p>/);

    for (const kind of ['table', 'key_number', 'line']) {
        for (const rows of [[row, unread], [unread]]) {
            const page = rendered({
                ...common,
                id: 'comp_00000000000000000000000008',
                kind: 'page',
                live: true,
                items: [drawn(kind, rows)],
            });

            for (const html of [rendered(drawn(kind, rows)), page]) {
                assert.equal(html.match(/<p>[^<]+<\/p>/g)?.length, 1, `${kind} ${rows.length}`);
                assert.doesNotMatch(html, /<table>/, kind);
                assert.doesNotMatch(html, CSV_LINK, kind);
            }
        }
    }

    // A card with no rows to show, and none left out, has nothing to say.
    assert.doesNotMatch(rendered(drawn('key_number', [])), /<p>/);

    // The chart that was read stands in for the rows.
    const component = componentOf(drawn('line', [row, unread]));

    assert.ok(component);

    const chart = { ...component, chart: chartOf(['2019', '2020']) };
    const html = renderToStaticMarkup(createElement(ComponentShare, { component: chart }));

    assert.match(html, /<figure>line</);
    assert.doesNotMatch(html, /<p>/);
    assert.doesNotMatch(html, CSV_LINK);
});

test('a card whose drawing was refused says so, with its values or without, and one that draws does not', () => {
    const asked = { select: { intent: {} } };
    const partly = />This card could not be loaded in full\. Its values are listed here\.</;
    const wholly = />This card could not be loaded\.</;

    for (const kind of ['line', 'table', 'key_number']) {
        const listed = rendered({ ...drawn(kind, [row]), ...asked });

        assert.match(listed, partly);
        assert.match(listed, /<table>/);
        assert.match(rendered({ ...drawn(kind, []), ...asked }), wholly);
    }

    const component = componentOf({ ...drawn('line', [row]), ...asked });

    assert.ok(component);

    const html = renderToStaticMarkup(
        createElement(ComponentShare, {
            component: { ...component, chart: chartOf(['2019', '2020']) },
        }),
    );

    assert.match(html, /<figure>line</);
    assert.doesNotMatch(html, /could not be loaded/);
});

test('a chart lists the warnings of its version, each sentence once, and one with none has no list', () => {
    const overlap = {
        code: 'places_or_donors_overlap',
        severity: 'warn',
        detail: 'Kenya comes into this figure twice, because World includes it.',
        params: {
            members: [
                { id: 'Earth', label: 'World' },
                { id: 'country/KEN', label: 'Kenya' },
            ],
            shared: { id: 'country/KEN', label: 'Kenya' },
            period: '2016',
        },
    };
    const notKept = {
        code: 'not_kept',
        severity: 'warn',
        detail: 'The data shown here is kept until 22 January 2027.',
        params: { version: 'cv_a1', expires_at: '2027-01-22T00:00:00Z' },
    };
    const unknown = { code: 'some_new_code', severity: 'odd', detail: 'Read this with care.' };
    const itemsOf = (html: string) =>
        [...html.matchAll(/<li>([^<]+)<\/li>/g)].map(([, sentence]) => sentence);
    const plain = rendered(drawn('bar', [row]));

    for (const [warnings, shown] of [
        [[overlap], [/Kenya.*World/]],
        [
            [overlap, notKept],
            [/Kenya.*World/, /22 January 2027/],
        ],
        [[unknown], [/^Read this with care\.$/]],
        [[unknown, unknown], [/^Read this with care\.$/]],
        // A code alone reads as words, and an entry the site cannot read is left out.
        [[{ code: 'some_new_code' }, null, { detail: 'No code' }], [/^Some new code$/]],
    ] as const) {
        const card = { ...drawn('bar', [row]), warnings };
        const page = {
            ...common,
            id: 'comp_00000000000000000000000008',
            kind: 'page',
            live: true,
            items: [card],
        };

        for (const html of [rendered(card), rendered(page)]) {
            const items = itemsOf(html);

            assert.equal(items.length, shown.length);
            shown.forEach((reading, index) => assert.match(items[index]!, reading));
            assert.doesNotMatch(html, /Earth|country\//);
        }
    }

    for (const warnings of [[], undefined, 'none']) {
        assert.equal(rendered({ ...drawn('bar', [row]), warnings }), plain);
    }

    assert.deepEqual(itemsOf(plain), []);
});

test('a page says how long its data is kept once, and each day where its charts differ', () => {
    const twice = 'Kenya comes into this figure twice, because World includes it.';
    const overlap = { code: 'places_or_donors_overlap', severity: 'warn', detail: twice };
    const none = 'The data shown here is not kept permanently.';
    const january = 'The data shown here is kept until 22 January 2027.';
    const february = 'The data shown here is kept until 3 February 2027.';
    const undated = { code: 'not_kept', severity: 'warn', detail: none };
    const until = (day: string) => ({
        ...undated,
        detail: day === '2027-01-22' ? january : february,
        params: { expires_at: `${day}T00:00:00Z` },
    });

    // The page's list, then each card's.
    for (const [page, cards, shown] of [
        [[undated], [[until('2027-01-22')]], [[], [january]]],
        [[until('2027-01-22')], [[until('2027-01-22')]], [[], [january]]],
        [[undated], [[overlap, until('2027-01-22')]], [[], [twice, january]]],
        [[undated, overlap], [[until('2027-01-22')]], [[twice], [january]]],
        [[undated], [[until('2027-01-22')], [until('2027-01-22')]], [[january], [], []]],
        [[undated], [[until('2027-01-22')], [until('2027-02-03')]], [[], [january], [february]]],
        // One chart's data is kept, so the day stays with the other.
        [[undated], [[until('2027-01-22')], []], [[], [january], []]],
        [[undated], [[until('2027-01-22')], [undated]], [[], [january], [none]]],
        [[undated], [[undated]], [[], [none]]],
        [[undated], [[]], [[none], []]],
        [[], [[until('2027-01-22')]], [[], [january]]],
        [[until('2027-02-03')], [[until('2027-01-22')]], [[february], [january]]],
    ] as const) {
        const html = rendered({
            ...common,
            id: 'comp_00000000000000000000000008',
            kind: 'page',
            live: true,
            warnings: page,
            items: cards.map((warnings) => ({ ...drawn('bar', [row]), warnings })),
        });
        const lists = html
            .split('<section>')
            .map((part) =>
                [...part.matchAll(/<li>([^<]+)<\/li>/g)].map(([, sentence]) => sentence),
            );

        assert.deepEqual(lists, shown);
    }
});

test('a row with no variable name shows its id, whether the name is null or left out', () => {
    const unnamed = (stat_var_label: null | undefined) => ({
        ...row,
        stat_var: 'sv2',
        stat_var_label,
    });

    for (const others of [[], [row]]) {
        const html = rendered(drawn('table', [...others, unnamed(undefined)]));

        assert.match(html, /<td>sv2<\/td>/);
        assert.match(html, CSV_LINK);
        assert.equal(html, rendered(drawn('table', [...others, unnamed(null)])));
    }
});

test('two variables that share a name show their ids beside it', () => {
    const html = rendered(drawn('table', [row, { ...row, stat_var: 'sv2' }]));

    assert.match(html, /<td>Aid \(sv1\)<\/td>/);
    assert.match(html, /<td>Aid \(sv2\)<\/td>/);
});

const INFO: CardInfo = {
    label: '',
    sourceId: null,
    sourceName: 'World Development Indicators',
    sourceCount: 2,
    // Two series of one source list it twice.
    sources: [
        'World Development Indicators',
        'Creditor Reporting System',
        'World Development Indicators',
    ].map((name) => ({
        id: null,
        name,
        licence: null,
        url: 'https://example.org/',
        retrieved: null,
    })),
    leftOut: ['Kenya has no value for 2023.'],
    indicatorCount: 1,
    years: null,
    unit: null,
    licence: null,
    dataThrough: null,
    lastRefreshed: null,
};

test('a page with a layout is drawn on the board, each card in its place, with its files under it', () => {
    const withdrawn = 'comp_00000000000000000000000009';
    const select = { intent: { type: 'line_chart' } };
    const page = componentOf({
        ...common,
        id: 'comp_00000000000000000000000001',
        kind: 'page',
        live: true,
        items: [
            // It follows its dataset and may not be the latest; a card that says nothing is not.
            { ...drawn('line', [row]), select, drawn_on: { version: 'cv_a1', stale: true } },
            withdrawn,
            { ...common, id: 'comp_00000000000000000000000008', kind: 'note', text: 'Notes' },
            { ...drawn('bar', [row]), title: 'Debt', select },
        ],
        layout: [
            { place: 'new_line', width: 30, height: 25, plot_ratio: 1.5 },
            { place: 'beside', width: 16, height: 9 },
            { place: 'below', width: 16 },
            { place: 'new_line', width: 20, height: 12 },
        ],
    });

    assert.ok(page);

    const [first] = page.items;

    assert.ok(typeof first !== 'string');
    first.warnings = warningsOf([
        { code: 'reporters_summed', severity: 'warn', detail: 'Reporters overlap.' },
        { code: 'empty_result', severity: 'warn', detail: 'No value for 2022.' },
    ]);
    first.chart = {
        ...chartOf(['2020', '2021']),
        info: { ...INFO, warnings: first.warnings },
    };

    const last = page.items[3];

    assert.ok(typeof last === 'object');
    last.warnings = warningsOf([
        { code: 'reporters_summed', severity: 'warn', detail: 'Debt overlaps.' },
    ]);

    const html = (component: Component) =>
        renderToStaticMarkup(createElement(ComponentShare, { component }));
    const board = (component: Component) =>
        /<pre>(.*)<\/pre>/.exec(html(component))?.[1].replaceAll('&quot;', '"');

    const behind = 'Data may not be the latest';

    // The server sends the column, and the room the board will take.
    assert.match(html(page), /--rows:\d+/);
    assert.match(html(page), /line<\/figure>/);
    assert.equal(board(page), undefined);

    Object.assign(globalThis, { window: { matchMedia: () => ({ matches: false }) } });
    mounted = true;

    try {
        const props = JSON.parse(board(page) ?? '');

        assert.deepEqual(props.initialOrder, [[['card-1'], ['card-2', 'card-3']], [['card-4']]]);
        assert.deepEqual(Object.entries(props.initialLayout as Record<string, object>), [
            ['card-1', { col: 0, row: 0, w: 30, h: 25 }],
            ['card-2', { col: 31, row: 0, w: 16, h: 9 }],
            ['card-3', { col: 31, row: 10, w: 16, h: SPAN_DEFAULT.text.h }],
            ['card-4', { col: 0, row: 26, w: 20, h: 12 }],
        ]);
        assert.deepEqual(new Set(Object.values(props.initialMine)), new Set(['moved']));
        assert.deepEqual(props.initialPads, {});
        // No card has spare cells, so each takes the height of its content.
        assert.deepEqual(props.fromContent, ['card-1', 'card-2', 'card-3', 'card-4']);
        assert.deepEqual(props.ratios, { 'card-1': 1.5 });
        assert.deepEqual(
            props.widgets.map(({ id, kind }: { id: string; kind: string }) => [id, kind]),
            [
                ['card-1', 'chart'],
                ['card-2', 'table'],
                ['card-3', 'text'],
                ['card-4', 'table'],
            ],
        );
        // The card that may not be the latest says so itself, and no line above does.
        assert.deepEqual(props.staleLines, { 'card-1': behind });
        assert.ok(!html(page).split('<pre>')[0]?.includes(behind));
        // The withdrawn card and the one whose drawing was not read say so in their boxes.
        assert.deepEqual(Object.keys(props.unavailable), ['card-2', 'card-4']);
        assert.ok(!html(page).includes(withdrawn));
        // A drawn card carries its warnings to the board, which folds them to one line.
        assert.deepEqual(
            props.widgets[0].info.warnings.map(({ code }: { code: string }) => code),
            ['reporters_summed', 'empty_result'],
        );
        const files = html(page).split('</pre>')[1];
        const stated = [
            behind,
            'Kenya has no value for 2023.',
            'Reporters overlap.',
            'No value for 2022.',
            'World Development Indicators',
            'Creditor Reporting System',
        ];

        // The card's line opens its More Info, which lists every warning and source, each once, and
        // the rows under the board leave them to it.
        assert.doesNotMatch(files, /<dialog>/);
        (globalThis as { openCardInfo?: (id: string) => void }).openCardInfo?.('card-1');

        const [, panel, rows] = /<dialog>(.*)<\/dialog>(.*)/.exec(html(page)) ?? [];

        opened = null;

        for (const text of stated) {
            assert.equal(panel?.split(text).length, 2, text);
            assert.ok(!rows?.includes(text), text);
        }

        // The card that could not be drawn has no More Info, so its row has its warnings.
        assert.match(files, /Debt.*Debt overlaps\./);
        // Each data card has a row of files, and the unread card's values follow its own.
        assert.deepEqual(
            [...files.matchAll(/<th scope="row">([^<]*)/g)].map(([, title]) => title),
            ['Aid', 'Debt'],
        );
        assert.match(files, /slot=1.*Debt.*slot=4.*<td>Aid<\/td>/);

        // A page with no layout, or with a card the board has no form for, is one column.
        const cite = componentOf({ ...common, id: withdrawn, kind: 'citation' });

        assert.ok(cite);

        for (const column of [
            { ...page, layout: null },
            { ...page, items: [...page.items.slice(1), cite] },
        ]) {
            assert.equal(board(column), undefined);
            assert.doesNotMatch(html(column), /--rows/);
        }
    } finally {
        mounted = false;
        opened = null;
        Reflect.deleteProperty(globalThis, 'openCardInfo');
        Reflect.deleteProperty(globalThis, 'window');
    }
});

test('the column and the board of a page take the same widgets', () => {
    const select = { intent: { type: 'line_chart' } };
    const page = componentOf({
        ...common,
        id: 'comp_00000000000000000000000001',
        kind: 'page',
        live: true,
        warnings: [{ code: 'not_kept' }],
        // One component at two places, each with data that is not kept.
        items: [1, 2].map(() => ({
            ...drawn('line', [row]),
            select,
            warnings: [{ code: 'not_kept' }],
        })),
        layout: [1, 2].map(() => ({ place: 'new_line', width: 30, height: 25 })),
    });

    assert.ok(page);

    for (const item of page.items) {
        assert.ok(typeof item !== 'string');
        item.chart = {
            ...chartOf(['2020', '2021']),
            info: { ...INFO, warnings: item.warnings },
        };
    }

    // The elements a component returns, rendered no further.
    type Element = { type: unknown; props: Record<string, unknown> };
    type Views = {
        cards: { widgets: ChartWidget[] };
        column: { props: { items: Component[] } };
    };
    const shown = ComponentShare({ component: page }) as unknown as Element;
    const drawnPage = (shown.type as (props: object) => Element)(shown.props);
    const views = (drawnPage.props.children as (Element | false | null)[])
        .map((child) => child && child.props)
        .find((props) => props && 'cards' in props) as unknown as Views;
    const { widgets } = views.cards;

    assert.deepEqual(
        widgets.map(({ id }) => id),
        ['card-1', 'card-2'],
    );
    views.column.props.items.forEach(({ chart }, index) => {
        assert.equal(chart, widgets[index]);
        // The page says for both how long the data is kept.
        assert.deepEqual(chart?.info?.warnings, []);
    });
});

test('an embed draws one card alone, a page as laid out and any other page as a column', () => {
    const select = { intent: { type: 'line_chart' } };
    const version = { version: 'cv_a1', since: common.created_at };
    const card = (drawnOn: object = {}, place = 0): Component => {
        const component = componentOf({
            ...drawn('line', [row]),
            title: `Card ${place + 1}`,
            source: { dataset: { id: 'spec_a1' } },
            select,
            drawn_on: { ...version, ...drawnOn },
        });

        assert.ok(component);

        return { ...component, chart: { ...chartOf(['2020', '2021']), info: INFO } };
    };
    const refused = { stale: true, stale_reason: 'series_counted_twice' };
    const pageOf = (items: Component['items'], places?: string[]): Component => {
        const page = componentOf({
            ...common,
            id: 'comp_00000000000000000000000001',
            kind: 'page',
            live: true,
            title: 'The page',
            items: [],
        });

        assert.ok(page);

        const layout = places?.map((place) => ({ place, width: 30 })) as Component['layout'];

        return { ...page, items, layout: layout ?? null };
    };
    const embed = (component: Component) => {
        const html = renderToStaticMarkup(
            createElement(ComponentEmbed, {
                component,
                citeAs: `https://example.org/s/${component.id}`,
                footHost: false,
            }),
        );
        const board = /<pre>(.*)<\/pre>/.exec(html)?.[1].replaceAll('&quot;', '"');

        return {
            html,
            board: board ? JSON.parse(board) : null,
            foot: /data-live-note="">.*?<\/span>([^<]*)/.exec(html)?.[1],
        };
    };
    const written = 'titles and notes written 17 Dec 2026';

    // The place a card has on its page, as a share of one card states, holds no frame of its own.
    for (const component of [card(), pageOf([card()]), pageOf([card()], ['new_line'])]) {
        const { html, board, foot } = embed(component);

        assert.equal(board, null);
        assert.match(html, /line<\/figure>/);
        assert.equal(foot, `Live data · ${written}`);
        // The title, the date and the files of its page are not beside it.
        assert.doesNotMatch(html, /<h1>|The page|Served since|data\.csv/);
    }

    const two = [card(), card({}, 1)];

    assert.deepEqual(embed(pageOf(two)).board.initialOrder, [[['card-1']], [['card-2']]]);
    assert.deepEqual(embed(pageOf(two, ['new_line', 'beside'])).board.initialOrder, [
        [['card-1'], ['card-2']],
    ]);

    // Bare rows are a table, a citation its words, and an item with nothing its box.
    const bare = componentOf(drawn('table', [row]));
    const cite = componentOf({ ...common, id: chartOf([]).id, kind: 'citation', text: 'Cite it' });

    assert.ok(bare && cite);

    const plain = embed({
        ...pageOf([bare, cite, chartOf([]).id]),
        problems: { 2: { place: 2, code: 'select_limit_exceeded', retryable: false } },
    }).board;

    assert.deepEqual(
        plain.widgets.map(({ kind }: { kind: string }) => kind),
        ['table', 'text', 'table'],
    );
    assert.deepEqual(plain.widgets[0].rows[0].at(-1), { text: '42', value: 42 });
    assert.deepEqual(Object.keys(plain.unavailable), ['card-3']);
    assert.match(plain.unavailable['card-3'], /too large/);

    // The foot says why where it is so of every card, and each card says it itself where it is not.
    const why = /^These figures|before an update that was not used.*count some amounts twice/;

    assert.match(embed(card(refused)).foot ?? '', why);

    const mixed = embed(pageOf([card(refused), card({}, 1)]));

    assert.equal(mixed.foot, `Live data · ${written}`);
    assert.deepEqual(Object.keys(mixed.board.staleLines), ['card-1']);
    assert.match(mixed.board.staleLines['card-1'], why);

    // Its More Info has the files, by the address of the component.
    opened = 'card-1';
    try {
        const panel = embed(card()).html.split('<dialog>')[1] ?? '';

        assert.match(panel, /Served since/);
        assert.match(panel, new RegExp(`/s/${card().id}/data\\.csv`));
    } finally {
        opened = null;
        Reflect.deleteProperty(globalThis, 'openCardInfo');
    }
});

test('a card in the column states its title, its text and its cautions itself, and its notes in its More Info', (t) => {
    const card = componentOf({
        ...common,
        id: 'comp_00000000000000000000000007',
        kind: 'key_number',
        title: 'My own title',
        text: 'Read this figure with care.',
        source: { version: 'cv_a1' },
        payload: { rows: [row] },
        warnings: [
            { code: 'reporters_summed', severity: 'warn', detail: 'Reporters overlap.' },
            { code: 'some_note', severity: 'info', detail: 'Kept for a month.' },
            { code: 'other_note', severity: 'info', detail: 'Labels are short.' },
            { code: 'empty_result', severity: 'warn', detail: 'No value for 2022.' },
        ],
    });

    assert.ok(card);
    card.chart = {
        kind: 'key_number',
        id: card.id,
        label: 'The drawing title',
        value: '42',
        info: { ...INFO, warnings: card.warnings },
    };

    const draw = () => renderToStaticMarkup(createElement(ComponentShare, { component: card }));
    const html = draw();
    const [, face, beside] =
        /<div[^>]*data-page=""[^>]*>(.*)<\/div>(.*?Data \(CSV\).*)/.exec(html) ?? [];

    for (const text of [
        'My own title',
        // Every caution, then the first note and how many more.
        'Kenya has no value for 2023.',
        'Reporters overlap.',
        'No value for 2022.',
        'Kept for a month.',
        '<span>+1 more',
        'Read this figure with care.',
    ]) {
        assert.equal(face?.split(text).length, 2, text);
    }

    assert.ok(face!.indexOf('No value for 2022.') < face!.indexOf('Kept for a month.'));
    assert.doesNotMatch(html, /The drawing title|Labels are short/);
    assert.doesNotMatch(beside ?? '', /Reporters overlap|Read this figure/);
    assert.ok(!html.split('data-page')[0]!.includes('Read this figure'));

    columnInfo = true;
    t.after(() => {
        columnInfo = false;
    });

    const [, panel] = /<dialog>(.*)<\/dialog>/.exec(draw()) ?? [];

    // Each warning and each source once, as on the board.
    for (const text of [
        'Kenya has no value for 2023.',
        'Reporters overlap.',
        'No value for 2022.',
        'Kept for a month.',
        'Labels are short.',
        'World Development Indicators',
        'Creditor Reporting System',
    ]) {
        assert.equal(panel?.split(text).length, 2, text);
    }
});

test('a card that may not be the latest says so on its face, and a page only where all its cards may not', () => {
    const [first, second] = ['2022', '2023'].map((dataThrough, index) => {
        const card = componentOf({
            ...common,
            id: `comp_0000000000000000000000001${index}`,
            kind: 'key_number',
            title: `Card ${index + 1}`,
            source: { dataset: { id: 'spec_a1' } },
            select: { intent: { type: 'key_number' } },
            drawn_on: { version: 'cv_a1', stale: true },
            payload: { rows: [row] },
        });

        assert.ok(card);
        card.chart = {
            kind: 'key_number',
            id: card.id,
            label: 'Aid',
            value: '42',
            info: { ...INFO, dataThrough },
        };

        return card;
    });
    const page = componentOf({
        ...common,
        id: 'comp_00000000000000000000000001',
        kind: 'page',
        live: true,
        items: [{ ...common, id: 'comp_00000000000000000000000008', kind: 'note', text: 'Notes' }],
        layout: [{ place: 'new_line', width: 16, height: 9 }],
    });

    assert.ok(page);

    // What is said above the cards, on each card's face, and to the board for its faces.
    const said = (items: Component['items'], laidOut: boolean) => {
        const all = [...items, ...page.items];
        const html = renderToStaticMarkup(
            createElement(ComponentShare, {
                component: {
                    ...page,
                    items: all,
                    layout: laidOut ? all.map(() => page.layout![0]!) : null,
                },
            }),
        );
        const [above, ...faces] = html.split('data-page=""');
        const line = (part = '') =>
            /[^<>]*(?:may not be the latest|Live data)[^<>]*/.exec(part)?.[0] ?? null;
        const board = /<pre>(.*)<\/pre>/.exec(html)?.[1].replaceAll('&quot;', '"');

        // Every line on old data has the caution's dot, and the page's line on live data the green.
        assert.equal(
            html.split('may not be the latest').length,
            html.split('class="dot dotStale"').length +
                (board?.split('may not be').length ?? 1) -
                1,
        );
        assert.equal(
            html.split('class="dot"').length,
            above.split(/Live data through [\d–]+ · titles and notes written 17 Dec 2026/).length,
        );

        return [
            line(above.split('<pre>')[0]),
            board ? (JSON.parse(board).staleLines ?? {}) : faces.map(line),
        ];
    };
    const current = { ...second!, stale: false };
    const older = 'Data through 2022 · may not be the latest';
    const written = 'titles and notes written 17 Dec 2026';
    const fixed = { ...second!, stale: false, sourceVersion: 'cv_a1' };
    const cases: [Component['items'], string | null, (string | null)[]][] = [
        // Cards that stay on their versions beside one that follows its data, and alone.
        [[{ ...first!, stale: false }, fixed], `Live data through 2022 · ${written}`, [null, null]],
        [[first!, fixed], `${older} · ${written}`, [older, null]],
        [[fixed, fixed], null, [null, null]],
        [[first!, current], `Live data through 2022–2023 · ${written}`, [older, null]],
        [[first!], `${older} · ${written}`, [null]],
        [
            [first!, second!],
            `Data through 2022–2023 · may not be the latest · ${written}`,
            [null, null],
        ],
        [
            [{ ...first!, stale: false }, current],
            `Live data through 2022–2023 · ${written}`,
            [null, null],
        ],
    ];

    Object.assign(globalThis, { window: { matchMedia: () => ({ matches: false }) } });

    try {
        for (const [items, above, faces] of cases) {
            assert.deepEqual(said(items, false), [above, faces]);
            // The embed has the same line.
            assert.equal(
                componentEmbedOf({ ...page, items, layout: null }, '').component.line?.text ?? null,
                above,
            );

            mounted = true;
            assert.deepEqual(said(items, true), [
                above,
                Object.fromEntries(
                    faces.flatMap((face, i) => (face ? [[`card-${i + 1}`, face]] : [])),
                ),
            ]);
            mounted = false;
        }
    } finally {
        mounted = false;
        Reflect.deleteProperty(globalThis, 'window');
        Reflect.deleteProperty(globalThis, 'openCardInfo');
    }

    // Where the page says it above for every card, each card's More Info still says it of its own.
    columnInfo = true;
    try {
        const panels = [
            ...renderToStaticMarkup(
                createElement(ComponentShare, {
                    component: { ...page, items: [first!, second!], layout: null },
                }),
            ).matchAll(/<dialog>(.*?)<\/dialog>/g),
        ];

        assert.deepEqual(
            panels.map(([, panel]) => /Data through (\d+) · may not/.exec(panel!)?.[1]),
            ['2022', '2023'],
        );
    } finally {
        columnInfo = false;
    }

    // A page of cards that stay on their versions has no such line.
    const snapshot = renderToStaticMarkup(
        createElement(ComponentShare, { component: { ...page, live: false, items: [current] } }),
    );

    assert.doesNotMatch(snapshot, /data-live-note|titles and notes written/);

    // A card shared alone says it once, above it, and one that was not drawn beside its values.
    const alone = (component: Component) =>
        renderToStaticMarkup(createElement(ComponentShare, { component }));

    assert.deepEqual(
        alone(first!)
            .split('data-page=""')
            .map((part) => part.includes(older)),
        [true, false],
    );
    assert.match(alone({ ...first!, chart: null }), /dotStale.*Data may not be the latest/);
});

test('a card whose update was refused says why, and an unknown cause leaves the note as it is', () => {
    const note = 'Data through 2022 · may not be the latest';
    const saying = (fault: string) =>
        `Data through 2022. These figures are from before an update that was not used, because it would ${fault}.`;
    const why = saying('count some amounts twice');
    const card = (drawnOn: object) => {
        const component = componentOf({
            ...common,
            id: 'comp_00000000000000000000000010',
            kind: 'key_number',
            title: 'Aid',
            source: {},
            select: { intent: { type: 'key_number' } },
            drawn_on: { version: 'cv_a1', ...drawnOn },
            payload: { rows: [row] },
        });

        assert.ok(component);
        component.chart = {
            kind: 'key_number',
            id: component.id,
            label: 'Aid',
            value: '42',
            info: { ...INFO, dataThrough: '2022' },
        };

        return component;
    };
    const draw = (component: Component) =>
        renderToStaticMarkup(createElement(ComponentShare, { component }));
    const frozen = card({ stale: true, stale_reason: 'series_counted_twice' });

    for (const [drawnOn, said] of [
        [{ stale: true, stale_reason: 'series_counted_twice' }, why],
        [
            { stale: true, stale_reason: 'stock_added_over_years' },
            saying('add up the same debt or balance year after year'),
        ],
        [
            { stale: true, stale_reason: 'share_part_outside' },
            saying('divide an amount by a total that does not include it'),
        ],
        [
            { stale: true, stale_reason: 'unlike_units' },
            saying('put amounts in different units into one figure'),
        ],
        [
            { stale: true, stale_reason: 'ratio_added_over_years' },
            saying('add up a percentage or another ratio year after year'),
        ],
        [{ stale: true, stale_reason: 'a_later_cause' }, note],
        [{ stale: true, stale_reason: null }, note],
        [{ stale: true }, note],
        // The cause is of a stale drawing alone.
        [{ stale: false, stale_reason: 'series_counted_twice' }, null],
    ] as const) {
        const face = draw(card(drawnOn)).split('data-page=""')[1] ?? '';

        assert.match(face, />42</);
        assert.deepEqual(
            [
                ...face.matchAll(/[^<>]*(?:may not be the latest|update that was not used)[^<>]*/g),
            ].map(([line]) => line),
            said === null ? [] : [said],
        );
    }

    // Where a warning of the version drawn names the same cause, the note says the update has it too.
    const faulty = (cause: string) =>
        draw({
            ...frozen,
            warnings: warningsOf([
                {
                    code: 'amounts_overlap',
                    severity: 'warn',
                    detail: 'The two include the same amounts, so the figure counts them twice.',
                    params: { cause },
                },
            ]),
        });

    assert.ok(faulty('series_counted_twice').includes(saying('also count some amounts twice')));
    assert.ok(faulty('share_part_outside').includes(why));

    // A card that could not be drawn says it beside its values.
    assert.match(draw({ ...frozen, chart: null }), /an update that was not used/);

    // On a page where every card is stale the page says so, and each card its own cause.
    const page = componentOf({
        ...common,
        id: 'comp_00000000000000000000000001',
        kind: 'page',
        live: true,
        items: [],
    });

    assert.ok(page);

    const [above, ...faces] = draw({
        ...page,
        items: [frozen, card({ stale: true })],
    }).split('data-page=""');

    assert.ok(!above.includes('not used') && above.includes(note));
    assert.ok(faces[0]?.includes(why));
    assert.ok(faces[1]?.includes(note));

    // The board gives the same words to the card's face and its More Info.
    Object.assign(globalThis, { window: { matchMedia: () => ({ matches: false }) } });
    mounted = true;

    try {
        const html = draw({
            ...page,
            items: [frozen],
            layout: [{ place: 'new_line', width: 16, height: 9 }],
        });
        const board = /<pre>(.*)<\/pre>/.exec(html)?.[1].replaceAll('&quot;', '"') ?? '';

        assert.deepEqual(JSON.parse(board).staleLines, { 'card-1': why });
    } finally {
        mounted = false;
        Reflect.deleteProperty(globalThis, 'window');
        Reflect.deleteProperty(globalThis, 'openCardInfo');
    }
});

test('a sparkline states its cautions and that its data may not be the latest', async () => {
    const { outputFiles } = await build({
        entryPoints: [
            fileURLToPath(
                new URL(
                    '../../../components/organisms/Studio/canvas/cards/ChartCard.tsx',
                    import.meta.url,
                ),
            ),
        ],
        bundle: true,
        write: false,
        platform: 'node',
        format: 'cjs',
        external: ['react', 'react/jsx-runtime', 'react-dom'],
        jsx: 'automatic',
        loader: { '.scss': 'empty', '.svg': 'empty' },
    });
    const built = { exports: {} as { default: FunctionComponent<Record<string, unknown>> } };

    new Function('require', 'module', 'exports', outputFiles[0].text)(
        createRequire(import.meta.url),
        built,
        built.exports,
    );

    const staleLine = 'Data through 2023 · may not be the latest';
    const html = renderToStaticMarkup(
        createElement(built.exports.default, {
            widget: { ...chartOf(['2020', '2021']), info: INFO },
            line: true,
            spark: true,
            scale: 1,
            theme: deriveTheme(DEFAULT_THEME),
            widthCells: 10,
            onFit: () => {},
            title: 'Aid',
            staleLine,
            readOnly: true,
        }),
    );

    for (const text of [staleLine, 'Kenya has no value for 2023.']) {
        assert.ok(html.replaceAll(/<[^>]*>/g, ' ').includes(text), text);
    }
});
