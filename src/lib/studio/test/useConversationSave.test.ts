/**
 * `useConversationSave`, driven through hookRuntime.ts: the board a saved
 * conversation opens with, and the board its next save holds. The hook is
 * bundled with `react` aliased to hookRuntime.ts and `@` to `src`.
 */
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';

import { build } from 'esbuild';

import type { SavedBoard } from '../../../components/organisms/Studio/canvas/useSlots.ts';
import type { useConversationSave as UseConversationSave } from '../../../components/organisms/Studio/hooks/useConversationSave.ts';
import { NOTHING_WITHHELD } from '../withdrawnCards.ts';
import type { renderHook as RenderHook } from './hookRuntime.ts';

const REPO = join(import.meta.dirname, '../../../..');

test('a reopened board and its next save hold every part of the board', async (t) => {
    const out = await mkdtemp(join(tmpdir(), 'use-conversation-save-'));

    t.after(() => rm(out, { recursive: true, force: true }));

    const file = join(out, 'useConversationSave.mjs');

    await build({
        stdin: {
            contents: [
                "export { useConversationSave } from '@/components/organisms/Studio/hooks/useConversationSave';",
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
    Object.assign(globalThis, { window: globalThis });

    const { useConversationSave, renderHook } = (await import(pathToFileURL(file).href)) as {
        useConversationSave: typeof UseConversationSave;
        renderHook: typeof RenderHook;
    };
    type Args = Parameters<typeof UseConversationSave>[0];

    const board = (id: string): SavedBoard => ({
        layout: { [id]: { col: 0, row: 0, w: 20, h: 9 } },
        order: [[[id]]],
        pads: { [id]: 2 },
        mine: { [id]: 'sized' },
    });
    const messages = [{ role: 'user', text: 'Aid to Kenya' }];
    const chat = {
        messages,
        widgets: [],
        activity: [],
        snapshot: () => ({ sessionId: null, turnCount: 1 }),
        withStreamedReply: () => messages,
    } as unknown as Args['chat'];
    // Read-only, so no save is sent.
    const args: Args = {
        chat,
        doc: { conversationTitle: {} } as Args['doc'],
        readOnly: true,
        withdrawn: {
            settled: async () => NOTHING_WITHHELD,
            withhold: (saved) => saved,
            mark: undefined,
        },
    };
    const hook = renderHook(() => useConversationSave(args));
    const saved = () => {
        const { layout, order, pads, mine } = hook.result().buildSnapshot()!;

        return { layout, order, pads, mine };
    };
    const { layout, order, pads, mine } = board('a');

    hook.result().track('conv-1', layout, order, pads, mine);
    await hook.settle();

    const { openedLayout, openedOrder, openedPads, openedMine } = hook.result();

    assert.deepEqual(
        { layout: openedLayout, order: openedOrder, pads: openedPads, mine: openedMine },
        board('a'),
    );
    assert.deepEqual(saved(), board('a'));

    hook.result().handleLayoutChange(board('b'));
    assert.deepEqual(saved(), board('b'));

    // A name the reader chose is sent without the wait other changes have.
    const sent: string[] = [];

    t.mock.method(globalThis, 'fetch', async (_: unknown, init?: RequestInit) => {
        sent.push((JSON.parse(String(init?.body)) as { title: string }).title);

        return new Response('{}');
    });
    args.readOnly = false;
    hook.rerender();
    await hook.settle();
    assert.deepEqual(sent, []);
    args.doc = { conversationTitle: { typed: 'Mine', typedAt: 1 } } as Args['doc'];
    hook.rerender();
    await hook.settle();
    assert.deepEqual(sent, ['Mine']);

    // An empty canvas is not sent to be shared. One with a text card is, and so is a conversation.
    const shared: string[] = [];

    t.mock.method(globalThis, 'fetch', async (url: unknown, init?: RequestInit) => {
        if (url === '/api/share') {
            shared.push((JSON.parse(String(init?.body)) as { kind: string }).kind);
        }

        return Response.json({ id: 'Ab3dEf7h' });
    });

    const share = (kind: 'canvas' | 'conversation', mode: 'live' | 'snapshot') =>
        hook.result().createShare(kind, undefined, mode, 'key');

    for (const mode of ['live', 'snapshot'] as const) {
        assert.deepEqual(await share('canvas', mode), { refusal: { code: 'canvas_empty' } });
    }

    assert.deepEqual(shared, []);
    args.doc = {
        conversationTitle: {},
        addShareMark: () => {},
        textCards: [{ id: 'note', kind: 'text', body: 'A note' }],
    } as unknown as Args['doc'];
    hook.rerender();
    await share('canvas', 'snapshot');
    await share('conversation', 'snapshot');
    assert.deepEqual(shared, ['canvas', 'conversation']);

    // A save of a conversation opened from the server names what the page changed since then, and
    // one made while it is on its way follows it.
    const changes: unknown[] = [];
    let land = () => {};

    t.mock.method(globalThis, 'fetch', async (_: unknown, init?: RequestInit) => {
        changes.push((JSON.parse(String(init?.body)) as { changed?: unknown }).changed);
        await new Promise<void>((resolve) => (land = resolve));

        return new Response('{}');
    });

    const save = async (notes: Record<string, string>) => {
        args.doc = { conversationTitle: {}, notes } as unknown as Args['doc'];
        hook.rerender();
        hook.result().flush();
        await hook.settle();
    };

    args.doc = { conversationTitle: {}, notes: { a: 'One' } } as unknown as Args['doc'];
    hook.rerender();
    hook.result().track('conv-1', {});

    const stored = hook.result().buildSnapshot()!;

    hook.result().track('conv-1', {}, undefined, undefined, undefined, stored);
    await save({ a: 'One', b: 'Two' });
    await save({ a: 'One' });
    assert.equal(changes.length, 1);
    land();
    await hook.settle(20);
    assert.deepEqual(changes, [[['notes', 'b']], [['notes', 'b']]]);
    land();
    await hook.settle(20);

    // A save refused because the conversation was deleted says so, until the page opens another.
    t.mock.method(globalThis, 'fetch', async () => new Response('{}', { status: 410 }));
    t.mock.method(console, 'warn', () => {});
    assert.equal(hook.result().notice, null);
    hook.result().flush();
    await hook.settle();
    assert.equal(hook.result().notice, 'deleted');
    hook.result().track('conv-2', {});
    await hook.settle();
    assert.equal(hook.result().notice, null);

    // One that met a newer session part asks for it, and says so until the reader goes on.
    t.mock.method(globalThis, 'fetch', async () => Response.json({ ok: true, behind: true }));
    hook.result().flush();
    await hook.settle();
    assert.deepEqual(hook.result().behind, { id: 'conv-2' });
    assert.equal(hook.result().notice, 'behind');
    hook.result().track('conv-2', {});
    await hook.settle();
    assert.deepEqual([hook.result().behind, hook.result().notice], [null, 'opened']);
    hook.result().goOn();
    await hook.settle();
    assert.equal(hook.result().notice, null);
    hook.unmount();
});
