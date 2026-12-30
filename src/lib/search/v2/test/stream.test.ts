/**
 * stream.ts: route 4's event stream read into the answer, the problem, or a
 * failure, over the transcripts in fixtures/streams.ts, each event of which
 * is checked against the contract's schema here.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';

import {
    ANSWER_EVENT_NAMES,
    ANSWER_PATH,
    AnswerStreamError,
    EMPTY_STREAM_STATE,
    MAX_FRAME_CHARS,
    applyAnswerEvent,
    readAnswerStream,
    resolveStreamV2,
    type AnswerStreamState,
} from '../stream.ts';
import type { AnswerEvent, Part } from '../types.ts';
import {
    KEEP_ALIVE,
    answerTranscript,
    generatedAnswer,
    generatedStreams,
    streamFixtures,
    type StreamFixture,
} from './fixtures/streams.ts';
import { apisReplies, problemBody } from '../../../test/contractBodies.ts';
import { contractExempt } from '../../../test/contractReplies.ts';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const contract = JSON.parse(
    readFileSync(path.join(HERE, 'fixtures', 'runtime-openapi.strict.json'), 'utf8'),
) as {
    paths: Record<string, Record<string, { 'x-sse-events'?: Record<string, { $ref?: string }> }>>;
};

const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
ajv.addSchema(contract, 'contract');

// The schema of each event, as the contract's `x-sse-events` names it.
const sseEvents = contract.paths['/v2/search/resolve']?.post?.['x-sse-events'] ?? {};

const eventValidator = (event: string) => {
    const ref = sseEvents[event]?.$ref;
    assert.ok(ref, `the contract's x-sse-events has no ${event}`);
    const validate = ajv.getSchema(`contract${ref}`);
    assert.ok(validate, `the contract has no schema ${ref}`);
    return validate;
};

const allFixtures: [string, StreamFixture][] = [
    ...Object.entries(streamFixtures),
    ...Object.entries(generatedStreams),
];

/** `text` as a byte stream in chunks of `size` bytes, split anywhere. */
const bytes = (text: string, size = 7): ReadableStream<Uint8Array> => {
    const encoded = new TextEncoder().encode(text);
    let offset = 0;

    return new ReadableStream({
        pull(controller) {
            if (offset >= encoded.length) {
                controller.close();
                return;
            }
            controller.enqueue(encoded.slice(offset, offset + size));
            offset += size;
        },
    });
};

const read = async (text: string, size?: number) => {
    const seen: { event: AnswerEvent; state: AnswerStreamState }[] = [];
    const outcome = await readAnswerStream(bytes(text, size), {
        onEvent: (event, state) => seen.push({ event, state }),
    });
    return { outcome, seen };
};

test('stream.ts reads the events the contract names', () => {
    assert.deepEqual(
        Object.keys(sseEvents)
            .filter((name) => name !== 'description')
            .toSorted(),
        ANSWER_EVENT_NAMES.toSorted(),
    );
});

test('stream fixtures: every event carries data the contract allows', () => {
    for (const [name, fixture] of allFixtures) {
        for (const { event, data } of fixture.events) {
            const validate = eventValidator(event);
            assert.ok(
                validate(data),
                `${name} ${event}: ${(validate.errors ?? []).map((error) => `${error.instancePath} ${error.message}`).join('; ')}`,
            );
        }
    }
});

test('stream fixtures: a whole answer streams one part per part, then result', () => {
    for (const [name, fixture] of Object.entries(generatedStreams)) {
        const events = fixture.events.map(({ event }) => event);
        const parts = events.filter((event) => event === 'part').length;
        assert.equal(fixture.ends.kind, 'answer', name);
        assert.deepEqual(
            events,
            ['accepted', 'interpretation', ...Array<string>(parts).fill('part'), 'result'],
            name,
        );
    }
});

