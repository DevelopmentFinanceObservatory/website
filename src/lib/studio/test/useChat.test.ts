/**
 * `useChat`, driven through hookRuntime.ts against a fake harness: the owed
 * removals a reopened conversation sends again, and what the page does with
 * the harness's answers. The hook is bundled with esbuild (about a second),
 * with `react` aliased to hookRuntime.ts and `@` to `src`.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { after, before, test, type TestContext } from 'node:test';

import { build } from 'esbuild';

import type {
    ChatSnapshot,
    TurnWidget,
    useChat as UseChat,
} from '../../../components/organisms/Studio/hooks/useChat.ts';
import { canvasWidgetsOf } from '../../chat/canvas.ts';
import { rowValues } from '../changeNote.ts';
import { OWED_RETRY_MS } from '../owedRemovals.ts';
import { streamedText } from '../replyStream.ts';
import { widgetFromComponent } from '../widgets.ts';
import type { ComponentCreated, ComponentRevised } from '../wire.ts';
import type { renderHook as RenderHook } from './hookRuntime.ts';

const REPO = join(import.meta.dirname, '../../../..');

let out: string;
let useChat: typeof UseChat;
let renderHook: typeof RenderHook;

before(async () => {
    out = await mkdtemp(join(tmpdir(), 'use-chat-'));

    const file = join(out, 'useChat.mjs');

    await build({
        stdin: {
            contents: [
                "export { useChat } from '@/components/organisms/Studio/hooks/useChat';",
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
        alias: { '@': './src', react: './src/lib/studio/test/hookRuntime.ts' },
        logLevel: 'error',
    });

    ({ useChat, renderHook } = await import(pathToFileURL(file).href));
});

after(async () => {
    await rm(out, { recursive: true, force: true });
});

type Block = { id: string; revision: number };

/**
 * A harness for one conversation: its composition at `revision` holding
 * `blocks`, its state route, and its composition route, which refuses an
 * edit sent against another revision (409 `edit_conflict`) and a remove of
 * a card it lacks (404 no block). `beforeEdit` runs before each edit
 * lands, as another writer would. `stateFails` answers the state route 500,
 * and the route starts failing after `failStateAfter` reads. The first
 * `busyEdits` edits are answered busy (409 `transient_unavailable`), as
 * while a turn runs. With `sessionGone`, every edit is answered as for a
 * conversation the harness no longer holds (404 at `/conversation_id`).
 */
const fakeHarness = ({
    revision,
    blocks,
    beforeEdit,
    failStateAfter,
    busyEdits = 0,
    sessionGone = false,
}: {
    revision: number;
    blocks: Block[];
    beforeEdit?: (harness: { revision: number; blocks: Block[] }, edit: number) => void;
    failStateAfter?: number;
    busyEdits?: number;
    sessionGone?: boolean;
}) => {
    const edits: { remove: string; expected?: number; composition?: string }[] = [];
    const harness = {
        revision,
        blocks: [...blocks],
        stateFails: false,
        edits: edits,
        reads: 0,
    };
    const manifest = () => ({
        composition_id: 'cps_1',
        revision: harness.revision,
        actor: 'user',
        blocks: harness.blocks.map((block) => ({
            component_id: block.id,
            revision: block.revision,
            type: 'line_chart',
            title: block.id,
        })),
        counts: {
            all: harness.blocks.length,
            stats: 0,
            charts: harness.blocks.length,
            tables: 0,
            notes: 0,
        },
    });
    const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        const url =
            typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;

        if (url.startsWith('/api/studio/state')) {
            harness.reads += 1;

            const fails = harness.stateFails;

            if (harness.reads === failStateAfter) {
                harness.stateFails = true;
            }

            return fails
                ? new Response('{}', { status: 500 })
                : Response.json({
                      conversation_id: 'conv_1',
                      turn: null,
                      closed_since: [],
                      closed_total: 0,
                      manifest: manifest(),
                  });
        }

        if (url === '/api/studio/composition') {
            const body = JSON.parse(String(init?.body));
            const id: string = body.operations[0].component_id;

            beforeEdit?.(harness, harness.edits.length);
            harness.edits.push({
                remove: id,
                expected: body.expected_revision,
                composition: body.composition_id,
            });

            if (sessionGone) {
                return Response.json(
                    {
                        error: 'not_found',
                        retry: 'do_not_retry',
                        detail: "no conversation 'conv_1'",
                        pointer: '/conversation_id',
                    },
                    { status: 404 },
                );
            }

            if (harness.edits.length <= busyEdits) {
                return Response.json(
                    {
                        error: 'transient_unavailable',
                        retry: 'retry_after',
                        retry_after_seconds: 1,
                        detail: 'a turn is running',
                    },
                    { status: 409 },
                );
            }

            if (
                body.expected_revision !== undefined &&
                body.expected_revision !== harness.revision
            ) {
                return Response.json(
                    {
                        error: 'edit_conflict',
                        retry: 'refresh_then_retry',
                        detail: 'the composition moved',
                    },
                    { status: 409 },
                );
            }

            if (!harness.blocks.some((block) => block.id === id)) {
                return Response.json(
                    {
                        error: 'not_found',
                        retry: 'refresh_then_retry',
                        detail: `no block '${id}' in the composition`,
                        pointer: '/operations/component_id',
                    },
                    { status: 404 },
                );
            }

            harness.blocks = harness.blocks.filter((block) => block.id !== id);
            harness.revision += 1;

            return Response.json(manifest());
        }

        return new Response('{}', { status: 404 });
    };

    return { harness, fetch };
};

// A save from before manifest pins that hid `removed` among `ids`, all
// harness cards of composition cps_1 at `revision`, each at card revision 1.
const pinlessSave = (revision: number, ids: string[], removed: string[]): ChatSnapshot => ({
    sessionId: 'conv_1',
    messages: [],
    widgets: ids.map((id) => ({
        kind: 'chart',
        id,
        chartType: 'line',
        title: id,
        categories: [],
        series: [],
        turn: 1,
        ref: { component_id: id, revision: 1 },
    })),
    turnCount: 1,
    canvas: { compositionId: 'cps_1', revision, ids },
    removedIds: removed,
});

// Reopen `saved` on a page with the harness's fetch, and let it settle.
const reopen = async (
    t: TestContext,
    saved: ChatSnapshot,
    fetch: typeof globalThis.fetch,
    options: Parameters<typeof UseChat>[1] = {},
) => {
    t.mock.method(globalThis, 'fetch', fetch);
    t.mock.method(console, 'warn', () => {});

    const page = renderHook(() => useChat(undefined, { readsState: true, ...options }));

    page.result().hydrate(saved);
    await page.settle();
    page.result().reattach();
    await page.settle(60);

    return page;
};

test('a reopened page sends its owed removals one at a time, each against the revision the last left', async (t) => {
    const { harness, fetch } = fakeHarness({
        revision: 5,
        blocks: ['cmp_a', 'cmp_x', 'cmp_y', 'cmp_z'].map((id) => ({ id, revision: 1 })),
    });
    const page = await reopen(
        t,
        pinlessSave(5, ['cmp_a', 'cmp_x', 'cmp_y', 'cmp_z'], ['cmp_x', 'cmp_y', 'cmp_z']),
        fetch,
    );

    assert.deepEqual(harness.edits, [
        { remove: 'cmp_x', expected: 5, composition: 'cps_1' },
        { remove: 'cmp_y', expected: 6, composition: 'cps_1' },
        { remove: 'cmp_z', expected: 7, composition: 'cps_1' },
    ]);
    assert.deepEqual(
        harness.blocks.map((block) => block.id),
        ['cmp_a'],
    );
    assert.deepEqual(page.result().owedRemovals, []);
    page.unmount();
});

test('a resend held busy while the model draws the card again goes against the revision it was picked for', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });

    const { harness, fetch } = fakeHarness({
        revision: 5,
        blocks: [
            { id: 'cmp_a', revision: 1 },
            { id: 'cmp_x', revision: 1 },
        ],
        busyEdits: 1,
    });
    const page = await reopen(t, pinlessSave(5, ['cmp_a', 'cmp_x'], ['cmp_x']), fetch);

    // The resend went once and waits out the busy answer.
    assert.equal(harness.edits.length, 1);

    // Meanwhile the model draws cmp_x again, and a read brings it, which
    // settles the entry.
    harness.blocks = harness.blocks.map((block) =>
        block.id === 'cmp_x' ? { ...block, revision: 2 } : block,
    );
    harness.revision += 1;
    page.result().reattach();
    await page.settle(60);

    assert.deepEqual(page.result().owedRemovals, []);

    // The resend goes again against revision 5, and the harness refuses it.
    t.mock.timers.tick(1_000);
    await page.settle(60);

    assert.deepEqual(
        harness.edits.map((edit) => edit.expected),
        [5, 5],
    );
    assert.deepEqual(
        harness.blocks.map((block) => block.id),
        ['cmp_a', 'cmp_x'],
    );
    page.unmount();
});

test('a resend whose re-read fails is left for the run and sent again after a wait', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });

    const { harness, fetch } = fakeHarness({
        revision: 5,
        blocks: [
            { id: 'cmp_a', revision: 1 },
            { id: 'cmp_x', revision: 1 },
        ],
        beforeEdit: (moved, edit) => {
            if (edit === 0) {
                moved.revision += 1;
            }
        },
        failStateAfter: 1,
    });
    const saved = pinlessSave(5, ['cmp_a', 'cmp_x'], ['cmp_x']);

    // Reattach's read lands, then the state route fails. The resend of
    // cmp_x is stale, and its re-read brings nothing.
    const page = await reopen(t, saved, fetch);

    // One send, one failed re-read, and the card waits for the retry.
    assert.equal(harness.edits.length, 1);
    assert.equal(harness.reads, 2);
    assert.deepEqual(
        page.result().owedRemovals.map((entry) => entry.id),
        ['cmp_x'],
    );

    // The retry, once the state route answers, meets the moved canvas once
    // more, reads it, and lands.
    harness.stateFails = false;
    t.mock.timers.tick(2_000);
    await page.settle(60);

    assert.deepEqual(
        harness.edits.map((edit) => edit.expected),
        [5, 5, 6],
    );
    assert.deepEqual(
        harness.blocks.map((block) => block.id),
        ['cmp_a'],
    );
    assert.deepEqual(page.result().owedRemovals, []);
    page.unmount();
});

test('a resend answered as a conversation the harness lost leaves the session and arms no retry', async (t) => {
    const { harness, fetch } = fakeHarness({
        revision: 5,
        blocks: [
            { id: 'cmp_a', revision: 1 },
            { id: 'cmp_x', revision: 1 },
        ],
        sessionGone: true,
    });
    const timers = t.mock.method(globalThis, 'setTimeout');
    const page = await reopen(t, pinlessSave(5, ['cmp_a', 'cmp_x'], ['cmp_x']), fetch);

    assert.equal(harness.edits.length, 1);
    assert.equal(page.result().canvas, null);
    assert.deepEqual(
        timers.mock.calls.filter((call) => call.arguments[1] === OWED_RETRY_MS),
        [],
    );
    page.unmount();
});

