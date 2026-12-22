/**
 * GET /api/cms/preview (preview.ts): who can turn draft mode on, the cookies
 * it sets beside draft mode's, and the frame policy they lead to
 * (framing.ts). Draft mode throws outside a request, so a handler that turned
 * it on would reject here.
 */
import '../../test/serverModules.ts';

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { perspectiveCookieName } from '@sanity/preview-url-secret/constants';
import { unstable_getResponseFromNextConfig } from 'next/experimental/testing/server.js';

const { draftClient } = await import('../draft.ts');
const { DRAFT_COOKIE, draftFrameHeaders, STUDIO_COOKIE } = await import('../framing.ts');
const { createPreviewHandler, previewCookies } = await import('../preview.ts');

const LINK = 'https://developmentfinance.org/api/cms/preview?sanity-preview-pathname=%2Fabout';

const verdict = (allowed: boolean) => ({
    allowed,
    limit: 30,
    remaining: allowed ? 29 : 0,
    reset: 60,
});

test("only a link with the Studio's secret turns draft mode on", async () => {
    const client = () =>
        draftClient(
            { projectId: 'abc123', dataset: 'development' },
            { SANITY_READ_TOKEN: 'token' },
        );
    const statusOf = async (deps: Parameters<typeof createPreviewHandler>[0]) =>
        (await createPreviewHandler(deps)(new Request(LINK))).status;

    for (const [deps, status] of [
        [{ client: () => null, hit: async () => verdict(true) }, 404],
        [{ client, hit: async () => verdict(false) }, 429],
        [{ client, hit: async () => verdict(true) }, 401],
    ] as const) {
        assert.equal(await statusOf(deps), status);
    }
});

test("the preview keeps the Studio's perspective and its origin alone", () => {
    const valueOf = (studioOrigin: string | undefined, name: string) =>
        previewCookies({ studioPreviewPerspective: 'published', studioOrigin }, false).find(
            (cookie) => cookie.name === name,
        )?.value;

    assert.equal(valueOf(undefined, perspectiveCookieName), 'published');
    assert.equal(valueOf('https://dfo.sanity.studio', STUDIO_COOKIE), 'https://dfo.sanity.studio');

    for (const studio of [undefined, 'javascript:alert(1)', 'https://dfo.sanity.studio/desk']) {
        assert.equal(valueOf(studio, STUDIO_COOKIE), null, studio);
    }
});

test('an answer in draft mode may be framed by the site and the Studio that opened it alone', async () => {
    const policy = async (cookies: Record<string, string>, path = '/embed/abc') =>
        (
            await unstable_getResponseFromNextConfig({
                url: `https://developmentfinance.org${path}`,
                nextConfig: { headers: async () => draftFrameHeaders() },
                cookies,
            })
        ).headers.get('content-security-policy');
    const draft = { [DRAFT_COOKIE]: 'on' };

    assert.equal(await policy({}), null);
    assert.equal(await policy({ [STUDIO_COOKIE]: 'https://dfo.sanity.studio' }), null);
    // Next fills in :studio from the cookie (checked on a production build).
    assert.equal(
        await policy({ ...draft, [STUDIO_COOKIE]: 'https://dfo.sanity.studio' }),
        "frame-ancestors 'self' :studio",
    );

    assert.equal(await policy(draft, '/'), "frame-ancestors 'self'");
    // The image route keeps its own policy (imageRoute.ts).
    assert.equal(await policy(draft, '/cms-images/a-280x397.svg'), null);

    for (const studio of [
        '',
        'javascript:alert(1)',
        'https://a.example *',
        'https://a.example/x',
    ]) {
        assert.equal(
            await policy({ ...draft, [STUDIO_COOKIE]: studio }),
            "frame-ancestors 'self'",
            studio,
        );
    }
});
