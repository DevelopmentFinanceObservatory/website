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
import type { useStudio as UseStudio } from '../../../components/organisms/Studio/hooks/useStudio.ts';
import type { SavedConversation } from '../../chat/history.ts';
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

    // A link answered once the reader opened another conversation goes to the one it shows.
    const marked: unknown[] = [];
    let answerShare = () => {};

    args.doc = {
        ...args.doc,
        addShareMark: () => marked.push('open'),
    } as unknown as Args['doc'];
    hook.rerender();
    await hook.settle();
    t.mock.method(globalThis, 'fetch', async (url: unknown, init?: RequestInit) => {
        if (url === '/api/share') await new Promise<void>((resolve) => (answerShare = resolve));
        else marked.push([url, (JSON.parse(String(init?.body)) as { changed?: unknown }).changed]);

        return Response.json({ id: 'Ab3dEf7h' });
    });

    const late = share('conversation', 'snapshot');

    await hook.settle();
    hook.result().track('conv-0', {});
    answerShare();
    await late;
    await hook.settle();
    assert.deepEqual(marked, [['/api/conversations/conv-1', [['shareMarks', 'Ab3dEf7h']]]]);
    hook.result().track('conv-1', {});
    await hook.settle();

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

/**
 * The ways into a saved conversation, driven through the whole `useStudio`:
 * its address, a row of the landing's history, and a newer save of the open
 * conversation. Only what draws or measures the page is stubbed.
 */