test('a turn on a conversation the harness cannot convert ends with a note offering a new conversation, sent once', async (t) => {
    const fetch = t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) =>
        String(input).startsWith('/api/studio/turn')
            ? Response.json(
                  {
                      error: 'capability_unavailable',
                      retry: 'do_not_retry',
                      detail: 'cannot convert',
                      constraint_id: 'conversation_unconvertible',
                  },
                  { status: 503 },
              )
            : new Response('{}', { status: 404 }),
    );

    t.mock.method(console, 'warn', () => {});

    const page = renderHook(() => useChat());

    page.result().send('hello');
    await page.settle(30);

    const turns = fetch.mock.calls.filter((call) =>
        String(call.arguments[0]).startsWith('/api/studio/turn'),
    );
    const reply = page.result().messages.at(-1);

    assert.equal(turns.length, 1);
    assert.ok(reply?.role === 'bot' && reply.text.includes('new conversation'));
    page.unmount();
});

test('a stored conversation the harness cannot convert opens with one note offering a new conversation, its state read once', async (t) => {
    let reads = 0;
    const page = await reopen(t, pinlessSave(5, ['cmp_a'], []), async (input) => {
        if (!String(input).startsWith('/api/studio/state')) {
            return new Response('{}', { status: 404 });
        }

        reads += 1;

        return Response.json(
            {
                error: 'capability_unavailable',
                retry: 'do_not_retry',
                detail: 'cannot convert',
                constraint_id: 'conversation_unconvertible',
            },
            { status: 503 },
        );
    });
    const notes = page
        .result()
        .messages.filter(
            (message) => message.role === 'bot' && message.text.includes('new conversation'),
        );

    assert.equal(reads, 1);
    assert.equal(notes.length, 1);
    page.unmount();
});

test('a conversation reopened without its session sends what the reader typed beside the recap, once', async (t) => {
    const bodies: Record<string, unknown>[] = [];
    let checked = () => {};
    const page = await reopen(
        t,
        {
            sessionId: null,
            messages: Array.from({ length: 12 }, (_, at) => [
                { role: 'user' as const, text: `question ${at}`, turn: at + 1 },
                { role: 'bot' as const, text: `reply ${at}` },
            ]).flat(),
            widgets: [],
            turnCount: 12,
        },
        async (input, init) => {
            if (!String(input).startsWith('/api/studio/turn')) {
                return new Response('{}', { status: 404 });
            }

            bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);

            return chunk(bodies.length, [done()]);
        },
        {
            // What the recap may quote is settled only after the prompt goes.
            recapOf: async (messages) => {
                await new Promise<void>((resolve) => (checked = resolve));

                return messages.map((message) =>
                    message.text === 'reply 10' ? { ...message, text: 'hidden' } : message,
                );
            },
        },
    );

    page.result().send('and in Kenya?');
    await page.settle(60);
    assert.deepEqual(bodies, []);
    checked();
    await page.settle(60);
    page.result().send('and in Mali?');
    await page.settle(60);

    assert.match(String(bodies[0]['message']), /hidden[^]*reply 11[^]*and in Kenya\?$/);
    assert.doesNotMatch(String(bodies[0]['message']), /reply 10/);
    assert.deepEqual(
        bodies.map((body) => body['authored']),
        [
            {
                message: 'and in Kenya?',
                earlier: Array.from({ length: 10 }, (_, at) => `question ${at + 2}`),
            },
            undefined,
        ],
    );
    page.unmount();
});

test('a prompt stopped while its recap is settled is given back, and each next one carries the recap until one is admitted', async (t) => {
    const bodies: string[] = [];
    let settles = false;
    const page = await reopen(
        t,
        {
            sessionId: null,
            messages: [
                { role: 'user', text: 'question', turn: 1 },
                { role: 'bot', text: 'reply' },
            ],
            widgets: [],
            turnCount: 1,
        },
        async (input, init) => {
            if (String(input).startsWith('/api/studio/turn')) bodies.push(String(init?.body));

            return new Response('{}', { status: 404 });
        },
        {
            recapOf: (messages) => (settles ? Promise.resolve(messages) : new Promise(() => {})),
        },
    );

    page.result().send('and in Kenya?');
    await page.settle(60);
    page.result().stop();
    await page.settle(60);

    assert.deepEqual(bodies, []);
    assert.equal(page.result().thinking, false);

    const prompt = page.result().messages.find((message) => message.text === 'and in Kenya?');

    assert.equal(prompt?.role === 'user' && prompt.refunded, true);

    settles = true;
    page.result().send('and in Mali?');
    await page.settle(60);
    page.result().send('and in Togo?');
    await page.settle(60);
    assert.equal(bodies.length, 2);
    bodies.forEach((body) => assert.match(body, /reply/));
    page.unmount();
});

test('a picked example names its source on its own turn request alone, queued or not', async (t) => {
    const bodies: Record<string, unknown>[] = [];
    let endFirst = () => {};

    t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
        if (!String(input).startsWith('/api/studio/turn')) {
            return new Response('{}', { status: 404 });
        }

        bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);

        const done = 'data: {"event":"done","seq":1,"trace_id":"t"}\n\n';

        if (bodies.length > 1) {
            return new Response(done);
        }

        // The first turn runs until the test ends it, so the next two queue.
        return new Response(
            new ReadableStream({
                start(controller) {
                    endFirst = () => {
                        controller.enqueue(new TextEncoder().encode(done));
                        controller.close();
                    };
                },
            }),
        );
    });
    t.mock.method(console, 'warn', () => {});

    const page = renderHook(() => useChat());

    page.result().send('Compare remittances', undefined, undefined, undefined, 'example');
    await page.settle();
    page.result().send('my own question');
    page.result().send('What data is available?', undefined, undefined, undefined, 'availability');
    await page.settle();
    endFirst();
    await page.settle(60);

    assert.deepEqual(
        bodies.map((body) => [body['message'], body['prompt_source']]),
        [
            ['Compare remittances', 'example'],
            ['my own question', undefined],
            ['What data is available?', 'availability'],
        ],
    );
    page.unmount();
});

for (const ending of ['done', 'stop'] as const) {
    test(`an answer’s deltas leave the transcript alone until the turn ends (${ending}), and a save mid-stream holds them`, async (t) => {
        const encoder = new TextEncoder();
        const frame = (body: object) => encoder.encode(`data: ${JSON.stringify(body)}\n\n`);
        let send: (body: object) => void = () => {};
        let end = () => {};

        t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
            if (!String(input).startsWith('/api/studio/turn')) {
                return new Response('{}', { status: 404 });
            }

            return new Response(
                new ReadableStream({
                    start(controller) {
                        send = (body) => controller.enqueue(frame(body));
                        end = () => {
                            end = () => {};
                            controller.close();
                        };
                    },
                }),
            );
        });
        t.mock.method(console, 'warn', () => {});

        const page = renderHook(() => useChat());
        const reply = () => page.result().messages.at(-1)?.text ?? null;

        page.result().send('What data is there?');
        await page.settle();
        send({
            event: 'activity.step',
            seq: 0,
            step_id: 's1',
            label: 'Reading the catalogue',
            status: 'complete',
            detail: null,
            tool: 'sources',
            duration_ms: 10,
            produced: null,
        });
        await page.settle();

        const transcript = page.result().messages;

        send({ event: 'message.delta', seq: 1, text: 'The DFO holds ' });
        send({ event: 'message.delta', seq: 2, text: '95 datasets.' });
        await page.settle();

        assert.equal(page.result().messages, transcript);
        assert.equal(reply(), '');
        assert.equal(
            streamedText(page.result().replyStream, 1, reply() ?? ''),
            'The DFO holds 95 datasets.',
        );
        assert.equal(
            page.result().withStreamedReply(page.result().messages).at(-1)?.text,
            'The DFO holds 95 datasets.',
        );

        if (ending === 'done') {
            send({ event: 'done', seq: 3, trace_id: 't' });
            end();
        } else {
            page.result().stop();
        }

        await page.settle(60);

        assert.equal(reply(), 'The DFO holds 95 datasets.');
        assert.equal(streamedText(page.result().replyStream, 1, reply() ?? ''), reply());
        assert.equal(page.result().thinking, false);
        end();
        page.unmount();
    });
}

test('a card unit change writes its prompt marked edit, a question does not, and a reopened save keeps the mark', async (t) => {
    t.mock.method(globalThis, 'fetch', async () => new Response('{}', { status: 404 }));
    t.mock.method(console, 'warn', () => {});
    t.mock.method(console, 'error', () => {});

    const page = renderHook(() => useChat());

    page.result().applyUnit({
        title: 'ODA',
        offer: {
            currencies: [{ code: 'USD', name: 'US dollars', prices: ['current', 'constant'] }],
            presets: [],
            start: { currency: 'USD', prices: 'current' },
        },
        request: {
            component_id: 'cmp_1',
            spec_id: 'spec_1',
            turn: 1,
            unit: { currency: 'USD', prices: 'constant', base_year: 2023 },
        },
    });
    await page.settle(60);
    page.result().send('What about Kenya?');
    await page.settle(60);

    const prompts = page.result().messages.filter((message) => message.role === 'user');

    assert.deepEqual(
        prompts.map((message) => message.edit),
        [{ card: 'cmp_1', row: 'unit' }, undefined],
    );

    page.result().hydrate({
        sessionId: 'conv_1',
        messages: [
            {
                role: 'user',
                text: 'Constant 2023 US dollars',
                edit: { card: 'cmp_1', row: 'unit' },
            },
            { role: 'bot', text: '' },
        ],
        widgets: [],
        turnCount: 1,
    });
    await page.settle();

    const [reopened] = page.result().messages;

    assert.deepEqual(reopened?.role === 'user' && reopened.edit, { card: 'cmp_1', row: 'unit' });
    page.unmount();
});

test('a card redrawn under a new id is on the held canvas before the manifest frame names it', async (t) => {
    const created = JSON.parse(
        readFileSync(
            new URL('./fixtures/event-19-component-unit-change.json', import.meta.url),
            'utf8',
        ),
    ) as ComponentCreated;
    const old = created.replaces ?? '';
    const encoder = new TextEncoder();

    t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
        if (!String(input).startsWith('/api/studio/turn')) {
            return new Response('{}', { status: 404 });
        }

        // The card arrives and the stream stays open, so no manifest follows.
        return new Response(
            new ReadableStream({
                start(controller) {
                    controller.enqueue(encoder.encode(`data: ${JSON.stringify(created)}\n\n`));
                },
            }),
            { headers: { 'x-dfo-turn-index': '2' } },
        );
    });
    t.mock.method(console, 'warn', () => {});

    const page = renderHook(() => useChat());
    const oldCard = widgetFromComponent({ ...created, component_id: old, replaces: null });

    assert.ok(oldCard);
    page.result().hydrate({
        sessionId: 'conv_1',
        messages: [
            { role: 'user', text: 'Q', turn: 1, harnessTurn: 1 },
            { role: 'bot', text: 'A' },
        ],
        widgets: [{ ...oldCard, turn: 1 }],
        turnCount: 1,
        canvas: { compositionId: 'cps_1', revision: 1, ids: [old], pinned: [] },
    });
    await page.settle();
    page.result().send('Make it constant prices');
    await page.settle(60);

    const { canvas, widgets } = page.result();
    const shown = canvasWidgetsOf({ widgets, pinnedIds: [], removedIds: [], canvas }).map(
        ({ id }) => id,
    );

    assert.deepEqual(shown, [created.component_id]);
    page.unmount();
});

