import assert from 'node:assert/strict';
import test from 'node:test';

import { createBuildClient } from '../lib/buildRead.ts';
import { specId } from '../lib/testService.mts';

import { register } from './register-refs.mts';

const BASE = specId('a');
const SUM = specId('b');

const base = { dataset: BASE, definition: { identity_version: 2 } };
const sum = { dataset: SUM, definition: { identity_version: 2, inputs: { aid: BASE } } };

/** A client on a service that answers each posted definition with `answer`'s status and id. */
const recorded = (answer: (id: string) => [number, string]) => {
    const bodies: { id: string; definition: unknown }[] = [];
    const client = createBuildClient({
        fetch: async (input, init) => {
            const request = new Request(input, init);

            assert.equal(`${request.method} ${new URL(request.url).pathname}`, 'POST /v2/datasets');

            const body = (await request.json()) as { id: string; definition: unknown };
            const [status, id] = answer(body.id);

            bodies.push(body);

            return Response.json({ id, definition: body.definition }, { status });
        },
    });

    return { client, bodies };
};

test('register posts each dataset once, a derived one after its inputs, and counts the answers', async () => {
    const { client, bodies } = recorded((id) => [id === BASE ? 200 : 201, id]);

    assert.deepEqual(await register(client, [sum, base, base]), { stored: 1, held: 1 });
    assert.deepEqual(bodies, [
        { id: BASE, definition: base.definition },
        { id: SUM, definition: sum.definition },
    ]);
});

test('register stops at an answer that names another dataset', async () => {
    const { client, bodies } = recorded(() => [201, specId('c')]);

    await assert.rejects(register(client, [base, sum]), new RegExp(BASE));
    assert.equal(bodies.length, 1);
});