test('a saved conversation opens unless the reader began something since, and one that did not open can be asked again', async (t) => {
    const out = await mkdtemp(join(tmpdir(), 'use-studio-'));
    const file = join(out, 'useStudio.mjs');
    const stubs: Record<string, string> = {
        'next/navigation':
            'export const useSearchParams = () => new URLSearchParams(); export const useRouter = () => ({});',
        'react/jsx-runtime': 'export const jsx = () => null, jsxs = jsx, Fragment = null;',
        '@/components/atoms/GridPattern/GridPattern': 'export const GRID_CELL = 40;',
        '@/hooks/useGridFills': 'export const useGridFills = () => [];',
        '@/hooks/useGridCell': 'export const useGridCell = () => 40;',
        '@/hooks/useMediaQuery':
            'export const useIsPhone = () => false, useMediaQuery = () => false;',
        '@/hooks/useReveal': 'export const useReveal = () => ({ current: null });',
    };

    t.after(() => rm(out, { recursive: true, force: true }));
    await build({
        stdin: {
            contents: [
                "export { useStudio } from '@/components/organisms/Studio/hooks/useStudio';",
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
        jsx: 'automatic',
        loader: { '.scss': 'empty', '.svg': 'empty', '.css': 'empty' },
        banner: {
            js: `import { createRequire } from 'node:module'; const require = createRequire(${JSON.stringify(import.meta.url)});`,
        },
        plugins: [
            {
                name: 'page-stubs',
                setup: ({ onResolve, onLoad }) => {
                    onResolve({ filter: /.*/ }, ({ path }) =>
                        path in stubs ? { path, namespace: 'stub' } : undefined,
                    );
                    onLoad({ filter: /.*/, namespace: 'stub' }, ({ path }) => ({
                        contents: stubs[path],
                    }));
                },
            },
        ],
        logLevel: 'error',
    });

    const store = new Map<string, string>();
    const storage = {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => store.set(key, value),
        removeItem: (key: string) => store.delete(key),
    };
    const address = { url: '' };

    Object.assign(globalThis, {
        window: globalThis,
        sessionStorage: storage,
        location: { search: '', pathname: '/studio', href: 'https://site.test/studio' },
        history: { replaceState: (_: unknown, __: unknown, url: string) => (address.url = url) },
        matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }),
        addEventListener() {},
        removeEventListener() {},
        document: { addEventListener() {}, removeEventListener() {}, visibilityState: 'visible' },
        requestAnimationFrame: (run: () => void) => setTimeout(run, 0),
    });
    Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
    t.mock.method(console, 'warn', () => {});

    const { useStudio, renderHook } = (await import(pathToFileURL(file).href)) as {
        useStudio: typeof UseStudio;
        renderHook: typeof RenderHook;
    };
    const card = `cmp_${'a'.repeat(32)}`;
    const saved = (id: string, turns = 1): SavedConversation => ({
        id,
        title: id,
        updatedAt: 1,
        sessionId: null,
        turnCount: turns,
        messages: Array.from({ length: turns }, (_, at) => [
            { role: 'user' as const, text: `${id} ${at + 1}`, turn: at + 1 },
            { role: 'bot' as const, text: 'Answer' },
        ]).flat(),
        widgets: [{ kind: 'key_number', id: card, turn: 1, label: 'Aid', value: '1' }],
        localIds: [card],
        activity: [],
        pinnedIds: [],
        removedIds: [],
        layout: {},
    });
    const calls: string[] = [];
    let behind = false;
    let guest = false;
    let answer: (reply: Response | Error) => void = () => {};

    t.mock.method(globalThis, 'fetch', (url: unknown, init?: RequestInit) => {
        const path = String(url);

        calls.push(`${init?.method ?? 'GET'} ${path}`);

        if (path === '/api/conversations') return Promise.resolve(Response.json({}));
        if (path.startsWith('/api/conversations/') && init?.method === 'PUT') {
            return Promise.resolve(Response.json({ ok: true, behind }));
        }
        if (path.startsWith('/api/conversations/')) {
            return new Promise((resolve, reject) => {
                answer = (reply) => (reply instanceof Error ? reject(reply) : resolve(reply));
            });
        }

        // A turn goes on until it is stopped.
        return path === '/api/studio/turn'
            ? new Promise(() => {})
            : Promise.resolve(Response.json({}));
    });

    const open = async (openId?: string) => {
        address.url = openId ? `/studio/${openId}` : '/studio';
        calls.length = 0;
        behind = false;

        const hook = renderHook(() =>
            useStudio({ openId, guest } as Parameters<typeof UseStudio>[0]),
        );

        await hook.settle();

        return {
            hook,
            page: () => hook.result(),
            asked: () =>
                hook
                    .result()
                    .chat.messages.filter(({ role }) => role === 'user')
                    .map(({ text }) => text),
            reply: async (reply: Response | Error) => {
                answer(reply);
                await hook.settle();
            },
        };
    };
    const found = (conversation: SavedConversation) => Response.json({ conversation });

    // The reader asks a question while the address, or a row, is being read.
    for (const openId of ['old', undefined]) {
        for (const reply of [found(saved('old')), new Response('', { status: 404 })]) {
            const { hook, page, asked, reply: settle } = await open(openId);

            if (!openId) page().landingHistory.open('old');

            page().mode.begin('A new question');
            await hook.settle();

            const { url } = address;

            assert.match(url, /^\/studio\/[\w-]{36}$/);
            await settle(reply);
            assert.deepEqual([asked(), address.url], [['A new question'], url]);
            assert.ok(!calls.includes('POST /api/studio/cancel'));
            hook.unmount();
        }
    }

    // The session goes and comes back: the address is not read again.
    {
        const { hook, asked } = await open('old');
        const reads = () => calls.filter((call) => call === 'GET /api/conversations/old').length;

        hook.result().mode.begin('A new question');
        await hook.settle();
        assert.equal(reads(), 1);

        for (guest of [true, false]) {
            hook.rerender();
            await hook.settle();
        }

        assert.equal(reads(), 1);
        assert.deepEqual(asked(), ['A new question']);
        hook.unmount();
    }

    // Only an answer that there is none gives the address up. Any other can be asked again, and
    // leaves the rows open to a click.
    for (const [reply, status, url] of [
        [new Response('', { status: 404 }), 'gone', '/studio'],
        [new Response('', { status: 410 }), 'gone', '/studio'],
        [new Response('', { status: 500 }), 'failed', '/studio/old'],
        [new Response('', { status: 401 }), 'failed', '/studio/old'],
        [new TypeError('network'), 'failed', '/studio/old'],
    ] as const) {
        const { hook, page, asked, reply: settle } = await open('old');

        await settle(reply);
        assert.deepEqual(page().landingHistory.reading, { id: 'old', status });
        assert.equal(address.url, url);

        page().landingHistory.open('old');
        await hook.settle();
        assert.equal(
            page().landingHistory.reading?.status,
            status === 'failed' ? 'retrying' : 'loading',
        );
        page().landingHistory.open('two');
        await hook.settle();
        await settle(found(saved('two')));
        assert.deepEqual([asked(), address.url], [['two 1'], '/studio/two']);
        assert.equal(page().landingHistory.reading, null);
        hook.unmount();
    }

    // A newer save of the open conversation waits for a question asked while it is read, and the card
    // a follow-up is about does not outlive New Chat.
    const { hook, page, asked, reply: settle } = await open('old');

    await settle(found(saved('old')));
    page().canvas.askFollowUp(card, 'Aid');
    behind = true;
    page().save.flush();
    await hook.settle();
    assert.equal(calls.filter((call) => call === 'GET /api/conversations/old').length, 2);
    page().chat.send('A follow-up');
    await hook.settle();
    await settle(found(saved('old', 2)));
    assert.deepEqual(asked(), ['old 1', 'A follow-up']);
    assert.equal(page().drafts.editTarget?.id, card);
    page().mode.clear();
    page().landingHistory.open('old');
    await hook.settle();
    await settle(found(saved('old')));
    assert.deepEqual([asked(), page().drafts.editTarget], [['old 1'], null]);
    hook.unmount();
});
