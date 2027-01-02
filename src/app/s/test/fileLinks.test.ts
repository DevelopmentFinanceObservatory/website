/** A click on the file links of a shared card (`FileLinks`), run through hookRuntime.ts. */
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

import { build } from 'esbuild';
import type { ReactElement } from 'react';

import type {
    FileLink,
    FileLinks as Links,
} from '../../../components/organisms/ComponentShare/FileLinks.tsx';
import type { renderHook as RenderHook } from '../../../lib/studio/test/hookRuntime.ts';

const REPO = join(import.meta.dirname, '../../../..');

type Node = ReactElement<{ children?: unknown; onClick?: (event: object) => void; href?: string }>;

const nodesOf = (tree: unknown): Node[] =>
    Array.isArray(tree)
        ? tree.flatMap(nodesOf)
        : tree && typeof tree === 'object' && 'props' in tree
          ? [tree as Node, ...nodesOf((tree as Node).props.children)]
          : [];

test('each file clicked is saved, one started before another arrived included, and one clicked twice once', async (t) => {
    const out = await mkdtemp(join(tmpdir(), 'file-links-'));

    t.after(() => rm(out, { recursive: true, force: true }));

    const file = join(out, 'fileLinks.mjs');

    await build({
        stdin: {
            contents: [
                "export { FileLinks } from '@/components/organisms/ComponentShare/FileLinks';",
                "export { renderHook } from './src/lib/studio/test/hookRuntime.ts';",
            ].join('\n'),
            resolveDir: REPO,
            loader: 'ts',
        },
        absWorkingDir: REPO,
        bundle: true,
        platform: 'node',
        format: 'esm',
        outfile: file,
        jsx: 'automatic',
        loader: { '.scss': 'empty' },
        alias: { '@': './src', react: './src/lib/studio/test/hookRuntime.ts' },
        plugins: [
            {
                name: 'jsx-runtime',
                setup: ({ onResolve, onLoad }) => {
                    onResolve({ filter: /^react\/jsx-runtime$/ }, ({ path }) => ({
                        path,
                        namespace: 'jsx',
                    }));
                    onLoad({ filter: /.*/, namespace: 'jsx' }, () => ({
                        contents: `export const Fragment = 'fragment';
                            export const jsx = (type, props) => ({ type, props });
                            export const jsxs = jsx;`,
                    }));
                },
            },
        ],
        logLevel: 'error',
    });

    const { FileLinks, renderHook } = (await import(pathToFileURL(file).href)) as {
        FileLinks: typeof Links;
        renderHook: typeof RenderHook;
    };
    const saved: string[] = [];
    const arrive = new Map<string, () => void>();

    Object.assign(globalThis, {
        document: {
            createElement: () => ({
                download: '',
                click() {
                    saved.push(this.download);
                },
            }),
        },
    });
    t.after(() => Reflect.deleteProperty(globalThis, 'document'));
    t.mock.method(globalThis, 'fetch', async (href: string) => {
        await new Promise<void>((resolve) => arrive.set(href, resolve));

        return new Response('data');
    });

    const files: FileLink[] = ['xlsx', 'csv', 'parquet'].map((format) => ({
        href: `/${format}`,
        name: format,
        format: format as FileLink['format'],
        fileName: `card.${format}`,
    }));
    const page = renderHook(() => FileLinks({ files, of: 'Aid' }));
    const click = (href: string) =>
        nodesOf(page.result()).find((node) => node.props.href === href)!.props.onClick!({
            button: 0,
            preventDefault: () => {},
        });
    const said = () =>
        nodesOf(page.result())
            .filter(({ type }) => type === 'p')
            .map(({ props }) => props.children);

    click('/xlsx');
    click('/xlsx');
    click('/csv');
    await page.settle();
    assert.equal(said().length, 2);

    arrive.get('/csv')!();
    await page.settle(20);
    arrive.get('/xlsx')!();
    await page.settle(20);
    assert.deepEqual(saved, ['card.csv', 'card.xlsx']);
    assert.deepEqual(said(), []);

    // A page the reader left saves nothing more.
    click('/parquet');
    await page.settle();
    page.unmount();
    arrive.get('/parquet')!();
    await page.settle(20);
    assert.equal(saved.length, 2);
});
