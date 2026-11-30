import assert from 'node:assert/strict';
import test from 'node:test';

import type { LibraryArtifact } from '../artifact.ts';
import { type Answer, type StoredText } from '../client.ts';
import {
    draftSave,
    type EditAction,
    type EditDraft,
    editDraftReducer,
    initialDraft,
    isUnsaved,
    resolutionSave,
    storedOf,
} from '../editDraft.ts';
import { evergreenOutcome, isComplete } from '../fields.ts';
import type { ArtifactText } from '../publish.ts';

const ARTIFACT: LibraryArtifact = {
    id: 'a1',
    slug: 'aid-by-year',
    shareId: 's1',
    kind: 'chart',
    mode: 'live',
    title: 'Aid, by year',
    description: 'Aid to health.',
    contentTitle: null,
    content: 'Aid rose.',
    sources: [],
    steps: [],
    topics: ['Debt', 'Health'],
    cardDates: [],
    cardCites: [],
    publishedAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    revision: 3,
};

const BASE = storedOf(ARTIFACT).text;
const text = (patch: Partial<ArtifactText>): ArtifactText => ({ ...BASE, ...patch });
const stored = (patch: Partial<ArtifactText>, revision: number): StoredText => ({
    text: text(patch),
    revision,
});
const PAGE = storedOf(ARTIFACT);

const run = (state: EditDraft, ...actions: EditAction[]) => actions.reduce(editDraftReducer, state);

const ok = (value: unknown): Answer<unknown> => ({ ok: true, value });
const refused = (problem: unknown, detail = 'The route detail.'): Answer<unknown> => ({
    ok: false,
    detail,
    problem,
});
const changed = (latest?: StoredText) =>
    refused({
        code: 'artifact_changed',
        ...(latest ? { latest: { ...latest.text, revision: latest.revision } } : {}),
    });
const NOT_EVERGREEN = {
    code: 'not_evergreen',
    detail: 'Rewrite the sentences.',
    errors: [
        { pointer: '/title', start: 0, end: 3, quote: 'Aid', kind: 'number', reason: 'Dated.' },
    ],
    warnings: [],
};

const CLOSED = initialDraft(ARTIFACT);
const OPEN = run(CLOSED, { type: 'open', page: PAGE });
const TYPED = run(OPEN, { type: 'edit', update: text({ title: 'Aid flows' }) });
const REQUEST = draftSave(TYPED) ?? assert.fail('the typed draft saves');
const SAVING = run(TYPED, { type: 'saveStarted' });
const CLOSED_SAVING = run(SAVING, { type: 'close' });
// Typed after the save went out.
const TYPED_SAVING = run(SAVING, {
    type: 'edit',
    update: (current) => ({ ...current, content: 'Aid rose fast.' }),
});
const CONFLICT = run(SAVING, {
    type: 'saveAnswered',
    request: REQUEST,
    answer: changed(stored({ title: 'Aid totals' }, 4)),
});
const UNKNOWN = run(SAVING, { type: 'saveAnswered', request: REQUEST, answer: changed() });
const PICKED = run(CONFLICT, { type: 'choose', field: 'title', side: 'theirs' });
const RESOLUTION = resolutionSave(PICKED) ?? assert.fail('the picked conflict saves');
const RESOLVING = run(PICKED, { type: 'saveStarted' });
// Typed while the resolution was out.
const TYPED_RESOLVING = run(RESOLVING, {
    type: 'edit',
    update: (current) => ({ ...current, description: 'Aid to health, by donor.' }),
});

