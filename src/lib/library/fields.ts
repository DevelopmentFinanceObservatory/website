import {
    type EvergreenError,
    type EvergreenField,
    type EvergreenWarning,
    evergreenFailureText,
    readEvergreenAnswer,
} from './client.ts';
import type { ArtifactText } from './publish.ts';

export const blankText = (title: string): ArtifactText => ({
    title,
    description: '',
    contentTitle: null,
    content: null,
    topics: [],
});

export const isComplete = (text: ArtifactText): boolean =>
    text.title.trim() !== '' && text.description.trim() !== '';

/** A field shows its part only while it has what was submitted. */
export type Refusals = {
    submitted: ArtifactText;
    fix: string | null;
    errors: readonly EvergreenError[];
    warnings: readonly EvergreenWarning[];
    limits: readonly { field: EvergreenField; detail: string }[];
};

/** The sentences under their fields, or one line for any other failure or refusal. */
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