// A card with an offer of places, as a reopened conversation holds it.
const placesCard = () => {
    const created = JSON.parse(
        readFileSync(
            new URL('./fixtures/event-06-component-created.json', import.meta.url),
            'utf8',
        ),
    ) as ComponentCreated;
    const widget = widgetFromComponent({
        ...created,
        card_changes: {
            spec_id: 'spec_1',
            places: [
                {
                    role: 'destination',
                    multiple: false,
                    chosen: [{ id: 'country/ETH', label: 'Ethiopia' }],
                },
            ],
        },
    });

    assert.ok(widget && widget.kind !== 'text');

    return { ...widget, turn: 1 };
};

test('a card change of places sends apply_change, marks its prompt, and only a stale refusal clears the offer', async (t) => {
    for (const [status, constraint, cleared] of [
        [422, 'scope_choice_stale', true],
        [422, 'change_not_offered', false],
        [422, 'change_no_data', false],
        [422, 'dataset_history_only', false],
        [503, 'place_options_unavailable', false],
    ] as const) {
        const bodies: Record<string, unknown>[] = [];

        t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
            if (!String(input).startsWith('/api/studio/turn')) {
                return new Response('{}', { status: 404 });
            }

            bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);

            return Response.json(
                {
                    error: status === 503 ? 'transient_unavailable' : 'constraint_violation',
                    retry: status === 503 ? 'retry_after_delay' : 'do_not_retry',
                    detail: `Refused: ${constraint}.`,
                    constraint_id: constraint,
                    pointer: '/apply_change',
                },
                { status },
            );
        });
        t.mock.method(console, 'warn', () => {});
        t.mock.method(console, 'error', () => {});

        const page = renderHook(() => useChat());
        const card = placesCard();

        page.result().hydrate({
            sessionId: 'conv_1',
            messages: [
                { role: 'user', text: 'Q', turn: 1, harnessTurn: 1 },
                { role: 'bot', text: 'A' },
            ],
            widgets: [card],
            turnCount: 1,
        });
        await page.settle();
        page.result().applyChange({
            title: 'Aid',
            row: 'shows',
            role: 'destination',
            label: 'Recipient',
            words: 'Kenya',
            request: {
                component_id: card.id,
                spec_id: 'spec_1',
                change: { kind: 'places', role: 'destination', entities: ['country/KEN'] },
            },
        });
        await page.settle(60);

        const { messages, widgets } = page.result();
        const held = widgets.find((widget) => widget.id === card.id);

        assert.deepEqual(bodies[0]?.['apply_change'], {
            component_id: card.id,
            spec_id: 'spec_1',
            change: { kind: 'places', role: 'destination', entities: ['country/KEN'] },
        });
        assert.equal(bodies[0]?.['message'], undefined);
        assert.deepEqual(
            messages.slice(-2).map((message) => [message.role, message.text]),
            [
                ['user', 'Kenya'],
                ['bot', `_Refused: ${constraint}._`],
            ],
            constraint,
        );
        const prompt = messages.at(-2);

        assert.deepEqual(prompt?.role === 'user' && prompt.edit, {
            card: card.id,
            row: 'shows',
            role: 'destination',
        });
        assert.equal(held?.kind !== 'text' && held?.cardChanges === undefined, cleared, constraint);
        page.unmount();
        t.mock.restoreAll();
    }
});

test('a card role’s places are read once per conversation and card revision, again after a failure, and anew once the card is replaced, whose replacement keeps its plan step', async (t) => {
    const created = JSON.parse(
        readFileSync(
            new URL('./fixtures/event-06-component-created.json', import.meta.url),
            'utf8',
        ),
    ) as ComponentCreated;
    // The redrawn card's frame names no plan, as an older harness's does.
    const redrawn: ComponentCreated = {
        ...created,
        component_id: 'cmp_2',
        replaces: created.component_id,
        created_from: { step_id: 's2' },
    };
    // The card's next revision, whose payload the page reads by id.
    const revised: ComponentRevised = {
        event: 'component.revised',
        seq: 0,
        component_id: created.component_id,
        revision: 2,
        changed: ['presentation'],
        fact_summary: created.fact_summary,
    };
    const turns = [revised, redrawn];
    const reads: string[] = [];
    let fail = true;

    t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
        const url = new URL(String(input), 'http://site.test');

        if (url.pathname === '/api/studio/turn') {
            return new Response(
                [turns.shift(), { event: 'done', seq: 9, trace_id: 't' }]
                    .map((frame) => `data: ${JSON.stringify(frame)}\n\n`)
                    .join(''),
                { headers: { 'x-dfo-turn-index': String(3 - turns.length) } },
            );
        }

        if (url.pathname !== '/api/studio/places') {
            return new Response('{}', { status: 404 });
        }

        reads.push(
            `${url.searchParams.get('conversation_id')} ${url.searchParams.get('component_id')}`,
        );

        if (fail) {
            fail = false;

            return Response.json({ error: 'transient_unavailable' }, { status: 503 });
        }

        return Response.json({
            component_id: url.searchParams.get('component_id'),
            role: 'destination',
            options: [{ id: 'country/KEN', label: 'Kenya' }],
            truncated: false,
        });
    });
    t.mock.method(console, 'warn', () => {});

    const page = renderHook(() => useChat());
    const old = widgetFromComponent(created);

    assert.ok(old);
    page.result().hydrate({
        sessionId: 'conv_1',
        messages: [
            { role: 'user', text: 'Q', turn: 1, harnessTurn: 1 },
            { role: 'bot', text: 'A' },
        ],
        widgets: [{ ...old, turn: 1 }],
        turnCount: 1,
    });
    await page.settle();

    const { placeOptions } = page.result();
    const id = created.component_id;
    const first = await placeOptions(id, 'destination');
    const second = await placeOptions(id, 'destination');
    const third = await placeOptions(id, 'destination');

    assert.equal(first.kind, 'failed');
    assert.equal(second.kind, 'options');
    assert.equal(third, second);
    assert.deepEqual(reads, [`conv_1 ${id}`, `conv_1 ${id}`]);

    // A new revision of the card reads its list once more.
    page.result().send('Retitle it');
    await page.settle(60);
    await placeOptions(id, 'destination');
    await placeOptions(id, 'destination');
    assert.equal(reads.length, 3);

    // Another conversation holding a card of the same id reads its own.
    page.result().hydrate({
        sessionId: 'conv_2',
        messages: [
            { role: 'user', text: 'Q', turn: 1, harnessTurn: 1 },
            { role: 'bot', text: 'A' },
        ],
        widgets: [{ ...old, turn: 1 }],
        turnCount: 1,
    });
    await page.settle();
    await placeOptions(id, 'destination');
    assert.deepEqual(reads.slice(3), [`conv_2 ${id}`]);

    page.result().send('Redraw it');
    await page.settle(60);
    await placeOptions(id, 'destination');

    assert.deepEqual(reads.slice(4), [`conv_2 ${id}`]);

    const replacement = page.result().widgets.find((widget) => widget.id === 'cmp_2');

    assert.deepEqual(replacement?.kind !== 'text' && replacement?.planStep, {
        plan_version_id: 'plan_01j9ze2k7c',
        plan_step_id: 's3',
    });
    page.unmount();
});

test('a page reloaded while a card change runs rebuilds its prompt with the edit mark, or keys the prompt it saved by the change', async (t) => {
    const change = { card: 'cmp_1', row: 'shows', role: 'destination' } as const;
    const held: ChatSnapshot['messages'] = [
        { role: 'user', text: 'Aid to Kenya', harnessTurn: 1, turn: 1 },
        { role: 'bot', text: 'Here.' },
    ];

    // The page saved its prompt before the stream named the turn, and the
    // harness words the turn as a sentence of its own.
    for (const [name, saved, recorded] of [
        ['a prompt the page lacks', held, 'Uganda'],
        [
            'a prompt the page saved',
            [
                ...held,
                { role: 'user', text: 'Uganda', turn: 2, edit: change },
                { role: 'bot', text: '' },
            ],
            'Change Aid to Kenya to Uganda.',
        ],
    ] as const) {
        await t.test(name, async (t) => {
            const fetch = async (input: RequestInfo | URL): Promise<Response> => {
                const url = String(input);

                if (url.startsWith('/api/studio/state')) {
                    return Response.json({
                        conversation_id: 'conv_1',
                        turn: {
                            index: 2,
                            status: 'running',
                            trace_id: 'tr_2',
                            user_message: recorded,
                            card_change: {
                                component_id: 'cmp_1',
                                kind: 'places',
                                role: 'destination',
                            },
                            lease_live: false,
                        },
                        closed_since: [],
                        closed_total: 1,
                    });
                }

                if (url === '/api/studio/resume') {
                    return new Response('data: {"event":"done","seq":1,"trace_id":"tr_2"}\n\n', {
                        headers: { 'x-dfo-turn-index': '2' },
                    });
                }

                return new Response('{}', { status: 404 });
            };
            const page = await reopen(
                t,
                { sessionId: 'conv_1', messages: [...saved], widgets: [], turnCount: 1 },
                fetch,
            );
            const prompts = page
                .result()
                .messages.slice(2)
                .flatMap((message) =>
                    message.role === 'user'
                        ? [[message.text, message.edit, message.harnessTurn, !!message.unkeyed]]
                        : [],
                );

            assert.deepEqual(prompts, [['Uganda', change, 2, false]]);
            page.unmount();
        });
    }
});

test('an answer to a clarifying question keeps the question it answered', async (t) => {
    // The harness's two-question pause (`event-14`).
    const ask = readFileSync(
        new URL('./fixtures/event-14-elicitation-questions.json', import.meta.url),
        'utf8',
    );

    t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
        const url = String(input);

        if (url === '/api/studio/turn') {
            return new Response(`data: ${JSON.stringify(JSON.parse(ask))}\n\n`, {
                headers: { 'x-dfo-turn-index': '1' },
            });
        }

        if (url === '/api/studio/interrupt') {
            return new Response('data: {"event":"done","seq":9,"trace_id":"t"}\n\n', {
                headers: { 'x-dfo-turn-index': '1' },
            });
        }

        return new Response('{}', { status: 404 });
    });
    t.mock.method(console, 'warn', () => {});

    const page = renderHook(() => useChat());

    page.result().send('How much aid went to Kenya?');
    await page.settle(60);
    page.result().answerClarify({
        q1: { kind: 'option', option_id: 'spec_4d5e6f7a33333333' },
        q2: { kind: 'option', option_id: 'o2' },
    });
    await page.settle(60);

    const answer = page
        .result()
        .messages.find((message) => message.role === 'user' && message.answer);

    assert.equal(
        answer?.role === 'user' && answer.asked,
        'How should the aid be counted? Should the amounts be in current or constant prices?',
    );
    page.unmount();
});

