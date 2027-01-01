/**
 * Which approved plan a card belongs to. The canvas, the session panel and the card page all read
 * this.
 */

import type { ChatMessage, TurnWidget } from '@/components/organisms/Studio/hooks/useChat';

import { messageTurns, plansByTurn } from './activityView.ts';
import { replacedChain } from './cardReplace.ts';
import type { ActivityEntry } from './activity';
import type { ApprovedPlan } from './plan';

/** `turn` is the page turn whose reply has the plan. `cards` are in canvas order. */
export type PlanLink = { turn: number; title: string; cards: string[] };

export type CardPlan = PlanLink & { stepId: string | null };

export type PlanLinksInput = {
    messages: readonly ChatMessage[];
    widgets: readonly TurnWidget[];
    activity?: readonly ActivityEntry[];
    visible?: (id: string) => boolean;
    /** Cards that took another's slot this session, new id to old id. */
    replaced?: Readonly<Record<string, string>>;
};

export type PlanLinks = {
    planOf: (cardId: string) => CardPlan | null;
    plans: PlanLink[];
};

export const producedTurns = (activity: readonly ActivityEntry[]): Map<string, number> => {
    const turns = new Map<string, number>();

    for (const entry of activity) {
        for (const tool of entry.tools) {
            if (tool.widgetId && !turns.has(tool.widgetId)) turns.set(tool.widgetId, entry.turn);
        }
    }

    return turns;
};

/**
 * The turn that made the first card of the chain of replacements, so a card a later question
 * changed stays with the question that first made it. `madeIn` records that turn; a save without it
 * is read through the replacements made since the page loaded.
 */
export const rootTurnOf = (
    widget: TurnWidget,
    produced: ReadonlyMap<string, number>,
    replaced: Readonly<Record<string, string>>,
): number => {
    if (widget.madeIn !== undefined) return widget.madeIn;

    const chain = replacedChain(widget.id, replaced);
    const root = chain.at(-1);

    return chain.length > 1 && root !== undefined
        ? (produced.get(root) ?? widget.turn)
        : widget.turn;
};

export const approvedPlans = (
    messages: readonly ChatMessage[],
    activity: readonly ActivityEntry[] = [],
): Record<number, ApprovedPlan> => plansByTurn(messages, messageTurns(messages, activity));

// None for a card whose plan id is on no approved plan of the transcript.
const namedPlan = (
    widget: TurnWidget,
    turnsByVersion: ReadonlyMap<string, number>,
): { turn: number; stepId: string } | null => {
    const step = widget.kind === 'text' ? undefined : widget.planStep;
    const turn = step && turnsByVersion.get(step.plan_version_id);

    return step && turn !== undefined ? { turn, stepId: step.plan_step_id } : null;
};

/** A card whose frame named no plan belongs to the plan of its question (`rootTurnOf`). */
export const planLinks = ({
    messages,
    widgets,
    activity = [],
    visible = () => true,
    replaced = {},
}: PlanLinksInput): PlanLinks => {
    const byTurn = approvedPlans(messages, activity);
    const produced = producedTurns(activity);
    const turnsByVersion = new Map(
        Object.entries(byTurn).map(([turn, plan]) => [plan.plan_version_id, Number(turn)]),
    );
    const linked = new Map(
        widgets.map((widget) => {
            const named = namedPlan(widget, turnsByVersion);

            return [
                widget.id,
                named ?? { turn: rootTurnOf(widget, produced, replaced), stepId: null },
            ] as const;
        }),
    );
    const plans: PlanLink[] = Object.entries(byTurn)
        .map(([turn, plan]) => {
            const number = Number(turn);

            return {
                turn: number,
                title: plan.title,
                cards: widgets
                    .filter(
                        (widget) => linked.get(widget.id)?.turn === number && visible(widget.id),
                    )
                    .map((widget) => widget.id),
            };
        })
        .toSorted((a, b) => a.turn - b.turn);
    const byCard = new Map<string, CardPlan>();

    for (const plan of plans) {
        for (const id of plan.cards) {
            byCard.set(id, { ...plan, stepId: linked.get(id)?.stepId ?? null });
        }
    }

    return { planOf: (cardId) => byCard.get(cardId) ?? null, plans };
};
