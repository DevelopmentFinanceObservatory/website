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
import { ANSWER_WITHHELD, withholdWithdrawn } from '../withdrawnCards.ts';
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
    let gone = [OLD];

    t.mock.method(globalThis, 'fetch', async (input: string) => {
        await new Promise<void>((resolve) => (answer = resolve));

        return gone.some((version) => input.endsWith(version))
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
    const share = page.result().settled();
    const recap = await page.result().settled(1);

    assert.deepEqual(answersOf(withholdWithdrawn(first, recap)), [
        ANSWER_WITHHELD,
        ANSWER_WITHHELD,
        'It is 12.',
    ]);

    answer();

    const hidden = [ANSWER_WITHHELD, ANSWER_WITHHELD, 'It is 12.'];

    assert.deepEqual(answersOf(withholdWithdrawn(first, await share)), hidden);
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

    // The answer to a plan that waited in turn 2 shows.
    const paused = { ...first, withheld: { turns: [1, 2] } };
    let since: { opening: Hook.Opening | null; asked: number } = {
        opening: openingOf(paused),
        asked: Infinity,
    };
    const carriedOn = renderHook(() =>
        useWithdrawnCards({ ...paused, activity: [] }, since.opening, since.asked),
    );

    await carriedOn.settle();
    since = { ...since, asked: 2 };
    carriedOn.rerender();
    answer();
    await carriedOn.settle();

    const answered = [ANSWER_WITHHELD, 'Because of 9.88.', 'It is 12.'];

    assert.deepEqual(answersOf(carriedOn.result().shown), answered);
    assert.deepEqual(
        answersOf(withholdWithdrawn(first, await carriedOn.result().settled())),
        answered,
    );

    // A new conversation takes nothing from the one before it.
    since = { opening: null, asked: Infinity };
    carriedOn.rerender();
    await carriedOn.settle();
    assert.equal((await carriedOn.result().settled()).turns.size, 0);
    carriedOn.unmount();

    // The card moves to another version before the check answers.
    let held = conversation(OLD, ['It was 9.88.']);
    const opening = openingOf(held);
    const moving = renderHook(() =>
        useWithdrawnCards({ ...held, activity: [] }, opening, Infinity),
    );

    await moving.settle();

    const answerFirst = answer;

    held = { ...conversation(NEW, ['It was 9.88.']) };
    moving.rerender();
    await moving.settle();
    answerFirst();
    answer();
    await moving.settle();
    assert.deepEqual(answersOf(moving.result().shown), [ANSWER_WITHHELD]);
    assert.deepEqual(moving.result().unavailable, {});
    moving.unmount();

    // A second withdrawal hides the answers given since the first one.
    gone = [OLD, NEW];

    const again = open(
        { ...conversation(NEW, answersOf(first)), withheld: JSON.parse(JSON.stringify(mark)) },
        Infinity,
    );

    await again.settle();
    answer();
    await again.settle();
    assert.deepEqual(answersOf(again.result().shown), Array(3).fill(ANSWER_WITHHELD));
    again.unmount();
});