test('a card change queued behind another goes to the card that replaced its card, or is dropped with a reason when that card does not offer it', async (t) => {
    const created = JSON.parse(
        readFileSync(
            new URL('./fixtures/event-06-component-created.json', import.meta.url),
            'utf8',
        ),
    ) as ComponentCreated;
    const window = { start_year: 2016, end_year: 2024, first_year: 2000, last_year: 2024 };
    const card = placesCard();
    const old = card.id;
    const offered = widgetFromComponent({
        ...created,
        card_changes: { spec_id: 'spec_1', window, places: placesCard().cardChanges?.places },
    });

    assert.ok(offered && offered.kind !== 'text');

    for (const [name, replacementWindow, sent] of [
        ['re-targeted', window, 2],
        ['dropped', undefined, 1],
    ] as const) {
        const bodies: Record<string, unknown>[] = [];

        t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
            if (!String(input).startsWith('/api/studio/turn')) {
                return new Response('{}', { status: 404 });
            }

            bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);

            const frames =
                bodies.length === 1
                    ? [
                          {
                              ...created,
                              component_id: 'cmp_2',
                              replaces: old,
                              card_changes: {
                                  spec_id: 'spec_2',
                                  ...(replacementWindow && { window: replacementWindow }),
                                  places: [
                                      {
                                          role: 'destination',
                                          multiple: false,
                                          chosen: [{ id: 'country/KEN', label: 'Kenya' }],
                                      },
                                  ],
                              },
                          },
                          { event: 'done', seq: 9, trace_id: 't' },
                      ]
                    : [{ event: 'done', seq: 9, trace_id: 't' }];

            return new Response(
                frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join(''),
                { headers: { 'x-dfo-turn-index': String(bodies.length + 1) } },
            );
        });
        t.mock.method(console, 'warn', () => {});

        const page = renderHook(() => useChat());

        page.result().hydrate({
            sessionId: 'conv_1',
            messages: [
                { role: 'user', text: 'Q', turn: 1, harnessTurn: 1 },
                { role: 'bot', text: 'A' },
            ],
            widgets: [{ ...offered, turn: 1 }],
            turnCount: 1,
        });
        await page.settle();
        page.result().applyChange({
            title: 'Aid',
            row: 'shows',
            role: 'destination',
            label: 'Recipient',
            words: 'Kenya',
            request: {
                component_id: old,
                spec_id: 'spec_1',
                change: { kind: 'places', role: 'destination', entities: ['country/KEN'] },
            },
        });
        // Asked of the same card while the first change runs.
        page.result().applyChange({
            title: 'Aid',
            row: 'years',
            label: 'Years',
            words: '2010 to 2020',
            request: {
                component_id: old,
                spec_id: 'spec_1',
                change: { kind: 'window', start_year: 2010, end_year: 2020 },
            },
        });
        await page.settle(120);

        assert.equal(bodies.length, sent, name);

        if (sent === 2) {
            assert.deepEqual(bodies[1]?.['apply_change'], {
                component_id: 'cmp_2',
                spec_id: 'spec_2',
                change: { kind: 'window', start_year: 2010, end_year: 2020 },
            });
            assert.deepEqual(page.result().dropped, []);
        } else {
            assert.deepEqual(
                page.result().dropped.map(({ card: id, row }) => [id, row]),
                [['cmp_2', 'years']],
            );
        }

        page.unmount();
        t.mock.restoreAll();
    }
});

test('a places read stops once every caller has left it, and a caller that stays gets its answer', async (t) => {
    const signals: AbortSignal[] = [];

    t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input), 'http://site.test');
        const signal = init?.signal;

        assert.ok(signal);
        signals.push(signal);
        await new Promise((resolve) => setTimeout(resolve, 20));
        signal.throwIfAborted();

        return Response.json({
            component_id: url.searchParams.get('component_id'),
            role: url.searchParams.get('role'),
            options: [{ id: 'country/KEN', label: 'Kenya' }],
            truncated: false,
        });
    });

    const page = renderHook(() => useChat());

    page.result().hydrate({ sessionId: 'conv_1', messages: [], widgets: [], turnCount: 0 });
    await page.settle();

    const { placeOptions } = page.result();
    // A picker that closes at once, as a remounted effect does, then opens
    // again.
    const closed = new AbortController();
    const first = placeOptions('cmp_1', 'destination', closed.signal);

    closed.abort();
    await assert.rejects(first);

    const again = await placeOptions('cmp_1', 'destination', new AbortController().signal);

    assert.equal(again.kind, 'options');
    assert.deepEqual(
        signals.map((signal) => signal.aborted),
        [true, false],
    );

    // Two callers share one read; one leaving leaves it running.
    const leaving = new AbortController();
    const left = placeOptions('cmp_1', 'origin', leaving.signal);
    const staying = placeOptions('cmp_1', 'origin', new AbortController().signal);

    leaving.abort();
    await assert.rejects(left);
    assert.equal((await staying).kind, 'options');
    assert.equal(signals.length, 3);
    assert.equal(signals[2]?.aborted, false);
    page.unmount();
});

// Card identity: the harness's card frame (`event-06`) under `id`, offering a
// change of years, and what a reply's chips name (DockSheets' ReplyContent
// lists the cards whose `turn` is the reply's).
const cardFrame = (id: string, replaces?: string): ComponentCreated => ({
    ...(JSON.parse(
        readFileSync(
            new URL('./fixtures/event-06-component-created.json', import.meta.url),
            'utf8',
        ),
    ) as ComponentCreated),
    component_id: id,
    ...(replaces && { replaces }),
    card_changes: {
        spec_id: `spec_${id}`,
        window: { start_year: 2016, end_year: 2024, first_year: 2000, last_year: 2024 },
    },
});
const yearsCard = (id: string, turn: number) => {
    const widget = widgetFromComponent(cardFrame(id));

    assert.ok(widget);

    return { ...widget, turn };
};
const yearsChange = (id: string) => ({
    title: 'Aid',
    row: 'years' as const,
    label: 'Years',
    words: '2010 to 2020',
    request: {
        component_id: id,
        spec_id: `spec_${id}`,
        change: { kind: 'window' as const, start_year: 2010, end_year: 2020 },
    },
});
const manifestOf = (ids: string[]) => ({
    composition_id: 'cps_1',
    revision: 9,
    actor: 'assistant',
    blocks: ids.map((id) => ({ component_id: id, revision: 1, type: 'line_chart', title: id })),
    counts: { all: ids.length, stats: 0, charts: ids.length, tables: 0, notes: 0 },
});
// One response body, so every frame reaches the page in one chunk.
const chunk = (turnIndex: number, frames: unknown[]) =>
    new Response(frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join(''), {
        headers: { 'x-dfo-turn-index': String(turnIndex) },
    });
const done = (manifest?: ReturnType<typeof manifestOf>) => ({
    event: 'done',
    seq: 99,
    trace_id: 't',
    ...(manifest && { composition: manifest }),
});
const chipsOf = (widgets: readonly { id: string; turn: number }[], turn: number) =>
    widgets.filter((widget) => widget.turn === turn).map((widget) => widget.id);
const drawn = (): ChatSnapshot => ({
    sessionId: 'conv_1',
    messages: [
        { role: 'user', text: 'Aid to Kenya', turn: 1, harnessTurn: 1 },
        { role: 'bot', text: 'Here.' },
    ],
    widgets: [yearsCard('cmp_1', 1)],
    turnCount: 1,
    canvas: { compositionId: 'cps_1', revision: 1, ids: ['cmp_1'] },
});

test('a card change redraws the card under the question that drew it, each time, and the card records only the changes that drew it, also once saved and reopened', async (t) => {
    let index = 1;
    const changes: unknown[] = [];

    t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input) !== '/api/studio/turn') return new Response('{}', { status: 404 });

        const body = JSON.parse(String(init?.body));

        index += 1;

        if (!body.apply_change) return chunk(index, [done()]);

        const change = body.apply_change;

        changes.push(change.component_id);

        // The first change is refused before any turn opens.
        if (changes.length === 1) {
            index -= 1;

            return Response.json(
                { error: 'constraint_violation', retry: 'do_not_retry', detail: 'Refused.' },
                { status: 422 },
            );
        }

        return chunk(index, [cardFrame(`cmp_${index}`, change.component_id as string), done()]);
    });
    t.mock.method(console, 'warn', () => {});
    t.mock.method(console, 'error', () => {});

    const page = renderHook(() => useChat(), { rendersLater: true });

    page.result().hydrate(drawn());
    await page.settle();
    page.result().applyChange(yearsChange('cmp_1'));
    await page.settle(60);
    page.result().applyChange(yearsChange('cmp_1'));
    await page.settle(60);
    page.result().applyChange(yearsChange('cmp_2'));
    await page.settle(60);

    const history = ({ id, turn, replaced, changedIn, before }: TurnWidget) => ({
        id,
        turn,
        replaced,
        changedIn,
        before,
    });
    // Page turn 2 is the refused change, 3 and 4 the ones that drew cmp_2
    // and cmp_3.
    // `before` holds the rows as the reply drew cmp_1.
    const expected = [
        {
            id: 'cmp_3',
            turn: 1,
            replaced: ['cmp_2', 'cmp_1'],
            changedIn: [3, 4],
            before: rowValues(yearsCard('cmp_1', 1)),
        },
    ];

    assert.deepEqual(page.result().widgets.map(history), expected);

    // As useConversationSave saves it, through JSON.
    const { messages, widgets, activity, snapshot } = page.result();
    const saved = JSON.parse(
        JSON.stringify({ ...snapshot(), messages, widgets, activity }),
    ) as ChatSnapshot;

    page.unmount();

    const reopened = renderHook(() => useChat(), { rendersLater: true });

    reopened.result().hydrate(saved);
    await reopened.settle();
    assert.deepEqual(reopened.result().widgets.map(history), expected);
    // The reopened page knows the chain, so a change of the first card,
    // queued behind a question, goes to the card standing for it.
    reopened.result().send('And to Uganda?');
    reopened.result().applyChange(yearsChange('cmp_1'));
    await reopened.settle(80);
    assert.equal(changes.at(-1), 'cmp_3');
    assert.deepEqual(reopened.result().dropped, []);
    reopened.unmount();
});

test('a change queued behind a question goes to the card the question drew in its place, also from the chunk that ended the turn', async (t) => {
    const changes: unknown[] = [];

    t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input) !== '/api/studio/turn') return new Response('{}', { status: 404 });

        const body = JSON.parse(String(init?.body));

        if (!body.apply_change) {
            return chunk(2, [cardFrame('cmp_2', 'cmp_1'), done(manifestOf(['cmp_2']))]);
        }

        changes.push(body.apply_change);

        return chunk(3, [cardFrame('cmp_3', 'cmp_2'), done(manifestOf(['cmp_3']))]);
    });

    const page = renderHook(() => useChat(), { rendersLater: true });

    page.result().hydrate(drawn());
    await page.settle();
    page.result().send('Start it in 2012.');
    page.result().applyChange(yearsChange('cmp_1'));
    await page.settle(80);

    assert.deepEqual(changes, [{ ...yearsChange('cmp_2').request, spec_id: 'spec_cmp_2' }]);
    // The question drew the card again, so the card and its change are that
    // question's.
    assert.deepEqual(chipsOf(page.result().widgets, 2), ['cmp_3']);
    assert.deepEqual(page.result().dropped, []);
    page.unmount();
});

