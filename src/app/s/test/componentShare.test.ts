import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { componentOf, type Component } from '../../../lib/components/client.ts';

test('an unavailable saved component occupies its page slot without exposing its ID', async () => {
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
                        contents:
                            'export const SharedChart = () => null; export default SharedChart;',
                    }));
                },
            },
        ],
    });
    const moduleUrl = `data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`;
    const { ComponentShare }: { ComponentShare: FunctionComponent<{ component: Component }> } =
        await import(moduleUrl);
    const unavailableId = 'comp_00000000000000000000000002';
    const common = { revision: 1, published: true, created_at: '2026-12-17T00:00:00Z' };
    const component = componentOf({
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
                payload: { rows: [{ stat_var: 'sv', time_period: '2020', value: 42 }] },
            },
        ],
    });
    assert.ok(component);

    const html = renderToStaticMarkup(createElement(ComponentShare, { component }));
    assert.ok(!html.includes(unavailableId));
    assert.match(html, /First card<\/h2><\/section><p>[^<]+<\/p><section><h2>Last card/);
    assert.match(html, /href="[^"]*slot=3"/);
});
