/** The plan card's state, its `switch`, and the approved plan the answer keeps. */

import { isCountChoice } from './chips.ts';
import type { Clarify } from './clarify';
import type { StreamRefusal } from './studioClient';
import { servesUnit, unitChanged, unitText } from './unitChoice.ts';
import type {
    InterruptResponse,
    PlanAction,
    PlanApproved,
    PlanDecision,
    PlanDecisionOption,
    PlanMoved,
    PlanProposed,
    PlanStep,
    PlanSwitchFailed,
    ToolError,
    UnitChoice,
    UnitOffer,
} from './wire';

export type PlanSwitch = { choiceId: string; optionId: string };

export type PlanNotice = {
    lead: string | null;
    text: string;
    // False where the refusal would repeat (an option Search cannot serve, signed out, rate
    // limited) and on a card that is not live.
    retryable: boolean;
    // When "Try again" shows (ms epoch): the harness's delay, counted from the refusal's arrival.
    // Null to offer it at once.
    retryAt: number | null;
    // An outcome the user chose (a switch they stopped), said without error styling.
    quiet: boolean;
    choiceId: string | null;
    optionId: string | null;
};

export const planNotice = ({
    text,
    lead = null,
    retryable = false,
    retryAt = null,
    quiet = false,
    choiceId = null,
    optionId = null,
}: Partial<PlanNotice> & { text: string }): PlanNotice => ({
    lead,
    text,
    retryable,
    retryAt,
    quiet,
    choiceId,
    optionId,
});

/** The label the choice had on the first plan of the turn, and why it moved when the harness
 *  said. */
export type PlanChange = { choiceId: string; from: string; reason: string | null };

export type PlanBaseline = Record<string, { optionId: string | null; label: string }>;

export type PlanState = {
    title: string;
    summary: string | null;
    steps: PlanStep[];
    answerStepId: string | null;
    decisions: PlanDecision[];
    caveats: string[];
    movedElsewhere: PlanMoved[];
    version: number;
    actions: PlanAction[];
    interruptId: string;
    live: boolean;
    // The approval key a switch echoes, null from an older harness.
    revision: string | null;
    // `changed` is the scope choices that have another option on this plan.
    baseline: PlanBaseline;
    changed: PlanChange[];
    switched: string | null;
    stepsUpdated: boolean;
    switching: PlanSwitch | null;
    notice: PlanNotice | null;
};

export type ApprovedPlan = Omit<PlanApproved, 'event' | 'seq'>;

export type SwitchReply = Required<
    Pick<InterruptResponse, 'decision' | 'choice_id' | 'option_id' | 'plan_revision'>
> &
    Pick<InterruptResponse, 'unit'>;

export const PLAN_REVISION_STALE = 'plan_revision_stale';

export const STALE_NOTICE =
    'This plan changed after this page received it, so it can no longer be answered here. Reload the conversation to see the current plan.';

/** The step the harness flags, else the last that `answers`, else the last. -1 without steps. */
const answerIndex = <TStep extends { gives_answer?: boolean | null }>(
    steps: readonly TStep[],
    answers: (step: TStep) => boolean = () => false,
): number => {
    const flagged = steps.findIndex((step) => step.gives_answer);
    const named = steps.findLastIndex(answers);

    return flagged >= 0 ? flagged : named >= 0 ? named : steps.length - 1;
};

const answerStep = (frame: PlanProposed): string | null => {
    const answering = new Set((frame.asks ?? []).flatMap((ask) => ask.answered_by ?? []));

    return frame.steps[answerIndex(frame.steps, (step) => answering.has(step.id))]?.id ?? null;
};

export const activeLabel = (decision: PlanDecision): string =>
    decision.options?.find((option) => isActiveOption(decision, option))?.label ?? decision.chosen;

export const unitOptionId = (unit: UnitChoice): string =>
    unit.prices === 'constant'
        ? `${unit.currency}-constant-${unit.base_year}`
        : `${unit.currency}-current`;

