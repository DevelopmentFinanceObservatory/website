/**
 * The state of the artifact page's Edit dialog, as a pure reducer the dialog
 * runs with `useReducer`. The dialog makes the requests and dispatches their
 * answers; everything the answers change is decided here.
 *
 * An edit someone else's save overtook is merged with it field by field
 * against the text the draft started from (`mergeEdit`). A field both editors
 * changed to different values is a conflict. The editor picks a side for each
 * before the merge is saved from the latest revision, or takes the latest
 * version whole. The fields stay editable while a save is out: an answer
 * keeps what was typed meanwhile, as an unsaved change after a save and in
 * the merge after a refusal. Closing the dialog keeps an unsaved draft for
 * the next opening, and Cancel discards it. A save that answers after the
 * dialog was closed leaves it shut and leaves a notice for the page.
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

/** The latest version and the fields both editors changed to different
 *  values, or `unknown` when the refusal carried no version that reads. */
export type Conflict = { latest: StoredText; fields: EvergreenField[] } | 'unknown';

/** What a save that answered after the dialog was closed did. */
export type Notice =
    { saved: true; warnings: EvergreenWarning[] } | { saved: false; changed: boolean };

export type EditDraft = {
    open: boolean;
    /** The draft as the form holds it. */
    text: ArtifactText;
    /** The stored text the draft started from, which tells an unsaved draft. */
    draftFrom: ArtifactText;
    /** The revision the next save is made from. A save moves the row on, and
     *  the page's own copy follows only once its refresh lands. */
    revision: number;
    /** The latest stored text this dialog knows of, from its own save or a
     *  refusal of one, for a reopening before the page's refresh lands. */
    saved: StoredText | null;
    busy: 'save' | 'load' | 'delete' | null;
    /** The form's text when the save in flight went out. A field that
     *  differs from it when the save answers was typed meanwhile. */
    sent: ArtifactText | null;
    /** Whether Delete asks its question. */
    confirming: boolean;
    replacedBy: string | null;
    error: string | null;
    /** `'delete'` when `error` is a failed delete's, which leaves no draft to keep. */
    errorOf: 'delete' | null;
    refusals: Refusals | null;
    conflict: Conflict | null;
    /** The side the editor picked for each conflicting field. */
    choices: Partial<Record<EvergreenField, Side>>;
    /** After a merge with no conflicting field: the fields it took from the
     *  latest version, and whether the draft matches that version. */
    merged: { taken: (keyof ArtifactText)[]; matches: boolean } | null;
    /** The sentences a saved edit flagged, shown until the dialog is closed. */
    warnings: EvergreenWarning[] | null;
    notice: Notice | null;
};

/** One save: the draft sent, the revision it is made from, and the stored
 *  text it is an edit of, which a refusal merges against. */
export type SaveRequest = { draft: ArtifactText; revision: number; base: ArtifactText };

export type EditAction =
    // `page` is the stored text the page shows, which may be newer or older
    // than the dialog's own `saved`.
    | { type: 'open'; page: StoredText }
    | { type: 'close' }
    | { type: 'cancel'; page: StoredText }
    // A change to the draft, as a value or an updater of the current draft.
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

/** The stored text and revision of `artifact` as the page holds it. */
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

/** The dialog closed, with a draft of `artifact`'s stored text. */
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

/** Whether the dialog holds something an opening keeps: a save in flight, a
 *  message about one, or a draft that differs from where it started. */
export const isUnsaved = (state: EditDraft): boolean =>
    state.busy === 'save' ||
    state.conflict !== null ||
    (state.error !== null && state.errorOf !== 'delete') ||
    state.refusals !== null ||
    differingFields(state.text, state.draftFrom).length > 0;

// The newest stored text known: the dialog's own, or the page's once its
// refresh lands.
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

// Merges `draft`, an edit of `base`, with the latest version, and keeps the
// merge as the draft from that version's revision.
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

// The draft as it stands when a save answers: the draft sent, with each
// field typed while the save was out taken from the form. A resolution sends
// the picked sides, which the form does not show, so the form alone would
// drop the picks and the sent draft alone would drop the typing.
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
    // The dialog's state when the save answered: what was typed while it was
    // out goes into a merge, and a closed dialog leaves a notice.
    const shown = state.open;
    const now = current(state, draft);
    const settled = { ...state, busy: null, sent: null, error: null, errorOf: null };

    if (answer.ok) {
        const flagged = readEvergreenWarnings(answer.value);
        const revision = readRevision(answer.value);
        const saved: EditDraft = {
            ...settled,
            // Text typed while the save was out stays as an unsaved change.
            text: now,
            conflict: null,
            draftFrom: draft,
            ...(revision === null ? {} : { revision, saved: { text: draft, revision } }),
        };

        // Flagged sentences keep the dialog open so they are read.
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
        // Save stays shut until the draft is merged with the latest version,
        // so a stale revision is never sent again.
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
            // An unsaved draft, a save in flight and their messages stay.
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
            // The draft goes, and the next opening starts from the stored text.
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
            // A conflict stays on show while its draft is saved, so the
            // button pressed stays where focus is.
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
            // The draft gives way to the latest version, which the next save
            // starts from.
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

/** The draft with the picked side in each conflicting field, or null while
 *  a field has none picked or there is no conflict to resolve. */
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

/** The save Save Changes makes, or null while a request is out, a conflict is
 *  on show, the draft lacks a title or a description, or the draft does not
 *  differ from the text it started from. */
export const draftSave = (state: EditDraft): SaveRequest | null =>
    state.busy === null &&
    state.conflict === null &&
    isComplete(state.text) &&
    differingFields(state.text, state.draftFrom).length > 0
        ? { draft: state.text, revision: state.revision, base: state.draftFrom }
        : null;

/** The save of a resolved conflict: the merge over the latest version, from
 *  its revision, so the server refuses it again if a third save overtook it.
 *  Null while a request is out, a field has no side picked, or the merge
 *  lacks a title or a description. */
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
