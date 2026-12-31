import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';

import { build } from 'esbuild';

import type * as Hook from '../../../components/organisms/Studio/hooks/useWithdrawnCards.ts';
import type { SavedConversation } from '../../chat/history.ts';
import { contractExempt } from '../../test/contractReplies.ts';
import { ANSWER_WITHHELD } from '../withdrawnCards.ts';
import type { renderHook as RenderHook } from './hookRuntime.ts';

const REPO = join(import.meta.dirname, '../../../..');
const SPEC = `spec_${'b'.repeat(32)}`;
const OLD = `cv_${'a'.repeat(32)}`;
const NEW = `cv_${'c'.repeat(32)}`;

const conversation = (version: string, asked: string[]): SavedConversation => ({
    id: 'conv-1',
    sessionId: 'conv-1',
    title: 'Aid',
    updatedAt: 0,
    turnCount: asked.length,
    messages: asked.flatMap((answer, at) => [
        { role: 'user' as const, text: 'Aid?', turn: at + 1, ...(at > 0 && { cardId: 'comp_1' }) },
        { role: 'bot' as const, text: answer },
    ]),
    widgets: [
        {
            kind: 'key_number',
            id: 'comp_1',
            turn: 1,
            label: 'Aid',
            value: '9.88',
            ref: { component_id: 'comp_1', revision: 1 },
            frame: { spec_id: SPEC, content_version: version },
        },
    ],
    activity: [],
    pinnedIds: [],
    removedIds: [],
    layout: {},
});
const answersOf = ({ messages }: Pick<SavedConversation, 'messages'>) =>
    messages.filter(({ role }) => role === 'bot').map(({ text }) => text);

test('an answer once hidden stays hidden, and one asked after it shows, at every opening', async (t) => {
    const out = await mkdtemp(join(tmpdir(), 'use-withdrawn-cards-'));
    const file = join(out, 'hook.mjs');

    t.after(() => rm(out, { recursive: true, force: true }));
    await build({
        stdin: {
            contents: [
                "export * from '@/components/organisms/Studio/hooks/useWithdrawnCards';",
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

    const { useWithdrawnCards, openingOf, renderHook } = (await import(
        pathToFileURL(file).href
    )) as typeof Hook & { renderHook: typeof RenderHook };
    let answer = () => {};

    t.mock.method(globalThis, 'fetch', async (input: string) => {
        await new Promise<void>((resolve) => (answer = resolve));

        return input.endsWith(OLD)
            ? contractExempt(
                  Response.json({ code: 'version_withdrawn' }, { status: 410 }),
                  'only the code is read',
              )
            : contractExempt(Response.json({}), 'the body is not read');
    });

    const open = (saved: SavedConversation, asked: number) => {
        const opening = openingOf(saved);

        return renderHook(() =>
            useWithdrawnCards({ ...saved, activity: saved.activity ?? [] }, opening, asked),
        );
    };

    const first = conversation(OLD, ['It was 9.88.', 'Because of 9.88.', 'It is 12.']);
    const page = open(first, 3);

    await page.settle();

    // A share made before the check answers waits for it.
    const share = page.result().forShare(first);

    answer();

    const hidden = [ANSWER_WITHHELD, ANSWER_WITHHELD, 'It is 12.'];

    assert.deepEqual(answersOf(await share), hidden);
    await page.settle();
    assert.deepEqual(answersOf(page.result().shown), hidden);
    assert.deepEqual(Object.keys(page.result().unavailable), ['comp_1']);

    const { mark } = page.result();

    page.unmount();

    for (const version of [OLD, NEW]) {
        const later = open(
            {
                ...conversation(version, answersOf(first)),
                withheld: JSON.parse(JSON.stringify(mark)),
            },
            Infinity,
        );

        await later.settle();
        answer();
        await later.settle();
        assert.deepEqual(answersOf(later.result().shown), hidden, version);
        later.unmount();
    }
});