export const unitFromOptionId = (offer: UnitOffer, optionId: string): UnitChoice | null => {
    const [currency = '', prices, year, ...rest] = optionId.split('-');
    const unit: UnitChoice | null =
        prices === 'current' && year === undefined
            ? { currency, prices }
            : prices === 'constant' && year !== undefined && /^\d+$/.test(year)
              ? { currency, prices, base_year: Number(year) }
              : null;

    return unit && rest.length === 0 && unitOptionId(unit) === optionId && servesUnit(offer, unit)
        ? unit
        : null;
};

export const optionLabel = (
    decisions: PlanDecision[],
    choiceId: string,
    optionId: string,
): string | null => {
    const decision = decisions.find((candidate) => candidate.choice_id === choiceId);
    const label = decision?.options?.find((option) => option.option_id === optionId)?.label;
    const unit = decision?.unit && unitFromOptionId(decision.unit, optionId);

    return label ?? (decision?.unit && unit ? unitText(decision.unit, unit) : null);
};

/** Switching a planner decision replans with the user's pick kept, which takes tens of seconds;
 *  switching a scope choice re-runs Search. */
export const PLANNER_CHOICE_PREFIX = 'decision/';

export const isPlannerChoice = (choiceId: string): boolean =>
    choiceId.startsWith(PLANNER_CHOICE_PREFIX);

/** A unit row's id is a planner decision's, but its switch re-reads the parts it covers. */
export const UNIT_CHOICE_PREFIX = `${PLANNER_CHOICE_PREFIX}user_unit_`;

/** A unit row does not replan, so it files under the scope choices. */
export const replansChoice = (choiceId: string): boolean =>
    isPlannerChoice(choiceId) && !choiceId.startsWith(UNIT_CHOICE_PREFIX);

export const switchLine = (choiceId: string, label: string | null): string => {
    const [verb, link] = replansChoice(choiceId)
        ? ['Replanning', 'with']
        : isCountChoice(choiceId)
          ? ['Counting', 'as']
          : ['Switching', 'to'];

    return label ? `${verb} ${link} ${label}` : verb;
};

export const switchPendingText = (replans: boolean): string =>
    replans ? 'Replanning' : 'Updating plan';

/** The `switch_failed.code` of a switch the user stopped through `/cancel`. */
export const SWITCH_CANCELLED = 'switch_cancelled';

export const UNREACHABLE_NOTICE = 'Studio could not be reached.';

const ASK_AGAIN = 'Ask again to change the plan.';

const couldNotSwitch = (label: string): string => `Could not switch to ${label}.`;

const switchable = (decisions: PlanDecision[]): Map<string, PlanDecision> =>
    new Map(
        decisions.flatMap((decision) =>
            decision.choice_id && switchOptions(decision) ? [[decision.choice_id, decision]] : [],
        ),
    );

const activeOptionId = (decision: PlanDecision): string | null =>
    decision.options?.find((option) => isActiveOption(decision, option))?.option_id ?? null;

const baselineWith = (
    choices: Map<string, PlanDecision>,
    previous: PlanBaseline = {},
): PlanBaseline => {
    const added = [...choices].flatMap(([choiceId, decision]) =>
        choiceId in previous
            ? []
            : [[choiceId, { optionId: activeOptionId(decision), label: activeLabel(decision) }]],
    );

    return { ...previous, ...Object.fromEntries(added) };
};

/** A choice switched back to its first option is unchanged. */
const changesSince = (
    baseline: PlanBaseline,
    choices: Map<string, PlanDecision>,
    moved: PlanMoved[],
): PlanChange[] =>
    [...choices].flatMap(([choiceId, decision]) => {
        const first = baseline[choiceId];
        const optionId = activeOptionId(decision);
        const same =
            first?.optionId && optionId
                ? first.optionId === optionId
                : first?.label === activeLabel(decision);

        if (!first || same) {
            return [];
        }

        const said = moved.find((entry) => entry.choice_id === choiceId);

        return [{ choiceId, from: first.label, reason: said?.reason || null }];
    });

const stepsDiffer = (before: readonly PlanStep[], after: readonly PlanStep[]): boolean =>
    before.length !== after.length || before.some((step, i) => step.label !== after[i]?.label);

