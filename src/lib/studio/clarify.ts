import type {
    ElicitationAnswer,
    ElicitationOption,
    ElicitationQuestion,
    ElicitationRequest,
    InterruptResponse,
    LegacyElicitationRequest,
    StepProgress,
    UnitOffer,
} from './wire';
import { servesUnit, unitText } from './unitChoice.ts';

export type ClarifyOption = {
    id: string;
    label: string;
    description: string | null;
    recommended: boolean;
};

/** `showText` is also true for a question with no options that cannot be skipped, so the card
 *  always has a way past it. A unit question is answered with the unit chips alone. */
export type ClarifyQuestion = {
    id: string;
    question: string;
    options: ClarifyOption[];
    allowFreeText: boolean;
    skippable: boolean;
    multi: boolean;
    showText: boolean;
    rationale: string | null;
    unit?: UnitOffer;
};

/** A pending elicitation, normalised from either wire frame. `skippable` dismisses the whole pause.
 *  `legacy` marks a single-question frame from a harness that predates `questions`, which is
 *  answered with `payload` rather than `answers`. */
export type Clarify = {
    interruptId: string;
    questions: ClarifyQuestion[];
    skippable: boolean;
    progress: StepProgress | null;
    legacy: boolean;
};

/** The ticked option ids, or, when the box has text, one text answer that folds the ticked labels
 *  and the text into a list ("A; B; and C"), since the wire has no answer of both kinds. */
export const multiAnswer = (
    question: ClarifyQuestion,
    text: string,
    ticked: string[],
): ElicitationAnswer => {
    const typed = text.trim();

    if (!typed) {
        return { kind: 'options', option_ids: ticked };
    }

    const items = [
        ...ticked.map((id) => question.options.find((option) => option.id === id)?.label ?? id),
        typed,
    ];

    return {
        kind: 'text',
        text:
            items.length === 1
                ? typed
                : `${items.slice(0, -1).join('; ')}; and ${items[items.length - 1]}`,
    };
};

export type ClarifyAnswers = Record<string, ElicitationAnswer>;

export type ClarifyReply = Pick<InterruptResponse, 'decision' | 'payload' | 'answers'>;

const LEGACY_QUESTION_ID = 'q1';

const clarifyOption = (option: ElicitationOption): ClarifyOption => ({
    id: option.id,
    label: option.label,
    description: option.description ?? null,
    recommended: option.recommended ?? false,
});

const clarifyQuestion = (
    question: ElicitationQuestion,
    pauseSkippable: boolean,
    legacy = false,
): ClarifyQuestion => {
    const options = (question.options ?? []).map(clarifyOption);
    const allowFreeText = question.allow_free_text ?? false;
    const skippable = question.skippable ?? false;
    const passable = skippable || pauseSkippable;
    const unit = question.input === 'unit' ? question.unit : null;
    const multi = !legacy && question.input === 'multi_select' && options.length > 0;

    return {
        id: question.id,
        question: question.question,
        options,
        allowFreeText,
        skippable,
        multi,
        showText:
            !unit &&
            (allowFreeText ||
                multi ||
                question.input === 'text' ||
                (options.length === 0 && !passable)),
        rationale: question.rationale ?? null,
        ...(unit ? { unit } : {}),
    };
};

export const clarifyFromFrame = (frame: ElicitationRequest | LegacyElicitationRequest): Clarify => {
    if ('questions' in frame) {
        const skippable = frame.skippable ?? false;

        return {
            interruptId: frame.interrupt_id,
            questions: frame.questions.map((question) => clarifyQuestion(question, skippable)),
            skippable,
            progress: frame.progress ?? null,
            legacy: false,
        };
    }

    const question: ElicitationQuestion = {
        id: LEGACY_QUESTION_ID,
        question: frame.question,
        input: frame.input,
        options: frame.options,
        allow_free_text: frame.allow_free_text,
        rationale: frame.rationale,
    };

    return {
        interruptId: frame.interrupt_id,
        questions: [clarifyQuestion(question, frame.skippable, true)],
        skippable: frame.skippable,
        progress: frame.progress ?? null,
        legacy: true,
    };
};

