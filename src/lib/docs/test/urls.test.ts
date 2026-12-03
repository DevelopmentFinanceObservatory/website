/**
 * Every docs URL in fixtures/corpus-urls.json answers as listed when the site
 * serves the fixture corpus: each page and each file with a 200, each Markdown
 * twin with a 200 in text/markdown, and each redirect, of a page or of its
 * twin, with a 308 to its target. e2e/docs checks the same list on a running
 * build serving the fixture corpus.
 *
 * `answer` follows the site's routing in the order `next start` applies it:
 * redirects, files under public/, rewrites, then the docs routes. A change to
 * how the site serves docs changes `answer`; the list stays as it is.
 */
import assert from 'node:assert/strict';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import '../../test/serverModules.ts';

import urls from './fixtures/corpus-urls.json' with { type: 'json' };
import { loadNextRoutes } from './nextRoutes.ts';

process.env.DOCS_CORPUS_DIR = path.join(import.meta.dirname, 'fixtures/corpus');

const ROOT = path.resolve(import.meta.dirname, '../../../..');

type Answer = { status: number; location?: string; contentType?: string | null };

const { getPathMatch } = await import('next/dist/shared/lib/router/utils/path-match.js');
const { prepareDestination } =
    await import('next/dist/shared/lib/router/utils/prepare-destination.js');
const { docsHref } = await import('@/lib/docs/href');
const { LINKED_DOCS_HREFS } = await import('@/lib/docs/nav');
const { docsCorpus } = await import('@/lib/docs/source/source');
const twinRoute = await import('@/app/docs-md/[[...slug]]/route');
const fileRoute = await import('@/app/docs-files/[...path]/route');

// Next's matching options for custom routes (see its resolve-routes).
const match = (source: string, pathname: string) =>
    getPathMatch(source, { removeUnnamedParams: true, strict: true })(pathname);

const destination = (target: string, params: Record<string, string | string[]>) =>
    prepareDestination({ appendParamsToQuery: false, destination: target, params, query: {} })
        .parsedDestination.pathname ?? target;

const isFile = (pathname: string): boolean => {
    const file = path.join(ROOT, 'public', pathname);

    return existsSync(file) && statSync(file).isFile();
};

const routes = await loadNextRoutes();

const docsRoute = async (pathname: string): Promise<Answer> => {
    if (pathname === '/docs-md' || pathname.startsWith('/docs-md/')) {
        const slug = pathname.split('/').slice(2);
        const response = await twinRoute.GET(new Request(`http://localhost${pathname}`), {
            params: Promise.resolve({ slug: slug.length ? slug : undefined }),
        });

        const location = response.headers.get('location');

        return location
            ? { status: response.status, location }
            : { status: response.status, contentType: response.headers.get('content-type') };
    }

    if (pathname.startsWith('/docs-files/')) {
        const response = await fileRoute.GET(new Request(`http://localhost${pathname}`), {
            params: Promise.resolve({ path: pathname.split('/').slice(2) }),
        });

        await response.body?.cancel();

        return { status: response.status };
    }

    if (pathname !== '/docs' && !pathname.startsWith('/docs/')) {
        return { status: 404 };
    }

    const corpus = await docsCorpus();
    const pagePath = pathname.slice('/docs/'.length);
    const moved = pagePath ? corpus.redirect(pagePath) : undefined;

    if (moved !== undefined) {
        return { status: 308, location: docsHref(moved) };
    }

    return { status: corpus.source.getPage(pagePath ? pagePath.split('/') : []) ? 200 : 404 };
};

// A route with `has` or `missing` depends on the request's headers, cookies or query, which
// the URL list does not carry, so `answer` leaves it out.
const dependsOnRequest = (route: { has?: unknown; missing?: unknown }): boolean =>
    route.has !== undefined || route.missing !== undefined;

const answer = async (url: string): Promise<Answer> => {
    for (const route of routes.redirects) {
        if (dependsOnRequest(route)) {
            continue;
        }

        const params = match(route.source, url);

        if (params) {
            const status = 'statusCode' in route ? route.statusCode : undefined;

            return {
                status: status ?? (route.permanent ? 308 : 307),
                location: destination(route.destination, params),
            };
        }
    }

    for (const phase of [routes.beforeFiles, null, routes.afterFiles] as const) {
        if (phase === null) {
            if (isFile(url)) {
                return { status: 200 };
            }

            continue;
        }

        for (const route of phase) {
            if (dependsOnRequest(route)) {
                continue;
            }

            const params = match(route.source, url);

            if (params) {
                return docsRoute(destination(route.destination, params));
            }
        }
    }

    const docs = await docsRoute(url);

    if (docs.status !== 404) {
        return docs;
    }

    // Fallback rewrites apply after the docs route answers 404.
    for (const route of routes.fallback) {
        if (dependsOnRequest(route)) {
            continue;
        }

        const params = match(route.source, url);

        if (params) {
            return docsRoute(destination(route.destination, params));
        }
    }

    return docs;
};

test('every docs page answers', async () => {
    assert.ok(urls.pages.length > 0);

    for (const url of urls.pages) {
        assert.deepEqual(await answer(url), { status: 200 }, url);
    }
});

test('every page the site links to from outside the docs is in the fixture list', () => {
    assert.deepEqual(
        LINKED_DOCS_HREFS.filter((href) => !urls.pages.includes(href)),
        [],
    );
});

test('every Markdown twin answers in text/markdown', async () => {
    assert.ok(urls.twins.length > 0);

    for (const url of urls.twins) {
        const { status, contentType } = await answer(url);

        assert.equal(status, 200, url);
        assert.match(contentType ?? '', /^text\/markdown\b/, url);
    }
});

test('every docs file answers', async () => {
    assert.ok(urls.files.length > 0);

    for (const url of urls.files) {
        assert.deepEqual(await answer(url), { status: 200 }, url);
    }
});

test('every docs redirect answers with a 308 to its target', async () => {
    assert.ok(urls.redirects.length > 0);

    for (const { from, to } of urls.redirects) {
        assert.deepEqual(await answer(from), { status: 308, location: to }, from);
    }
});

test('the files route answers 404 to any name that is not a plain path ending .zip', async () => {
    const names: string[][] = [
        ['skills', 'oda-measures'],
        ['skills', 'oda-measures.zip', 'extra'],
        ['skills', 'bad\nname.zip'],
        ['skills', '..', 'x.zip'],
        ['skills', '%2e%2e.zip'],
        ['skills', `${'a'.repeat(201)}.zip`],
        ['skills', '.hidden.zip'],
        ['skills', 'a\0b.zip'],
    ];

    for (const segments of names) {
        const response = await fileRoute.GET(new Request('http://localhost/docs-files/x'), {
            params: Promise.resolve({ path: segments }),
        });

        assert.equal(response.status, 404, JSON.stringify(segments));
    }
});

test('with no corpus set, the twin and file routes answer 503', async (t) => {
    const dir = process.env.DOCS_CORPUS_DIR;

    delete process.env.DOCS_CORPUS_DIR;
    t.after(() => {
        process.env.DOCS_CORPUS_DIR = dir;
    });

    const twin = await twinRoute.GET(new Request('http://localhost/docs-md'), {
        params: Promise.resolve({ slug: undefined }),
    });
    const file = await fileRoute.GET(
        new Request('http://localhost/docs-files/skills/oda-measures.zip'),
        { params: Promise.resolve({ path: ['skills', 'oda-measures.zip'] }) },
    );

    assert.deepEqual([twin.status, file.status], [503, 503]);
});
