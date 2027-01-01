/**
 * The Activity tab's view of one turn.
 * A step with a `tool` or a card is work. One without is a status line, shown only in the full log
 * unless it is running or failed for good.
 * The harness sends no link between tries, so a failed step folds into a later step of the same
 * label and tool that did not fail. That misses a retry the agent corrected, so a failure with no
 * match reads as an error the step hit, and as a step not done only in a turn that ended without
 * its answer.
 */

import type { ActivityEntry, ActivityTool } from './activity';
import type { ApprovedPlan } from './plan';
import { isPrompt } from './transcript.ts';

import type { ChatMessage } from '@/components/organisms/Studio/hooks/useChat';

export const SLOW_MS = 10_000;

const DETAIL_MAX = 140;

export type Attempt = {
    key: string;
    startedAt: number;
    durationMs: number | null;
    worked: boolean;
};

export type Retry = {
    cause: string | null;
    attempts: Attempt[];
};

export type StepRow = {
    kind: 'step';
    key: string;
    label: string;
    state: 'complete' | 'errored' | 'failed' | 'skipped' | 'pending' | 'running';
    detail: string | null;
    startedAt: number;
    durationMs: number | null;
    slow: boolean;
    card: { id: string; title: string } | null;
    retry: Retry | null;
};

export type PlanRow = {
    kind: 'plan';
    key: string;
    title: string;
    stepCount: number;
};

export type RailRow = StepRow | PlanRow;

// `retried` is a failed try a later one fixed, with the time of the try after it.
export type LogLine = {
    key: string;
    at: number;
    label: string;
    state:
        'complete' | 'errored' | 'failed' | 'retried' | 'skipped' | 'pending' | 'running' | 'plan';
    quiet: boolean;
    durationMs: number | null;
    detail: string | null;
    retriedAt: number | null;
    card: { id: string; title: string } | null;
};

export type TurnOutcome =
    | { state: 'live' | 'waiting'; startedAt: number; cards: number }
    | {
          state: 'ended';
          startedAt: number;
          durationMs: number | null;
          cards: number;
          failed: boolean;
      };

export type TurnView = {
    turn: number;
    question: string;
    outcome: TurnOutcome;
    rows: RailRow[];
    log: LogLine[];
};

export type TurnViewInput = {
    entry: ActivityEntry;
    cardTitles: Record<string, string>;
    // The plan the user approved for this turn. Without an approval time it heads the rail and
    // stays out of the timed log. A stored plan may lack its steps.
    plan?: { title: string; steps?: readonly unknown[] | null } | null;
    // `isLast` is the newest turn. Any other turn that never closed (an older one, or one restored
    // from a save) reads as ended.
    isLast: boolean;
    thinking: boolean;
    waiting: boolean;
};

const isWork = (tool: ActivityTool) => tool.args != null || tool.widgetId != null;

const isOpen = (tool: ActivityTool) => tool.state === 'pending' || tool.state === 'running';

const ADVICE = /, so [^:;]*?(?=[:;]|\.?$)/g;

/** A failure line without its advice, for a failure a later try fixed: "X, so ask again…" reads
 *  "X.", and "X, so ask narrower: A; Y: B" loses only the clause. A failure that stands keeps its
 *  advice, which says what to do. */
export const causeOf = (sentence: string | undefined): string | null => {
    const text = sentence?.trim();

    if (!text) {
        return null;
    }

    const cut = text.replace(ADVICE, '').trim();

    if (cut === text || !cut) {
        return text;
    }

    return /[.!?]$/.test(cut) ? cut : `${cut}.`;
};

/** A search's detail is "query · Found …", and the part after the last " · " is what it found. Any
 *  other detail is cut to its first sentence and `DETAIL_MAX` characters. */
export const detailOf = (tool: ActivityTool): string | null => {
    let text = tool.summary?.trim();

    if (!text) {
        return null;
    }

    if (tool.args === 'search') {
        const at = text.lastIndexOf(' · ');

        text = at < 0 ? text : text.slice(at + 3).trim();
    }

    const first = text.split(/\n|(?<=\.)\s/)[0]?.trim() ?? '';

    return first.length > DETAIL_MAX ? `${first.slice(0, DETAIL_MAX - 1)}…` : first || null;
};

/** By arrival order, or by the clock for a save without it. */
const startedAfter = (later: ActivityTool, failed: ActivityTool): boolean =>
    later.startOrder != null && failed.settleOrder != null
        ? later.startOrder > failed.settleOrder
        : later.startedAt >= failed.startedAt + (failed.durationMs ?? 0);