test('a change queued behind a question that takes its card off is dropped, and the card stays with its reply', async (t) => {
    const turns: unknown[] = [];

    t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input) !== '/api/studio/turn') return new Response('{}', { status: 404 });

        turns.push(JSON.parse(String(init?.body)));

        return chunk(2, [done(manifestOf([]))]);
    });
    t.mock.method(console, 'warn', () => {});

    const page = renderHook(() => useChat(), { rendersLater: true });

    page.result().hydrate(drawn());
    await page.settle();
    page.result().send('Take the chart off.');
    page.result().applyChange(yearsChange('cmp_1'));
    await page.settle(80);

    assert.equal(turns.length, 1);
    assert.deepEqual(
        page.result().dropped.map(({ card, row }) => [card, row]),
        [['cmp_1', 'years']],
    );
    assert.deepEqual(chipsOf(page.result().widgets, 1), ['cmp_1']);
    page.unmount();
});

test('a card change carried on after a reload, or read back closed, keeps the card with the question that drew it', async (t) => {
    const openTurn = {
        index: 2,
        status: 'running',
        trace_id: 'tr_2',
        user_message: '2010 to 2020',
        card_change: { component_id: 'cmp_1', kind: 'window' },
        lease_live: false,
    };
    const closedTurn = {
        turn_index: 2,
        user_message: '2010 to 2020',
        reply: '',
        component_ids: ['cmp_2'],
        cards: [
            {
                component_id: 'cmp_2',
                type: 'line_chart',
                title: 'Aid',
                revision: 1,
                replaces: 'cmp_1',
            },
        ],
        card_change: { component_id: 'cmp_1', kind: 'window' },
    };
    const read = cardFrame('cmp_2');

    for (const path of ['resumed', 'rebuilt'] as const) {
        let reads = 0;
        const fetch = async (input: RequestInfo | URL): Promise<Response> => {
            const url = String(input);

            if (url.startsWith('/api/studio/state')) {
                reads += 1;

                return Response.json(
                    path === 'resumed' && reads === 1
                        ? {
                              conversation_id: 'conv_1',
                              turn: openTurn,
                              closed_since: [],
                              closed_total: 1,
                              manifest: manifestOf(['cmp_1']),
                          }
                        : {
                              conversation_id: 'conv_1',
                              turn: { ...openTurn, status: 'done' },
                              closed_since: [closedTurn],
                              closed_total: 2,
                              manifest: manifestOf(['cmp_2']),
                          },
                );
            }

            if (url === '/api/studio/resume') {
                return chunk(2, [cardFrame('cmp_2', 'cmp_1'), done(manifestOf(['cmp_2']))]);
            }

            if (url.startsWith('/api/studio/components/cmp_2')) {
                return Response.json({
                    resolved_payload: read.payload,
                    fact_summary: read.fact_summary,
                    catalog_version: read.catalog_version,
                });
            }

            return new Response('{}', { status: 404 });
        };
        const page = await reopen(t, drawn(), fetch);

        await page.settle(60);

        const { widgets, messages } = page.result();
        const prompt = messages.find((message) => message.role === 'user' && message.edit);

        assert.deepEqual(chipsOf(widgets, 1), ['cmp_2'], path);
        assert.deepEqual(
            widgets.map(({ replaced, changedIn }) => [replaced, changedIn]),
            [[['cmp_1'], [prompt?.role === 'user' ? prompt.turn : -1]]],
            path,
        );
        assert.deepEqual(
            prompt?.role === 'user' && prompt.edit,
            { card: 'cmp_1', row: 'years' },
            path,
        );
        page.unmount();
        t.mock.restoreAll();
    }
});

test('a follow-up on a card after the session is gone names no card and carries the recap', async (t) => {
    const bodies: Record<string, unknown>[] = [];
    const page = await reopen(t, drawn(), async (input, init) => {
        if (String(input).startsWith('/api/studio/turn')) {
            bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);

            return Response.json(
                {
                    error: 'not_found',
                    retry: 'do_not_retry',
                    detail: 'no such conversation',
                    pointer: '/conversation_id',
                },
                { status: 404 },
            );
        }

        return new Response('{}', { status: 503 });
    });
    const card = { title: 'Aid', componentId: 'cmp_1', intent: 'follow_up' as const };

    for (const text of ['and in Mali?', 'and in Togo?']) {
        page.result().send(text, card);
        await page.settle(60);
    }

    assert.deepEqual(
        bodies.map((body) => !!body['component_ref']),
        [true, false],
    );
    assert.match(String(bodies[1]?.['message']), /Aid to Kenya[^]*and in Togo\?$/);
    page.unmount();
});

// A page's own prompts, each with the turn its stream named, if any, before a last one is sent.
for (const [name, held] of [
    ['none of which holds a turn', [undefined, undefined]],
    ['the latest of which holds no turn', [1, undefined]],
] as const) {
    test(`a turn that ends on prompts ${name} keys them and shows each once`, async (t) => {
        const closed = ['Aid to Kenya', 'Aid to Mali', 'Aid to Togo'].map((text, at) => ({
            turn_index: at + 1,
            user_message: text,
            reply: `Reply ${at + 1}`,
            component_ids: [],
        }));
        let sent = false;
        const page = await reopen(
            t,
            {
                sessionId: 'conv_1',
                messages: held.flatMap((harnessTurn, at) => [
                    {
                        role: 'user' as const,
                        text: closed[at]!.user_message,
                        turn: at + 1,
                        ...(harnessTurn && { harnessTurn }),
                    },
                    { role: 'bot' as const, text: closed[at]!.reply },
                ]),
                widgets: [],
                turnCount: 2,
            },
            async (input) => {
                const url = String(input);

                if (url === '/api/studio/turn') {
                    sent = true;

                    return chunk(3, [done()]);
                }

                // The read on opening fails.
                if (!sent || !url.startsWith('/api/studio/state')) {
                    return new Response('{}', { status: 503 });
                }

                const since = Number(new URLSearchParams(url.split('?')[1]).get('since'));

                return Response.json({
                    conversation_id: 'conv_1',
                    turn: null,
                    closed_since: closed.filter((turn) => turn.turn_index > since),
                    closed_total: 3,
                    manifest: null,
                });
            },
        );

        page.result().send('Aid to Togo');
        await page.settle(60);

        assert.deepEqual(
            page
                .result()
                .messages.map((message) =>
                    message.role === 'user' ? [message.text, message.harnessTurn] : message.text,
                ),
            closed.flatMap((turn) => [[turn.user_message, turn.turn_index], turn.reply]),
        );
        page.unmount();
    });
}

test('a state reply that cannot be taken at the end of a turn leaves the chat sending', async (t) => {
    let turn = 2;
    const page = await reopen(t, drawn(), async (input) => {
        if (String(input) === '/api/studio/turn') {
            turn += 1;

            return chunk(turn, [done()]);
        }

        return turn > 2
            ? Response.json({
                  conversation_id: 'conv_1',
                  turn: null,
                  closed_since: [{ turn_index: 2, user_message: 'Aid to Mali', reply: 'Here.' }],
                  closed_total: 3,
                  manifest: null,
              })
            : new Response('{}', { status: 503 });
    });
    const logged = t.mock.method(console, 'error', () => {});

    page.result().send('Aid to Togo');
    await page.settle(60);
    page.result().send('Aid to Benin');
    await page.settle(60);

    assert.ok(logged.mock.callCount() > 0);
    assert.equal(turn, 4);
    page.unmount();
});

test('a turn that ends on a canvas another tab changed brings that tab’s turn and card, and one the page is level with reads no state', async (t) => {
    const first = {
        turn_index: 1,
        user_message: 'Aid to Kenya',
        reply: 'Here.',
        component_ids: [],
    };
    const theirs = {
        turn_index: 2,
        user_message: 'only 2018 to 2022',
        reply: 'Narrowed.',
        component_ids: ['cmp_2'],
        cards: [{ component_id: 'cmp_2', type: 'line_chart', title: 'Aid', revision: 1 }],
    };
    const ours = {
        turn_index: 3,
        user_message: 'show Norway instead',
        reply: 'Norway.',
        component_ids: ['cmp_3'],
        cards: [{ component_id: 'cmp_3', type: 'line_chart', title: 'Aid', revision: 1 }],
    };
    const read = cardFrame('cmp_2');
    let closed: { turn_index: number }[] = [first];
    let reads = 0;
    let turn = 2;
    const fetch = async (input: RequestInfo | URL): Promise<Response> => {
        const url = String(input);

        if (url.startsWith('/api/studio/state')) {
            reads += 1;

            const since = Number(new URLSearchParams(url.split('?')[1]).get('since'));

            return Response.json({
                conversation_id: 'conv_1',
                turn: null,
                closed_since: closed.filter((each) => each.turn_index > since),
                closed_total: closed.length,
                manifest: turn === 2 ? null : manifestOf(['cmp_2', 'cmp_3']),
            });
        }

        if (url === '/api/studio/turn') {
            turn += 1;
            closed = [first, theirs, ours];

            return chunk(turn, [
                ...(turn === 3 ? [cardFrame('cmp_3')] : []),
                done(manifestOf(['cmp_2', 'cmp_3'])),
            ]);
        }

        if (url.startsWith('/api/studio/components/cmp_2')) {
            return Response.json({
                resolved_payload: read.payload,
                fact_summary: read.fact_summary,
                catalog_version: read.catalog_version,
            });
        }

        return new Response('{}', { status: 404 });
    };
    const page = await reopen(t, drawn(), fetch);

    await page.settle(60);
    page.result().send('show Norway instead');
    await page.settle(60);

    const { messages, widgets, canvas } = page.result();

    assert.deepEqual(
        messages.flatMap((message) => (message.role === 'user' ? [message.harnessTurn] : [])),
        [1, 2, 3],
    );
    assert.deepEqual(
        canvas?.ids.filter((id) => !widgets.some((widget) => widget.id === id)),
        [],
    );
    assert.equal(reads, 2);

    page.result().send('and Sweden?');
    await page.settle(60);
    assert.equal(reads, 2);
    page.unmount();
});

