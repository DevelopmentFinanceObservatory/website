import assert from 'node:assert/strict';
import test from 'node:test';

import type {
    ChatMessage,
    TurnWidget,
} from '../../../components/organisms/Studio/hooks/useChat.ts';
import { contractExempt } from '../../test/contractReplies.ts';
import type { ActivityEntry } from '../activity.ts';
import { checkHrefs, withdrawnData, withholdWithdrawn } from '../withdrawnCards.ts';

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

test('a withdrawn figure is left out of the cards, the answers and the steps that showed it', () => {
    const quoting = { role: 'bot' as const, text: `Aid was ${FIGURE} in 2023.` };
    const messages: ChatMessage[] = [
        { role: 'user', text: 'Aid to Kenya', turn: 1 },
        quoting,
        { role: 'user', text: 'Population of Chad', turn: 2 },
        { role: 'bot', text: 'It was 19 million.' },
        { role: 'user', text: 'Why so high?', turn: 3, cardId: 'comp_1' },
        quoting,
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
    const kept = chart('comp_2', 2, version('c'));
    const saved = {
        widgets: [chart('comp_1', 1, version('a')), { ...kept, series: [], data: undefined }],
        messages,
        activity,
    };

    const { shown, cardIds } = withholdWithdrawn(saved, new Set([versionPath('a')]));

    assert.deepEqual(cardIds, ['comp_1']);
    assert.ok(!JSON.stringify(shown).includes(String(FIGURE)));
    assert.deepEqual(shown.widgets[1], saved.widgets[1]);
    assert.deepEqual(
        shown.messages.map((message, at) => message === messages[at]),
        [true, false, true, true, true, false],
    );
    const [card] = shown.widgets;
    assert.ok(card?.kind === 'chart' && card.title === 'Aid comp_1' && card.ref);

    assert.equal(withholdWithdrawn(saved, new Set([versionPath('c')])).cardIds[0], 'comp_2');
    assert.equal(withholdWithdrawn(saved, new Set()).shown, saved);
});