const rows: { name: string; from: EditDraft; actions: EditAction[]; expect: Partial<EditDraft> }[] =
    [
        {
            name: 'open starts a clean draft from the page',
            from: CLOSED,
            actions: [{ type: 'open', page: stored({ title: 'Newer' }, 5) }],
            expect: { open: true, text: text({ title: 'Newer' }), revision: 5 },
        },
        {
            name: 'open starts from the dialog own save when the page lags',
            from: run(CLOSED_SAVING, {
                type: 'saveAnswered',
                request: REQUEST,
                answer: ok({ revision: 4 }),
            }),
            actions: [{ type: 'open', page: PAGE }],
            expect: { text: REQUEST.draft, draftFrom: REQUEST.draft, revision: 4, notice: null },
        },
        {
            name: 'open keeps an unsaved draft and clears the question and notices',
            from: run(
                TYPED,
                { type: 'confirmDelete' },
                { type: 'pickReplacement', replacedBy: 'b2' },
                { type: 'close' },
            ),
            actions: [{ type: 'open', page: stored({ title: 'Newer' }, 5) }],
            expect: {
                open: true,
                text: text({ title: 'Aid flows' }),
                revision: 3,
                confirming: false,
                replacedBy: null,
                warnings: null,
                notice: null,
            },
        },
        {
            name: 'close keeps the draft',
            from: TYPED,
            actions: [{ type: 'close' }],
            expect: { open: false, text: text({ title: 'Aid flows' }) },
        },
        {
            name: 'cancel discards the draft and the question',
            from: run(
                TYPED,
                { type: 'confirmDelete' },
                { type: 'pickReplacement', replacedBy: 'b2' },
            ),
            actions: [{ type: 'cancel', page: PAGE }],
            expect: {
                open: false,
                text: BASE,
                draftFrom: BASE,
                confirming: false,
                replacedBy: null,
            },
        },
        {
            name: 'edit takes an updater of the current draft',
            from: TYPED,
            actions: [{ type: 'edit', update: (current) => ({ ...current, topics: ['Debt'] }) }],
            expect: { text: text({ title: 'Aid flows', topics: ['Debt'] }) },
        },
        {
            name: 'saveStarted clears the messages',
            from: run(TYPED, {
                type: 'saveAnswered',
                request: REQUEST,
                answer: refused(NOT_EVERGREEN),
            }),
            actions: [{ type: 'saveStarted' }],
            expect: {
                busy: 'save',
                error: null,
                refusals: null,
                merged: null,
            },
        },
        {
            name: 'a save without warnings closes the dialog at the new revision',
            from: SAVING,
            actions: [{ type: 'saveAnswered', request: REQUEST, answer: ok({ revision: 4 }) }],
            expect: {
                open: false,
                busy: null,
                draftFrom: REQUEST.draft,
                revision: 4,
                saved: { text: REQUEST.draft, revision: 4 },
                warnings: null,
            },
        },
        {
            name: 'a save with flagged sentences keeps the dialog open on them',
            from: SAVING,
            actions: [
                {
                    type: 'saveAnswered',
                    request: REQUEST,
                    answer: ok({
                        revision: 4,
                        warnings: [
                            { pointer: '/content', start: 0, end: 3, quote: 'Aid', kind: 'n' },
                        ],
                    }),
                },
            ],
            expect: {
                open: true,
                warnings: [{ field: 'content', start: 0, end: 3, quote: 'Aid', kind: 'n' }],
            },
        },
        {
            name: 'a save without a revision keeps the revision it was made from',
            from: SAVING,
            actions: [{ type: 'saveAnswered', request: REQUEST, answer: ok({}) }],
            expect: { revision: 3, saved: null, draftFrom: REQUEST.draft },
        },
        {
            name: 'a save keeps what was typed while it was out as an unsaved change',
            from: TYPED_SAVING,
            actions: [{ type: 'saveAnswered', request: REQUEST, answer: ok({ revision: 4 }) }],
            expect: {
                text: text({ title: 'Aid flows', content: 'Aid rose fast.' }),
                draftFrom: REQUEST.draft,
                revision: 4,
            },
        },
        {
            name: 'a save that answers after closing leaves a notice',
            from: CLOSED_SAVING,
            actions: [{ type: 'saveAnswered', request: REQUEST, answer: ok({ revision: 4 }) }],
            expect: { open: false, notice: { saved: true, warnings: [] } },
        },
        {
            name: 'an overtaken save merges what was typed while it was out',
            from: TYPED_SAVING,
            actions: [
                {
                    type: 'saveAnswered',
                    request: REQUEST,
                    answer: changed(stored({ description: 'Aid to health, by donor.' }, 4)),
                },
            ],
            expect: {
                busy: null,
                text: text({
                    title: 'Aid flows',
                    description: 'Aid to health, by donor.',
                    content: 'Aid rose fast.',
                }),
                draftFrom: text({ description: 'Aid to health, by donor.' }),
                revision: 4,
                saved: stored({ description: 'Aid to health, by donor.' }, 4),
                conflict: null,
                merged: { taken: ['description'], matches: false },
            },
        },
        {
            name: 'an overtaken save whose field both changed is a conflict',
            from: SAVING,
            actions: [
                {
                    type: 'saveAnswered',
                    request: REQUEST,
                    answer: changed(stored({ title: 'Aid totals' }, 4)),
                },
            ],
            expect: {
                conflict: { latest: stored({ title: 'Aid totals' }, 4), fields: ['title'] },
                merged: null,
                choices: {},
                revision: 4,
            },
        },
        {
            name: 'an overtaken save without a readable version is an unknown conflict',
            from: SAVING,
            actions: [{ type: 'saveAnswered', request: REQUEST, answer: changed() }],
            expect: { conflict: 'unknown', revision: 3, busy: null },
        },
        {
            name: 'an overtaken save after closing leaves a notice',
            from: CLOSED_SAVING,
            actions: [{ type: 'saveAnswered', request: REQUEST, answer: changed() }],
            expect: { notice: { saved: false, changed: true } },
        },
        {
            name: 'a refused save after closing leaves a notice',
            from: CLOSED_SAVING,
            actions: [{ type: 'saveAnswered', request: REQUEST, answer: refused({ code: 'x' }) }],
            expect: { notice: { saved: false, changed: false }, error: 'The route detail.' },
        },
        {
            name: 'loading the latest version merges the draft with it',
            from: UNKNOWN,
            actions: [
                { type: 'loadStarted' },
                {
                    type: 'loadAnswered',
                    answer: { ok: true, value: stored({ content: 'New.' }, 5) },
                },
            ],
            expect: {
                busy: null,
                conflict: null,
                text: text({ title: 'Aid flows', content: 'New.' }),
                revision: 5,
                merged: { taken: ['content'], matches: false },
            },
        },
        {
            name: 'a failed load shows its detail and keeps the conflict',
            from: UNKNOWN,
            actions: [
                { type: 'loadStarted' },
                { type: 'loadAnswered', answer: { ok: false, detail: 'No load.', problem: null } },
            ],
            expect: { busy: null, error: 'No load.', conflict: 'unknown' },
        },
        {
            name: 'choose records a side for a field',
            from: CONFLICT,
            actions: [{ type: 'choose', field: 'title', side: 'theirs' }],
            expect: { choices: { title: 'theirs' } },
        },
        {
            name: 'takeLatest gives the draft over to the latest version',
            from: CONFLICT,
            actions: [{ type: 'takeLatest' }],
            expect: {
                conflict: null,
                text: text({ title: 'Aid totals' }),
                draftFrom: text({ title: 'Aid totals' }),
                revision: 4,
            },
        },
        {
            name: 'takeLatest leaves an unknown conflict alone',
            from: UNKNOWN,
            actions: [{ type: 'takeLatest' }],
            expect: { conflict: 'unknown', text: text({ title: 'Aid flows' }) },
        },
        {
            name: 'the delete question opens and takes a replacement',
            from: OPEN,
            actions: [{ type: 'confirmDelete' }, { type: 'pickReplacement', replacedBy: 'b2' }],
            expect: { confirming: true, replacedBy: 'b2' },
        },
        {
            name: 'keep closes the delete question',
            from: run(OPEN, { type: 'confirmDelete' }),
            actions: [{ type: 'keep' }],
            expect: { confirming: false },
        },
        {
            name: 'a failed delete shows its detail until the dialog is closed',
            from: OPEN,
            actions: [{ type: 'deleteStarted' }, { type: 'deleteFailed', detail: 'Not deleted.' }],
            expect: { busy: null, error: 'Not deleted.' },
        },
        {
            name: 'close clears a failed delete',
            from: run(OPEN, { type: 'deleteStarted' }, { type: 'deleteFailed', detail: 'No.' }),
            actions: [{ type: 'close' }],
            expect: { error: null, errorOf: null },
        },
        {
            name: 'a refused resolution keeps both sides of the conflict until the save succeeds',
            from: run(
                CONFLICT,
                { type: 'choose', field: 'title', side: 'theirs' },
                { type: 'saveStarted' },
            ),
            actions: [{ type: 'saveAnswered', request: REQUEST, answer: refused({ code: 'x' }) }],
            expect: {
                text: text({ title: 'Aid flows' }),
                conflict: { latest: stored({ title: 'Aid totals' }, 4), fields: ['title'] },
                choices: { title: 'theirs' },
            },
        },
        {
            name: 'an overtaken resolution keeps a field typed while it was out',
            from: TYPED_RESOLVING,
            actions: [
                {
                    type: 'saveAnswered',
                    request: RESOLUTION,
                    answer: changed(stored({ title: 'Aid totals', content: 'Aid fell.' }, 5)),
                },
            ],
            expect: {
                text: text({
                    title: 'Aid totals',
                    description: 'Aid to health, by donor.',
                    content: 'Aid fell.',
                }),
                revision: 5,
                conflict: null,
                merged: { taken: ['content'], matches: false },
            },
        },
        {
            name: 'an overtaken resolution whose typed field the other editor changed is a conflict',
            from: run(
                PICKED,
                { type: 'edit', update: text({ title: 'Aid flows', content: 'Typed.' }) },
                { type: 'saveStarted' },
                {
                    type: 'edit',
                    update: (current) => ({ ...current, description: 'Aid to health, by donor.' }),
                },
            ),
            actions: [
                {
                    type: 'saveAnswered',
                    request: {
                        draft: text({ title: 'Aid totals', content: 'Typed.' }),
                        revision: 4,
                        base: text({ title: 'Aid totals' }),
                    },
                    answer: changed(
                        stored({ title: 'Aid totals', description: 'Aid, by donor.' }, 5),
                    ),
                },
            ],
            expect: {
                text: text({
                    title: 'Aid totals',
                    description: 'Aid to health, by donor.',
                    content: 'Typed.',
                }),
                conflict: {
                    latest: stored({ title: 'Aid totals', description: 'Aid, by donor.' }, 5),
                    fields: ['description'],
                },
                revision: 5,
            },
        },
        {
            name: 'a saved resolution keeps a picked field typed over while it was out',
            from: run(RESOLVING, {
                type: 'edit',
                update: (current) => ({ ...current, title: 'Aid sums' }),
            }),
            actions: [{ type: 'saveAnswered', request: RESOLUTION, answer: ok({ revision: 5 }) }],
            expect: {
                text: text({ title: 'Aid sums' }),
                draftFrom: text({ title: 'Aid totals' }),
                conflict: null,
                revision: 5,
            },
        },
        {
            name: 'a saved resolution puts the picks in the draft and keeps text typed meanwhile',
            from: run(
                CONFLICT,
                { type: 'choose', field: 'title', side: 'theirs' },
                { type: 'saveStarted' },
                { type: 'edit', update: text({ title: 'Aid flows', content: 'Typed.' }) },
            ),
            actions: [
                {
                    type: 'saveAnswered',
                    request: {
                        draft: text({ title: 'Aid totals' }),
                        revision: 4,
                        base: text({ title: 'Aid totals' }),
                    },
                    answer: ok({ revision: 5 }),
                },
            ],
            expect: {
                text: text({ title: 'Aid totals', content: 'Typed.' }),
                conflict: null,
                revision: 5,
            },
        },
    ];

