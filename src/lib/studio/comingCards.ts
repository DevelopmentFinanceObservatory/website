/**
 * The cards on their way: a placeholder for each card a drawing call has announced and not yet
 * drawn, and one for each answering step of a plan that is waiting or running and has drawn no
 * card. They come from the stream's frames alone, so a save or a state read has none.
 * An announced one ends when a card names it, when its drawing line closes as `complete`, or when
 * the stream ends. One whose line `failed` stays, since the harness mostly draws again, until a
 * line announces cards or a card is created.
 * An expected one is a guess from a running line's `expected_cards`. In the conversation's first
 * turn it starts at that line, and the tools the turn opens on decide whether it stays. In a later
 * turn it starts at the first `search` or `fetch`, since a turn that runs neither mostly talks
 * about or edits the cards already shown. It ends when a line announces cards, any card is created,
 * or the stream ends, and the turn then takes no others.
 * A pause ends the turn's guess as well. The stream that continues a paused turn opens the turn
 * anew, so the cards that stream expects are outlined.
 */

import { asRecord } from '../asRecord.ts';
import type { Widget } from '../chat/widgets.ts';
import type { ActivityStepFrame, PlanApprovedStep, PlanStep, StudioFrame } from './wire.ts';

export type ComingType = 'line_chart' | 'bar_chart' | 'stat_card' | 'table';

const TYPES: readonly ComingType[] = ['line_chart', 'bar_chart', 'stat_card', 'table'];

const isComingType = (value: unknown): value is ComingType => TYPES.some((type) => type === value);

/** `type` is null on a planned card and a guess on an `expected` one, whose title is empty.
 *  `stepId` is the drawing line's `step_id` or the plan step's id. `sought` is set once the turn
 *  opened on a search or a fetch, and `retrying` once the drawing line failed. `guess` is the kind
 *  a planned card's turn was first expected to draw, which only its sketch shows. */
export type ComingCard = {
    id: string;
    type: ComingType | null;
    title: string;
    turn: number;
    stepId: string;
    expected?: true;
    sought?: true;
    retrying?: true;
    guess?: ComingType;
};

/**
 * What the stream has told the page. `running` is the approved plan the turn carries out, `drawing`
 * once a drawing line of that turn announced cards. `planTurn` is the page turn of the last plan
 * offered. `opening` is the turn that is opening, with the ids of the tool lines it has run.
 * `guess` is `spent` once its stream ended.
 * `soughtTurn` opened on a search or a fetch. `settledTurn` takes no expected card, since it opened
 * on other tools, has announced or created a card, or was stopped. `stoppedTurn` was stopped by the
 * reader, and a pause does not open it again.
 */
export type ComingState = {
    announced: readonly ComingCard[];
    running: {
        turn: number;
        planVersionId: string;
        steps: readonly PlanApprovedStep[];
        drawing: boolean;
    } | null;
    planTurn: number;
    opening: { turn: number; stepIds: readonly string[] };
    guess: {
        turn: number;
        types: readonly ComingType[];
        stepId: string;
        spent?: true;
    } | null;
    soughtTurn: number;
    settledTurn: number;
    stoppedTurn: number;
};

export const NO_COMING: ComingState = {
    announced: [],
    running: null,
    planTurn: 0,
    opening: { turn: 0, stepIds: [] },
    guess: null,
    soughtTurn: 0,
    settledTurn: 0,
    stoppedTurn: 0,
};

export const NONE_COMING: readonly ComingCard[] = [];

export const comingEntriesOf = (
    value: unknown,
): { id: string; type: ComingType; title: string }[] =>
    (Array.isArray(value) ? value : []).flatMap((entry: unknown) => {
        const record = asRecord(entry);
        const id = record?.['placeholder_id'];
        const type = record?.['type'];
        const title = record?.['title'];

        return typeof id === 'string' &&
            id !== '' &&
            typeof title === 'string' &&
            isComingType(type)
            ? [{ id, type, title }]
            : [];
    });

const EXPECTED_MAX = 3;

const expectedTypes = (value: unknown): ComingType[] =>
    (Array.isArray(value) ? value : [])
        .map((entry: unknown) => asRecord(entry)?.['type'])
        .filter(isComingType)
        .slice(0, EXPECTED_MAX);