for (const [name, fixture] of allFixtures) {
    if (fixture.ends.kind !== 'answer') {
        continue;
    }
    const { answer } = fixture.ends;

    test(`readAnswerStream: ${name} settles on its answer, parts kept per index`, async () => {
        for (const size of [1, 7, 4096]) {
            const { outcome, seen } = await read(fixture.transcript, size);

            assert.equal(outcome.kind, 'answer');
            assert.deepEqual(outcome.kind === 'answer' && outcome.answer, answer);
            assert.deepEqual(outcome.state.parts, answer.parts);
            assert.equal(outcome.state.progress, answer.parts.length);
            assert.deepEqual(
                seen.map(({ event }) => event),
                fixture.events,
            );
            // Progress counts the parts read so far.
            assert.deepEqual(
                seen.map(({ state }) => state.progress),
                fixture.events.map(
                    (_, index) =>
                        fixture.events.slice(0, index + 1).filter(({ event }) => event === 'part')
                            .length,
                ),
            );
        }
    });
}

test('readAnswerStream: a mixed answer streams both parts and settles mixed', async () => {
    const { outcome } = await read(streamFixtures.mixed.transcript);

    assert.equal(outcome.kind, 'answer');
    assert.equal(outcome.kind === 'answer' && outcome.answer.status, 'mixed');
    assert.deepEqual(
        outcome.state.parts.map((part) => part.status),
        ['definite', 'no_data'],
    );
});

test('readAnswerStream: a declined answer settles on result with its refusal', async () => {
    const { outcome } = await read(streamFixtures.declined.transcript);

    assert.equal(outcome.kind, 'answer');
    assert.equal(outcome.kind === 'answer' && outcome.answer.status, 'declined');
    assert.ok(outcome.kind === 'answer' && outcome.answer.refusal);
    assert.equal(outcome.state.progress, 0);
});

test('readAnswerStream: keep-alive comments are skipped', async () => {
    const { seen } = await read(streamFixtures.keepAlive.transcript, 3);

    assert.ok(streamFixtures.keepAlive.transcript.includes(KEEP_ALIVE));
    assert.deepEqual(
        seen.map(({ event }) => event),
        streamFixtures.keepAlive.events,
    );
});

test('readAnswerStream: an error after one part settles on the problem, that part kept', async () => {
    const { outcome } = await read(streamFixtures.errorAfterOnePart.transcript);

    assert.equal(outcome.kind, 'problem');
    assert.deepEqual(
        outcome.kind === 'problem' && outcome.problem,
        streamFixtures.errorAfterOnePart.ends.problem,
    );
    assert.equal(outcome.kind === 'problem' && outcome.status, 503);
    assert.equal(outcome.state.progress, 1);
    assert.equal(outcome.state.parts[0]?.index, 0);
});

test('readAnswerStream: the read stops at the terminal event', async () => {
    let cancelled = false;
    const encoded = new TextEncoder().encode(streamFixtures.errorAfterOnePart.transcript);
    const body = new ReadableStream<Uint8Array>({
        start(controller) {
            controller.enqueue(encoded);
        },
        // The stream stays open; the reader must cancel it.
        cancel() {
            cancelled = true;
        },
    });

    const outcome = await readAnswerStream(body, { stallTimeoutMs: 1000 });

    assert.equal(outcome.kind, 'problem');
    assert.ok(cancelled);
});

test('readAnswerStream: a stream cut before result or error fails as cut', async () => {
    const seen: AnswerEvent[] = [];

    await assert.rejects(
        readAnswerStream(bytes(streamFixtures.cut.transcript), {
            onEvent: (event) => seen.push(event),
        }),
        (error: unknown) => {
            assert.ok(error instanceof AnswerStreamError);
            assert.equal(error.code, 'cut');
            assert.match(error.message, /without a result or an error/);
            assert.equal(error.state.progress, 1);
            return true;
        },
    );
    // The half frame at the end is dropped.
    assert.deepEqual(seen, streamFixtures.cut.events);
});

test('readAnswerStream: event data that is not JSON, or lacks what it needs, fails as unreadable', async () => {
    for (const transcript of [
        'event: part\ndata: {"index": 0,\n\n',
        'event: part\ndata: {"status": "definite"}\n\n',
        'event: result\ndata: []\n\n',
        'event: error\ndata: {"detail": "no code"}\n\n',
    ]) {
        await assert.rejects(readAnswerStream(bytes(transcript)), (error: unknown) => {
            assert.ok(error instanceof AnswerStreamError, transcript);
            assert.equal(error.code, 'unreadable', transcript);
            return true;
        });
    }
});