const switchedChoice = (previous: PlanState, choices: Map<string, PlanDecision>): string | null => {
    const pick = previous.switching;

    if (!pick) {
        return null;
    }

    return choices.has(pick.choiceId) ? pick.choiceId : (choices.keys().next().value ?? null);
};

/**
 * `own(picked)` gives the card's words where the harness sent no `detail`. `askAgain` is for a card
 * that is no longer live.
 */
const switchNotice = (
    decisions: PlanDecision[],
    pick: PlanSwitch | null,
    {
        detail,
        own,
        askAgain = false,
        ...rest
    }: Pick<Partial<PlanNotice>, 'retryable' | 'retryAt' | 'quiet'> & {
        detail: string | null;
        own: (picked: string) => string;
        askAgain?: boolean;
    },
): PlanNotice => {
    const picked = (pick && optionLabel(decisions, pick.choiceId, pick.optionId)) ?? 'that option';
    const text = detail || own(picked);

    return planNotice({
        ...rest,
        lead: detail && !rest.quiet ? couldNotSwitch(picked) : null,
        text: askAgain ? `${text} ${ASK_AGAIN}` : text,
        choiceId: pick?.choiceId ?? null,
        optionId: pick?.optionId ?? null,
    });
};

const studioCouldNotSwitch = (picked: string): string => `Studio could not switch to ${picked}.`;

const switchFailedNotice = (decisions: PlanDecision[], failed: PlanSwitchFailed): PlanNotice =>
    switchNotice(
        decisions,
        { choiceId: failed.choice_id, optionId: failed.option_id },
        {
            detail: failed.reason,
            own: studioCouldNotSwitch,
            // An older harness leaves it out.
            retryable: failed.retryable ?? true,
            quiet: failed.code === SWITCH_CANCELLED,
        },
    );

const headline = (frame: PlanProposed): string => {
    const ask = frame.asks?.[0]?.ask.trim();

    if (frame.title.trim() || !ask) {
        return frame.title;
    }

    return ask.charAt(0).toUpperCase() + ask.slice(1);
};

/** `previous` is the plan the turn offered before this one, whose baseline carries over. */
export const planFromFrame = (frame: PlanProposed, previous?: PlanState): PlanState => {
    const decisions = frame.decisions ?? [];
    const failed = frame.switch_failed;
    const rows = switchable(decisions);
    const baseline = baselineWith(rows, previous?.baseline);
    const moved = frame.moved ?? [];
    const switched = previous && !failed ? switchedChoice(previous, rows) : null;

    return {
        title: headline(frame),
        summary: frame.summary || null,
        steps: frame.steps,
        answerStepId: answerStep(frame),
        decisions,
        caveats: frame.caveats ?? [],
        movedElsewhere: moved.filter((entry) => !rows.has(entry.choice_id)),
        version: frame.version,
        actions: frame.actions,
        interruptId: frame.interrupt_id,
        live: true,
        revision: frame.revision ?? null,
        baseline,
        changed: changesSince(baseline, rows, moved),
        switched,
        stepsUpdated: !!previous && switched !== null && stepsDiffer(previous.steps, frame.steps),
        switching: null,
        notice: failed ? switchFailedNotice(decisions, failed) : null,
    };
};

export const canSwitch = (plan: PlanState): plan is PlanState & { revision: string } =>
    plan.live && plan.actions.includes('switch') && plan.revision !== null;

export const switchOptions = (decision: PlanDecision): PlanDecisionOption[] | null =>
    decision.choice_id && decision.options && decision.options.length > 0 ? decision.options : null;

export const isActiveOption = (decision: PlanDecision, option: PlanDecisionOption): boolean =>
    decision.active_option_id
        ? option.option_id === decision.active_option_id
        : option.label === decision.chosen;

export const isSelectable = (decision: PlanDecision, option: PlanDecisionOption): boolean =>
    option.status !== 'unavailable' && !isActiveOption(decision, option);

export const yearsText = (years: readonly (readonly [number, number])[]): string =>
    years.map(([first, last]) => (first === last ? `${first}` : `${first}–${last}`)).join(', ');