export const placeholderOf = (from: unknown): string | null => {
    const id = asRecord(from)?.['placeholder_id'];

    return typeof id === 'string' && id !== '' ? id : null;
};

const stepKey = (version: string, step: string) => `${version}/${step}`;

const without = (state: ComingState, keep: (card: ComingCard) => boolean): ComingState => {
    const announced = state.announced.filter(keep);

    return announced.length === state.announced.length ? state : { ...state, announced };
};

const settled = (state: ComingState, turn: number): ComingState =>
    state.settledTurn === turn ? state : { ...state, settledTurn: turn };

const expectedCards = (
    { turn, types, stepId }: NonNullable<ComingState['guess']>,
    sought: boolean,
): ComingCard[] =>
    types.map((type, index) => ({
        id: `expected.${index}`,
        type,
        title: '',
        turn,
        stepId,
        expected: true,
        ...(sought && { sought: true }),
    }));

const FIRST_TURN = 1;

const DATA_TOOLS: readonly string[] = ['search', 'fetch'];

// Only the close of a line that has run counts, since the harness sends the datasets a question
// brings as lines that only close.
const toolCalled = (
    state: ComingState,
    { tool, status, step_id: stepId }: ActivityStepFrame,
    turn: number,
): ComingState => {
    if (!tool || state.soughtTurn === turn || state.settledTurn === turn) return state;

    const stepIds = state.opening.turn === turn ? state.opening.stepIds : [];
    const ran = stepIds.includes(stepId);

    if (status !== 'running') {
        return ran && turn === FIRST_TURN
            ? settled(
                  without(state, (card) => !card.expected),
                  turn,
              )
            : state;
    }

    if (!DATA_TOOLS.includes(tool)) {
        return ran ? state : { ...state, opening: { turn, stepIds: [...stepIds, stepId] } };
    }

    const { announced, guess, running } = state;
    const starts =
        guess?.turn === turn && !guess.spent && announced.length === 0 && running === null;

    return {
        ...state,
        soughtTurn: turn,
        announced: starts
            ? expectedCards(guess, true)
            : announced.map((card) => (card.expected ? { ...card, sought: true } : card)),
    };
};

export const comingAfter = (state: ComingState, frame: StudioFrame, turn: number): ComingState => {
    switch (frame.event) {
        case 'activity.step': {
            if (
                frame.status === 'failed' &&
                state.announced.some((card) => !card.expected && card.stepId === frame.step_id)
            ) {
                return {
                    ...state,
                    announced: state.announced.map((card) =>
                        !card.expected && card.stepId === frame.step_id
                            ? { ...card, retrying: true }
                            : card,
                    ),
                };
            }

            if (frame.status === 'complete' || frame.status === 'failed') {
                return toolCalled(
                    without(state, (card) => !!card.expected || card.stepId !== frame.step_id),
                    frame,
                    turn,
                );
            }

            if (frame.status !== 'running') return state;

            const entries = comingEntriesOf(frame.coming);

            if (entries.length === 0) {
                const types = expectedTypes(frame.expected_cards);

                if (
                    types.length === 0 ||
                    (state.guess?.turn === turn && !state.guess.spent) ||
                    state.settledTurn === turn ||
                    state.announced.length > 0 ||
                    state.running
                ) {
                    return toolCalled(state, frame, turn);
                }

                const guess = { turn, types, stepId: frame.step_id };
                const sought = state.soughtTurn === turn;

                return {
                    ...state,
                    guess,
                    announced: sought || turn === FIRST_TURN ? expectedCards(guess, sought) : [],
                };
            }

            const standing = state.announced.filter((card) => !card.expected && !card.retrying);
            const held = new Set(standing.map((card) => card.id));
            const fresh = entries
                .filter((entry) => !held.has(entry.id))
                .map((entry) => ({ ...entry, turn, stepId: frame.step_id }));
            // The first drawing line of a running plan's turn retires its planned placeholders. The
            // harness names no plan on a drawing line, so the announced cards stand for the plan's
            // from then on.
            const drawing =
                state.running && state.running.turn === turn && !state.running.drawing
                    ? { ...state.running, drawing: true }
                    : state.running;

            return fresh.length === 0 && drawing === state.running
                ? state
                : {
                      ...state,
                      announced: [...standing, ...fresh],
                      running: drawing,
                      settledTurn: turn,
                  };
        }
        case 'component.created': {
            const id = placeholderOf(frame.created_from);

            return settled(
                without(state, (card) => !card.expected && !card.retrying && card.id !== id),
                turn,
            );
        }
        case 'plan.approved':
            return {
                ...state,
                running: {
                    turn,
                    planVersionId: frame.plan_version_id,
                    steps: frame.steps,
                    drawing: false,
                },
            };
        case 'plan.proposed': {
            const ended = comingPaused(state, turn);

            return ended.planTurn === turn ? ended : { ...ended, planTurn: turn };
        }
        case 'elicitation.request':
            return comingPaused(state, turn);
        case 'done':
        case 'error':
            return comingEnded(state);
        default:
            return state;
    }
};