test('a card change the harness refuses leaves a waiting plan waiting, one it admits ends the pause, and one asked where pauses hold changes sends nothing', async (t) => {
    const proposed = JSON.parse(
        readFileSync(new URL('./fixtures/event-03-plan-proposed.json', import.meta.url), 'utf8'),
    );
    const unitCard = (): Parameters<ReturnType<typeof useChat>['applyUnit']>[0] => ({
        title: 'Aid',
        offer: {
            currencies: [{ code: 'USD', name: 'US dollars', prices: ['current', 'constant'] }],
            presets: [],
            start: { currency: 'USD', prices: 'current' },
        },
        request: {
            component_id: 'cmp_1',
            spec_id: 'spec_cmp_1',
            turn: 1,
            unit: { currency: 'USD', prices: 'constant', base_year: 2023 },
        },
    });
    const placesChange = {
        title: 'Aid',
        row: 'shows' as const,
        role: 'destination',
        label: 'Recipient',
        words: 'Kenya',
        request: {
            component_id: 'cmp_1',
            spec_id: 'spec_cmp_1',
            change: { kind: 'places' as const, role: 'destination', entities: ['country/KEN'] },
        },
    };

    for (const kind of ['unit', 'years', 'places'] as const) {
        for (const outcome of ['refused', 'admitted', 'held'] as const) {
            const name = `${kind}, ${outcome}`;
            const admitted = outcome === 'admitted';
            const changes: unknown[] = [];

            t.mock.method(
                globalThis,
                'fetch',
                async (input: RequestInfo | URL, init?: RequestInit) => {
                    if (String(input) !== '/api/studio/turn')
                        return new Response('{}', { status: 404 });

                    const body = JSON.parse(String(init?.body));

                    if (body.message) return chunk(2, [proposed]);

                    changes.push(body);

                    if (!admitted) {
                        return Response.json(
                            {
                                error: 'constraint_violation',
                                retry: 'do_not_retry',
                                detail: 'Refused.',
                                constraint_id: 'change_no_data',
                                pointer: kind === 'unit' ? '/apply_unit' : '/apply_change',
                            },
                            { status: 422 },
                        );
                    }

                    return chunk(3, [cardFrame('cmp_2', 'cmp_1'), done()]);
                },
            );
            t.mock.method(console, 'warn', () => {});
            t.mock.method(console, 'error', () => {});

            const page = renderHook(
                () => useChat(undefined, { pausesHoldChanges: outcome === 'held' }),
                { rendersLater: true },
            );

            page.result().hydrate(drawn());
            await page.settle();
            page.result().send('Aid to Ethiopia for health');
            await page.settle(60);
            assert.ok(page.result().plan, name);

            const went =
                kind === 'unit'
                    ? page.result().applyUnit(unitCard())
                    : page
                          .result()
                          .applyChange(kind === 'years' ? yearsChange('cmp_1') : placesChange);

            await page.settle(60);

            assert.equal(went, outcome !== 'held', name);
            assert.equal(changes.length, outcome === 'held' ? 0 : 1, name);
            assert.equal(page.result().plan === null, admitted, name);

            // A refusal's reply keeps the harness's code.
            const reply = page.result().messages.at(-1);

            if (outcome === 'refused') {
                assert.equal(reply?.role === 'bot' && reply.refusal, 'change_no_data', name);
            }
            page.unmount();
            t.mock.restoreAll();
        }
    }
});

test('a card change queued behind a question that pauses on a plan or a question is dropped where pauses hold changes, and waits elsewhere', async (t) => {
    const fixture = (name: string) =>
        JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
    const pauses = {
        plan: fixture('event-03-plan-proposed.json'),
        question: fixture('event-14-elicitation-questions.json'),
    };

    for (const [pause, frame] of Object.entries(pauses)) {
        for (const pausesHoldChanges of [true, false]) {
            const name = `${pause}, ${pausesHoldChanges ? 'drops' : 'waits'}`;
            const turns: unknown[] = [];

            t.mock.method(
                globalThis,
                'fetch',
                async (input: RequestInfo | URL, init?: RequestInit) => {
                    if (String(input) !== '/api/studio/turn') {
                        return new Response('{}', { status: 404 });
                    }

                    turns.push(JSON.parse(String(init?.body)));

                    return chunk(2, [frame]);
                },
            );

            const page = renderHook(() => useChat(undefined, { pausesHoldChanges }), {
                rendersLater: true,
            });

            page.result().hydrate(drawn());
            await page.settle();
            assert.equal(page.result().changesHeld, null, name);
            page.result().send('Aid to Ethiopia for health');
            page.result().applyChange(yearsChange('cmp_1'));
            await page.settle(60);

            assert.equal(turns.length, 1, name);
            assert.ok(pause === 'plan' ? page.result().plan : page.result().clarify, name);
            assert.equal(page.result().changesHeld !== null, pausesHoldChanges, name);
            assert.equal(page.result().queued.length, pausesHoldChanges ? 0 : 1, name);
            assert.deepEqual(
                page.result().dropped.map(({ card, row }) => [card, row]),
                pausesHoldChanges ? [['cmp_1', 'years']] : [],
                name,
            );
            page.unmount();
            t.mock.restoreAll();
        }
    }
});

test('cards on their way show from the running line, a card takes its placeholder, and the stream’s end clears the rest', async (t) => {
    const fixture = (name: string) =>
        JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
    const line = fixture('event-24-activity-step-coming-cards.json');
    const card = fixture('event-06-component-created.json') as ComponentCreated;
    let send: (frames: unknown[]) => void = () => {};
    let end: () => void = () => {};

    t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
        if (String(input) !== '/api/studio/turn') return new Response('{}', { status: 404 });

        return new Response(
            new ReadableStream({
                start(controller) {
                    send = (frames) =>
                        controller.enqueue(
                            new TextEncoder().encode(
                                frames
                                    .map((frame) => `data: ${JSON.stringify(frame)}\n\n`)
                                    .join(''),
                            ),
                        );
                    end = () => controller.close();
                },
            }),
            { headers: { 'x-dfo-turn-index': '2' } },
        );
    });
    t.mock.method(console, 'warn', () => {});

    const page = renderHook(() => useChat());

    page.result().hydrate(drawn());
    await page.settle();

    const none = page.result().coming;

    assert.deepEqual(none, []);
    page.result().send('Aid to Ethiopia');
    await page.settle();
    assert.equal(page.result().coming, none);
    send([line]);
    await page.settle();
    assert.deepEqual(
        page.result().coming.map(({ id, type, turn }) => [id, type, turn]),
        [
            ['s1.0', 'stat_card', 2],
            ['s1.1', 'line_chart', 2],
        ],
    );
    send([{ ...card, component_id: 'cmp_new' }]);
    await page.settle();
    assert.deepEqual(
        page.result().coming.map(({ id }) => id),
        ['s1.1'],
    );
    assert.equal(
        page.result().widgets.find((widget) => widget.id === 'cmp_new')?.placeholderId,
        's1.0',
    );
    // The stream drops. No placeholder stays, and a reopened page shows none.
    end();
    await page.settle(60);
    assert.equal(page.result().coming, none);
    page.unmount();
});

test('a stream that pauses on a plan or a question, is refused, or ends on an error reads no state', async (t) => {
    const fixture = (name: string) =>
        JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
    const endings: [string, () => Response][] = [
        ['plan', () => chunk(2, [fixture('event-03-plan-proposed.json')])],
        ['question', () => chunk(2, [fixture('event-14-elicitation-questions.json')])],
        [
            'refusal',
            () =>
                Response.json(
                    { error: 'constraint_violation', retry: 'do_not_retry', detail: 'No.' },
                    { status: 422 },
                ),
        ],
        [
            'error',
            () =>
                chunk(2, [
                    {
                        event: 'error',
                        seq: 2,
                        error: { error: 'internal', retry: 'do_not_retry', detail: 'x' },
                    },
                ]),
        ],
    ];

    for (const [name, answer] of endings) {
        let reads = 0;
        const fetch = async (input: RequestInfo | URL): Promise<Response> => {
            const url = String(input);

            if (url === '/api/studio/turn') return answer();

            if (url.startsWith('/api/studio/state')) {
                reads += 1;

                return Response.json({
                    conversation_id: 'conv_1',
                    turn: {
                        index: 1,
                        status: 'done',
                        trace_id: 'tr_1',
                        user_message: 'Aid to Kenya',
                        lease_live: false,
                    },
                    closed_since: [],
                    closed_total: 1,
                    manifest: manifestOf(['cmp_1']),
                });
            }

            return new Response('{}', { status: 404 });
        };
        const page = await reopen(t, drawn(), fetch);
        const before = reads;

        page.result().send('Aid to Ethiopia for health');
        await page.settle(60);

        assert.equal(reads, before, name);
        page.unmount();
        t.mock.restoreAll();
    }
});

test('a change queued on a card the reader put back on the canvas, before the harness confirms it, goes to that card', async (t) => {
    const changes: unknown[] = [];
    let finish: () => void = () => {};

    t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);

        // The reader's add stays unanswered.
        if (url === '/api/studio/composition') return new Promise<Response>(() => {});

        if (url !== '/api/studio/turn') return new Response('{}', { status: 404 });

        const body = JSON.parse(String(init?.body));

        if (body.apply_change) {
            changes.push(body.apply_change.component_id);

            return chunk(3, [done()]);
        }

        // The question takes the card off, then runs on.
        return new Response(
            new ReadableStream({
                start(controller) {
                    const send = (frames: unknown[]) =>
                        controller.enqueue(
                            new TextEncoder().encode(
                                frames
                                    .map((frame) => `data: ${JSON.stringify(frame)}\n\n`)
                                    .join(''),
                            ),
                        );

                    send([{ event: 'composition.updated', seq: 1, manifest: manifestOf([]) }]);
                    finish = () => {
                        send([done(manifestOf([]))]);
                        controller.close();
                    };
                },
            }),
            { headers: { 'x-dfo-turn-index': '2' } },
        );
    });
    t.mock.method(console, 'warn', () => {});

    const page = renderHook(() => useChat(), { rendersLater: true });

    page.result().hydrate(drawn());
    await page.settle();
    page.result().send('Show only the totals');
    await page.settle(20);
    assert.deepEqual(page.result().canvas?.ids, []);
    page.result().syncCanvas([{ op: 'add', component_id: 'cmp_1' }]);
    page.result().applyChange(yearsChange('cmp_1'));
    await page.settle(20);
    finish();
    await page.settle(60);

    assert.deepEqual(changes, ['cmp_1']);
    assert.deepEqual(page.result().dropped, []);
    page.unmount();
});

