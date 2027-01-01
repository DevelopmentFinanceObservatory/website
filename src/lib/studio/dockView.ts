/**
 * What the Prompt layout's dock shows, from the chat state and the shell's sheet choice, so the
 * rules run under `node --test`.
 *
 * The newest question decides. A card change (a prompt marked `edit`) is a silent turn: when it
 * ends well the dock shows what the question before it showed, and when it fails or is refused,
 * that shows as the folded row.
 */
import { OPENING, WORKING } from './chatLine.ts';
import { type ComposerMode, type ComposerPlan, composerMode } from './composer.ts';
import {
    firstSentence,
    promptsOf,
    type Question,
    type ReplyPart,
    replyPreview,
} from './questions.ts';
import { isPrompt } from './transcript.ts';

import type { ChatMessage } from '@/components/organisms/Studio/hooks/useChat';
import type { ActivityEntry } from '@/lib/studio/activity';
import type { EditTarget } from '@/lib/studio/composer';
import type { ApprovedPlan } from '@/lib/studio/plan';
import type { Sheet } from '@/lib/studio/promptShell';

export type DockRow =
    | { kind: 'status'; stepOf: { step: number; of: number } | null }
    | { kind: 'plan' }
    | { kind: 'set_aside' }
    | { kind: 'folded'; openable: false; text: string }
    | { kind: 'folded'; openable: true; parts: ReplyPart[]; more: boolean };

export type DockSheet = 'none' | 'reply' | 'thread' | 'plan' | 'clarify';

export type DockCap = 'normal' | 'words' | 'plan';

export type DockInput = {
    messages: readonly ChatMessage[];
    activity: readonly ActivityEntry[];
    widgets: readonly { id: string; turn: number }[];
    canvasCards: number;
    thinking: boolean;
    plan: (NonNullable<ComposerPlan> & { version: number }) | null;
    clarify: boolean;
    walled: boolean;
    editTarget: EditTarget | null;
    draft: string;
    /** A choice made on another question does not count. */
    sheet: Sheet;
    sheetTurn: number | null;
    focus: boolean;
    streamed: boolean;
    setAside: number | null;
    planFolded: string | null;
};

export type DockView = {
    mode: ComposerMode;
    question: Question | null;
    running: Question | null;
    row: DockRow | null;
    /** Null while the field is away or a waiting plan takes what the field sends. */
    about: { title: string } | null;
    sheet: DockSheet;
    planOpen: boolean;
    pills: boolean;
    cap: DockCap;
    held: boolean;
    quietSend: boolean;
    questions: Question[];
    /** The older question the reader asked to read. Null opens the sheet at its foot. */
    threadTurn: number | null;
    clarified: Clarified[];
};

export type Clarified = { asked: string; answer: string };

export const clarifiedOf = (messages: readonly ChatMessage[]): Clarified[] =>
    messages
        .slice(messages.findLastIndex(isPrompt) + 1)
        .flatMap((message) =>
            message.role === 'user' && message.answer && message.asked
                ? [{ asked: message.asked, answer: message.text }]
                : [],
        );

export const planKey = (turn: number, version: number): string => `${turn}:${version}`;

const FIRST_STEP = 'Reading your question';

export const runningLabel = (status: string | null): string => {
    const label = status?.replace(/(\.|…)+\s*$/, '').trim() || WORKING;

    return label === OPENING ? FIRST_STEP : label;
};

// The position (from 1) among the approved steps of the step that the newest running line runs,
// else that the newest line names. A line's version is checked where it has one, since step ids
// repeat across plans. Null when no line names a step, or the approved steps have no ids (an older
// save or harness).
const namedStep = (plan: ApprovedPlan | null, lines: ActivityEntry['tools']) => {
    const ids = (plan?.steps ?? []).map((step) => step.id);
    const named = lines.filter(
        (tool) =>
            tool.planStepId &&
            ids.includes(tool.planStepId) &&
            (tool.planVersionId === undefined || tool.planVersionId === plan?.plan_version_id),
    );
    const line =
        named.findLast((tool) => tool.state === 'running' || tool.state === 'pending') ??
        named.at(-1);

    return line?.planStepId ? ids.indexOf(line.planStepId) + 1 : null;
};