test('readAnswerStream: a frame that runs past MAX_FRAME_CHARS unended fails as unreadable and cancels the body', async () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
        start(controller) {
            controller.enqueue(
                new TextEncoder().encode(`event: part\ndata: ${'x'.repeat(MAX_FRAME_CHARS)}`),
            );
        },
        cancel() {
            cancelled = true;
        },
    });

    await assert.rejects(readAnswerStream(body, { stallTimeoutMs: 1000 }), (error: unknown) => {
        assert.ok(error instanceof AnswerStreamError);
        assert.equal(error.code, 'unreadable');
        return true;
    });
    assert.ok(cancelled);
});

test('readAnswerStream: an event the contract does not list is skipped', async () => {
    const answer = generatedAnswer('definite-single.definiteSingle.json');
    const { outcome } = await read(`event: other\ndata: {}\n\n${answerTranscript(answer)}`);

    assert.equal(outcome.kind, 'answer');
});

test('readAnswerStream: a read that fails cancels the body and releases it', async () => {
    let cancelled = false;
    let pulls = 0;
    const body = new ReadableStream<Uint8Array>({
        pull(controller) {
            pulls += 1;

            if (pulls === 1) {
                controller.enqueue(new TextEncoder().encode('event: part\ndata: {"index": 0,\n\n'));
            }
        },
        cancel() {
            cancelled = true;
        },
    });

    await assert.rejects(readAnswerStream(body, { stallTimeoutMs: 1000 }));
    assert.ok(cancelled);
    assert.equal(body.locked, false);
});

test('readAnswerStream: a stream that goes quiet fails as stalled', async () => {
    const body = new ReadableStream<Uint8Array>({
        start(controller) {
            controller.enqueue(new TextEncoder().encode(KEEP_ALIVE));
        },
    });

    await assert.rejects(readAnswerStream(body, { stallTimeoutMs: 20 }), (error: unknown) => {
        assert.ok(error instanceof AnswerStreamError);
        assert.equal(error.code, 'stalled');
        return true;
    });
    assert.equal(body.locked, false);
});

test('applyAnswerEvent: a later part replaces the earlier part of its index', () => {
    const [first, second] = generatedAnswer('served-options.servedMulti.json').parts as [
        Part,
        Part,
    ];
    const revised = { ...first, sentence: 'A revised sentence.' } as Part;
    const state = [second, first, revised].reduce(
        (current, part) => applyAnswerEvent(current, { event: 'part', data: part }),
        EMPTY_STREAM_STATE,
    );

    assert.deepEqual(state.parts, [revised, second]);
    assert.equal(state.progress, 2);
});

// resolveStreamV2 against a stubbed fetch.
const withFetch = async (
    respond: (url: string, init: RequestInit) => Response,
    run: (calls: { url: string; init: RequestInit }[]) => Promise<void>,
) => {
    const original = globalThis.fetch;
    const calls: { url: string; init: RequestInit }[] = [];
    globalThis.fetch = apisReplies((async (url: string, init: RequestInit) => {
        calls.push({ url, init });
        return respond(url, init);
    }) as typeof fetch);
    try {
        await run(calls);
    } finally {
        globalThis.fetch = original;
    }
};

test('resolveStreamV2: posts the request for a stream and reads it', async () => {
    const answer = generatedAnswer('two-part-ambiguous.twoPartAmbiguous.json');
    const controller = new AbortController();

    await withFetch(
        () =>
            new Response(bytes(answerTranscript(answer)), {
                headers: { 'content-type': 'text/event-stream; charset=utf-8' },
            }),
        async (calls) => {
            const outcome = await resolveStreamV2(
                { question: answer.question },
                { signal: controller.signal },
            );

            assert.equal(outcome.kind, 'answer');
            assert.deepEqual(outcome.kind === 'answer' && outcome.answer, answer);
            assert.equal(calls.length, 1);
            assert.equal(calls[0]!.url, ANSWER_PATH);
            assert.equal(calls[0]!.init.method, 'POST');
            assert.deepEqual(calls[0]!.init.headers, {
                'Content-Type': 'application/json',
                Accept: 'text/event-stream',
            });
            assert.deepEqual(JSON.parse(String(calls[0]!.init.body)), {
                question: answer.question,
            });
            assert.equal(calls[0]!.init.signal, controller.signal);
        },
    );
});

