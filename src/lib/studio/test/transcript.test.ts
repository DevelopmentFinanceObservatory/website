import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

import type { ChatMessage } from '../../../components/organisms/Studio/hooks/useChat.ts';
import type { ShareMark } from '../../chat/history.ts';
import type { ChangeEdit } from '../cardChange.ts';
import { mergeClosedTurns } from '../conversationState.ts';
import {
    isPrompt,
    isRefundedPrompt,
    keyUnkeyedSave,
    shareMarkAfter,
    NEW_QUESTION_NOTE,
    UNSENT_NOTE,
    withAnswer,
    withNewQuestion,
    withReadPrompts,
    withRefundedPrompt,
} from '../transcript.ts';
import type { ConversationRead } from '../wire.ts';

const paused: ChatMessage[] = [
    { role: 'user', text: 'Show me aid to Kenya' },
    { role: 'bot', text: '' },
];

test("an answer goes before the paused turn's reply, which stays last for the stream", () => {
    assert.deepEqual(withAnswer(paused, 'Gross disbursements'), [
        { role: 'user', text: 'Show me aid to Kenya' },
        { role: 'user', text: 'Gross disbursements', answer: true },
        { role: 'bot', text: '' },
    ]);
});

test('a second pause in the same turn keeps the answers in order', () => {
    const twice = withAnswer(withAnswer(paused, 'Gross disbursements'), 'Make it since 2018.');

    assert.deepEqual(
        twice.map((message) => message.text),
        ['Show me aid to Kenya', 'Gross disbursements', 'Make it since 2018.', ''],
    );
});

test('the transcript it is given is left as it was', () => {
    withAnswer(paused, 'Gross disbursements');

    assert.equal(paused.length, 2);
});

test('answers do not number turns: the reply still belongs to the first turn', () => {
    const messages = withAnswer(withAnswer(paused, 'Gross disbursements'), 'Since 2018.');

    assert.equal(messages.slice(0, messages.length - 1).filter(isPrompt).length, 1);
});

test('only a turn-opening user message is a prompt', () => {
    assert.equal(isPrompt({ role: 'user', text: 'Show me aid to Kenya' }), true);
    assert.equal(isPrompt({ role: 'user', text: 'Gross disbursements', answer: true }), false);
    assert.equal(isPrompt({ role: 'bot', text: 'According to the OECD…' }), false);
});

test('a refused turn marks its prompt refunded, which still counts as a prompt', () => {
    const messages: ChatMessage[] = [
        { role: 'user', text: 'Show me aid to Kenya' },
        { role: 'bot', text: 'USD 1.2bn' },
        { role: 'user', text: 'By donor' },
        { role: 'bot', text: '' },
    ];
    const refused = withRefundedPrompt(messages);

    assert.deepEqual(refused, [
        ...messages.slice(0, 2),
        { role: 'user', text: 'By donor', refunded: true },
        messages[3],
    ]);
    assert.equal(refused.filter(isPrompt).length, 2);
    assert.equal(refused.filter(isRefundedPrompt).length, 1);
    // Marked once, and a transcript with no prompt is left as it was.
    assert.equal(withRefundedPrompt(refused), refused);
    assert.deepEqual(withRefundedPrompt([]), []);
});

// The mark useConversationSave records for a share of `messages`.
const markFor = (messages: ChatMessage[]): ShareMark => ({
    messageIndex: messages.length,
    userMessages: messages.filter((message) => message.role === 'user').length,
    shareId: 'share',
    at: 0,
});

test('a share taken during a pause stays above the answer given after it', () => {
    const mark = markFor(paused);
    const answered = withAnswer(paused, 'You chose: Gross disbursements');

    assert.equal(answered[shareMarkAfter(answered, mark)]?.text, 'Show me aid to Kenya');
});