/** When no line names its plan step, n counts the steps the turn started after the approval. */
export const planStep = (
    plan: ApprovedPlan | null,
    entry: ActivityEntry | undefined,
): { step: number; of: number } | null => {
    const of = plan?.steps.length ?? 0;

    if (of < 2) {
        return null;
    }

    const after = (entry?.tools ?? []).filter((tool) =>
        entry?.approvedOrder !== undefined && tool.startOrder !== undefined
            ? tool.startOrder > entry.approvedOrder
            : tool.startedAt >= (entry?.approvedAt ?? Infinity),
    );
    const named = namedStep(plan, after);
    const running = after.some((tool) => tool.state === 'running' || tool.state === 'pending');
    const step = named ?? (running ? after.length : after.length + 1);

    return { step: Math.min(Math.max(step, 1), of), of };
};

/** A card that a card change drew belongs to the question before that change. */
const drawnBy = (
    all: readonly Question[],
    widgets: DockInput['widgets'],
    id: string,
): Question | null => {
    const turn = widgets.find((widget) => widget.id === id)?.turn;
    const at = all.findIndex((question) => question.turn === turn);

    return at === -1 ? null : (all.slice(0, at + 1).findLast((question) => !question.edit) ?? null);
};

/**
 * One context row shows at a time, the first that applies in this order: status, plan, set aside,
 * folded.
 *
 * A selected card makes the question that drew it the subject while nothing runs or waits and no
 * card change failed, when that question has a reply to show.
 */
export const dockView = (input: DockInput): DockView => {
    const all = promptsOf(input.messages, input.activity);
    const questions = all.filter((question) => !question.edit);
    const newest = all.at(-1);
    const editLast = newest?.edit ? newest : null;
    const failure = editLast && !input.thinking ? editLast.reply.trim() : '';
    const drawn = input.editTarget ? drawnBy(all, input.widgets, input.editTarget.id) : null;
    const subject =
        drawn?.reply.trim() && !input.thinking && !input.plan && !input.clarify && !failure
            ? drawn
            : (questions.at(-1) ?? null);
    const view = questionView(input, subject, questions, drawn);

    if (input.plan || input.clarify) {
        return view;
    }

    if (editLast && input.thinking && !editLast.refused) {
        return {
            ...view,
            running: editLast,
            row: { kind: 'status', stepOf: null },
            sheet: 'none',
            planOpen: false,
            pills: false,
            cap: 'normal',
            held: false,
        };
    }

    if (failure) {
        const sheet = view.sheet === 'thread' ? 'thread' : 'none';

        return {
            ...view,
            row: { kind: 'folded', openable: false, text: firstSentence(failure) },
            sheet,
            pills: view.pills && sheet === 'none',
            cap: 'normal',
            held: false,
        };
    }

    return view;
};