test('resolveStreamV2: a non-2xx response settles on its problem and status', async () => {
    const problem = problemBody(429, 'rate_limited', { retry_after: 30 });

    await withFetch(
        () =>
            new Response(JSON.stringify(problem), {
                status: 429,
                headers: { 'content-type': 'application/problem+json', 'retry-after': '30' },
            }),
        async () => {
            const outcome = await resolveStreamV2({ question: 'aid to Kenya' });

            assert.deepEqual(outcome, {
                kind: 'problem',
                problem,
                status: 429,
                state: EMPTY_STREAM_STATE,
            });
        },
    );
});

test('resolveStreamV2: a non-2xx response with no problem document fails as unreadable', async () => {
    await withFetch(
        () =>
            contractExempt(
                new Response('<html>Bad gateway</html>', {
                    status: 502,
                    headers: { 'content-type': 'text/html' },
                }),
                'a load balancer in front of dfo-apis answers an HTML 502',
            ),
        async () => {
            await assert.rejects(
                resolveStreamV2({ question: 'aid to Kenya' }),
                (error: unknown) => {
                    assert.ok(error instanceof AnswerStreamError);
                    assert.equal(error.code, 'unreadable');
                    return true;
                },
            );
        },
    );
});

test('resolveStreamV2: a buffered answer is the answer', async () => {
    const answer = generatedAnswer('definite-single.definiteSingle.json');

    await withFetch(
        () => Response.json(answer),
        async () => {
            const outcome = await resolveStreamV2({ question: answer.question });

            assert.deepEqual(outcome.kind === 'answer' && outcome.answer, answer);
        },
    );
});

test('resolveStreamV2: a 2xx that is neither a stream nor JSON fails as not_a_stream', async () => {
    await withFetch(
        () =>
            contractExempt(
                new Response('hello', { headers: { 'content-type': 'text/plain' } }),
                'a malformed 2xx proves the reader refuses what is neither a stream nor JSON',
            ),
        async () => {
            await assert.rejects(
                resolveStreamV2({ question: 'aid to Kenya' }),
                (error: unknown) => {
                    assert.ok(error instanceof AnswerStreamError);
                    assert.equal(error.code, 'not_a_stream');
                    return true;
                },
            );
        },
    );
});

for (const [name, status, contentType] of [
    ['a problem body', 503, 'application/problem+json'],
    ['a buffered answer', 200, 'application/json'],
] as const) {
    test(`resolveStreamV2: an abort while reading ${name} rejects with the abort`, async () => {
        const controller = new AbortController();

        await withFetch(
            () => {
                const response = new Response('{', {
                    status,
                    headers: { 'content-type': contentType },
                });
                response.json = async () => {
                    controller.abort();
                    throw new DOMException('The operation was aborted.', 'AbortError');
                };
                return contractExempt(
                    response,
                    'the body is cut short, since the read aborts before it is parsed',
                );
            },
            async () => {
                await assert.rejects(
                    resolveStreamV2({ question: 'aid to Kenya' }, { signal: controller.signal }),
                    (error: unknown) => {
                        assert.ok(!(error instanceof AnswerStreamError));
                        assert.equal((error as DOMException).name, 'AbortError');
                        return true;
                    },
                );
            },
        );
    });
}

test('an edited link posts its encoded state to the site restore route and reads the normal answer', async (t) => {
    const permalink = 'd.test';
    const sent: { url: string; input: unknown }[] = [];
    t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
        assert.equal(init?.method, 'POST');
        assert.equal(new Headers(init?.headers).get('accept'), 'text/event-stream');
        sent.push({ url, input: JSON.parse(String(init?.body)) });

        return Response.json(generatedAnswer('definite-single.definiteSingle.json'));
    });

    const outcome = await resolveStreamV2({ permalink });
    assert.equal(outcome.kind, 'answer');
    assert.deepEqual(sent, [{ url: '/api/search-restore', input: { permalink } }]);
});
