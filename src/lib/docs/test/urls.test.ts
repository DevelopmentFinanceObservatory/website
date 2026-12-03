/**
 * Every docs URL in fixtures/urls.json answers as listed: each page and each
 * file with a 200, each Markdown twin with a 200 in text/markdown, and each
 * redirect with a 308 to its target. scripts/write-docs-urls.mjs wrote the
 * list from the vendored dfo-docs manifest and next.config.ts.
 *
 * `answer` follows the site's routing in the order `next start` applies it:
 * redirects, files under public/, rewrites, then the docs routes. A change to
 * how the site serves docs changes `answer`; the list stays as it is.
 */
import assert from 'node:assert/strict';
import { existsSync, statSync } from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import test from 'node:test';

import '../../test/serverModules.ts';

import urls from './fixtures/urls.json' with { type: 'json' };
import { loadNextRoutes } from './nextRoutes.ts';

// corpus.ts imports its manifest without an import attribute, which the
// bundler accepts and Node refuses.
registerHooks({
    resolve(specifier, context, nextResolve) {
        const resolved = nextResolve(specifier, context);

        return resolved.url.endsWith('.json')
            ? { ...resolved, importAttributes: { ...context.importAttributes, type: 'json' } }
            : resolved;
    },
});

const ROOT = path.resolve(import.meta.dirname, '../../../..');

type Answer = { status: number; location?: string; contentType?: string | null };

const { getPathMatch } = await import('next/dist/shared/lib/router/utils/path-match.js');
const { prepareDestination } =
    await import('next/dist/shared/lib/router/utils/prepare-destination.js');
const { docsHref, docsPageByPath, docsRedirect } = await import('@/lib/docs/corpus');
const twinRoute = await import('@/app/docs-md/[[...slug]]/route');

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

        return { status: response.status, contentType: response.headers.get('content-type') };
    }

    if (pathname !== '/docs' && !pathname.startsWith('/docs/')) {
        return { status: 404 };
    }

    const pagePath = pathname.slice('/docs/'.length);
    const moved = pagePath ? docsRedirect(pagePath) : undefined;

    if (moved !== undefined) {
        return { status: 308, location: docsHref(moved) };
    }

    return { status: docsPageByPath(pagePath) ? 200 : 404 };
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
    for (const { from, to } of urls.redirects) {
        assert.deepEqual(await answer(from), { status: 308, location: to }, from);
    }
});