const foldRetries = (tools: ActivityTool[]): Map<ActivityTool, ActivityTool> => {
    const retriedBy = new Map<ActivityTool, ActivityTool>();

    tools.forEach((tool, index) => {
        if (tool.state !== 'failed' || !isWork(tool)) {
            return;
        }

        const later = tools.slice(index + 1).find(
            (other) =>
                other.name === tool.name &&
                other.args === tool.args &&
                (other.state === 'complete' || isOpen(other)) &&
                // A retry starts once the failed try is done. A step that ran beside it (parallel
                // searches share a label) is another step.
                startedAfter(other, tool),
        );

        if (later) {
            retriedBy.set(tool, later);
        }
    });

    return retriedBy;
};

const cardOf = (tool: ActivityTool, titles: Record<string, string>) => {
    const title = tool.widgetId ? titles[tool.widgetId] : undefined;

    return tool.widgetId && title ? { id: tool.widgetId, title } : null;
};

const plural = (count: number, one: string, many = `${one}s`) =>
    `${count} ${count === 1 ? one : many}`;

/**
 * The turn of each message. A prompt stamped with the page turn it opened (`turn`) has that turn.
 * An unstamped prompt, from an older save, is numbered back from the last Activity entry's turn.
 * That holds because each prompt is appended with its entry, and a card or canvas share empties
 * both while keeping `turnCount`, from which a fork numbers its new entries. Counting from the
 * start would number a fork's turns too low. A save with no entries, or with more prompts than the
 * last entry's turn, counts from turn 1. A message before any prompt has turn 0.
 */
export const messageTurns = (
    messages: readonly ChatMessage[],
    activity: readonly ActivityEntry[],
): number[] => {
    const prompts = messages.filter(isPrompt).length;
    const dropped = Math.max(0, (activity.at(-1)?.turn ?? prompts) - prompts);
    let seen = 0;
    let turn = 0;

    return messages.map((message) => {
        if (isPrompt(message)) {
            seen += 1;
            turn = (message.role === 'user' ? message.turn : undefined) ?? dropped + seen;
        }

        return turn;
    });
};

export const withTurnStamps = (
    messages: ChatMessage[],
    activity: readonly ActivityEntry[],
): ChatMessage[] => {
    if (
        !messages.some(
            (message) => message.role === 'user' && isPrompt(message) && message.turn === undefined,
        )
    ) {
        return messages;
    }

    const turns = messageTurns(messages, activity);

    return messages.map((message, at) =>
        message.role === 'user' && isPrompt(message) && message.turn === undefined
            ? { ...message, turn: turns[at] }
            : message,
    );
};

export const plansByTurn = (
    messages: readonly ChatMessage[],
    turns: readonly number[],
): Record<number, ApprovedPlan> => {
    const plans: Record<number, ApprovedPlan> = {};

    messages.forEach((message, index) => {
        if (message.role === 'bot' && message.plan && turns[index] > 0) {
            plans[turns[index]] = message.plan;
        }
    });

    return plans;
};

