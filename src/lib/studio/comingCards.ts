/**
 * The cards on their way: a placeholder for each card a drawing call has
 * announced and not yet drawn, and one for each answering step of a plan
 * that is waiting or running and has drawn no card yet.
 *
 * What the canvas reads:
 *
 * - `chat.coming: readonly ComingCard[]`, the placeholders the conversation
 *   shows, in order: the announced ones in the order their lines
 *   announced them, then the planned ones in plan order. A planned one has
 *   `type` null and shows no kind. The same array object while nothing
 *   changes, and one shared empty array when there are none.
 * - `placeholderId` on a card that landed in a placeholder (useChat's
 *   TurnWidget, from `created_from.placeholder_id`, placeholderOf), so the
 *   canvas puts the card where the placeholder stood, in the update that
 *   drops the placeholder.
 *
 * A placeholder is live state. It comes from the stream's frames alone; a
 * save does not hold it and a read of the harness's state does not restore
 * it. An announced one starts at its drawing line's
 * running frame (`coming`) and ends when a card names it
 * (`created_from.placeholder_id`), when that line closes as `complete`, or
 * when the stream ends (`done`, a pause, `error`) or drops (comingEnded). One
 * whose line `failed` stays, since the harness mostly draws again
 * (`retrying`), until a line announces cards, which take its place, or a card
 * is created.
 *
 * An expected one (`expected`) stands for a card a question is likely to
 * draw, before any line announces one. A running line's `expected_cards`
 * names one to three of them, which outlive that line and end together. In the
 * conversation's first turn they start at that line. The tools the turn opens
 * on then decide it: the running lines with a `tool` that come before the
 * first of them closes. A `search` or `fetch` among them lets the view go to
 * them from that line on (`sought`). When one closes and none was, they end.
 * In a later turn they start at its first `search` or `fetch`, since a turn
 * that runs neither mostly talks about or edits the cards already shown. They also end
 * when a line announces cards, which take their places in order, when any
 * card is created, or when the stream ends or drops. Once they have ended, or
 * the reader has stopped the turn, the turn takes no others. The canvas
 * leaves one out where it would move a card (useSlots).
 *
 * A stream's end, a pause included, also ends the turn's guess. No later line
 * outlines it, and a planned card's sketch keeps its kind. The stream that
 * continues a paused turn opens the turn anew, so the cards that stream
 * expects are outlined.
 */

import { asRecord } from '../asRecord.ts';
import type { Widget } from '../chat/widgets.ts';
import type { ActivityStepFrame, PlanApprovedStep, PlanStep, StudioFrame } from './wire.ts';

/** The kinds of card a drawing call announces. */
export type ComingType = 'line_chart' | 'bar_chart' | 'stat_card' | 'table';

const TYPES: readonly ComingType[] = ['line_chart', 'bar_chart', 'stat_card', 'table'];

const isComingType = (value: unknown): value is ComingType => TYPES.some((type) => type === value);

/** One placeholder: its id, the kind that lands (null on a planned one),
 *  its title, the page turn it belongs to, and the step it stands for (the
 *  drawing line's `step_id`, or the plan step's id on a planned one). On an
 *  `expected` one the type is a guess, the title is empty, and `sought` is
 *  set once its turn opened on a search or a fetch. `retrying` is set on an
 *  announced one whose drawing line failed. A planned one carries the kind its
 *  turn was first expected to draw (`guess`), which only its sketch shows. */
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

/** What the stream has told the page: the announced placeholders, the
 *  approved plan the running turn carries out (`drawing` once a drawing
 *  line of that turn announced cards), the page turn of the last plan
 *  offered (`planTurn`), whose placeholders a waiting plan shows, the page
 *  turn that is opening with the ids of the tool lines it has run
 *  (`opening`), the kinds a turn was expected to draw with the line that
 *  said so (`guess`, `spent` once its stream ended), the one that opened on a
 *  search or a fetch (`soughtTurn`), the one that takes no expected card
 *  (`settledTurn`), since it opened on other tools, has announced or created a
 *  card, or was stopped, and the one the reader stopped (`stoppedTurn`), which
 *  a pause does not open again. */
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

