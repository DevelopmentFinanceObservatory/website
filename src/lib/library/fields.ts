/**
 * The pure rules behind the fields a publisher writes about a Library
 * artifact, shared by the Studio's Publish tab and the artifact page's Edit
 * dialog: the blank text, when it can be sent, and what a refusal of it shows.
 */

import {
    type EvergreenError,
    type EvergreenField,
    type EvergreenWarning,
    evergreenFailureText,
    readEvergreenAnswer,
} from './client.ts';
import type { ArtifactText } from './publish.ts';

/** No text and no topic, with `title` to start from. */
export const blankText = (title: string): ArtifactText => ({
    title,
    description: '',
    contentTitle: null,
    content: null,
    topics: [],
});

/** Whether the text can be sent: it has a title and a description. */
export const isComplete = (text: ArtifactText): boolean =>
    text.title.trim() !== '' && text.description.trim() !== '';

/** What the evergreen check refused in the text `submitted`, by field: the
 *  sentences with the line that says how to mend them, and the fields that
 *  were too long. A field shows its part only while it holds what was
 *  submitted. */
export type Refusals = {
    submitted: ArtifactText;
    fix: string | null;
    errors: readonly EvergreenError[];
    // Sentences flagged without a refusal.
    warnings: readonly EvergreenWarning[];
    limits: readonly { field: EvergreenField; detail: string }[];
};

/** What a refused publish or edit shows: the sentences under their fields, or
 *  one line for a failure of the check or any other refusal. `submitted` is
 *  the text the request carried. */
export const evergreenOutcome = (
    problem: unknown,
    fallback: string,
    submitted: ArtifactText,
): { refusals: Refusals | null; error: string | null } => {
    const answer = readEvergreenAnswer(problem);

    if (answer?.code === 'not_evergreen') {
        return {
            refusals: {
                submitted,
                fix: answer.fix,
                errors: answer.errors,
                warnings: answer.warnings,
                limits: [],
            },
            error: null,
        };
    }

    if (answer?.code === 'evergreen_too_long') {
        return {
            refusals: {
                submitted,
                fix: null,
                errors: [],
                warnings: [],
                limits: [{ field: answer.field, detail: answer.detail }],
            },
            error: null,
        };
    }

    return {
        refusals: null,
        error: answer ? evergreenFailureText(answer) : fallback,
    };
};
