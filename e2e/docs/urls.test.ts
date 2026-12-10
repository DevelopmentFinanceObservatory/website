/**
 * Every docs URL the site must keep answering, checked on a running server:
 * each page with a 200 that a shared cache cannot serve for a twin, renders
 * no href ending in `/null`, and names a Markdown alternate that answers; each file with a 200;
 * each Markdown twin with a 200 in text/markdown that opens with the page
 * title; each redirect with a 308 to its target; and the llms files under
 * /docs as at the root. The list is src/lib/docs/test/fixtures/corpus-urls.json,
 * the URLs of the fixture corpus beside it.
 *
 * Start a production build (`pnpm build`, then `next start`) with
 * DOCS_CORPUS_DIR set to src/lib/docs/test/fixtures/corpus, then run:
 *
 *   DOCS_E2E_BASE_URL=http://localhost:3000 pnpm test:docs
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import urls from '../../src/lib/docs/test/fixtures/corpus-urls.json' with { type: 'json' };

const BASE = process.env.DOCS_E2E_BASE_URL;

if (!BASE) {
    throw new Error('Set DOCS_E2E_BASE_URL to the origin of a running site');
}

// Requests in flight at once: enough to finish in seconds, few enough to keep
// a single server's responses quick.
const CONCURRENCY = 8;

const get = (path: string) => fetch(new URL(path, BASE), { redirect: 'manual' });

/** Runs `check` on every item, a few at a time, and fails with every miss. */
const each = async <TItem>(items: TItem[], check: (item: TItem) => Promise<string | undefined>) => {
    assert.ok(items.length > 0);

    const misses: string[] = [];
    const queue = [...items];

    await Promise.all(
        Array.from({ length: CONCURRENCY }, async () => {
            for (let item = queue.shift(); item !== undefined; item = queue.shift()) {
                const miss = await check(item);

                if (miss) {
                    misses.push(miss);
                }
            }
        }),
    );

    assert.deepEqual(misses, []);
};

/** The href of the page's `<link rel="alternate" type="text/markdown">`. */
const markdownAlternate = (html: string): string | undefined =>
    html
        .match(/<link\b[^>]*>/g)
        ?.find((tag) => /\brel="alternate"/.test(tag) && /\btype="text\/markdown"/.test(tag))
        ?.match(/\bhref="([^"]+)"/)?.[1];

// Production logs showed requests for `.../null` under /docs, from a link
// built from a missing value.
const NULL_HREF = /\bhref="(?:[^"]*\/)?null(?:[?#][^"]*)?"/;

const isRedirect = (status: number) => [301, 302, 307, 308].includes(status);

test('every docs page answers uncached by Accept, links no null, and names a Markdown alternate that answers', () =>
    each(urls.pages, async (url) => {
        const response = await get(url);
        const html = await response.text();

        if (response.status !== 200) {
            return `${url} ${response.status}`;
        }

        // The HTML and the twin share the URL, chosen by Accept, so a shared
        // cache must either key on Accept or keep neither. Next replaces a
        // page's Vary with its own list, so the page answers no-store.
        const vary = response.headers.get('vary') ?? '';
        const cacheControl = response.headers.get('cache-control') ?? '';

        if (!/(?:^|,)\s*accept\s*(?:,|$)/i.test(vary) && !/\bno-store\b/.test(cacheControl)) {
            return `${url} Vary: ${vary}; Cache-Control: ${cacheControl}`;
        }

        const nullHref = html.match(NULL_HREF)?.[0];

        if (nullHref) {
            return `${url} renders ${nullHref}`;
        }

        // An external package's page has a twin too, and its alternate names it.
        const alternate = markdownAlternate(html);

        if (!alternate) {
            return `${url} names no Markdown alternate`;
        }

        // metadataBase makes the href absolute on the production origin, so its
        // path is asked of the server under test.
        const { status } = await get(new URL(alternate, BASE).pathname);

        return status === 200 || isRedirect(status) ? undefined : `${url} → ${alternate} ${status}`;
    }));

test('the llms files answer under /docs as at the root', async () => {
    for (const name of ['llms.txt', 'llms-full.txt']) {
        const root = await get(`/${name}`);
        const docs = await get(`/docs/${name}`);

        assert.equal(root.status, 200, name);

        if (isRedirect(docs.status)) {
            assert.equal(new URL(docs.headers.get('location') ?? '', BASE).pathname, `/${name}`);
        } else {
            assert.equal(docs.status, 200, `/docs/${name}`);
            assert.equal(await docs.text(), await root.text(), `/docs/${name}`);
        }
    }
});

test('every Markdown twin answers in text/markdown with its title first', () =>
    each(urls.twins, async (url) => {
        const response = await get(url);
        const body = await response.text();
        const type = response.headers.get('content-type') ?? '';

        return response.status === 200 && /^text\/markdown\b/.test(type) && body.startsWith('# ')
            ? undefined
            : `${url} ${response.status} ${type} ${JSON.stringify(body.slice(0, 40))}`;
    }));

test('every docs file answers', () =>
    each(urls.files, async (url) => {
        const { status } = await get(url);

        return status === 200 ? undefined : `${url} ${status}`;
    }));

test('every docs redirect answers with a 308 to its target', async () => {
    for (const { from, to } of urls.redirects) {
        const response = await get(from);

        assert.equal(response.status, 308, from);
        assert.equal(new URL(response.headers.get('location') ?? '', BASE).pathname, to, from);
    }
});