/** On a unit row `optionId` names any unit the offer serves (`unitOptionId`). */
export const switchReply = (
    plan: PlanState,
    choiceId: string,
    optionId: string,
): SwitchReply | null => {
    if (!canSwitch(plan) || plan.switching) {
        return null;
    }

    const decision = plan.decisions.find((candidate) => candidate.choice_id === choiceId);
    const reply: SwitchReply = {
        decision: 'switch',
        choice_id: choiceId,
        option_id: optionId,
        plan_revision: plan.revision,
    };

    if (decision?.unit && switchOptions(decision)) {
        const unit = unitFromOptionId(decision.unit, optionId);
        const listed = decision.options?.find((candidate) => candidate.option_id === optionId);

        return unit &&
            unitChanged(decision.unit.start, unit) &&
            (!listed || isSelectable(decision, listed))
            ? { ...reply, unit }
            : null;
    }

    const option = decision?.options?.find((candidate) => candidate.option_id === optionId);

    return decision && option && isSelectable(decision, option) ? reply : null;
};

/** An earlier refusal's notice and the mark of the switch before it go, so every card that comes of
 *  this switch failing has neither. */
export const startSwitch = (plan: PlanState, pick: PlanSwitch): PlanState => ({
    ...plan,
    switching: pick,
    switched: null,
    stepsUpdated: false,
    notice: null,
});

const isStale = (refusal: StreamRefusal): boolean =>
    refusal.status === 409 && refusal.error?.constraint_id === PLAN_REVISION_STALE;

export const SWITCH_OPTION_UNAVAILABLE = 'switch_option_unavailable';

/** The harness's current plan, which replaces `previous` and keeps its baseline. Null for any other
 *  refusal, or a stale one without a current plan. */
export const stalePlan = (refusal: StreamRefusal, previous?: PlanState): PlanState | null => {
    const current = isStale(refusal) ? refusal.error?.current_plan : null;

    return current
        ? {
              ...planFromFrame(current, previous && { ...previous, switching: null }),
              notice: planNotice({ text: refusal.detail ?? STALE_NOTICE }),
          }
        : null;
};

const unappliedNotice = (
    plan: PlanState,
    pick: PlanSwitch,
    detail: string | null,
    { retryable, retryAt }: Pick<PlanNotice, 'retryable' | 'retryAt'>,
): PlanNotice =>
    switchNotice(plan.decisions, pick, {
        detail,
        own: (picked) => `${studioCouldNotSwitch(picked)}${stillCounts(plan, pick)}`,
        retryable,
        retryAt,
    });

const stillCounts = (plan: PlanState, pick: PlanSwitch): string => {
    const decision = plan.decisions.find((candidate) => candidate.choice_id === pick.choiceId);

    if (!decision) {
        return '';
    }

    const verb = replansChoice(pick.choiceId) ? 'keeps' : 'still counts';

    return ` The plan ${verb} ${activeLabel(decision)}.`;
};

/** A rate limit (429) must also name the delay, since an immediate retry would meet it again. */
const retryableRefusal = ({ status, error }: StreamRefusal): boolean =>
    error?.retry === 'retry_after_delay' && (status !== 429 || !!error.retry_after_seconds);

const BUSY_TEXT = 'Studio is busy.';

const proxyUnreached = ({ proxy }: StreamRefusal): boolean =>
    proxy?.code === 'transient_unavailable' && proxy.upstreamStatus === null;

/**
 * The harness refused the switch before touching the pause: another request has the conversation,
 * the plan does not offer the option, or the caller is rate limited (by the harness, or by the site
 * proxy, which does not forward the switch). After any other refusal the pause may be gone or in
 * use.
 */
const leavesPause = ({ status, error }: StreamRefusal): boolean =>
    status === 429 ||
    (status === 409 && error?.error === 'transient_unavailable') ||
    (status === 422 && error?.constraint_id === SWITCH_OPTION_UNAVAILABLE);