const questionView = (
    input: DockInput,
    question: Question | null,
    questions: Question[],
    drawn: Question | null,
): DockView => {
    const { plan, clarify, thinking } = input;
    const newest = questions.at(-1) ?? null;
    // A plan keeps the sheet while a question also waits, and the wall takes the question's place.
    const mode = composerMode({ walled: input.walled, plan, clarify });
    const quietSend = !!plan?.live && !input.draft.trim();
    // The conversation sheet belongs to no one question, so its choice counts whatever turn it was
    // made on.
    const choice: Sheet =
        input.sheet === 'thread' || (question && input.sheetTurn === question.turn)
            ? input.sheet
            : 'auto';
    const placed =
        !!question &&
        (question === drawn || input.widgets.some((widget) => widget.turn === question.turn));
    const hasText =
        !!question && (!!question.reply.trim() || (input.streamed && question === newest));
    const running = !!question && thinking && !plan && !clarify;
    const answered = !!question && !thinking && (hasText || placed || !!question.plan);
    const held = answered && hasText && input.canvasCards === 0;

    let sheet: DockSheet = 'none';

    if (mode === 'clarify') {
        sheet = 'clarify';
    } else if (plan) {
        sheet = 'plan';
    } else if (choice === 'thread' && questions.length > 0) {
        sheet = 'thread';
    } else if (hasText) {
        // The reader's choice wins; else a question that placed a card shows its reply folded.
        // While the reply streams, it folds the moment its first card lands.
        const open = held
            ? choice !== 'folded'
            : choice === 'open' || (choice === 'auto' && !placed);

        sheet = open ? 'reply' : 'none';
    }

    const setAside =
        !!question && input.setAside === question.turn && !thinking && !plan && !hasText && !placed;

    let row: DockRow | null = null;

    if (running) {
        const entry = input.activity.findLast((candidate) => candidate.turn === question.turn);

        row = { kind: 'status', stepOf: planStep(question.plan, entry) };
    } else if (plan?.live) {
        row = { kind: 'plan' };
    } else if (setAside) {
        row = { kind: 'set_aside' };
    } else if (answered && hasText && sheet === 'none') {
        row = { kind: 'folded', openable: true, ...replyPreview(question.reply) };
    }

    const suggestions = (question?.followups.length ?? 0) + (question?.chips.length ?? 0);
    const own = !input.editTarget || (!!drawn && drawn === newest);
    const pills =
        !input.focus &&
        !input.walled &&
        answered &&
        !clarify &&
        suggestions > 0 &&
        (row === null || row.kind === 'folded') &&
        own &&
        sheet === 'none';

    return {
        mode,
        question,
        running: null,
        row,
        about:
            input.editTarget && mode === 'input' && !plan?.live
                ? { title: input.editTarget.title }
                : null,
        sheet,
        planOpen:
            sheet === 'plan' &&
            !!question &&
            !!plan &&
            input.planFolded !== planKey(question.turn, plan.version),
        pills,
        cap: sheet === 'plan' ? 'plan' : held && sheet === 'reply' ? 'words' : 'normal',
        held: held && sheet === 'reply',
        quietSend,
        questions,
        threadTurn:
            sheet === 'thread' &&
            input.sheetTurn !== newest?.turn &&
            questions.some((candidate) => candidate.turn === input.sheetTurn)
                ? input.sheetTurn
                : null,
        clarified: sheet === 'clarify' ? clarifiedOf(input.messages) : [],
    };
};

export const dockField = ({
    asked,
    planLive,
    target,
}: {
    asked: boolean;
    planLive: boolean;
    target: 'chart' | 'number' | 'table' | 'note' | null;
}): { placeholder: string; label: string } => {
    const placeholder = planLive
        ? 'Or say what to change...'
        : target
          ? `Ask about this ${target}...`
          : asked
            ? 'Ask a follow up...'
            : 'Ask a question...';

    return { placeholder, label: placeholder.replace(/\.+$/, '') };
};

export const streamBlocks = (text: string): string[] => {
    const blocks: string[] = [];
    let current: string[] = [];
    let fenced = false;

    for (const line of text.split('\n')) {
        if (/^\s*(```|~~~)/.test(line)) {
            fenced = !fenced;
        }

        if (!fenced && !line.trim()) {
            if (current.length > 0) {
                blocks.push(current.join('\n'));
                current = [];
            }

            continue;
        }

        current.push(line);
    }

    if (current.length > 0) {
        blocks.push(current.join('\n'));
    }

    return blocks;
};

export const pendingItem = (
    plan: { live: boolean; interruptId: string } | null,
    clarify: { interruptId: string } | null,
): string | null => {
    if (plan?.live) {
        return `plan:${plan.interruptId}`;
    }

    return clarify ? `clarify:${clarify.interruptId}` : null;
};

/** Safari before 17.4 lacks `checkVisibility`. */
type Shown = Pick<Element, 'getClientRects'> & {
    checkVisibility?: (options?: { visibilityProperty?: boolean }) => boolean;
};

/** Browsers without `checkVisibility` fall back to a layout box and computed `visibility`. */
export const fieldShown = (field: Shown, visibilityOf: (field: Shown) => string): boolean =>
    typeof field.checkVisibility === 'function'
        ? field.checkVisibility({ visibilityProperty: true })
        : field.getClientRects().length > 0 && visibilityOf(field) === 'visible';