const checkedAnswer = (
    question: ClarifyQuestion,
    answer: ElicitationAnswer | undefined,
    clarify: Clarify,
): ElicitationAnswer => {
    switch (answer?.kind) {
        case undefined:
            throw new Error(`no answer for question ${question.id}`);
        case 'option':
            if (!question.options.some((option) => option.id === answer.option_id)) {
                throw new Error(`question ${question.id} offers no option ${answer.option_id}`);
            }

            return answer;
        case 'options':
            if (
                answer.option_ids.length === 0 ||
                new Set(answer.option_ids).size !== answer.option_ids.length
            ) {
                throw new Error(`question ${question.id} needs distinct options`);
            }

            for (const id of answer.option_ids) {
                if (!question.options.some((option) => option.id === id)) {
                    throw new Error(`question ${question.id} offers no option ${id}`);
                }
            }

            return answer;
        case 'unit':
            if (!question.unit || !servesUnit(question.unit, answer)) {
                throw new Error(`question ${question.id} does not offer that unit`);
            }

            return answer;
        case 'text': {
            const text = answer.text.trim();

            if (question.unit) {
                throw new Error(`unit question ${question.id} takes no text`);
            }

            if (!text) {
                throw new Error(`empty text answer for question ${question.id}`);
            }

            return { kind: 'text', text };
        }
        case 'skipped':
            // A legacy frame has no per-question skip: its one question is skipped by dismissing
            // the whole pause.
            if (!question.skippable && !(clarify.legacy && clarify.skippable)) {
                throw new Error(`question ${question.id} cannot be skipped`);
            }

            return answer;
    }
};

/** Answers every question of `clarify` at once. Throws on a missing or unknown question id, empty
 *  text, an option the question does not offer, or a skip it does not allow, since the harness
 *  refuses each. */
export const clarifyReply = (clarify: Clarify, answers: ClarifyAnswers): ClarifyReply => {
    const expected = new Set(clarify.questions.map((question) => question.id));
    const unknown = Object.keys(answers).filter((id) => !expected.has(id));

    if (unknown.length > 0) {
        throw new Error(`answers name unknown questions: ${unknown.join(', ')}`);
    }

    const checked: ClarifyAnswers = Object.fromEntries(
        clarify.questions.map((question) => [
            question.id,
            checkedAnswer(question, answers[question.id], clarify),
        ]),
    );

    if (!clarify.legacy) {
        return { decision: 'answer', answers: checked };
    }

    const answer = checked[LEGACY_QUESTION_ID];

    switch (answer?.kind) {
        case 'option':
            return { decision: 'answer', payload: answer.option_id };
        case 'text':
            return { decision: 'answer', payload: answer.text };
        default:
            return { decision: 'skip' };
    }
};

export const clarifyNote = (clarify: Clarify, answers: ClarifyAnswers): string => {
    const [only] = clarify.questions;
    const onlyAnswer = only && clarify.questions.length === 1 ? answers[only.id] : undefined;

    if (onlyAnswer?.kind === 'text') {
        return onlyAnswer.text.trim();
    }

    if (onlyAnswer?.kind === 'unit' && only?.unit) {
        return unitText(only.unit, onlyAnswer);
    }

    const chosen = clarify.questions.flatMap((question) => {
        const answer = answers[question.id];

        switch (answer?.kind) {
            case 'option':
                return [
                    question.options.find((option) => option.id === answer.option_id)?.label ??
                        answer.option_id,
                ];
            case 'options':
                return answer.option_ids.map(
                    (id) => question.options.find((option) => option.id === id)?.label ?? id,
                );
            case 'unit':
                return [question.unit ? unitText(question.unit, answer) : answer.currency];
            case 'text':
                return [answer.text.trim()];
            default:
                return [];
        }
    });

    return chosen.length > 0 ? `You chose: ${chosen.join(', ')}` : 'Left to DFO';
};

export const clarifyAnswer = (clarify: Clarify, answers: ClarifyAnswers): string | undefined =>
    Object.values(answers).some((answer) => answer.kind !== 'skipped')
        ? clarifyNote(clarify, answers)
        : undefined;
