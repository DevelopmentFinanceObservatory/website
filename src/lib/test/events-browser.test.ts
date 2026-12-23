import assert from 'node:assert/strict';
import test from 'node:test';

import { isBrowserEventName } from '../events/browserEvents.ts';
import { recordCopy, SEARCH_STANDS_MS, searchRecorder } from '../events/docsRecord.ts';
import { type LayoutEventName, layoutEventProblem } from '../events/studioLayoutEvents.ts';
import { visitor } from '../events/visitor.ts';

// POST /api/events takes a name only when isBrowserEventName passes it.
test('POST /api/events takes the browser names and refuses server events', async (t) => {
    const cases: [unknown, boolean][] = [
        ['search.query', true],
        ['studio.download', true],
        ['page.view', true],
        ['studio.route_back', true],
        ['search.route_stay', true],
        ['docs.search', true],
        ['docs.action', true],
        ['data.view', false],
        ['share.copy', true],
        ['share.open', false],
        ['auth.signin', false],
        ['feedback.submit', false],
        ['search.legacy', false],
        ['studio.panel', true],
        ['studio.change', true],
        ['studio.layout', false],
        [undefined, false],
    ];

    for (const [name, taken] of cases) {
        await t.test(String(name), () => {
            assert.equal(isBrowserEventName(name), taken);
        });
    }
});

// POST /api/events refuses a Prompt layout event whose props layoutEventProblem points at.
test('a Prompt layout event takes its listed members and nothing else', async (t) => {
    const prompt = { variant: 'prompt' };
    const cases: [LayoutEventName, Record<string, unknown>, string | null][] = [
        ['studio.panel', { action: 'open', how: 'card', ...prompt }, null],
        ['studio.panel_page', { view: 'overview', from: 'panel', ...prompt }, null],
        ['studio.card_select', { selected: false, ...prompt }, null],
        ['studio.focus', { on: true, how: 'button', ...prompt }, null],
        ['studio.change', { step: 'open', kind: 'years', ...prompt }, null],
        ['studio.change', { step: 'refused', kind: 'places', why: 'queue', ...prompt }, null],
        [
            'studio.change',
            { step: 'refused', kind: 'places', why: 'change_not_offered', ...prompt },
            null,
        ],
        ['studio.change', { step: 'refused', kind: 'years', why: 'assistant', ...prompt }, null],
        ['studio.sheet', { sheet: 'conversation', action: 'fold', how: 'canvas', ...prompt }, null],
        ['studio.plan', { decision: 'cancel', from: 'full_plan', ...prompt }, null],
        ['studio.new_session', { how: 'back', variant: 'classic' }, null],
        // An extra member, even one another event takes.
        ['studio.new_session', { how: 'button', title: 'Aid to Kenya', ...prompt }, '/title'],
        ['studio.card_select', { selected: true, cardId: 'w-1', ...prompt }, '/cardId'],
        // Free text in a listed member.
        ['studio.change', { step: 'refused', kind: 'unit', why: 'No data', ...prompt }, '/why'],
        ['studio.panel_page', { view: '/studio/abc', from: 'panel', ...prompt }, '/view'],
        ['studio.focus', { on: 'yes', how: 'button', ...prompt }, '/on'],
        // A member missing, the variant included.
        ['studio.sheet', { sheet: 'reply', action: 'open', ...prompt }, '/how'],
        ['studio.plan', { decision: 'approve', from: 'dock' }, '/variant'],
        ['studio.plan', { decision: 'approve', from: 'dock', variant: 'beta' }, '/variant'],
    ];

    for (const [name, props, problem] of cases) {
        await t.test(`${name} ${JSON.stringify(props)}`, () => {
            assert.equal(layoutEventProblem(name, props), problem);
        });
    }
});

// A recorder on a clock the test moves, with what it sent.
const searches = () => {
    let now = 0;
    let due: { at: number; run: () => void }[] = [];
    const sent: [string, string | null, boolean][] = [];
    const recorder = searchRecorder<{ name: string }>(
        ({ name }) => name,
        (answer, _page, repeat, opened) => sent.push([answer.name, opened?.url ?? null, repeat]),
        (run, ms) => {
            const timer = { at: now + ms, run };

            due.push(timer);

            return () => {
                due = due.filter((other) => other !== timer);
            };
        },
    );
    const wait = (ms: number) => {
        now += ms;

        const ready = due.filter((timer) => timer.at <= now);

        due = due.filter((timer) => timer.at > now);
        ready.forEach((timer) => timer.run());
    };

    return { recorder, sent, wait };
};