for (const row of rows) {
    test(`editDraftReducer: ${row.name}`, () => {
        const next = run(row.from, ...row.actions);
        const picked = Object.fromEntries(
            Object.keys(row.expect).map((key) => [key, next[key as keyof EditDraft]]),
        );

        assert.deepEqual(picked, row.expect);
    });
}

test('editDraftReducer: a refused save shows the evergreen sentences under their fields', () => {
    const next = run(SAVING, {
        type: 'saveAnswered',
        request: REQUEST,
        answer: refused(NOT_EVERGREEN),
    });

    assert.equal(next.error, null);
    assert.deepEqual(next.refusals?.submitted, REQUEST.draft);
    assert.deepEqual(
        next.refusals?.errors.map((error) => error.field),
        ['title'],
    );
});

const outcomes: {
    code: string;
    problem: unknown;
    refusals: 'errors' | 'limits' | null;
    error: 'fallback' | 'own' | null;
}[] = [
    { code: 'not_evergreen', problem: NOT_EVERGREEN, refusals: 'errors', error: null },
    {
        code: 'evergreen_too_long',
        problem: { code: 'evergreen_too_long', pointer: '/content', detail: 'Too long.' },
        refusals: 'limits',
        error: null,
    },
    {
        code: 'evergreen_check_unavailable',
        problem: { code: 'evergreen_check_unavailable' },
        refusals: null,
        error: 'own',
    },
    {
        code: 'evergreen_check_refused',
        problem: { code: 'evergreen_check_refused' },
        refusals: null,
        error: 'own',
    },
    {
        code: 'not_evergreen without readable errors',
        problem: { ...NOT_EVERGREEN, errors: [] },
        refusals: null,
        error: 'fallback',
    },
    { code: 'any other', problem: { code: 'slug_taken' }, refusals: null, error: 'fallback' },
];