/**
 * The card after the harness refused its switch. The card always stays.
 *
 * - A stale refusal brings the current plan, on which switching works again. Without one the card
 *   ends read-only and says to reload.
 * - A refusal that leaves the pause alone (`leavesPause`) says so on the choice's row, with "Try
 *   again" only where a second try could apply, once `retry_after_seconds` has run from `now`.
 * - The site proxy's rate limit offers "Try again" after its Retry-After, or not at all when it
 *   names no wait.
 * - A switch the proxy could not forward did not reach the harness (`unreachableSwitch`).
 * - Any other refusal ends the card read-only (`endedPlan`).
 *
 * The harness's detail shows only when a ToolError has it, since a proxy's text is written for
 * developers.
 */
export const refusedSwitch = (
    plan: PlanState,
    refusal: StreamRefusal,
    now: number = Date.now(),
): PlanState => {
    const pick = plan.switching;
    const settled = { ...plan, switching: null };

    if (isStale(refusal)) {
        return (
            stalePlan(refusal, plan) ?? {
                ...settled,
                live: false,
                notice: planNotice({ text: STALE_NOTICE }),
            }
        );
    }

    if (proxyUnreached(refusal)) {
        return unreachableSwitch(plan);
    }

    const detail = refusal.error ? refusal.detail : null;

    if (!leavesPause(refusal)) {
        return endedPlan(plan, { detail });
    }

    if (!pick) {
        return settled;
    }

    if (refusal.proxy?.code === 'rate_limited') {
        const wait = refusal.proxy.retryAfterSeconds;

        return {
            ...settled,
            notice: unappliedNotice(plan, pick, BUSY_TEXT, {
                retryable: !!wait,
                retryAt: wait ? now + wait * 1000 : null,
            }),
        };
    }

    const retryable = retryableRefusal(refusal);
    const seconds = refusal.error?.retry_after_seconds;

    return {
        ...settled,
        notice: unappliedNotice(plan, pick, detail, {
            retryable,
            retryAt: retryable && seconds ? now + seconds * 1000 : null,
        }),
    };
};

/** The request never reached the harness, so the pause waits and the card stays live. */
export const unreachableSwitch = (plan: PlanState): PlanState => {
    const pick = plan.switching;
    const settled = { ...plan, switching: null };

    return pick
        ? {
              ...settled,
              notice: unappliedNotice(plan, pick, UNREACHABLE_NOTICE, {
                  retryable: true,
                  retryAt: null,
              }),
          }
        : settled;
};

/** Nothing reached the harness, so the pause waits and the card stays live. */
export const stoppedQueuedSwitch = (plan: PlanState): PlanState => {
    const pick = plan.switching;
    const settled = { ...plan, switching: null };

    return pick
        ? {
              ...settled,
              notice: switchNotice(plan.decisions, pick, {
                  detail: null,
                  own: (picked) =>
                      `Stopped before switching to ${picked}.${stillCounts(plan, pick)}`,
                  retryable: true,
                  retryAt: null,
                  quiet: true,
              }),
          }
        : settled;
};

/** The revision lets the harness tell an approval from an out-of-date card. */
export const approveReply = (
    plan: PlanState | undefined,
): Pick<InterruptResponse, 'decision' | 'plan_revision'> =>
    plan?.revision
        ? { decision: 'approve', plan_revision: plan.revision }
        : { decision: 'approve' };

export type SwitchEnding = { detail?: string | null; stopped?: boolean };

/**
 * After a stream that offered no plan again, or a refusal that may have used up the pause, the turn
 * has ended, so the card stays read-only.
 */
export const endedPlan = (plan: PlanState, { detail, stopped }: SwitchEnding = {}): PlanState => ({
    ...plan,
    live: false,
    switching: null,
    notice: switchNotice(plan.decisions, plan.switching, {
        detail: stopped ? null : (detail ?? null),
        own: stopped ? (picked) => `Stopped before switching to ${picked}.` : studioCouldNotSwitch,
        askAgain: true,
        quiet: !!stopped,
    }),
});

export type SwitchStreamEnd = {
    error: ToolError | null;
    stopped: boolean;
    refused: PlanState | null;
};

