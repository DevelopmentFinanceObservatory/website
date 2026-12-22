/**
 * `useCanvasDocument`, driven through hookRuntime.ts: which name a session
 * shows as the reader types and clears one and the harness writes its own.
 * The hook is bundled with `react` aliased to hookRuntime.ts and `@` to `src`.
 */
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';

import { build } from 'esbuild';

import type { useCanvasDocument as UseCanvasDocument } from '../../../components/organisms/Studio/hooks/useCanvasDocument.ts';
import type { SavedConversation } from '../../chat/history.ts';
import { savedTitle } from '../../chat/sessionTitle.ts';
import type { renderHook as RenderHook } from './hookRuntime.ts';

const REPO = join(import.meta.dirname, '../../../..');
const QUESTION = 'How much health aid did Kenya get?';

test('a typed name stands until the reader clears it, and the harness’s shows after that', async (t) => {
    const out = await mkdtemp(join(tmpdir(), 'use-canvas-document-'));

    t.after(() => rm(out, { recursive: true, force: true }));

    const file = join(out, 'useCanvasDocument.mjs');

    await build({
        stdin: {
            contents: [
                "export { useCanvasDocument } from '@/components/organisms/Studio/hooks/useCanvasDocument';",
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

    const { useCanvasDocument, renderHook } = (await import(pathToFileURL(file).href)) as {
        useCanvasDocument: typeof UseCanvasDocument;
        renderHook: typeof RenderHook;
    };
    const hook = renderHook(() => useCanvasDocument());
    const shows = async (name: string | null) => {
        await hook.settle();
        assert.equal(hook.result().conversationName, name);
    };
    // Saves the session, opens it again and reads the harness's `title`.
    const reopen = async (title: string) => {
        await hook.settle();

        const saved = JSON.parse(
            JSON.stringify({
                messages: [{ role: 'user', text: QUESTION }],
                widgets: [],
                pinnedIds: [],
                removedIds: [],
                ...savedTitle(hook.result().conversationTitle, QUESTION),
            }),
        ) as SavedConversation;

        hook.result().load(saved);
        await hook.settle();
        hook.result().takeWrittenTitle(title, false);
    };

    await shows(null);
    hook.result().takeWrittenTitle('Health aid to Kenya', true);
    await shows('Health aid to Kenya');

    // The first question is a name like any other once the reader types it.
    hook.result().setConversationTitle(QUESTION);
    await reopen('Health aid to Kenya');
    await shows(QUESTION);

    hook.result().setConversationTitle(null);
    await shows('Health aid to Kenya');
    await reopen('Health aid to Kenya');
    await shows('Health aid to Kenya');

    // Each choice is later than the last, also when the clock went back.
    const { typedAt = 0 } = hook.result().conversationTitle;

    t.mock.method(Date, 'now', () => typedAt - 60_000);
    hook.result().setConversationTitle('Mine');
    await hook.settle();
    assert.ok(hook.result().conversationTitle.typedAt! > typedAt);
    hook.unmount();
});
