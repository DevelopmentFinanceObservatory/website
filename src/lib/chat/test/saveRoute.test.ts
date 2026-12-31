/** `PUT /api/conversations/<id>`: the largest body it reads. */
import '../../test/serverModules.ts';

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

registerHooks({
    resolve: (specifier, context, nextResolve) =>
        specifier === '@/lib/auth/session'
            ? {
                  url: "data:text/javascript,export const getUser = async () => ({ id: 'user-ana' });",
                  shortCircuit: true,
              }
            : nextResolve(specifier, context),
});

const { PUT } = await import('../../../app/api/conversations/[id]/route.ts');

test('a save over the size limit is refused before it is read whole, and a malformed one as invalid', async () => {
    const chunk = new Uint8Array(1024 * 1024);
    let sent = 0;
    const put = async (body: BodyInit) => {
        const answer = await PUT(
            new Request('https://site.test/api/conversations/conv-1', {
                method: 'PUT',
                body,
                duplex: 'half',
            } as RequestInit),
            { params: Promise.resolve({ id: 'conv-1' }) },
        );

        return [answer.status, ((await answer.json()) as { code: string }).code];
    };
    const endless = new ReadableStream({
        pull: (controller) => {
            sent += 1;

            if (sent > 64) controller.close();
            else controller.enqueue(chunk);
        },
    });

    assert.deepEqual(await put(endless), [413, 'payload_too_large']);
    assert.ok(sent < 64);
    assert.deepEqual(await put('{'), [400, 'request_invalid']);
});