/**
 * The read-only card of a switch that ended without a fresh plan, and how its Activity entry
 * closes. A stop is skipped when the harness closed the stream, cancelled the turn or refused the
 * switch: the cancel can reach the harness before the switch, which then finds no pause (a 404 or
 * 409). Every other end failed, a harness error after a stop included.
 */
export const endedSwitch = (
    waiting: PlanState,
    { error, stopped, refused }: SwitchStreamEnd,
): { plan: PlanState; activity: 'skipped' | 'failed' } => {
    if (stopped && (!error || error.error === 'cancelled')) {
        return { plan: endedPlan(waiting, { stopped }), activity: 'skipped' };
    }

    if (refused) {
        return { plan: refused, activity: 'failed' };
    }

    return { plan: endedPlan(waiting, { detail: error?.detail }), activity: 'failed' };
};

/**
 * A state whose card is not the waiting one is returned as is. The caller ends the turn on screen.
 */
export const switchEnded = <TState extends { plan: PlanState | null }>(
    state: TState,
    waiting: PlanState,
    ended: PlanState,
): TState => (state.plan === waiting ? { ...state, plan: ended } : state);

/** `switch` is the waiting plan of a switch whose replan asked the question. */
export type Pause = {
    interruptId: string;
    clarify?: Clarify;
    plan?: PlanState;
    switch?: PlanState;
};

export type HeldPause = { turn: number; pause: Pause; turnPlan: PlanState | null };

export const questionPause = (
    clarify: Clarify,
    pending: Pause | null,
): Pause & { clarify: Clarify } => {
    const waiting = pending?.plan?.switching ? pending.plan : null;

    return { interruptId: clarify.interruptId, clarify, ...(waiting && { switch: waiting }) };
};

/** The question takes the place of any plan card, including a switch's waiting card. */
export const withQuestion = <TState extends { plan: PlanState | null; clarify: Clarify | null }>(
    state: TState,
    clarify: Clarify,
): TState => ({ ...state, clarify, plan: null });

/**
 * The waiting plan of a switch whose replan asked the question. It is a new object, so the end of
 * the stream that asked, which knew the old one, leaves it alone.
 */
export const answeredPause = (pause: Pause | null): Pause | null =>
    pause?.switch ? { interruptId: pause.interruptId, plan: { ...pause.switch } } : null;

export const approvedFromFrame = (frame: PlanApproved): ApprovedPlan => ({
    plan_version_id: frame.plan_version_id,
    version: frame.version,
    revision: frame.revision ?? null,
    title: frame.title,
    summary: frame.summary ?? null,
    steps: frame.steps ?? [],
    choices: frame.choices ?? [],
    caveats: frame.caveats ?? [],
});

/** The approved plan goes on the reply the approve resumed: the message at `at`, by default the
 *  last. */
export const withApprovedPlan = <TMessage extends { role: string }>(
    messages: TMessage[],
    plan: ApprovedPlan,
    at: number = messages.length - 1,
): TMessage[] => {
    const reply = messages[at];

    return reply?.role === 'bot'
        ? messages.map((message, other) => (other === at ? { ...reply, plan } : message))
        : messages;
};

export type PlanStepView = {
    key: string;
    label: string;
    description: string | null;
    givesAnswer: boolean;
};

export type PlanChoiceView = {
    key: string;
    name: string;
    value: string;
    changedFrom: string | null;
    changedReason: string | null;
    reason: string | null;
    decision: PlanDecision | null;
    planner: boolean;
};

export type PlanMoveView = { key: string; from: string; to: string; reason: string | null };

export type PlanOtherView = { key: string; question: string; chosen: string; reason: string };

export type PlanView = {
    title: string;
    version: number;
    summary: string | null;
    steps: PlanStepView[];
    choices: PlanChoiceView[];
    moved: PlanMoveView[];
    others: PlanOtherView[];
    caveats: string[];
};

