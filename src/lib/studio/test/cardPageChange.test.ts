import assert from 'node:assert/strict';
import test from 'node:test';

import { changeStatus, sentRefusal } from '../cardChange.ts';
import {
    latestTurn,
    mayTakeFocus,
    type SentChange,
    sentArrived,
    sentTurn,
    type TurnMessage,
} from '../cardPageChange.ts';

// The reader changes A's years while A's unit change runs as turn 3, so the years change waits in
// the queue.
const unitTurn: TurnMessage[] = [
    { role: 'user', text: 'Ask', turn: 1 },
    { role: 'bot', text: 'Answer' },
    { role: 'user', text: 'US dollars', turn: 3, edit: { card: 'A', row: 'unit' } },
    { role: 'bot', text: '' },
];
const years: SentChange = { card: 'A', key: 'years', since: latestTurn(unitTurn) };
const yearsTurn: TurnMessage = {
    role: 'user',
    text: '2015 to 2024',
    turn: 4,
    edit: { card: 'B', row: 'years' },
};

test('latestTurn reads the latest prompt turn, 0 for none', () => {
    assert.equal(latestTurn(unitTurn), 3);
    assert.equal(latestTurn([]), 0);
});

test('a queued change waits while another turn replaces its card and the queue sends it', () => {
    assert.equal(sentArrived(years, ['B', 'A'], unitTurn, [3]), false);
    const drained = [...unitTurn, yearsTurn, { role: 'bot' as const, text: '' }];

    assert.equal(sentTurn(years, ['B', 'A'], drained), 4);
    assert.equal(sentArrived(years, ['B', 'A'], drained, [3]), false);
    assert.equal(sentArrived(years, ['C', 'B', 'A'], drained, [3, 4]), true);
});

test('a refusal of the queued change stays reportable after another turn replaced its card', () => {
    const refused: TurnMessage[] = [
        ...unitTurn,
        yearsTurn,
        { role: 'bot', text: '_No data for 2015 to 2024._', refusal: 'change_no_data' },
    ];
    const chain = ['B', 'A'];

    assert.equal(sentArrived(years, chain, refused, [3]), false);

    const status = changeStatus({
        messages: refused,
        thinking: false,
        cardId: 'B',
        replaced: ['A'],
        key: 'years',
    });

    assert.deepEqual(sentRefusal(years, chain, status, []), {
        detail: 'No data for 2015 to 2024.',
        why: 'change_no_data',
    });
});

test('an earlier change to the same row of the chain is not the sent change', () => {
    const earlier: TurnMessage[] = [
        { role: 'user', text: '2010 to 2020', turn: 2, edit: { card: 'Z', row: 'years' } },
        { role: 'bot', text: '' },
    ];
    const sent: SentChange = { card: 'A', key: 'years', since: latestTurn(earlier) };

    assert.equal(sentArrived(sent, ['A', 'Z'], earlier, [2]), false);
});

test('a change of places matches its own role only', () => {
    const messages: TurnMessage[] = [
        { role: 'user', text: 'Kenya', turn: 2, edit: { card: 'A', row: 'shows', role: 'origin' } },
        { role: 'bot', text: '' },
    ];
    const sent = (role: string): SentChange => ({ card: 'A', key: 'shows', role, since: 1 });

    assert.equal(sentArrived(sent('origin'), ['B', 'A'], messages, [2]), true);
    assert.equal(sentArrived(sent('destination'), ['B', 'A'], messages, [2]), false);
});

test('mayTakeFocus moves focus only from nothing, the body, or the card page', () => {
    const page = { contains: (node: string) => node === 'apply' || node === 'change' };
    const rows: [active: string | null, expected: boolean][] = [
        [null, true],
        ['body', true],
        ['apply', true],
        ['prompt', false],
    ];

    for (const [active, expected] of rows) {
        assert.equal(mayTakeFocus(active, 'body', page), expected, `${active}`);
    }

    assert.equal(mayTakeFocus('prompt', 'body', null), false);
});