export const comingEnded = (state: ComingState): ComingState => {
    const { announced, running, guess } = state;
    const live = guess !== null && !guess.spent;

    return announced.length === 0 && running === null && !live
        ? state
        : {
              ...state,
              announced: [],
              running: null,
              guess: guess && { ...guess, spent: true },
          };
};

// The stream that continues a paused turn opens as a turn does, and the turn still counts as
// looking for data. A turn the reader stopped stays stopped.
const comingPaused = (state: ComingState, turn: number): ComingState => {
    const ended = comingEnded(state);

    if (ended.stoppedTurn === turn) return ended;

    return ended.settledTurn !== turn && ended.opening.turn !== turn
        ? ended
        : {
              ...ended,
              opening: NO_COMING.opening,
              settledTurn: ended.settledTurn === turn ? 0 : ended.settledTurn,
          };
};

/** The stream of a stopped turn can still send frames, and none of them outlines an expected card. */
export const comingStopped = (state: ComingState, turn: number): ComingState => ({
    ...settled(comingEnded(state), turn),
    stoppedTurn: turn,
});

// The steps flagged `gives_answer`, else the last step.
const answering = <TStep extends { gives_answer?: boolean | null }>(
    steps: readonly TStep[],
): TStep[] => {
    const flagged = steps.filter((step) => step.gives_answer);

    return flagged.length > 0 ? flagged : steps.slice(-1);
};

export const plannedCards = ({
    state,
    waiting,
    cards,
}: {
    state: ComingState;
    waiting: { steps: readonly PlanStep[]; answerStepId: string | null } | null;
    cards: readonly Widget[];
}): ComingCard[] => {
    const { running, guess } = state;

    if (running?.drawing) return [];

    const guessed = (turn: number) => guess?.turn === turn && { guess: guess.types[0] };

    if (running) {
        const drawn = new Set(
            cards.flatMap((card) =>
                card.kind !== 'text' && card.planStep
                    ? [stepKey(card.planStep.plan_version_id, card.planStep.plan_step_id)]
                    : [],
            ),
        );

        return answering(running.steps).flatMap((step) => {
            const key = step.id ? stepKey(running.planVersionId, step.id) : null;

            return key && !drawn.has(key)
                ? [
                      {
                          id: `planned:${key}`,
                          type: null,
                          title: step.label,
                          turn: running.turn,
                          stepId: step.id ?? '',
                          ...guessed(running.turn),
                      },
                  ]
                : [];
        });
    }

    if (!waiting) return [];

    const steps = waiting.answerStepId
        ? waiting.steps.filter((step) => step.id === waiting.answerStepId)
        : answering(waiting.steps);

    return steps.map((step) => ({
        id: `planned:${step.id}`,
        type: null,
        title: step.label,
        turn: state.planTurn,
        stepId: step.id,
        ...guessed(state.planTurn),
    }));
};

export const comingCards = (
    announced: readonly ComingCard[],
    planned: readonly ComingCard[],
): readonly ComingCard[] =>
    announced.length + planned.length === 0 ? NONE_COMING : [...announced, ...planned];

/** `placeholderId` is for the landing only, so a save leaves it out. The same array when no card
 *  has one. */
export const savedCards = <TCard extends { id: string; placeholderId?: string }>(
    cards: TCard[],
): TCard[] =>
    cards.some((card) => card.placeholderId !== undefined)
        ? cards.map((card) =>
              card.placeholderId === undefined ? card : { ...card, placeholderId: undefined },
          )
        : cards;
