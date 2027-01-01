/**
 * The state of the artifact page's Edit dialog, as a pure reducer.
 *
 * An edit someone else's save overtook is merged with it field by field (`mergeEdit`), and the
 * editor picks a side for each conflict before the merge is saved, or takes the latest version
 * whole. The fields stay editable while a save is out, and an answer keeps what was typed
 * meanwhile. Closing the dialog keeps an unsaved draft for the next opening, and Cancel discards
 * it. A save that answers after the dialog was closed leaves it shut and leaves a notice for the
 * page.
 */

import type { LibraryArtifact } from './artifact.ts';
import {
    type Answer,
    differingFields,
    type EvergreenField,
    type EvergreenWarning,
    isArtifactChangedRefusal,
    mergeEdit,
    readEvergreenWarnings,
    readLatest,
    readRevision,
    type StoredText,
} from './client.ts';
import { evergreenOutcome, isComplete, type Refusals } from './fields.ts';
import type { ArtifactText } from './publish.ts';

export type Side = 'mine' | 'theirs';

export type Conflict = { latest: StoredText; fields: EvergreenField[] } | 'unknown';

export type Notice =
    { saved: true; warnings: EvergreenWarning[] } | { saved: false; changed: boolean };

export type EditDraft = {
    open: boolean;
    text: ArtifactText;
    /** The stored text the draft started from, which tells an unsaved draft. */
    draftFrom: ArtifactText;
    /** A save moves the row on, and the page's copy follows only once its refresh lands. */
    revision: number;
    /** For a reopening before the page's refresh lands. */
    saved: StoredText | null;
    busy: 'save' | 'load' | 'delete' | null;
    /** The form's text when the save went out, which tells what was typed meanwhile. */
    sent: ArtifactText | null;
    confirming: boolean;
    replacedBy: string | null;
    error: string | null;
    /** `'delete'` when `error` is a failed delete's, which leaves no draft to keep. */
    errorOf: 'delete' | null;
    refusals: Refusals | null;
    conflict: Conflict | null;
    choices: Partial<Record<EvergreenField, Side>>;
    /** After a merge with no conflict. `matches`: the draft equals the latest version. */
    merged: { taken: (keyof ArtifactText)[]; matches: boolean } | null;
    warnings: EvergreenWarning[] | null;
    notice: Notice | null;
};

export type SaveRequest = { draft: ArtifactText; revision: number; base: ArtifactText };

export type EditAction =
    // `page` may be newer or older than the dialog's `saved`.
    | { type: 'open'; page: StoredText }
    | { type: 'close' }
    | { type: 'cancel'; page: StoredText }
    | { type: 'edit'; update: ArtifactText | ((current: ArtifactText) => ArtifactText) }
    | { type: 'saveStarted' }
    | { type: 'saveAnswered'; request: SaveRequest; answer: Answer<unknown> }
    | { type: 'loadStarted' }
    | { type: 'loadAnswered'; answer: Answer<StoredText> }
    | { type: 'choose'; field: EvergreenField; side: Side }
    | { type: 'takeLatest' }
    | { type: 'confirmDelete' }
    | { type: 'keep' }
    | { type: 'pickReplacement'; replacedBy: string | null }
    | { type: 'deleteStarted' }
    | { type: 'deleteFailed'; detail: string };

export const storedOf = (artifact: LibraryArtifact): StoredText => ({
    text: {
        title: artifact.title,
        description: artifact.description,
        contentTitle: artifact.contentTitle,
        content: artifact.content,
        topics: artifact.topics,
    },
    revision: artifact.revision,
});

export const initialDraft = (artifact: LibraryArtifact): EditDraft => {
    const { text, revision } = storedOf(artifact);

    return {
        open: false,
        text,
        draftFrom: text,
        revision,
        saved: null,
        busy: null,
        sent: null,
        confirming: false,
        replacedBy: null,
        error: null,
        errorOf: null,
        refusals: null,
        conflict: null,
        choices: {},
        merged: null,
        warnings: null,
        notice: null,
    };
};

/** What an opening keeps: a save in flight, its message, or a changed draft. */
export const isUnsaved = (state: EditDraft): boolean =>
    state.busy === 'save' ||
    state.conflict !== null ||
    (state.error !== null && state.errorOf !== 'delete') ||
    state.refusals !== null ||
    differingFields(state.text, state.draftFrom).length > 0;

const newest = (state: EditDraft, page: StoredText): StoredText =>
    state.saved && state.saved.revision > page.revision ? state.saved : page;

const startFrom = (state: EditDraft, base: StoredText): EditDraft => ({
    ...state,
    text: base.text,
    draftFrom: base.text,
    revision: base.revision,
    error: null,
    errorOf: null,
    refusals: null,
    conflict: null,
    merged: null,
});

const learn = (known: StoredText | null, latest: StoredText): StoredText =>
    known && known.revision >= latest.revision ? known : latest;

const meet = (
    state: EditDraft,
    latest: StoredText,
    draft: ArtifactText,
    base: ArtifactText,
): EditDraft => {
    const merge = mergeEdit(base, draft, latest.text);
    const next: EditDraft = {
        ...state,
        saved: learn(state.saved, latest),
        text: merge.text,
        draftFrom: latest.text,
        revision: latest.revision,
        choices: {},
    };

    return merge.conflicts.length > 0
        ? { ...next, conflict: { latest, fields: merge.conflicts }, merged: null }
        : {
              ...next,
              conflict: null,
              merged: {
                  taken: differingFields(draft, merge.text),
                  matches: differingFields(merge.text, latest.text).length === 0,
              },
          };
};

