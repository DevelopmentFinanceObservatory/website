/**
 * Draws the link-preview image (`library/[slug]/opengraph-image.tsx`) and reads
 * its pixels. The route is bundled with esbuild, and only its database lookup,
 * its check for withdrawn data and its fonts' loader, which reads by paths
 * beside the source, are replaced.
 */

import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { pathToFileURL } from 'node:url';

import { build } from 'esbuild';
import { PNG } from 'pngjs';

import { CARD_SIZE } from '../../site.ts';
import { PREVIEW_TEXT_WIDTH } from '../preview.ts';

const ROOT = resolve(import.meta.dirname, '../../../..');
const ROUTE = 'src/app/(site)/library/[slug]/opengraph-image.tsx';
const FONTS = join(ROOT, 'node_modules/@fontsource/outfit/files');

type Artifact = { kind: 'chart'; title: string; sources: { name: string }[] };
type Stubs = { artifact: Artifact; fonts: unknown[] };

const stubs = globalThis as unknown as { previewStubs: Stubs };
const STUBBED: Record<string, string> = {
    'server-only': '',
    '@/lib/library/enabled': 'export const libraryEnabled = () => true;',
    '@/lib/library/store':
        'export const artifactBySlug = async () => ({ status: "published", artifact: globalThis.previewStubs.artifact });',
    '@/lib/library/withdrawnData':
        'export const artifactData = async () => ({ withdrawn: false });',
    '@/lib/cardFonts': 'export const cardFonts = async () => globalThis.previewStubs.fonts;',
};

// Inside the project, so the bundle finds `next` and `react`.
const dir = await mkdtemp(join(ROOT, 'node_modules/.preview-image-'));

after(() => rm(dir, { recursive: true, force: true }));

const outfile = join(dir, 'route.mjs');

await build({
    absWorkingDir: ROOT,
    entryPoints: [ROUTE],
    outfile,
    bundle: true,
    format: 'esm',
    platform: 'node',
    jsx: 'automatic',
    alias: { '@': join(ROOT, 'src') },
    external: ['react', 'react/jsx-runtime'],
    plugins: [
        {
            name: 'stubs',
            setup: ({ onResolve, onLoad }) => {
                onResolve({ filter: /^(server-only|@\/lib\/)/ }, ({ path }) =>
                    path in STUBBED ? { path, namespace: 'stub' } : undefined,
                );
                onLoad({ filter: /.*/, namespace: 'stub' }, ({ path }) => ({
                    contents: STUBBED[path]!,
                }));
                onResolve({ filter: /^next\/og$/ }, () => ({
                    path: pathToFileURL(createRequire(import.meta.url).resolve('next/og')).href,
                    external: true,
                }));
            },
        },
    ],
});

const { default: image } = (await import(pathToFileURL(outfile).href)) as {
    default: (props: { params: Promise<{ slug: string }> }) => Promise<Response>;
};

const fonts = await Promise.all(
    ([400, 500] as const).map(async (weight) => ({
        name: 'Outfit',
        data: await readFile(join(FONTS, `outfit-latin-${weight}-normal.woff`)),
        weight,
        style: 'normal',
    })),
);

/** The first and last columns of the image that differ from its ground. */
const inkSpan = async (title: string, source: string): Promise<[number, number]> => {
    stubs.previewStubs = {
        artifact: { kind: 'chart', title, sources: [{ name: source }] },
        fonts,
    };

    const response = await image({ params: Promise.resolve({ slug: 'any' }) });
    const { width, height, data } = PNG.sync.read(Buffer.from(await response.arrayBuffer()));
    const inked = (x: number): boolean =>
        Array.from({ length: height }, (_, y) => (y * width + x) * 4).some((at) =>
            [0, 1, 2].some((channel) => Math.abs(data[at + channel]! - data[channel]!) > 24),
        );
    const columns = Array.from({ length: width }, (_, x) => x).filter(inked);

    return [columns[0]!, columns.at(-1)!];
};

const IDENTIFIER = 'multilateral_development_bank_climate_finance_low_income_economies_2010_2024';

for (const [block, title, source] of [
    ['source', 'Climate finance, 2024', `Joint report, ${IDENTIFIER}`],
    ['title', IDENTIFIER, 'OECD DAC1'],
] as const) {
    test(`a ${block} with a long identifier stays inside the preview's text column`, async () => {
        const [first, last] = await inkSpan(title, source);
        const margin = (CARD_SIZE.width - PREVIEW_TEXT_WIDTH) / 2;

        assert.ok(first >= margin - 2, `text starts at ${first}, column at ${margin}`);
        assert.ok(last <= CARD_SIZE.width - margin + 2, `text ends at ${last}`);
    });
}