test('a docs search is recorded when its answer stands or a result opens', async (t) => {
    const short = SEARCH_STANDS_MS - 1;
    const first = { name: 'first' };
    const second = { name: 'second' };
    const opened = { url: '/docs/a', rank: 0 };
    type Run = (search: ReturnType<typeof searches>) => void;
    const cases: [string, Run, [string, string | null, boolean][]][] = [
        [
            'an answer that stands is sent once',
            ({ recorder, wait }) => {
                recorder.shown(first, '/docs');
                wait(SEARCH_STANDS_MS);
                recorder.shown(first, '/docs');
                wait(SEARCH_STANDS_MS);
            },
            [['first', null, false]],
        ],
        [
            'an answer fetched again for the same query is sent once',
            ({ recorder, wait }) => {
                recorder.shown(first, '/docs');
                wait(SEARCH_STANDS_MS);
                recorder.shown({ ...first }, '/docs');
                wait(SEARCH_STANDS_MS);
            },
            [['first', null, false]],
        ],
        [
            'quick typing sends the settled query',
            ({ recorder, wait }) => {
                recorder.shown(first, '/docs');
                wait(short);
                recorder.shown(second, '/docs');
                wait(SEARCH_STANDS_MS);
            },
            [['second', null, false]],
        ],
        [
            'a failure then a success are both sent',
            ({ recorder, wait }) => {
                recorder.shown(first, '/docs');
                wait(SEARCH_STANDS_MS);
                recorder.shown(second, '/docs');
                wait(SEARCH_STANDS_MS);
            },
            [
                ['first', null, false],
                ['second', null, false],
            ],
        ],
        [
            'closed inside the second',
            ({ recorder, wait }) => {
                const leave = recorder.shown(first, '/docs');

                wait(short);
                leave();
                wait(SEARCH_STANDS_MS);
            },
            [],
        ],
        [
            'opened inside the second',
            ({ recorder, wait }) => {
                recorder.shown(first, '/docs');
                wait(short);
                recorder.opened(first, '/docs', opened);
                wait(SEARCH_STANDS_MS);
            },
            [['first', '/docs/a', false]],
        ],
        [
            'opened after the second',
            ({ recorder, wait }) => {
                recorder.shown(first, '/docs');
                wait(SEARCH_STANDS_MS);
                recorder.opened(first, '/docs', opened);
            },
            [
                ['first', null, false],
                ['first', '/docs/a', true],
            ],
        ],
    ];

    for (const [name, run, expected] of cases) {
        await t.test(name, () => {
            const search = searches();

            run(search);

            assert.deepEqual(search.sent, expected);
        });
    }
});

test('a copy is recorded against the page it started on', async (t) => {
    for (const ok of [true, false]) {
        await t.test(`ok: ${ok}`, async () => {
            let page = '/docs/a';
            const records: [boolean, string][] = [];
            const copy = async () => {
                await Promise.resolve();
                page = '/docs/b';

                if (!ok) {
                    throw new Error('refused');
                }
            };

            await recordCopy(
                copy,
                () => page,
                (...record) => records.push(record),
            ).catch(() => undefined);

            assert.deepEqual(records, [[ok, '/docs/a']]);
        });
    }
});

test('a visitor id lasts while consent stands, in every tab', () => {
    const stored = new Map<string, string>();
    const storage = () => ({
        getItem: (key: string) => stored.get(key) ?? null,
        setItem: (key: string, value: string) => void stored.set(key, value),
        removeItem: (key: string) => void stored.delete(key),
    });
    const [here, there] = [visitor(storage), visitor(storage)];

    assert.equal(here.id(), null);
    here.report(true);
    there.report(true);
    assert.ok(here.id());
    assert.equal(here.id(), there.id());

    there.report(false);
    assert.equal(here.id(), null);
    assert.equal(stored.size, 0);

    there.report(true);
    assert.equal(here.id(), there.id());
});