for (const row of outcomes) {
    test(`evergreenOutcome: ${row.code}`, () => {
        const submitted = text({ title: 'Sent' });
        const outcome = evergreenOutcome(row.problem, 'Fallback.', submitted);

        assert.deepEqual(outcome.refusals?.submitted ?? null, row.refusals ? submitted : null);
        assert.equal((outcome.refusals?.errors.length ?? 0) > 0, row.refusals === 'errors');
        assert.equal((outcome.refusals?.limits.length ?? 0) > 0, row.refusals === 'limits');
        assert.equal(
            outcome.error === null ? null : outcome.error === 'Fallback.' ? 'fallback' : 'own',
            row.error,
        );
    });
}

test('isComplete needs a title and a description with more than spaces', () => {
    assert.equal(isComplete(BASE), true);
    assert.equal(isComplete(text({ title: '  ' })), false);
    assert.equal(isComplete(text({ description: '' })), false);
    assert.equal(isComplete(text({ contentTitle: null, content: null, topics: [] })), true);
});

test('draftSave sends the draft from its revision, and nothing while busy or incomplete', () => {
    assert.deepEqual(REQUEST.draft, text({ title: 'Aid flows' }));
    assert.equal(REQUEST.revision, 3);
    assert.deepEqual(REQUEST.base, BASE);
    assert.equal(draftSave(SAVING), null);
    assert.equal(draftSave(OPEN), null, 'a draft equal to where it started');
    assert.equal(
        draftSave(
            run(SAVING, {
                type: 'saveAnswered',
                request: REQUEST,
                answer: changed(stored({ title: 'Aid flows' }, 4)),
            }),
        ),
        null,
        'a merge equal to the latest version',
    );
    assert.equal(draftSave(CONFLICT), null, 'a conflict on show');
    assert.equal(draftSave(UNKNOWN), null, 'an unknown conflict on show');
    assert.equal(draftSave(run(OPEN, { type: 'edit', update: text({ description: ' ' }) })), null);
});

