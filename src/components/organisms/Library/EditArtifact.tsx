'use client';

import { useRouter } from 'next/navigation';
import { useReducer, useRef } from 'react';

import ArtifactFields from './ArtifactFields';
import styles from './EditArtifact.module.scss';
import EvergreenWarnings from './EvergreenWarnings';
import ReplacementPicker from './ReplacementPicker';

import Button from '@/components/atoms/Button/Button';
import Modal from '@/components/molecules/Modal/Modal';
import { artifactPath, type LibraryArtifact, type ReplacementChoice } from '@/lib/library/artifact';
import {
    deleteArtifact,
    editArtifact,
    isArtifactChangedRefusal,
    loadStored,
    withdrawnWithoutReplacement,
} from '@/lib/library/client';
import {
    draftSave,
    editDraftReducer,
    initialDraft,
    resolutionSave,
    type SaveRequest,
    storedOf,
} from '@/lib/library/editDraft';
import type { ArtifactText } from '@/lib/library/publish';

/**
 * The artifact page's Edit button and its dialog, which admins alone are
 * given: the artifact's text and topics, Save Changes, and Delete from
 * Library. Delete swaps itself for a question with "Keep it" in its place and
 * "Delete" below, so a double-click lands on "Keep it", and offers a pick of
 * the artifact on show (`replacements`) the withdrawn address then links
 * to. The artifact's share,
 * type and status stay as published, and the Studio publishes a different one.
 *
 * An edit someone else's save overtook is merged with it field by field
 * against the text the draft started from: a field one editor changed keeps
 * that change. A field both changed to different values shows both, and the
 * editor picks one for each before the merge is saved from the latest
 * revision, or takes the latest version whole. A merge with no such field
 * goes into the draft, and the dialog says which of their changes it took.
 * Closing the dialog keeps an unsaved draft for the next opening, and Cancel
 * discards it. A save that answers after the dialog was closed leaves the
 * dialog shut and says how it went under the Edit button. The draft's state
 * and its transitions are `editDraftReducer`'s.
 */

const FIELD_LABEL: Record<keyof ArtifactText, string> = {
    title: 'Title',
    description: 'Description',
    topics: 'Topics',
    contentTitle: 'Content title',
    content: 'Content',
};

const NAMES = new Intl.ListFormat('en-GB', { style: 'long', type: 'conjunction' });

// A field's value as the conflict shows it.
const display = (value: string | null): string => (value?.trim() ? value : '(empty)');

