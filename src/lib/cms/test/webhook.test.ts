/**
 * `webhook.ts`: a call to POST /api/cms/revalidate expires the site's copy
 * only when it carries Sanity's signature over its body, made with the
 * shared secret within the last five minutes.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { encodeSignatureHeader, SIGNATURE_HEADER_NAME } from '@sanity/webhook';

import { handleRevalidate, MAX_WEBHOOK_BODY } from '../webhook.ts';

const SECRET = 'a-test-secret';
const NOW = 1_800_000_000_000;
const BODY = JSON.stringify({ _id: 'homePage', _type: 'homePage' });

const call = async ({
    body = BODY,
    signature,
    configured = true,
}: {
    body?: string;
    signature?: string | null;
    /** Whether the site holds SANITY_WEBHOOK_SECRET. */
    configured?: boolean;
} = {}) => {
    const header =
        signature === undefined ? await encodeSignatureHeader(BODY, NOW, SECRET) : signature;
    const request = new Request('https://site.example/api/cms/revalidate', {
        method: 'POST',
        headers: header === null ? {} : { [SIGNATURE_HEADER_NAME]: header },
        body,
    });
    let expired = 0;
    const response = await handleRevalidate(request, {
        secret: configured ? SECRET : undefined,
        now: () => NOW,
        expire: () => {
            expired += 1;
        },
    });
    const json = (await response.json()) as { code?: string };

    return { status: response.status, code: json.code, expired, bodyRead: request.bodyUsed };
};

test('a call Sanity signed expires the copy once', async (t) => {
    t.mock.method(console, 'info', () => {});

    assert.deepEqual(await call(), { status: 200, code: undefined, expired: 1, bodyRead: true });
});

test('without a secret the route does not exist', async () => {
    assert.deepEqual(await call({ configured: false }), {
        status: 404,
        code: 'not_found',
        expired: 0,
        bodyRead: false,
    });
});

test('a call with no signature is refused before its body is read', async () => {
    for (const signature of [null, 'not a signature']) {
        assert.deepEqual(await call({ signature }), {
            status: 401,
            code: 'invalid_signature',
            expired: 0,
            bodyRead: false,
        });
    }
});

test('a signature over another body, with another secret, or far from the present is refused', async () => {
    const refused = { status: 401, code: 'invalid_signature', expired: 0 };
    // Ten minutes is past any delivery Sanity makes.
    const stale = NOW - 10 * 60_000;
    const ahead = NOW + 10 * 60_000;

    for (const attempt of [
        { body: `${BODY} ` },
        { signature: await encodeSignatureHeader(BODY, NOW, 'another-secret') },
        { signature: await encodeSignatureHeader(BODY, stale, SECRET) },
        { signature: await encodeSignatureHeader(BODY, ahead, SECRET) },
    ]) {
        const { status, code, expired } = await call(attempt);

        assert.deepEqual({ status, code, expired }, refused);
    }

    // Sanity's last retry starts two minutes after its first attempt and has
    // 30 seconds to arrive.
    const retried = await call({
        signature: await encodeSignatureHeader(BODY, NOW - 150_000, SECRET),
    });

    assert.deepEqual(
        { status: retried.status, expired: retried.expired },
        { status: 200, expired: 1 },
    );
});

test('a body past the cap is refused by its bytes, not its characters', async () => {
    // Each "€" is one character and three bytes.
    const body = '€'.repeat(MAX_WEBHOOK_BODY / 2);
    const { status, code, expired } = await call({ body });

    assert.deepEqual(
        { status, code, expired },
        { status: 413, code: 'payload_too_large', expired: 0 },
    );
});

// The timeout fails the test where a read with no deadline would hang it.
test(
    'a call whose body stays open is answered once the read runs out of time',
    {
        timeout: 5_000,
    },
    async () => {
        const request = new Request('https://site.example/api/cms/revalidate', {
            method: 'POST',
            headers: { [SIGNATURE_HEADER_NAME]: await encodeSignatureHeader(BODY, NOW, SECRET) },
            // Sends nothing and never closes.
            body: new ReadableStream<Uint8Array>(),
            // Node needs it for a stream body, and the DOM's RequestInit lacks it.
            duplex: 'half',
        } as RequestInit);
        let expired = 0;
        const response = await handleRevalidate(request, {
            secret: SECRET,
            now: () => NOW,
            expire: () => {
                expired += 1;
            },
            bodyReadMs: 10,
        });

        const { code } = (await response.json()) as { code?: string };

        assert.deepEqual(
            { status: response.status, code, expired },
            { status: 400, code: 'request_invalid', expired: 0 },
        );
    },
);