export const planView = (plan: PlanState): PlanView => {
    const choices: PlanChoiceView[] = [];
    const others: PlanOtherView[] = [];

    for (const decision of plan.decisions) {
        const choiceId = switchOptions(decision) && decision.choice_id;

        if (choiceId) {
            const change = plan.changed.find((entry) => entry.choiceId === choiceId);

            choices.push({
                key: choiceId,
                name: decision.question,
                value: activeLabel(decision),
                changedFrom: change?.from ?? null,
                changedReason: change?.reason ?? null,
                reason: decision.reason || null,
                decision,
                planner: replansChoice(choiceId),
            });
        } else {
            others.push({
                key: decision.id,
                question: decision.question,
                chosen: decision.chosen,
                reason: decision.reason,
            });
        }
    }

    return {
        title: plan.title,
        version: plan.version,
        summary: plan.summary,
        steps: plan.steps.map((step) => ({
            key: step.id,
            label: step.label,
            description: step.description || null,
            givesAnswer: step.id === plan.answerStepId,
        })),
        choices,
        moved: plan.movedElsewhere.map((entry) => ({
            key: entry.choice_id,
            from: entry.from_label,
            to: entry.to_label,
            reason: entry.reason || null,
        })),
        others,
        caveats: plan.caveats,
    };
};

export const approvedView = (plan: ApprovedPlan): PlanView => {
    // A stored message may lack either list.
    const steps = plan.steps ?? [];
    const answer = answerIndex(steps);

    return {
        title: plan.title,
        version: plan.version,
        summary: plan.summary || null,
        steps: steps.map((step, index) => ({
            key: String(index),
            label: step.label,
            description: null,
            givesAnswer: index === answer,
        })),
        choices: (plan.choices ?? []).map((choice, index) => ({
            key: String(index),
            name: choice.question,
            value: choice.chosen,
            changedFrom: choice.changed_from || null,
            changedReason: null,
            reason: null,
            decision: null,
            // A row saved before the harness sent choice ids counts as scope, since the production
            // harness then listed only scope choices.
            planner: choice.choice_id !== undefined && replansChoice(choice.choice_id),
        })),
        moved: [],
        others: [],
        caveats: plan.caveats ?? [],
    };
};

export const SCOPE_HEAD = 'Counted as';

export const PLANNER_HEAD = 'Choices the plan made';

export type LedgerSection = {
    key: 'scope' | 'planner';
    head: string;
    choices: PlanChoiceView[];
    moved: PlanMoveView[];
};

/** A group is present only with something to show. */
export const ledgerSections = (view: PlanView): LedgerSection[] => {
    const scope = view.choices.filter((choice) => !choice.planner);
    const planner = view.choices.filter((choice) => choice.planner);
    const sections: LedgerSection[] = [];

    if (scope.length > 0 || view.moved.length > 0) {
        sections.push({ key: 'scope', head: SCOPE_HEAD, choices: scope, moved: view.moved });
    }

    if (planner.length > 0) {
        sections.push({ key: 'planner', head: PLANNER_HEAD, choices: planner, moved: [] });
    }

    return sections;
};

export const STEPS_UPDATED = 'Steps updated to match.';

/** For the card's one live region. A switch that changed nothing still says the plan updated. */
export const switchOutcome = (view: PlanView, plan: PlanState): string[] => {
    if (plan.switched === null) {
        return [];
    }

    const lines = [
        ...view.choices.flatMap((choice) =>
            choice.changedFrom
                ? [
                      `${choice.name} is now ${choice.value}, changed from ${choice.changedFrom}.${
                          choice.changedReason ? ` ${choice.changedReason}` : ''
                      }`,
                  ]
                : [],
        ),
        ...view.moved.map(
            (move) =>
                `Changed from ${move.from} to ${move.to}.${move.reason ? ` ${move.reason}` : ''}`,
        ),
        ...(plan.stepsUpdated ? [STEPS_UPDATED] : []),
    ];

    return lines.length > 0 ? lines : ['Plan updated.'];
};

export const answerStepOf = (view: PlanView): PlanStepView | undefined =>
    view.steps.find((step) => step.givesAnswer);

export const stepCount = (count: number): string => `${count} ${count === 1 ? 'step' : 'steps'}`;