const EditArtifact = ({
    artifact,
    replacements,
}: {
    artifact: LibraryArtifact;
    replacements: readonly ReplacementChoice[];
}) => {
    const router = useRouter();
    const deleteRef = useRef<HTMLElement>(null);
    const formRef = useRef<HTMLFormElement>(null);
    const [state, dispatch] = useReducer(editDraftReducer, artifact, initialDraft);
    const { busy, conflict, choices, confirming, replacedBy, text } = state;

    const show = (next: boolean) =>
        dispatch(next ? { type: 'open', page: storedOf(artifact) } : { type: 'close' });

    const setText = (update: ArtifactText | ((current: ArtifactText) => ArtifactText)) =>
        dispatch({ type: 'edit', update });

    const submit = async (request: SaveRequest, text?: ArtifactText) => {
        dispatch({ type: 'saveStarted', text });

        const answer = await editArtifact(artifact.id, request.draft, request.revision);

        dispatch({ type: 'saveAnswered', request, answer });

        // The page behind shows the saved text, or the version that
        // overtook the draft.
        if (answer.ok || isArtifactChangedRefusal(answer.problem)) {
            router.refresh();
        }
    };

    // The latest version, for a conflict whose answer carried none.
    const loadLatest = async () => {
        dispatch({ type: 'loadStarted' });
        dispatch({ type: 'loadAnswered', answer: await loadStored(artifact.id) });
    };

    const save = (event: React.FormEvent) => {
        event.preventDefault();

        const request = draftSave(state);

        if (request) {
            void submit(request);
        }
    };

    const resolution = resolutionSave(state);

    const takeLatest = () => {
        dispatch({ type: 'takeLatest' });
        queueMicrotask(() => formRef.current?.querySelector('input')?.focus());
    };

    const remove = async () => {
        dispatch({ type: 'deleteStarted' });

        const answer = await deleteArtifact(artifact.id, replacedBy);
        const unreplaced = answer.ok ? null : withdrawnWithoutReplacement(answer.problem);

        if (answer.ok) {
            router.push('/library');
            router.refresh();
        } else if (unreplaced) {
            // Withdrawn, and its page is where another replacement is named.
            router.push(`${artifactPath(unreplaced)}?replacement=withdrawn`);
            router.refresh();
        } else {
            dispatch({ type: 'deleteFailed', detail: answer.detail });
        }
    };

    return (
        <>
            <div className={styles.edit}>
                <Button variant="bordered" full icon="edit" onClick={() => show(true)}>
                    Edit
                </Button>
                {/* In the page from the start, so a save that answers after the
                    dialog was closed is announced. */}
                <div className={styles.notice} role="status">
                    {state.notice?.saved && (
                        <>
                            <p>The changes were saved.</p>
                            {state.notice.warnings.length > 0 && (
                                <EvergreenWarnings warnings={state.notice.warnings} />
                            )}
                        </>
                    )}
                    {state.notice && !state.notice.saved && (
                        <p className={styles.error}>
                            {state.notice.changed
                                ? 'The changes were not saved: someone else changed this artifact. Open Edit to compare your draft with their version.'
                                : 'The changes were not saved. Open Edit to see why.'}
                        </p>
                    )}
                </div>
            </div>
            <Modal open={state.open} onOpenChange={show} title="Edit" fit initialFocus="form input">
                {/* Mounted in both views, so the saved message is announced as
                    it appears. */}
                <div role="status">
                    {state.warnings && (
                        <>
                            <p>The changes were saved.</p>
                            <EvergreenWarnings warnings={state.warnings} />
                        </>
                    )}
                </div>
                {state.warnings ? (
                    <div className={styles.form}>
                        {/* The form that held focus is replaced, so focus moves here. */}
                        <Button variant="dark" full autoFocus onClick={() => show(false)}>
                            Done
                        </Button>
                    </div>
                ) : (
                    <form ref={formRef} className={styles.form} onSubmit={save}>
                        <ArtifactFields
                            value={text}
                            onChange={setText}
                            refusals={state.refusals}
                            mode={artifact.mode}
                        />
                        {conflict === 'unknown' && (
                            <div className={styles.conflict} role="alert">
                                <p>
                                    Someone else saved this artifact while you were editing it. Load
                                    their version to compare it with your draft.
                                </p>
                                <Button
                                    variant="bordered"
                                    full
                                    onClick={() => void loadLatest()}
                                    disabled={busy !== null}
                                >
                                    {busy === 'load' ? 'Loading…' : 'Load Their Version'}
                                </Button>
                            </div>
                        )}
                        {conflict && conflict !== 'unknown' && (
                            <div className={styles.conflict} role="alert">
                                <p>
                                    Someone else saved this artifact while you were editing it.
                                    Their other changes are in your draft. You both changed{' '}
                                    {NAMES.format(
                                        conflict.fields.map((field) => FIELD_LABEL[field]),
                                    )}
                                    , so pick the version of each to keep.
                                </p>
                                {conflict.fields.map((field) => (
                                    <fieldset key={field} className={styles.choice}>
                                        <legend>{FIELD_LABEL[field]}</legend>
                                        {(['mine', 'theirs'] as const).map((side) => (
                                            <label key={side}>
                                                <input
                                                    type="radio"
                                                    name={`conflict-${field}`}
                                                    checked={choices[field] === side}
                                                    onChange={() =>
                                                        dispatch({ type: 'choose', field, side })
                                                    }
                                                    disabled={busy !== null}
                                                />
                                                <span>
                                                    {side === 'mine' ? 'Yours' : 'Theirs'}
                                                    <span className={styles.value}>
                                                        {display(
                                                            side === 'mine'
                                                                ? text[field]
                                                                : conflict.latest.text[field],
                                                        )}
                                                    </span>
                                                </span>
                                            </label>
                                        ))}
                                    </fieldset>
                                ))}
                                <Button
                                    variant="bordered"
                                    full
                                    onClick={() =>
                                        resolution && void submit(resolution, resolution.draft)
                                    }
                                    disabled={resolution === null}
                                >
                                    {busy === 'save' ? 'Saving…' : 'Save With These Choices'}
                                </Button>
                                <Button
                                    variant="bordered"
                                    full
                                    onClick={takeLatest}
                                    disabled={busy !== null}
                                >
                                    Use Their Version
                                </Button>
                            </div>
                        )}
                        {state.merged && (
                            <p className={styles.conflict} role="status">
                                Someone else saved this artifact while you were editing it.{' '}
                                {state.merged.taken.length > 0 &&
                                    `Their changes to ${NAMES.format(state.merged.taken.map((field) => FIELD_LABEL[field]))} are now in your draft. `}
                                {state.merged.matches
                                    ? 'Your draft matches their version, so there is nothing more to save.'
                                    : 'Save Changes to save your changes with theirs.'}
                            </p>
                        )}
                        {state.error && (
                            <p className={styles.error} role="alert">
                                {state.error}
                            </p>
                        )}
                        <div className={styles.actions}>
                            <Button
                                variant="dark"
                                full
                                icon="arrow"
                                type="submit"
                                disabled={conflict !== null || draftSave(state) === null}
                            >
                                {busy === 'save' ? 'Saving…' : 'Save Changes'}
                            </Button>
                            <Button
                                variant="bordered"
                                full
                                onClick={() =>
                                    dispatch({ type: 'cancel', page: storedOf(artifact) })
                                }
                                disabled={busy !== null}
                            >
                                Cancel
                            </Button>
                            {confirming ? (
                                <>
                                    {/* In the place of "Delete from Library", so a
                                    second click of a double-click keeps it. */}
                                    <Button
                                        variant="bordered"
                                        full
                                        autoFocus
                                        onClick={() => {
                                            dispatch({ type: 'keep' });
                                            // The question's buttons leave the page, so
                                            // focus goes back to the one that asked it.
                                            queueMicrotask(() => deleteRef.current?.focus());
                                        }}
                                        disabled={busy !== null}
                                    >
                                        Keep it
                                    </Button>
                                    <div className={styles.replacement}>
                                        <ReplacementPicker
                                            choices={replacements}
                                            value={replacedBy}
                                            onChange={(next) =>
                                                dispatch({
                                                    type: 'pickReplacement',
                                                    replacedBy: next,
                                                })
                                            }
                                            disabled={busy !== null}
                                        />
                                    </div>
                                    <Button
                                        variant="bordered"
                                        full
                                        icon="remove"
                                        className={styles.delete}
                                        onClick={remove}
                                        disabled={busy !== null}
                                    >
                                        {busy === 'delete' ? 'Deleting…' : 'Delete'}
                                    </Button>
                                </>
                            ) : (
                                <Button
                                    ref={deleteRef}
                                    variant="bordered"
                                    full
                                    icon="remove"
                                    className={styles.delete}
                                    onClick={() => dispatch({ type: 'confirmDelete' })}
                                    disabled={busy !== null}
                                >
                                    Delete from Library
                                </Button>
                            )}
                            {/* In the page from the start, so its line is announced. */}
                            <p className={styles.warning} role="status">
                                {confirming &&
                                    `The Library will erase its title and text, its URL will show that it was withdrawn${replacedBy ? ' and link to the replacement picked above' : ''}, and its chart will be taken down or queued for removal. This cannot be undone.`}
                            </p>
                        </div>
                    </form>
                )}
            </Modal>
        </>
    );
};

export default EditArtifact;