test('a carried-on reply the closing read rewrites shows its words once', async (t) => {
    const openTurn = {
        index: 2,
        status: 'running',
        trace_id: 'tr_2',
        user_message: 'Aid to Uganda',
        lease_live: false,
    };
    const read = cardFrame('cmp_2');
    let resumed = false;
    const fetch = async (input: RequestInfo | URL): Promise<Response> => {
        const url = String(input);

        if (url.startsWith('/api/studio/state')) {
            return Response.json(
                resumed
                    ? {
                          conversation_id: 'conv_1',
                          turn: { ...openTurn, status: 'done' },
                          closed_since: [
                              {
                                  turn_index: 2,
                                  user_message: 'Aid to Uganda',
                                  reply: 'Here is aid to Uganda.',
                                  component_ids: ['cmp_2'],
                                  cards: [
                                      {
                                          component_id: 'cmp_2',
                                          type: 'line_chart',
                                          title: 'Aid',
                                          revision: 1,
                                      },
                                  ],
                              },
                          ],
                          closed_total: 2,
                          manifest: manifestOf(['cmp_1', 'cmp_2']),
                      }
                    : {
                          conversation_id: 'conv_1',
                          turn: openTurn,
                          closed_since: [],
                          closed_total: 1,
                          // A card the running turn drew, which the page reads.
                          manifest: manifestOf(['cmp_1', 'cmp_2']),
                      },
            );
        }

        if (url === '/api/studio/resume') {
            resumed = true;

            // The answer streams in and the stream closes with no `done`.
            return chunk(2, [
                {
                    event: 'activity.step',
                    seq: 1,
                    step_id: 's1',
                    label: 'Read',
                    status: 'complete',
                },
                { event: 'message.delta', seq: 2, text: 'Here is aid ' },
                { event: 'message.delta', seq: 3, text: 'to Uganda.' },
            ]);
        }

        if (url.startsWith('/api/studio/components/cmp_2')) {
            return Response.json({
                resolved_payload: read.payload,
                fact_summary: read.fact_summary,
                catalog_version: read.catalog_version,
            });
        }

        return new Response('{}', { status: 404 });
    };
    const page = await reopen(t, drawn(), fetch);

    await page.settle(80);

    const replies = page
        .result()
        .messages.filter((message) => message.role === 'bot')
        .map((message) => message.text);
    const store = page.result().replyStream;

    assert.deepEqual(replies.slice(1), ['Here is aid to Uganda.']);
    assert.equal(store.store.since(2, store.at), '');
    page.unmount();
});

test('a card change admitted after the page moved to another conversation leaves that conversation’s plan waiting', async (t) => {
    const proposed = JSON.parse(
        readFileSync(new URL('./fixtures/event-03-plan-proposed.json', import.meta.url), 'utf8'),
    );
    let admitOld: () => void = () => {};

    t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);

        if (url !== '/api/studio/turn') return new Response('{}', { status: 404 });

        const body = JSON.parse(String(init?.body));

        if (body.apply_change) {
            // The old conversation's change is answered only later.
            return new Promise<Response>((resolve) => {
                admitOld = () => resolve(chunk(3, [cardFrame('cmp_9', 'cmp_1'), done()]));
            });
        }

        return chunk(1, [proposed]);
    });
    t.mock.method(console, 'warn', () => {});

    const page = renderHook(() => useChat(), { rendersLater: true });

    page.result().hydrate(drawn());
    await page.settle();
    page.result().applyChange(yearsChange('cmp_1'));
    await page.settle(20);
    // A new conversation, whose question waits on a plan.
    page.result().reset();
    await page.settle();
    page.result().send('Aid to Ethiopia for health');
    await page.settle(40);
    assert.ok(page.result().plan);
    admitOld();
    await page.settle(60);

    assert.ok(page.result().plan);
    page.unmount();
});

test('a page opened on a saved conversation follows a card’s replacements from the start', async (t) => {
    const changes: unknown[] = [];

    t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input) !== '/api/studio/turn') return new Response('{}', { status: 404 });

        const body = JSON.parse(String(init?.body));

        if (body.apply_change) changes.push(body.apply_change.component_id);

        return chunk(body.apply_change ? 3 : 2, [done()]);
    });

    const saved: ChatSnapshot = {
        ...drawn(),
        widgets: [{ ...yearsCard('cmp_3', 1), replaced: ['cmp_2', 'cmp_1'] }],
        canvas: { compositionId: 'cps_1', revision: 1, ids: ['cmp_3'] },
    };
    const page = renderHook(() => useChat(saved), { rendersLater: true });

    await page.settle();
    page.result().send('And to Uganda?');
    page.result().applyChange(yearsChange('cmp_1'));
    await page.settle(60);

    assert.deepEqual(changes, ['cmp_3']);
    page.unmount();
});

test('a card change refused while a plan waits leaves the card on the canvas once the plan runs', async (t) => {
    const proposed = JSON.parse(
        readFileSync(new URL('./fixtures/event-03-plan-proposed.json', import.meta.url), 'utf8'),
    );

    for (const kind of ['unit', 'years'] as const) {
        t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
            const url = String(input);
            const body = init?.body ? JSON.parse(String(init.body)) : {};

            if (url === '/api/studio/interrupt') {
                // The plan draws a card beside the chart, as the harness's
                // canvas holds both.
                const both = manifestOf(['cmp_1', 'cmp_p1']);

                return chunk(2, [
                    cardFrame('cmp_p1'),
                    { event: 'composition.updated', seq: 5, manifest: both },
                    done(both),
                ]);
            }

            if (url !== '/api/studio/turn') return new Response('{}', { status: 404 });

            if (body.message) return chunk(2, [proposed]);

            return Response.json(
                {
                    error: 'constraint_violation',
                    retry: 'do_not_retry',
                    detail: 'Refused.',
                    constraint_id: 'scope_choice_stale',
                    pointer: kind === 'unit' ? '/apply_unit' : '/apply_change',
                },
                { status: 422 },
            );
        });
        t.mock.method(console, 'warn', () => {});
        t.mock.method(console, 'error', () => {});

        const page = renderHook(() => useChat(), { rendersLater: true });

        page.result().hydrate(drawn());
        await page.settle();
        page.result().send('Aid to Ethiopia for health');
        await page.settle(60);
        assert.ok(page.result().plan, kind);

        if (kind === 'unit') {
            page.result().applyUnit({
                title: 'Aid',
                offer: {
                    currencies: [{ code: 'EUR', name: 'Euros', prices: ['current'] }],
                    presets: [],
                    start: { currency: 'USD', prices: 'current' },
                },
                request: {
                    component_id: 'cmp_1',
                    spec_id: 'spec_cmp_1',
                    turn: 1,
                    unit: { currency: 'EUR', prices: 'current' },
                },
            });
        } else {
            page.result().applyChange(yearsChange('cmp_1'));
        }
        await page.settle(60);
        assert.ok(page.result().plan, kind);
        page.result().respondPlan('approve');
        await page.settle(80);

        assert.deepEqual(page.result().canvas?.ids, ['cmp_1', 'cmp_p1'], kind);
        assert.deepEqual(
            canvasWidgetsOf({
                widgets: page.result().widgets,
                pinnedIds: [],
                removedIds: [],
                canvas: page.result().canvas,
            }).map((widget) => widget.id),
            ['cmp_1', 'cmp_p1'],
            kind,
        );
        page.unmount();
        t.mock.restoreAll();
    }
});

test('a change queued on a card whose removal the harness still owes is dropped unsent', async (t) => {
    const changes: unknown[] = [];
    let finish: () => void = () => {};

    t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);

        // The owed removal stays unanswered.
        if (url === '/api/studio/composition') return new Promise<Response>(() => {});

        if (url !== '/api/studio/turn') return new Response('{}', { status: 404 });

        const body = JSON.parse(String(init?.body));

        if (body.apply_change) {
            changes.push(body.apply_change.component_id);

            return chunk(3, [done()]);
        }

        // The harness's canvas still holds the card.
        return new Response(
            new ReadableStream({
                start(controller) {
                    finish = () => {
                        controller.enqueue(
                            new TextEncoder().encode(
                                `data: ${JSON.stringify(done(manifestOf(['cmp_1'])))}\n\n`,
                            ),
                        );
                        controller.close();
                    };
                },
            }),
            { headers: { 'x-dfo-turn-index': '2' } },
        );
    });
    t.mock.method(console, 'warn', () => {});

    const page = renderHook(() => useChat(), { rendersLater: true });

    page.result().hydrate({ ...drawn(), owedRemovals: [{ id: 'cmp_1', revision: 1 }] });
    await page.settle();
    page.result().send('Show only the totals');
    await page.settle(20);
    page.result().applyChange(yearsChange('cmp_1'));
    await page.settle(20);
    finish();
    await page.settle(60);

    assert.deepEqual(changes, []);
    assert.deepEqual(
        page.result().dropped.map((drop) => drop.card),
        ['cmp_1'],
    );
    page.unmount();
});

test('Stop clears the cards on their way at once', async (t) => {
    const line = JSON.parse(
        readFileSync(
            new URL('./fixtures/event-24-activity-step-coming-cards.json', import.meta.url),
            'utf8',
        ),
    );

    t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
        if (String(input) !== '/api/studio/turn') return new Response('{}', { status: 404 });

        // The line arrives and the stream stays open.
        return new Response(
            new ReadableStream({
                start(controller) {
                    controller.enqueue(
                        new TextEncoder().encode(`data: ${JSON.stringify(line)}\n\n`),
                    );
                },
            }),
            { headers: { 'x-dfo-turn-index': '2' } },
        );
    });
    t.mock.method(console, 'warn', () => {});

    const page = renderHook(() => useChat());

    page.result().hydrate(drawn());
    await page.settle();
    page.result().send('Aid to Ethiopia');
    await page.settle(20);
    assert.equal(page.result().coming.length, 2);
    page.result().stop();
    await page.settle(20);

    assert.deepEqual(page.result().coming, []);
    page.unmount();
});

test('an expected card shows on an empty page and on one that holds cards, and Stop clears it', async (t) => {
    const expecting = readFileSync(
        new URL('./fixtures/event-25-activity-step-expected-cards.json', import.meta.url),
        'utf8',
    );
    const frame = JSON.parse(expecting);
    const search = { ...frame, step_id: 's8', tool: 'search', expected_cards: undefined };
    // A page that holds cards outlines them once the turn looks for data.
    let frames: unknown[] = [];

    t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
        if (String(input) !== '/api/studio/turn') return new Response('{}', { status: 404 });

        // The frames arrive and the stream stays open.
        return new Response(
            new ReadableStream({
                start(controller) {
                    controller.enqueue(
                        new TextEncoder().encode(
                            frames.map((each) => `data: ${JSON.stringify(each)}\n\n`).join(''),
                        ),
                    );
                },
            }),
            { headers: { 'x-dfo-turn-index': '0' } },
        );
    });
    t.mock.method(console, 'warn', () => {});

    for (const saved of [null, drawn()]) {
        const page = renderHook(() => useChat());

        frames = saved ? [frame, search] : [frame];

        if (saved) page.result().hydrate(saved);

        await page.settle();
        page.result().send('Aid to Ethiopia');
        await page.settle(20);
        assert.deepEqual(
            page.result().coming.map(({ id, expected }) => [id, expected]),
            [['expected.0', true]],
        );
        page.result().stop();
        await page.settle(20);
        assert.deepEqual(page.result().coming, []);
        page.unmount();
    }
});