// The draft sent, with each field typed while the save was out taken from the form. A resolution
// sends the picked sides, which the form does not show, so the form alone would drop the picks and
// the sent draft alone would drop the typing.
const current = (state: EditDraft, draft: ArtifactText): ArtifactText => {
    if (!state.sent) {
        return state.text;
    }

    const next = { ...draft };

    for (const field of differingFields(state.text, state.sent)) {
        put(next, field, state.text[field]);
    }

    return next;
};

const answered = (
    state: EditDraft,
    { draft, base }: SaveRequest,
    answer: Answer<unknown>,
): EditDraft => {
    const shown = state.open;
    const now = current(state, draft);
    const settled = { ...state, busy: null, sent: null, error: null, errorOf: null };

    if (answer.ok) {
        const flagged = readEvergreenWarnings(answer.value);
        const revision = readRevision(answer.value);
        const saved: EditDraft = {
            ...settled,
            text: now,
            conflict: null,
            draftFrom: draft,
            ...(revision === null ? {} : { revision, saved: { text: draft, revision } }),
        };

        return shown
            ? {
                  ...saved,
                  open: flagged.length > 0,
                  warnings: flagged.length > 0 ? flagged : null,
              }
            : { ...saved, notice: { saved: true, warnings: flagged } };
    }

    const changed = isArtifactChangedRefusal(answer.problem);
    let next: EditDraft;

    if (changed) {
        // Save stays shut until the merge, so a stale revision is never sent again.
        const latest = readLatest(answer.problem);

        next = latest ? meet(settled, latest, now, base) : { ...settled, conflict: 'unknown' };
    } else {
        const outcome = evergreenOutcome(answer.problem, answer.detail, draft);

        next = { ...settled, refusals: outcome.refusals, error: outcome.error };
    }

    return shown ? next : { ...next, notice: { saved: false, changed } };
};

export const editDraftReducer = (state: EditDraft, action: EditAction): EditDraft => {
    switch (action.type) {
        case 'open': {
            const base = isUnsaved(state) ? state : startFrom(state, newest(state, action.page));

            return {
                ...base,
                open: true,
                notice: null,
                confirming: false,
                replacedBy: null,
                warnings: null,
            };
        }
        case 'close':
            return {
                ...state,
                open: false,
                ...(state.errorOf === 'delete' ? { error: null, errorOf: null } : {}),
            };
        case 'cancel':
            return {
                ...startFrom(state, newest(state, action.page)),
                confirming: false,
                replacedBy: null,
                open: false,
            };
        case 'edit':
            return {
                ...state,
                text:
                    typeof action.update === 'function' ? action.update(state.text) : action.update,
            };
        case 'saveStarted':
            // The conflict stays on show meanwhile, so the button pressed stays where focus is.
            return {
                ...state,
                busy: 'save',
                sent: state.text,
                error: null,
                errorOf: null,
                refusals: null,
                merged: null,
            };
        case 'saveAnswered':
            return answered(state, action.request, action.answer);
        case 'loadStarted':
            return { ...state, busy: 'load', error: null, errorOf: null };
        case 'loadAnswered':
            return action.answer.ok
                ? meet({ ...state, busy: null }, action.answer.value, state.text, state.draftFrom)
                : { ...state, busy: null, error: action.answer.detail, errorOf: null };
        case 'choose':
            return { ...state, choices: { ...state.choices, [action.field]: action.side } };
        case 'takeLatest':
            return state.conflict && state.conflict !== 'unknown'
                ? startFrom(state, state.conflict.latest)
                : state;
        case 'confirmDelete':
            return { ...state, confirming: true };
        case 'keep':
            return { ...state, confirming: false };
        case 'pickReplacement':
            return { ...state, replacedBy: action.replacedBy };
        case 'deleteStarted':
            return { ...state, busy: 'delete', error: null, errorOf: null };
        case 'deleteFailed':
            return { ...state, busy: null, error: action.detail, errorOf: 'delete' };
    }
};

export const resolvedText = (state: EditDraft): ArtifactText | null => {
    const { conflict } = state;

    if (!conflict || conflict === 'unknown') {
        return null;
    }

    const next = { ...state.text };

    for (const field of conflict.fields) {
        const choice = state.choices[field];

        if (!choice) {
            return null;
        }

        if (choice === 'theirs') {
            put(next, field, conflict.latest.text[field]);
        }
    }

    return next;
};

const put = <F extends keyof ArtifactText>(
    text: ArtifactText,
    field: F,
    value: ArtifactText[F],
) => {
    text[field] = value;
};

/** Null while a request is out, a conflict is on show, or the draft is incomplete or unchanged. */
export const draftSave = (state: EditDraft): SaveRequest | null =>
    state.busy === null &&
    state.conflict === null &&
    isComplete(state.text) &&
    differingFields(state.text, state.draftFrom).length > 0
        ? { draft: state.text, revision: state.revision, base: state.draftFrom }
        : null;

/**
 * Saves over the latest version's revision, so the server refuses it again if a third save overtook
 * it. Null while a request is out, a field has no side picked, or the merge lacks a title or a
 * description.
 */
export const resolutionSave = (state: EditDraft): SaveRequest | null => {
    const resolution = resolvedText(state);

    return state.busy === null &&
        resolution !== null &&
        isComplete(resolution) &&
        state.conflict &&
        state.conflict !== 'unknown'
        ? {
              draft: resolution,
              revision: state.conflict.latest.revision,
              base: state.conflict.latest.text,
          }
        : null;
};
