import assert from 'node:assert/strict';
import test from 'node:test';

import type {
    ChatMessage,
    TurnWidget,
} from '../../../components/organisms/Studio/hooks/useChat.ts';
import { contractExempt } from '../../test/contractReplies.ts';
import type { ActivityEntry } from '../activity.ts';
import {
    checkHrefs,
    NOTHING_WITHHELD,
    withdrawnData,
    withheldCardIds,
    withholdWithdrawn,
    withTurnsBehind,
    type Withheld,
} from '../withdrawnCards.ts';

const FIGURE = 987654321;
const SPEC = `spec_${'b'.repeat(32)}`;
const version = (letter: string) => `cv_${letter.repeat(32)}`;
const versionPath = (letter: string) => `/v2/datasets/${SPEC}/versions/${version(letter)}`;
const OLD_CARD_PATH = '/api/studio/components/cmp_old?revision=2';

const chart = (id: string, turn: number, contentVersion: string, revision = 1) =>
    ({
        kind: 'chart',
        id,
        chartType: 'line',
        title: `Aid ${id}`,
        turn,
        categories: ['2022', '2023'],
        series: [{ label: 'Kenya', values: [1, FIGURE] }],
        data: { columns: [{ key: 'value', label: 'Value' }], rows: [[FIGURE]] },
        ref: { component_id: id, revision },
        frame: { spec_id: SPEC, content_version: contentVersion },
    }) satisfies TurnWidget;

const refusal = (body: object) => () =>
    contractExempt(Response.json(body, { status: 410 }), 'only the code is read');

const answering = (answers: Record<string, () => Response>) => {
    const asked: string[] = [];

    return {
        asked,
        fetch: async (input: RequestInfo | URL) => {
            const href = String(input);

            asked.push(href);

            const answer = answers[href];

            if (!answer) throw new TypeError('network');

            return answer();
        },
    };
};

test('each stored version of a saved conversation is asked for once, and only a withdrawal counts', async (t) => {
    t.mock.method(console, 'warn', () => {});

    const api = answering({
        [versionPath('a')]: refusal({ code: 'version_withdrawn' }),
        [versionPath('b')]: refusal({ code: 'version_replaced' }),
        [versionPath('c')]: () => contractExempt(Response.json({}), 'the body is not read'),
        [versionPath('d')]: refusal({ code: 'version_expired' }),
        [versionPath('e')]: () =>
            contractExempt(
                new Response('busy', { status: 503 }),
                'a gateway answers in plain text',
            ),
        [OLD_CARD_PATH]: refusal({ code: 'frame_unavailable', cause: { code: 'revoked' } }),
    });
    const found = await withdrawnData(
        checkHrefs([
            chart('comp_1', 1, version('a')),
            chart('comp_2', 1, version('a')),
            ...['b', 'c', 'd', 'e', 'f'].map((letter) =>
                chart(`comp_${letter}`, 2, version(letter)),
            ),
            chart('cmp_old', 3, 'ocv_1', 2),
            { kind: 'text', id: 'note', turn: 3, title: 'Mine', body: '' },
        ]),
        api.fetch,
    );

    assert.deepEqual(found.sort(), [OLD_CARD_PATH, versionPath('a'), versionPath('b')].sort());
    assert.equal(api.asked.length, 7);
});

const quoting = { role: 'bot' as const, text: `Aid was ${FIGURE} in 2023.` };
const onA: Withheld = { hrefs: new Set([versionPath('a')]), turns: new Set() };

test('a withdrawn figure is left out of every card, answer and step that showed it', () => {
    const messages: ChatMessage[] = [
        { role: 'user', text: 'Aid to Kenya', turn: 1 },
        quoting,
        { role: 'user', text: 'Population of Chad', turn: 2 },
        { role: 'bot', text: 'It was 19 million.' },
        { role: 'user', text: 'Why so high?', turn: 3, cardId: 'comp_0' },
        quoting,
        { role: 'user', text: 'As bars', turn: 4 },
        { ...quoting, followups: [`Why ${FIGURE}?`] },
        { role: 'user', text: 'What is it now?', turn: 5, cardId: 'comp_1' },
        { role: 'bot', text: 'It is 12.' },
    ];
    const activity = [
        {
            turn: 1,
            prompt: 'Aid to Kenya',
            startedAt: 0,
            tools: [
                {
                    id: 's1',
                    name: 'Read',
                    args: null,
                    summary: `${FIGURE}`,
                    startedAt: 0,
                    state: 'complete',
                },
            ],
        },
    ] satisfies ActivityEntry[];
    const note = (id: string, turn: number, body: string): TurnWidget => ({
        kind: 'text',
        id,
        turn,
        title: 'Note',
        body,
    });
    // comp_1 took the place of comp_0, which turn 1 drew.
    const gone = {
        ...chart('comp_1', 4, version('a')),
        madeIn: 1,
        replaced: ['comp_0'],
        changedIn: [4],
    };
    const kept = { ...chart('comp_2', 2, version('c')), series: [], data: undefined };
    const saved = {
        widgets: [gone, kept, note('note_1', 1, `Peak of ${FIGURE}`), note('note_2', 2, 'Mine')],
        messages,
        activity,
    };
    const withheld = withTurnsBehind(saved, onA, 5);
    const shown = withholdWithdrawn(saved, withheld);

    assert.deepEqual(withheldCardIds(saved.widgets, withheld), ['comp_1']);
    assert.ok(!JSON.stringify(shown).includes(String(FIGURE)));
    assert.deepEqual([shown.widgets[1], shown.widgets[3]], [saved.widgets[1], saved.widgets[3]]);
    assert.deepEqual(
        shown.messages.flatMap((message, at) => (message === messages[at] ? [] : [at])),
        [1, 5, 7],
    );

    // The card keeps what sizes it.
    const [card] = shown.widgets;

    assert.ok(card?.kind === 'chart' && card.title === 'Aid comp_1' && card.ref);
    assert.deepEqual([card.categories.length, card.series.length], [2, 1]);

    // Redrawn on current data, the card shows, and the old answers stay hidden.
    const redrawn = {
        ...saved,
        widgets: [{ ...gone, frame: kept.frame, series: [], data: undefined }],
    };
    const later = withTurnsBehind(redrawn, withheld, 5);

    assert.deepEqual(withheldCardIds(redrawn.widgets, later), []);
    assert.ok(!JSON.stringify(withholdWithdrawn(redrawn, later)).includes(String(FIGURE)));
});

test('a conversation with nothing withdrawn is shown as it is', () => {
    const saved = { widgets: [chart('comp_1', 1, version('c'))], messages: [quoting] };

    assert.equal(withholdWithdrawn(saved, withTurnsBehind(saved, NOTHING_WITHHELD, 1)), saved);
});