test('resolutionSave sends the picked merge from the latest revision', () => {
    assert.equal(resolutionSave(CONFLICT), null);
    assert.equal(resolutionSave(UNKNOWN), null);

    const theirs = resolutionSave(
        run(CONFLICT, { type: 'choose', field: 'title', side: 'theirs' }),
    );
    const mine = resolutionSave(run(CONFLICT, { type: 'choose', field: 'title', side: 'mine' }));

    assert.deepEqual(theirs?.draft, text({ title: 'Aid totals' }));
    assert.equal(theirs?.revision, 4);
    assert.deepEqual(theirs?.base, text({ title: 'Aid totals' }));
    assert.equal(mine?.draft.title, 'Aid flows');
    assert.equal(
        resolutionSave(
            run(
                CONFLICT,
                { type: 'edit', update: text({ title: 'Typed title' }) },
                { type: 'choose', field: 'title', side: 'mine' },
            ),
        )?.draft.title,
        'Typed title',
        'Mine is what the editor sees',
    );
    assert.equal(resolutionSave(RESOLVING), null);
});

test('isUnsaved tells a draft an opening keeps', () => {
    const cases: [string, EditDraft, boolean][] = [
        ['clean', OPEN, false],
        ['typed', TYPED, true],
        [
            'topics reordered only',
            run(OPEN, { type: 'edit', update: text({ topics: ['Health', 'Debt'] }) }),
            false,
        ],
        [
            'empty content as null',
            run(CLOSED, { type: 'edit', update: text({ contentTitle: '' }) }),
            false,
        ],
        ['saving', run(OPEN, { type: 'saveStarted' }), true],
        ['conflict', UNKNOWN, true],
        [
            'failed delete only',
            run(OPEN, { type: 'deleteStarted' }, { type: 'deleteFailed', detail: 'No.' }),
            false,
        ],
        [
            'refused',
            run(SAVING, { type: 'saveAnswered', request: REQUEST, answer: refused({ code: 'x' }) }),
            true,
        ],
    ];

    for (const [name, state, expected] of cases) {
        assert.equal(isUnsaved(state), expected, name);
    }
});
