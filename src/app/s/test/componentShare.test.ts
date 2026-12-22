import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { componentOf, type Component } from '../../../lib/components/client.ts';

let ComponentShare: FunctionComponent<{ component: Component }>;

test.before(async () => {
    const { outputFiles } = await build({
        entryPoints: [
            fileURLToPath(
                new URL(
                    '../../../components/organisms/ComponentShare/ComponentShare.tsx',
                    import.meta.url,
                ),
            ),
        ],
        bundle: true,
        write: false,
        platform: 'node',
        format: 'esm',
        jsx: 'automatic',
        loader: { '.scss': 'empty' },
        plugins: [
            {
                name: 'stub-chart-and-image',
                setup(build) {
                    build.onResolve(
                        { filter: /^(?:next\/image|\.\/SharedChart)$/ },
                        ({ path }) => ({
                            path,
                            namespace: 'stub',
                        }),
                    );
                    build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
                        resolveDir: import.meta.dirname,
                        contents: `import { createElement } from 'react';
                            export const SharedChart = () => null;
                            export default ({ src, alt }) => createElement('img', { src, alt });`,
                    }));
                },
            },
        ],
    });
    const moduleUrl = `data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`;

    ({ ComponentShare } = await import(moduleUrl));
});

const common = { revision: 1, published: true, created_at: '2026-12-17T00:00:00Z' };
const rendered = (body: object): string => {
    const component = componentOf(body);

    assert.ok(component);

    return renderToStaticMarkup(createElement(ComponentShare, { component }));
};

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