test('a share of a re-offered plan whose reply has text stays above the next amendment', () => {
    // A refused amendment re-offers the plan with the refusal in the reply.
    const reoffered: ChatMessage[] = [
        paused[0],
        { role: 'user', text: 'Make it since 2018.', answer: true },
        { role: 'bot', text: 'That change could not be made.' },
    ];
    const mark = markFor(reoffered);
    const amended = withAnswer(reoffered, 'Make it since 2019.');

    assert.equal(amended[shareMarkAfter(amended, mark)]?.text, 'Make it since 2018.');
});

test('a share of a finished turn sits after its reply, before the next prompt', () => {
    const finished: ChatMessage[] = [paused[0], { role: 'bot', text: 'According to the OECD…' }];
    const mark = markFor(finished);

    assert.equal(shareMarkAfter(finished, mark), 1);
    assert.equal(shareMarkAfter([...finished, { role: 'user', text: 'And Ghana?' }], mark), 1);
});

test('a turn a read inserts above a share mark leaves the mark after the reply it followed', () => {
    // Shared after page turn 2, harness turn 3.
    const shared: ChatMessage[] = [
        { role: 'user', text: 'Show me aid to Kenya', harnessTurn: 1, turn: 1 },
        { role: 'bot', text: 'USD 1.2bn' },
        { role: 'user', text: 'By donor', harnessTurn: 3, turn: 2 },
        { role: 'bot', text: 'The United States leads.' },
    ];
    const mark = { ...markFor(shared), turnCount: 2 };
    // A state read then inserted another tab's turn 2, stamped page turn 3,
    // and the user asked again as page turn 4.
    const later: ChatMessage[] = [
        ...shared.slice(0, 2),
        { role: 'user', text: 'And Ghana?', harnessTurn: 2, turn: 3 },
        { role: 'bot', text: 'USD 0.9bn' },
        ...shared.slice(2),
        { role: 'user', text: 'By sector', harnessTurn: 4, turn: 4 },
        { role: 'bot', text: '' },
    ];

    assert.equal(later[shareMarkAfter(later, mark)]?.text, 'The United States leads.');
});

test('a mark saved before userMessages keeps its message count', () => {
    const mark: ShareMark = { messageIndex: 2, shareId: 'share', at: 0 };

    assert.equal(shareMarkAfter(withAnswer(paused, 'Since 2018.'), mark), 1);
});

test('a change taken as a new question leaves the turn, whose empty reply says so', () => {
    const amended = withAnswer(paused, 'What about Uganda?');

    assert.deepEqual(withNewQuestion(amended, 'What about Uganda?'), [
        { role: 'user', text: 'Show me aid to Kenya' },
        { role: 'bot', text: NEW_QUESTION_NOTE },
    ]);

    const said: ChatMessage[] = [...amended.slice(0, -1), { role: 'bot', text: 'Set aside.' }];

    assert.deepEqual(withNewQuestion(said, 'What about Uganda?'), [
        { role: 'user', text: 'Show me aid to Kenya' },
        { role: 'bot', text: 'Set aside.' },
    ]);
});