test('an expected card that comes after Stop on a switch, whose stream runs on, shows none', async (t) => {
    const fixture = (name: string) =>
        JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
    const proposed = fixture('event-22-plan-proposed-unit.json');
    const expecting = fixture('event-25-activity-step-expected-cards.json');
    const { choice_id: choice } = proposed.decisions[0];
    let send: (frame: unknown) => void = () => {};

    t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
        const url = String(input);

        if (url === '/api/studio/turn') return chunk(2, [proposed]);
        if (url !== '/api/studio/interrupt') return new Response('{}', { status: 404 });

        return new Response(
            new ReadableStream({
                start(controller) {
                    send = (frame) =>
                        controller.enqueue(
                            new TextEncoder().encode(`data: ${JSON.stringify(frame)}\n\n`),
                        );
                },
            }),
            { headers: { 'x-dfo-turn-index': '2' } },
        );
    });
    t.mock.method(console, 'warn', () => {});

    const page = renderHook(() => useChat(), { rendersLater: true });
    const expected = () => page.result().coming.filter((card) => card.expected).length;

    page.result().hydrate(drawn());
    await page.settle();
    page.result().send('Aid to Ethiopia');
    await page.settle(40);
    page.result().switchChoice(choice, 'EUR-current');
    await page.settle(40);
    send(expecting);
    send({ ...expecting, step_id: 's8', tool: 'search', expected_cards: undefined });
    await page.settle(20);
    assert.equal(expected(), 1);
    page.result().stop();
    await page.settle(20);
    assert.equal(expected(), 0);
    send({ ...expecting, seq: 5 });
    await page.settle(20);
    assert.equal(expected(), 0);
    page.unmount();
});

test('a page that holds removals asks it on every stream it starts, and one that does not leaves the member out', async (t) => {
    const proposed = JSON.parse(
        readFileSync(new URL('./fixtures/event-03-plan-proposed.json', import.meta.url), 'utf8'),
    );

    for (const holdRemovals of [false, true]) {
        const asked: [string, unknown][] = [];

        t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
            const url = String(input);
            const body = init?.body ? JSON.parse(String(init.body)) : {};

            if (url === '/api/studio/turn' || url === '/api/studio/interrupt') {
                asked.push([url, 'hold_removals' in body ? body.hold_removals : 'absent']);

                return chunk(2, url === '/api/studio/turn' && body.message ? [proposed] : [done()]);
            }

            return new Response('{}', { status: 404 });
        });

        const page = renderHook(() => useChat(undefined, { holdRemovals }), { rendersLater: true });

        page.result().hydrate(drawn());
        await page.settle();
        page.result().send('Aid to Ethiopia for health');
        await page.settle(40);
        page.result().respondPlan('approve');
        await page.settle(40);
        page.result().applyChange(yearsChange('cmp_1'));
        await page.settle(40);

        const expected = holdRemovals ? true : 'absent';

        assert.deepEqual(asked, [
            ['/api/studio/turn', expected],
            ['/api/studio/interrupt', expected],
            ['/api/studio/turn', expected],
        ]);
        page.unmount();
        t.mock.restoreAll();
    }
});

test('a plan answered while a card change waits for admission sends nothing, and the plan waits on as the change ends', async (t) => {
    const proposed = JSON.parse(
        readFileSync(new URL('./fixtures/event-03-plan-proposed.json', import.meta.url), 'utf8'),
    );

    for (const admitted of [false, true]) {
        const log: string[] = [];
        let answerChange: () => void = () => {};

        t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
            const url = String(input);
            const body = init?.body ? JSON.parse(String(init.body)) : {};

            if (url === '/api/studio/interrupt') {
                log.push('interrupt');

                return chunk(2, [done()]);
            }

            if (url !== '/api/studio/turn') return new Response('{}', { status: 404 });

            if (body.message) return chunk(2, [proposed]);

            log.push('change sent');

            // The change waits, unanswered, until the test answers it.
            return new Promise<Response>((resolve) => {
                answerChange = () => {
                    log.push('change ended');
                    resolve(
                        admitted
                            ? chunk(3, [cardFrame('cmp_2', 'cmp_1'), done()])
                            : Response.json(
                                  {
                                      error: 'constraint_violation',
                                      retry: 'do_not_retry',
                                      detail: 'Refused.',
                                      constraint_id: 'change_no_data',
                                      pointer: '/apply_change',
                                  },
                                  { status: 422 },
                              ),
                    );
                };
            });
        });
        t.mock.method(console, 'warn', () => {});

        const page = renderHook(() => useChat(), { rendersLater: true });

        page.result().hydrate(drawn());
        await page.settle();
        page.result().send('Aid to Ethiopia for health');
        await page.settle(40);
        page.result().applyChange(yearsChange('cmp_1'));
        await page.settle(20);
        // The harness has not said yet whether the change closes the pause.
        page.result().respondPlan('approve');
        await page.settle(40);
        assert.ok(page.result().plan, `${admitted}: the plan stays`);
        answerChange();
        await page.settle(60);
        // An admitted change closed the plan. A refused one left it waiting
        // for approval.
        assert.equal(page.result().plan === null, admitted, `${admitted}: the plan after`);
        page.result().respondPlan('approve');
        await page.settle(40);
        assert.deepEqual(
            log,
            admitted
                ? ['change sent', 'change ended']
                : ['change sent', 'change ended', 'interrupt'],
            `${admitted}`,
        );

        page.unmount();
        t.mock.restoreAll();
    }
});

test('a send handed a held turn adopts it, posting no turn of its own, and one for another question posts its own and cancels it', async (t) => {
    const { startHeldTurn, takeHeldTurn } = await import('../studioClient.ts');
    const encoder = new TextEncoder();
    const streams: ReadableStreamDefaultController<Uint8Array>[] = [];
    const posts: string[] = [];

    t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);

        posts.push(
            url === '/api/studio/turn'
                ? `turn ${JSON.parse(String(init?.body))['conversation_id']}`
                : url,
        );

        if (url !== '/api/studio/turn') {
            return new Response(null, { status: 204 });
        }

        return new Response(
            new ReadableStream<Uint8Array>({
                start(controller) {
                    streams.push(controller);
                },
            }),
            { headers: { 'x-dfo-turn-index': '1' } },
        );
    });
    t.mock.method(console, 'warn', () => {});

    const write = (at: number, frame: object) =>
        streams[at]?.enqueue(encoder.encode(`data: ${JSON.stringify(frame)}\n\n`));
    const take = (message: string) => {
        const taken = takeHeldTurn(startHeldTurn({ message }).token);

        assert.ok(taken && taken !== 'adopted');

        return taken;
    };

    const held = take('Aid to Ghana');
    const page = renderHook(() => useChat());

    await page.settle();
    write(0, { event: 'message.complete', seq: 1, text: 'Ghana received' });
    await page.settle();
    page.result().send('Aid to Ghana', undefined, undefined, undefined, undefined, held);
    await page.settle();
    write(0, { event: 'message.complete', seq: 2, text: 'Ghana received $1bn' });
    write(0, { event: 'done', seq: 3, trace_id: 't' });
    streams[0]?.close();
    await page.settle(60);

    assert.deepEqual(posts, [`turn ${held.conversationId}`]);
    assert.equal(page.result().messages.at(-1)?.text, 'Ghana received $1bn');
    page.unmount();

    posts.length = 0;

    const other = take('Aid to Ghana');
    const second = renderHook(() => useChat());

    second.result().send('Aid to Kenya', undefined, undefined, undefined, undefined, other);
    await second.settle(60);

    const heldPost = `turn ${other.conversationId}`;

    assert.deepEqual(
        posts
            .map((post) => (post === heldPost ? 'held' : post.startsWith('turn ') ? 'own' : post))
            .sort(),
        ['/api/studio/cancel', 'held', 'own'],
    );

    for (const stream of streams.slice(1)) {
        write(streams.indexOf(stream), { event: 'done', seq: 1, trace_id: 't' });
        stream.close();
    }

    await second.settle(60);
    second.unmount();
});

test('a held turn whose send New Chat overtakes before it runs is cancelled, and counted spent once', async (t) => {
    const { startHeldTurn, takeHeldTurn } = await import('../studioClient.ts');
    const routes: string[] = [];

    t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
        routes.push(String(input));

        return String(input) === '/api/studio/turn'
            ? new Response(new ReadableStream(), { headers: { 'x-dfo-turn-index': '1' } })
            : new Response(null, { status: 204 });
    });
    t.mock.method(console, 'warn', () => {});

    let spent = 0;
    const held = takeHeldTurn(
        startHeldTurn({
            message: 'Aid to Ghana',
            onSpent: () => {
                spent += 1;
            },
        }).token,
    );

    assert.ok(held && held !== 'adopted');

    const page = renderHook(() => useChat());

    page.result().send('Aid to Ghana', undefined, undefined, undefined, undefined, held);
    page.result().reset();
    await page.settle(60);

    assert.equal(spent, 1);
    assert.deepEqual(routes, ['/api/studio/turn', '/api/studio/cancel']);
    page.unmount();
});

test('a title frame reaches the page while the turn runs and after Stop, and none from a conversation the page left', async (t) => {
    const frame = JSON.parse(
        readFileSync(new URL('./fixtures/event-26-session-title.json', import.meta.url), 'utf8'),
    );
    let send: (title: string) => void = () => {};

    t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
        if (String(input) !== '/api/studio/turn') return new Response('{}', { status: 404 });

        return new Response(
            new ReadableStream({
                start(controller) {
                    send = (title) => {
                        try {
                            controller.enqueue(
                                new TextEncoder().encode(
                                    `data: ${JSON.stringify({ ...frame, title })}\n\n`,
                                ),
                            );
                        } catch {
                            // The page closed the stream it left.
                        }
                    };
                },
            }),
            { headers: { 'x-dfo-turn-index': '1' } },
        );
    });
    t.mock.method(console, 'warn', () => {});

    const titles: string[] = [];
    const page = renderHook(() => useChat(undefined, { onTitle: (title) => titles.push(title) }));

    page.result().send('How much health aid did Kenya get?');
    await page.settle();
    send(frame.title);
    await page.settle();
    assert.equal(page.result().thinking, true);
    assert.deepEqual(titles, [frame.title]);

    page.result().stop();
    await page.settle();
    send('After Stop');
    await page.settle();
    assert.deepEqual(titles, [frame.title, 'After Stop']);

    // The frame is on its way as the page leaves for another conversation.
    page.result().reset();
    page.result().send('Debt in Ghana');
    await page.settle();
    titles.length = 0;

    const sendOld = send;

    sendOld('Too late');
    page.result().hydrate(drawn());
    await page.settle();
    assert.deepEqual(titles, []);
    page.unmount();
});

for (const [status, leaseLive, taken] of [
    ['done', false, ['Health aid to Kenya']],
    ['running', false, ['Health aid to Kenya']],
    ['running', true, []],
] as const) {
    test(`a state read’s title is ${taken.length ? 'taken' : 'left'} with its turn ${status} and its lease ${leaseLive ? 'live' : 'free'}`, async (t) => {
        const titles: string[] = [];

        t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) =>
            String(input).startsWith('/api/studio/state')
                ? Response.json({
                      conversation_id: 'conv_1',
                      turn: {
                          index: 1,
                          status,
                          trace_id: 'tr_1',
                          user_message: 'Aid to Kenya',
                          lease_live: leaseLive,
                      },
                      closed_since: [],
                      closed_total: 0,
                      title: 'Health aid to Kenya',
                  })
                : chunk(1, [done()]),
        );
        t.mock.method(console, 'warn', () => {});

        const page = renderHook(() =>
            useChat(undefined, { readsState: true, onTitle: (title) => titles.push(title) }),
        );

        page.result().hydrate(drawn());
        await page.settle();
        page.result().reattach();
        await page.settle(60);

        assert.deepEqual(titles, taken);
        page.unmount();
    });
}