/** The one empty list of placeholders. */
export const NONE_COMING: readonly ComingCard[] = [];

/** A running line's `coming`, narrowed: each entry with a string
 *  `placeholder_id` and `title` and a known `type`; any other is dropped. */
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

// The most cards a running line can expect.
const EXPECTED_MAX = 3;

/** The kinds a running line's `expected_cards` names, in order. An entry of
 *  a kind the page does not know is dropped. */
const expectedTypes = (value: unknown): ComingType[] =>
    (Array.isArray(value) ? value : [])
        .map((entry: unknown) => asRecord(entry)?.['type'])
        .filter(isComingType)
        .slice(0, EXPECTED_MAX);

/** The placeholder a created card fills, or null. */
export const placeholderOf = (from: unknown): string | null => {
    const id = asRecord(from)?.['placeholder_id'];

    return typeof id === 'string' && id !== '' ? id : null;
};

const stepKey = (version: string, step: string) => `${version}/${step}`;

const without = (state: ComingState, keep: (card: ComingCard) => boolean): ComingState => {
    const announced = state.announced.filter(keep);

    return announced.length === state.announced.length ? state : { ...state, announced };
};

// The state in which turn `turn` takes no expected card.
const settled = (state: ComingState, turn: number): ComingState =>
    state.settledTurn === turn ? state : { ...state, settledTurn: turn };

// The outlines of the cards `guess` names.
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

// The conversation's first page turn.
const FIRST_TURN = 1;

// The tools whose line, as a turn opens, says the turn is getting data.
const DATA_TOOLS: readonly string[] = ['search', 'fetch'];

// The state after `frame`, a line of turn `turn` that runs or closes, when it
// calls a tool. Only the close of a line that has run counts, since the
// harness sends the datasets a question brings as lines that only close.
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
    // Placeholders of a drawing line or a running plan say more than a guess.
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

/** The state after `frame` of page turn `turn`. The same object when the
 *  frame changes nothing here. */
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

                // Placeholders of a drawing line or a running plan say more.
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
            // The first drawing line of a running plan's turn retires its
            // planned placeholders. The harness names no plan on a drawing
            // line, so the announced cards stand for the plan's from then on.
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

/** The state once the stream ended or dropped: no announced placeholder
 *  and no running plan stays, and the guess outlines nothing more. */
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

// The state once turn `turn` paused on the reader. The stream that continues it
// opens as a turn does, and the turn still counts as looking for data. A turn
// the reader stopped stays stopped.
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

/** The state once the reader stopped turn `turn`. Its stream can still send
 *  frames, and none of them outlines an expected card. */
export const comingStopped = (state: ComingState, turn: number): ComingState => ({
    ...settled(comingEnded(state), turn),
    stoppedTurn: turn,
});

// The step that answers a plan is the one flagged `gives_answer`, else the
// last step.
const answering = <TStep extends { gives_answer?: boolean | null }>(
    steps: readonly TStep[],
): TStep[] => {
    const flagged = steps.filter((step) => step.gives_answer);

    return flagged.length > 0 ? flagged : steps.slice(-1);
};

/** The planned placeholders, one per answering step of the running plan
 *  that has drawn no card (`cards`' `planStep`), until the turn's first
 *  drawing line announces cards, else, while no plan runs, one per
 *  answering step of the plan waiting on approval (`waiting`, offered on
 *  the state's `planTurn`). */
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

/** The announced placeholders followed by the planned ones, or NONE_COMING
 *  when there are none. */
export const comingCards = (
    announced: readonly ComingCard[],
    planned: readonly ComingCard[],
): readonly ComingCard[] =>
    announced.length + planned.length === 0 ? NONE_COMING : [...announced, ...planned];

/** `cards` as a save holds them: `placeholderId`, which only the landing
 *  reads, left undefined, so the saved JSON names no placeholder. The same
 *  array when no card carries one. */
export const savedCards = <TCard extends { id: string; placeholderId?: string }>(
    cards: TCard[],
): TCard[] =>
    cards.some((card) => card.placeholderId !== undefined)
        ? cards.map((card) =>
              card.placeholderId === undefined ? card : { ...card, placeholderId: undefined },
          )
        : cards;