test("a read keys each of the page's unconfirmed prompts, in order, to the turn that recorded it", async (t) => {
    // Turn 1 is held; the page saved its later prompts before their streams
    // named their turns.
    const page = (...texts: string[]): ChatMessage[] => [
        { role: 'user', text: 'Show me aid to Kenya', turn: 1, harnessTurn: 1 },
        { role: 'bot', text: 'USD 1.2bn' },
        ...texts.flatMap((text, k): ChatMessage[] => [
            { role: 'user', text, turn: k + 2 },
            { role: 'bot', text: '' },
        ]),
    ];
    const turnsOf = (...texts: string[]) =>
        texts.map((text, k) => ({
            turn_index: k + 2,
            user_message: text,
            reply: `reply ${k + 2}`,
            component_ids: [],
        }));

    for (const [name, texts, recorded, keyed, inserted] of [
        [
            'two prompts the harness ran',
            ['By donor', 'By sector'],
            ['By donor', 'By sector'],
            [2, 3],
            [],
        ],
        [
            'a prompt the harness lacks between two it ran',
            ['By donor', 'lost', 'By sector'],
            ['By donor', 'By sector'],
            [2, undefined, 3],
            [],
        ],
        [
            "another tab's turn between them",
            ['By donor', 'By sector'],
            ['By donor', 'theirs', 'By sector'],
            [2, 4],
            [3],
        ],
        [
            'prompts out of the order the harness ran them',
            ['By sector', 'By donor'],
            ['By donor', 'By sector'],
            [3, undefined],
            [2],
        ],
    ] as const) {
        await t.test(name, () => {
            const turns = turnsOf(...recorded);
            const read = withReadPrompts(page(...texts), turns);
            const prompts = read.slice(2).filter((message) => message.role === 'user');

            assert.deepEqual(
                prompts.map((message) => message.harnessTurn),
                keyed,
            );
            assert.deepEqual(
                prompts.map((message) => message.unkeyed ?? false),
                keyed.map((turn) => turn === undefined),
            );
            assert.equal(
                read.filter((message) => message.text === UNSENT_NOTE).length,
                keyed.filter((turn) => turn === undefined).length,
            );
            // Only the turns no prompt took join the transcript.
            assert.deepEqual(
                mergeClosedTurns(read, turns, 10).appended.map((turn) => turn.turn_index),
                inserted,
            );
        });
    }
});

test('a read keys a saved card change prompt to the turn that records the same change, and a typed prompt by its text', async (t) => {
    // Turn 2 of the recorded read is a change of places on cmp_01j9zc3aqw,
    // which the harness words as a sentence of its own.
    const read = JSON.parse(
        readFileSync(
            join(import.meta.dirname, 'fixtures/response-02-state-card-change.json'),
            'utf8',
        ),
    ) as ConversationRead;
    const first: ChatMessage = { role: 'user', text: 'Aid to Kenya', turn: 1 };
    const change: ChangeEdit = { card: 'cmp_01j9zc3aqw', row: 'shows', role: 'destination' };
    const turns = [
        { turn_index: 1, user_message: 'Aid to Kenya', reply: 'Here.', component_ids: [] },
        ...read.closed_since,
    ];

    for (const [name, prompt, keyed] of [
        ['the edit prompt of that change', { text: 'Uganda', edit: change }, 2],
        [
            'the edit prompt of a change to another role',
            { text: 'Uganda', edit: { ...change, role: 'donor' } },
            undefined,
        ],
        ['a typed prompt with the pick as its text', { text: 'Uganda' }, undefined],
        [
            "a typed prompt with the harness's words as its text",
            { text: 'Change Aid to Kenya to Uganda.' },
            2,
        ],
    ] as const) {
        await t.test(name, () => {
            const page: ChatMessage[] = [
                { ...first, harnessTurn: 1 },
                { role: 'bot', text: 'Here.' },
                { role: 'user', turn: 2, ...prompt },
                { role: 'bot', text: '' },
            ];
            const merged = mergeClosedTurns(withReadPrompts(page, turns), turns, 3).messages;
            const users = merged.filter((message) => message.role === 'user');

            // The page's prompt keeps its words, and turn 2 is listed once.
            assert.deepEqual(
                users.map((message) => [message.text, message.harnessTurn, !!message.unkeyed]),
                keyed === undefined
                    ? [
                          ['Aid to Kenya', 1, false],
                          ['Uganda', undefined, true],
                          ['Change Aid to Kenya to Uganda.', 2, false],
                      ]
                    : [
                          ['Aid to Kenya', 1, false],
                          [prompt.text, 2, false],
                      ],
            );
            assert.equal(
                merged.some((message) => message.text === UNSENT_NOTE),
                keyed === undefined,
            );
            // A save from before prompts carried their turn keys the same way.
            assert.deepEqual(
                keyUnkeyedSave([first, page[1]!, page[2]!, page[3]!], turns)
                    .filter((message) => message.role === 'user')
                    .map((message) => message.harnessTurn),
                [1, keyed],
            );
        });
    }
});