export const turnView = ({
    entry,
    cardTitles,
    plan,
    isLast,
    thinking,
    waiting,
}: TurnViewInput): TurnView => {
    const { tools } = entry;
    const retriedBy = foldRetries(tools);
    const triesOf = new Map<ActivityTool, ActivityTool[]>();

    for (const [failed, later] of retriedBy) {
        triesOf.set(later, [...(triesOf.get(later) ?? []), failed]);
    }

    const failedAs = entry.failed ? 'failed' : 'errored';
    const cards = new Set(tools.flatMap((tool) => (tool.widgetId ? [tool.widgetId] : []))).size;

    const stepRow = (tool: ActivityTool): StepRow => {
        const tries = triesOf.get(tool) ?? [];
        const state = tool.state === 'failed' ? failedAs : tool.state;
        const durationMs = tool.durationMs ?? null;

        return {
            kind: 'step',
            key: tool.id,
            label: tool.name,
            state,
            detail:
                tool.state === 'failed'
                    ? (tool.summary?.trim() ?? null)
                    : state === 'complete'
                      ? detailOf(tool)
                      : null,
            startedAt: tool.startedAt,
            durationMs,
            slow: durationMs != null && durationMs >= SLOW_MS,
            card: state === 'complete' ? cardOf(tool, cardTitles) : null,
            retry:
                tries.length && state === 'complete'
                    ? {
                          cause: causeOf(tries[0]?.summary),
                          attempts: [...tries, tool].map((attempt) => ({
                              key: attempt.id,
                              startedAt: attempt.startedAt,
                              durationMs: attempt.durationMs ?? null,
                              worked: attempt === tool,
                          })),
                      }
                    : null,
        };
    };

    // Work steps not folded into a later try, the running step whatever its kind, and any failure
    // that stands.
    const onRail = (tool: ActivityTool) =>
        tool.state === 'running' ||
        (tool.state === 'failed' && !retriedBy.has(tool)) ||
        (isWork(tool) && !retriedBy.has(tool));

    const railTools = tools.filter(onRail);
    const rows: RailRow[] = railTools.map(stepRow);
    const log: LogLine[] = tools.map((tool) => {
        const retried = retriedBy.get(tool);

        return {
            key: tool.id,
            at: tool.startedAt,
            label: tool.name,
            state: retried ? 'retried' : tool.state === 'failed' ? failedAs : tool.state,
            quiet: !isWork(tool),
            durationMs: tool.durationMs ?? null,
            detail:
                tool.state === 'failed'
                    ? retried
                        ? null
                        : (tool.summary?.trim() ?? null)
                    : isWork(tool) && tool.state === 'complete'
                      ? detailOf(tool)
                      : null,
            retriedAt: retried?.startedAt ?? null,
            card: tool.state === 'complete' ? cardOf(tool, cardTitles) : null,
        };
    });

    if (plan) {
        const planRow: PlanRow = {
            kind: 'plan',
            key: 'plan',
            title: plan.title,
            stepCount: plan.steps?.length ?? 0,
        };
        // The plan goes before the first step that started after the approval, by arrival order
        // where the entry has it, else by the clock.
        const { approvedAt, approvedOrder } = entry;
        const afterApproval = (tool: ActivityTool) =>
            approvedOrder != null && tool.startOrder != null
                ? tool.startOrder > approvedOrder
                : approvedAt != null && tool.startedAt > approvedAt;
        const railAt = approvedAt == null ? 0 : railTools.findIndex(afterApproval);

        rows.splice(railAt < 0 ? rows.length : railAt, 0, planRow);

        if (approvedAt != null) {
            const logAt = tools.findIndex(afterApproval);

            log.splice(logAt < 0 ? log.length : logAt, 0, {
                key: 'plan',
                at: approvedAt,
                label: 'You approved the plan',
                state: 'plan',
                quiet: false,
                durationMs: null,
                detail: null,
                retriedAt: null,
                card: null,
            });
        }
    }

    const open = entry.endedAt == null && isLast && (thinking || waiting);
    const outcome: TurnOutcome = open
        ? { state: thinking ? 'live' : 'waiting', startedAt: entry.startedAt, cards }
        : {
              state: 'ended',
              startedAt: entry.startedAt,
              durationMs: entry.endedAt != null ? entry.endedAt - entry.startedAt : null,
              cards,
              failed: entry.failed === true,
          };

    return { turn: entry.turn, question: entry.prompt, outcome, rows, log };
};

const pad = (n: number) => String(n).padStart(2, '0');

export const clockText = (ms: number): string => {
    const date = new Date(ms);

    return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
};

export const secondsText = (ms: number): string => `${(ms / 1000).toFixed(1)}s`;

export const spanText = (ms: number): string => {
    const total = Math.max(0, Math.round(ms / 1000));

    return total < 60 ? `${total} s` : `${Math.floor(total / 60)} min ${total % 60} s`;
};

export type OutcomePart = { key: string; text: string; alert?: true };

export const outcomeParts = (outcome: TurnOutcome, now: number): OutcomePart[] => {
    const parts: (OutcomePart | null)[] =
        outcome.state === 'ended'
            ? [
                  { key: 'start', text: clockText(outcome.startedAt).slice(0, 5) },
                  outcome.durationMs != null
                      ? { key: 'length', text: spanText(outcome.durationMs) }
                      : null,
              ]
            : [{ key: 'length', text: spanText(now - outcome.startedAt) }];

    parts.push(
        outcome.cards ? { key: 'cards', text: plural(outcome.cards, 'card') } : null,
        outcome.state === 'ended' && outcome.failed
            ? { key: 'failed', text: 'No answer', alert: true }
            : null,
    );

    return parts.filter((part) => part !== null);
};

export const triesText = (retry: Retry): string => {
    const failed = retry.attempts.length - 1;
    const head = `${plural(failed, 'try', 'tries')} failed first`;

    return retry.cause ? `${head}: ${retry.cause.replace(/\.$/, '')}.` : `${head}.`;
};
