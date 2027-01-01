import type { ChatMessage } from '@/components/organisms/Studio/hooks/useChat';
import type { Widget } from '@/lib/chat/widgets';

import { asRecord } from '../asRecord.ts';
import { STOPPED_NOTE } from './chatLine.ts';
import {
    abortableSleep,
    busyRetryAfter,
    convertingRetryAfter,
    isStateRefusal,
    isTurnMoved,
    readComponent,
    readState,
    runResume,
    type ComponentRead,
    type StateRefusal,
    type StreamHandlers,
    type StreamRefusal,
} from './studioClient.ts';
import { factsOf } from './liveCards.ts';
import { approvedFromFrame, type ApprovedPlan } from './plan.ts';
import { describedBy, payloadDescription } from './payload.ts';
import {
    afterRecap,
    ensureTurn,
    isPrompt,
    isRefundedPrompt,
    NEW_QUESTION_NOTE,
    promptTurns,
    turnReplyAt,
    withNewQuestion,
    withOfferedQuestion,
    withoutUnsentQuestion,
} from './transcript.ts';
import { planStepOf, reviseWidget, widgetFromComponent } from './widgets.ts';
import { readHeld } from './wire.ts';
import { placeCard, type CardHistory } from './cardReplace.ts';
import { rowValues } from './changeNote.ts';
import { cardChangesOf } from './studioClient.ts';
import type {
    ClosedTurn,
    CompositionBlock,
    CompositionManifest,
    ConversationRead,
    PlanApproved,
    Provenance,
    StoredCard,
    StudioFrame,
} from './wire.ts';

/** A reopened conversation against the harness's copy of it. The page's save owns the layout, the
 *  text cards, the titles and the transcript of its turns. The harness owns each turn's status, the
 *  open pause, the turns the save never got, and the canvas manifest. Turns are matched on the
 *  harness's turn index (`harnessTurn`). */

/** Each read returns at most 3 closed turns, so it reads again until it has them all. The turn,
 *  pause and manifest are the last read's. A read's `StateRefusal` is the answer, and any other
 *  failed read is null. */
export const readConversation = async (
    conversationId: string,
    since: number,
    signal?: AbortSignal,
    read: typeof readState = readState,
): Promise<ConversationRead | StateRefusal | null> => {
    let answer = await read(conversationId, since, signal);

    if (!answer || isStateRefusal(answer)) {
        return answer;
    }

    const closed = [...answer.closed_since];

    for (;;) {
        const last = closed.at(-1)?.turn_index ?? since;

        if (answer.closed_total === undefined || last >= answer.closed_total) {
            break;
        }

        const next = await read(conversationId, last, signal);

        if (!next || isStateRefusal(next)) {
            return next;
        }

        const fresh = next.closed_since.filter((turn) => turn.turn_index > last);

        answer = next;

        // A read that returns nothing new ends the paging, so a read that disagrees with its own
        // total cannot loop.
        if (fresh.length === 0) {
            break;
        }

        closed.push(...fresh);
    }

    return { ...answer, closed_since: closed };
};

export const isOpenTurn = (read: ConversationRead): boolean =>
    read.turn?.status === 'paused' || read.turn?.status === 'running';

/** `read` must have every closed turn since turn 0. A read lists no open turn's cards, so the page
 *  passes its own as `openCards`. */
export const producedCards = (read: ConversationRead, openCards: Iterable<string>): Set<string> => {
    return new Set([
        ...read.closed_since.flatMap((turn) => turn.component_ids),
        ...(isOpenTurn(read) ? openCards : []),
    ]);
};

const CLOSED_NOTES: Record<string, string> = {
    cancelled: STOPPED_NOTE,
};

export const closedReply = (turn: ClosedTurn): string => {
    if (turn.reply) {
        return turn.reply;
    }

    if (turn.error) {
        return CLOSED_NOTES[turn.error] ?? '_This turn ended without an answer._';
    }

    return turn.new_question ? NEW_QUESTION_NOTE : '';
};

export const recordedPromptText = (recorded: string): string => afterRecap(recorded) ?? recorded;

export type ClosedMerge = {
    messages: ChatMessage[];
    appended: ClosedTurn[];
};

/**
 * The transcript with the harness's closed turns merged in, by turn index. An added prompt is
 * stamped with the next free page turn from `nextTurn`.
 * A turn the page has takes the harness's reply when it closed cleanly, since a page saved
 * mid-stream has only part of it. One that closed with an error keeps the page's text unless that
 * is empty, so a stopped turn keeps its note. Merging the same turns again changes nothing.
 */
export const mergeClosedTurns = (
    messages: ChatMessage[],
    closed: readonly ClosedTurn[],
    nextTurn: number,
): ClosedMerge => {
    let merged = messages;
    const appended: ClosedTurn[] = [];

    for (const turn of [...closed].sort((a, b) => a.turn_index - b.turn_index)) {
        const before = merged;

        merged = ensureTurn(
            merged,
            turn.turn_index,
            recordedPromptText(turn.user_message),
            nextTurn + appended.length,
            turn.card_change,
        );

        if (merged !== before) {
            appended.push(turn);
        }

        const at = turnReplyAt(merged, turn.turn_index);
        const reply = merged[at];

        if (reply?.role === 'bot') {
            const text = !turn.error && turn.reply ? turn.reply : reply.text || closedReply(turn);

            if (text !== reply.text) {
                merged = merged.map((message, other) =>
                    other === at ? { ...reply, text } : message,
                );
            }
        }
    }

    return { messages: merged, appended };
};

/**
 * The question that ended the harness's latest turn (a change to its plan that asked something
 * else), while the page still owes it as the next turn. Null once the page has a later turn's
 * prompt, the reply already offers it as a follow-up, or `closed_since` lacks the latest turn.
 * `tried` says the page sent it once and the harness never admitted it. Such a question is offered
 * for the user to send and is not sent again on its own. A fork's inherited prompts answer another
 * session's turns, so they do not count.
 */
export const owedNewQuestion = (
    read: ConversationRead,
    messages: readonly ChatMessage[],
): { turnIndex: number; text: string; tried: boolean } | null => {
    const latest = read.turn;
    const closed = latest && read.closed_since.find((turn) => turn.turn_index === latest.index);

    if (!closed?.new_question) {
        return null;
    }

    const own = messages.filter(
        (message): message is Extract<ChatMessage, { role: 'user' }> =>
            message.role === 'user' && !message.inherited,
    );
    const later = own.some(
        (message) =>
            !message.refunded &&
            message.harnessTurn !== undefined &&
            message.harnessTurn > closed.turn_index,
    );
    const reply = messages[turnReplyAt(messages, closed.turn_index)];
    const asked = closed.new_question.trim();
    const offered =
        reply?.role === 'bot' &&
        [reply.newQuestion, ...(reply.followups ?? [])].some((text) => text?.trim() === asked);

    if (later || offered) {
        return null;
    }

    return {
        turnIndex: closed.turn_index,
        text: closed.new_question,
        tried: own.some(
            (message) =>
                message.fromNewQuestion === closed.turn_index &&
                (message.refunded || message.harnessTurn === undefined),
        ),
    };
};

const DEFAULT_WAIT_SECONDS = 2;

export const RESUME_ATTEMPTS = 5;

// The seconds to wait after a refused resume before reading the state again: for a 409 (another
// stream took the turn, or it paused or closed meanwhile) or a 503 `transient_unavailable`. Null
// for any other refusal, which is final.
const resumeRetryAfter = (refusal: StreamRefusal): number | null => {
    const transient =
        refusal.status === 409 ||
        (refusal.status === 503 && refusal.error?.error === 'transient_unavailable');

    return transient
        ? Math.max(DEFAULT_WAIT_SECONDS, refusal.error?.retry_after_seconds ?? 0)
        : null;
};

/** Sends harness turn `turnIndex`'s new question as the request that follows it (`after_turn`). A
 *  busy answer waits the time it names and is sent again. `turn_moved` means a later turn has
 *  begun, from another page or this page's earlier send, so it is not sent again and `onMoved`
 *  hears it. Two pages that owe the same question therefore begin one turn. */
export const sendNewQuestion = async ({
    turnIndex,
    send,
    handlers,
    signal,
    onMoved,
    sleep = abortableSleep,
}: {
    turnIndex: number;
    send: (afterTurn: number, handlers: StreamHandlers) => Promise<void>;
    handlers: StreamHandlers;
    signal: AbortSignal;
    onMoved: () => void;
    sleep?: typeof abortableSleep;
}): Promise<void> => {
    // A converting conversation is asked about once more, not until it is done.
    let converted = false;

    for (;;) {
        let wait: number | null = null;
        let moved = false;

        await send(turnIndex, {
            ...handlers,
            onRefusal: (refusal) => {
                if (isTurnMoved(refusal)) {
                    moved = true;

                    return true;
                }

                wait = busyRetryAfter(refusal);

                if (wait === null && !converted) {
                    wait = convertingRetryAfter(refusal);
                    converted = wait !== null;
                }

                return wait !== null || (handlers.onRefusal?.(refusal) ?? false);
            },
        });

        if (moved) {
            onMoved();

            return;
        }

        if (wait === null) {
            return;
        }

        handlers.onBusyWait?.(wait);
        await sleep(wait * 1000, signal);
        handlers.onBusyWait?.(null);
    }
};

export type MovedQuestion = { messages: ChatMessage[]; refunds: number };

/**
 * The transcript after `turn_moved` refused the new question. A page that reads the harness's state
 * (`readsState`) drops the send and reads in the turn that went ahead. A guest's page cannot, so it
 * offers the question on the turn's reply, where it stays on screen.
 * The site's meter gave the refused prompt back. A guest's meter counts refunded prompts in the
 * transcript and cannot see one that left it, so `refunds` counts those, that one included. A
 * prompt that stays is marked refunded.
 */
export const withMovedQuestion = (
    messages: ChatMessage[],
    turnIndex: number,
    text: string,
    readsState: boolean,
): MovedQuestion => {
    const kept = readsState
        ? withoutUnsentQuestion(messages, turnIndex)
        : withOfferedQuestion(messages, turnIndex, text);
    const latest = messages.findLast(isPrompt);
    const left = (message: ChatMessage) => !kept.includes(message);
    const refunds = messages.filter(
        (message) => (message === latest || isRefundedPrompt(message)) && left(message),
    ).length;

    if (latest?.role !== 'user' || latest.refunded || left(latest)) {
        return { messages: kept, refunds };
    }

    return {
        messages: kept.map((message) =>
            message === latest ? { ...latest, refunded: true } : message,
        ),
        refunds,
    };
};

export const withQuestionOffered = (
    messages: ChatMessage[],
    turnIndex: number,
    text: string,
): MovedQuestion => {
    const kept = withOfferedQuestion(messages, turnIndex, text);
    const refunds = messages.filter(
        (message) => isRefundedPrompt(message) && !kept.includes(message),
    ).length;

    return { messages: kept, refunds };
};

/** The transcript when the page asks the owed question as its next turn: any unsent send of it
 *  leaves. A turn the page had (`held`) closes its plan card on its own reply, so a later unsent
 *  prompt's reply is left as it is. */
export const withOwedQuestion = (
    messages: ChatMessage[],
    turnIndex: number,
    text: string,
    held: boolean,
): ChatMessage[] => {
    const kept = withoutUnsentQuestion(messages, turnIndex);

    return held ? withNewQuestion(kept, text, turnReplyAt(kept, turnIndex)) : kept;
};

// Two turns can approve plans of the same content, and so the same revision, so the key has both.
const approvalKey = (turnIndex: number | null, revision: string): string =>
    `${turnIndex ?? '?'}:${revision}`;

export const turnApprovalKeys = (
    turnIndex: number,
    approved: readonly PlanApproved[] | null | undefined,
): string[] =>
    (approved ?? []).flatMap((frame) =>
        frame.revision ? [approvalKey(turnIndex, frame.revision)] : [],
    );

export const approvalKeys = (messages: readonly ChatMessage[]): Set<string> => {
    const turns = promptTurns(messages);
    const keys = new Set<string>();
    let turn: number | null = null;

    for (const [at, message] of messages.entries()) {
        if (isPrompt(message)) {
            turn = turns.get(at) ?? null;
        } else if (message.role === 'bot' && message.plan?.revision) {
            keys.add(approvalKey(turn, message.plan.revision));
        }
    }

    return keys;
};

/** Null for a plan that turn's reply already took (`held`, to which a new one is added): a resume
 *  and an `/interrupt` retry both open with the frames of the plans the turn approved. A frame
 *  without a revision is always taken. */
export const takeApproval = (
    frame: PlanApproved,
    turnIndex: number | null,
    held: Set<string>,
): ApprovedPlan | null => {
    if (frame.revision) {
        const key = approvalKey(turnIndex, frame.revision);

        if (held.has(key)) {
            return null;
        }

        held.add(key);
    }

    return approvedFromFrame(frame);
};

/** Puts the latest approval of a state read that the page lacks (`held`) on that turn's reply, as
 *  the stream's frame would have, and counts all the turn's approvals as held. Unchanged when the
 *  page has them all, or has no reply of that turn. */
export const withTurnApprovals = (
    messages: ChatMessage[],
    turnIndex: number,
    approved: readonly PlanApproved[] | null | undefined,
    held: Set<string>,
): ChatMessage[] => {
    const at = turnReplyAt(messages, turnIndex);
    const reply = messages[at];

    if (reply?.role !== 'bot' || !approved?.length) {
        return messages;
    }

    const latest = approved.at(-1)!;
    const fresh = !latest.revision || !held.has(approvalKey(turnIndex, latest.revision));

    for (const frame of approved) {
        if (frame.revision) {
            held.add(approvalKey(turnIndex, frame.revision));
        }
    }

    return fresh
        ? messages.map((message, other) =>
              other === at ? { ...reply, plan: approvedFromFrame(latest) } : message,
          )
        : messages;
};

export const cardTurns = (
    messages: readonly ChatMessage[],
    closed: readonly ClosedTurn[],
): Map<string, number> => {
    const turns = [...promptTurns(messages)];
    const filed = new Map<string, number>();

    for (const turn of closed) {
        const at = turns.findLast(([, index]) => index === turn.turn_index)?.[0];
        const prompt = at === undefined ? undefined : messages[at];

        if (prompt?.role !== 'user' || prompt.turn === undefined) {
            continue;
        }

        for (const id of turn.component_ids) {
            filed.set(id, prompt.turn);
        }
    }

    return filed;
};

export const storedCards = (closed: readonly ClosedTurn[]): Map<string, StoredCard> =>
    new Map(
        [...closed]
            .sort((a, b) => a.turn_index - b.turn_index)
            .flatMap((turn) => turn.cards ?? [])
            .map((card) => [card.component_id, card] as const),
    );

/** The cards whose places card `id` takes in turn, oldest first: the card the page has (`held`)
 *  that the chain of `replaces` reaches, then each between that the page lacks, as when another tab
 *  changed a card's unit twice. Empty when the chain reaches no card the page has. */
export const storedReplacements = (
    id: string,
    stored: ReadonlyMap<string, StoredCard>,
    held: (id: string) => boolean,
): string[] => {
    const between: string[] = [];
    const seen = new Set([id]);

    for (let from = stored.get(id)?.replaces; from && !seen.has(from);) {
        if (held(from)) {
            return [from, ...between.toReversed()];
        }

        seen.add(from);
        between.push(from);
        from = stored.get(from)?.replaces;
    }

    return [];
};

export const replacementLinks = (chain: readonly string[]): Record<string, string> =>
    Object.fromEntries(
        chain.flatMap((to, at) => {
            const from = chain[at - 1];

            return from === undefined ? [] : [[to, from]];
        }),
    );

/** `cards` once `card` arrives at the end of `chain`. Each replacement is placed in turn as its own
 *  `component.created` frame would have placed it, and a card between, which the page never drew,
 *  stands in with `card`'s shape and its own stored offers. The last card is then under the
 *  question that drew the latest of the chain and lists every change since. */
export const placeReplacing = <
    TCard extends Widget & { turn: number; madeIn?: number } & CardHistory,
>(
    cards: readonly TCard[],
    card: TCard,
    chain: readonly string[],
    {
        stored,
        turnOf,
        changes,
    }: {
        stored: ReadonlyMap<string, StoredCard>;
        turnOf: ReadonlyMap<string, number>;
        changes: ReadonlySet<number>;
    },
): TCard[] => {
    const standIn = (id: string): TCard => {
        const own = stored.get(id);
        const turn = turnOf.get(id) ?? card.turn;

        return card.kind === 'text'
            ? { ...card, id, turn }
            : {
                  ...card,
                  id,
                  turn,
                  unitChange: own?.unit_change ?? undefined,
                  cardChanges: cardChangesOf(own?.card_changes) ?? undefined,
              };
    };

    return chain.reduce<TCard[]>((next, from, at) => {
        const to = chain[at + 1];
        const placed = to === undefined ? card : standIn(to);

        return placeCard(next, placed, {
            replaces: from,
            keepTurn: changes.has(placed.turn),
            values: rowValues,
        });
    }, cards.slice());
};

/**
 * Cards (`ids`) drawn from a read before their turn closed lack their stored cards. Once a read has
 * those (`stored`), each takes the unit offer, offers of years and places, or plan step it lacks,
 * and a card that replaced one off the canvas takes that card's place.
 * `replaced` lists each chain, old card first, so the canvas moves the old card's settings. The
 * same array when nothing changed.
 */
export const reconcileStoredCards = <
    TWidget extends Widget & { turn: number; madeIn?: number } & CardHistory,
>(
    widgets: TWidget[],
    stored: ReadonlyMap<string, StoredCard>,
    ids: Iterable<string>,
    onCanvas: ReadonlySet<string>,
    changes: ReadonlySet<number> = new Set(),
    turnOf: ReadonlyMap<string, number> = new Map(),
): { widgets: TWidget[]; replaced: string[][] } => {
    let next = widgets;
    const replaced: string[][] = [];

    for (const id of ids) {
        const card = stored.get(id);
        const held = next.find((widget) => widget.id === id);

        if (!card || !held) {
            continue;
        }

        let drawn = held;

        if (card.unit_change && drawn.kind !== 'text' && !drawn.unitChange) {
            drawn = { ...drawn, unitChange: card.unit_change };
            next = next.map((widget) => (widget.id === id ? drawn : widget));
        }

        const cardChanges = cardChangesOf(card.card_changes);

        if (cardChanges && drawn.kind !== 'text' && !drawn.cardChanges) {
            drawn = { ...drawn, cardChanges };
            next = next.map((widget) => (widget.id === id ? drawn : widget));
        }

        const planStep = planStepOf(card);

        if (planStep && drawn.kind !== 'text' && !drawn.planStep) {
            drawn = { ...drawn, planStep };
            next = next.map((widget) => (widget.id === id ? drawn : widget));
        }

        const chain = storedReplacements(
            id,
            stored,
            (other) => !onCanvas.has(other) && next.some((widget) => widget.id === other),
        );

        if (chain.length > 0) {
            next = placeReplacing(next, drawn, chain, { stored, turnOf, changes });
            replaced.push([...chain, id]);
        }
    }

    return { widgets: next, replaced };
};

/** Draws the cards a manifest names that the page lacks. A read is dropped when a newer revision
 *  arrived meanwhile (`held`) or the page moved on (`isCurrent`). Each card drawn is kept on a
 *  legacy canvas too (`keep`), so a save made before that canvas is taken has it as shown.
 *  `inFlight` keeps overlapping reads from asking for a card twice. */
export const drawManifestCards = async ({
    manifest,
    held,
    seen,
    inFlight,
    isCurrent,
    keep,
    onDrawn,
    read = readComponent,
}: {
    manifest: CompositionManifest;
    held: Map<string, number>;
    seen: ReadonlySet<string>;
    inFlight: Set<string>;
    isCurrent: () => boolean;
    keep: (id: string) => void;
    onDrawn: (block: CompositionBlock, read: ComponentRead) => void;
    read?: (componentId: string, revision: number) => Promise<ComponentRead | null>;
}): Promise<void> => {
    await Promise.all(
        cardsToRead(manifest, held, seen).map(async (block) => {
            const id = block.component_id;
            const key = `${id}@${block.revision}`;

            if (inFlight.has(key)) {
                return;
            }

            inFlight.add(key);

            const answer = await read(id, block.revision);

            inFlight.delete(key);

            const current = held.get(id);

            if (!answer || !isCurrent() || (current !== undefined && current > answer.revision)) {
                return;
            }

            held.set(id, answer.revision);
            keep(id);
            onDrawn(block, answer);
        }),
    );
};

/** A card the page never saw, such as one another tab's turn made, or has at an older revision than
 *  the manifest's. */
export const cardsToRead = (
    manifest: CompositionManifest,
    held: ReadonlyMap<string, number>,
    seen: ReadonlySet<string>,
): CompositionBlock[] =>
    manifest.blocks.filter((block) => {
        if (!seen.has(block.component_id)) {
            return true;
        }

        const revision = held.get(block.component_id);

        return revision !== undefined && block.revision > revision;
    });

// In the shape a created frame has. The card's info panel prefers the envelope's own provenance
// where its sources name their graph refs.
const provenanceOfRead = (read: ComponentRead): Provenance => {
    const provenance = asRecord(read.payload['provenance']);
    const list = (key: string) => {
        const value = provenance?.[key];

        return Array.isArray(value) ? value : [];
    };
    const freshness = asRecord(provenance?.['freshness']);
    const text = (value: unknown) => (typeof value === 'string' ? value : '');

    return {
        inputs: list('inputs'),
        sources: list('sources'),
        freshness: {
            data_through: text(freshness?.['data_through']),
            last_refreshed: text(freshness?.['last_refreshed']),
            partial_period: freshness?.['partial_period'] === true,
            held: readHeld(freshness?.['held']),
        },
        warnings: list('warnings'),
        generated_at: text(provenance?.['generated_at']),
        citation: text(provenance?.['citation']),
    };
};

/** A card the page never saw is drawn as its `component.created` frame would have drawn it, with
 *  the offer of its stored card (`stored`), and a card the page has (`held`) as a
 *  `component.revised` frame would redraw it. Null for a type the canvas does not draw, or a read
 *  outside the platform's shape. */
export const widgetFromRead = (
    block: CompositionBlock,
    read: ComponentRead,
    held?: Widget,
    stored?: StoredCard,
): Widget | null => {
    try {
        const description = payloadDescription(read.payload);
        const facts = factsOf(read, describedBy(description));

        return held
            ? reviseWidget(
                  held,
                  {
                      event: 'component.revised',
                      seq: -1,
                      component_id: block.component_id,
                      revision: read.revision,
                      changed: [],
                      fact_summary: facts,
                      payload: read.payload,
                      warnings: read.warnings,
                  },
                  description,
              )
            : widgetFromComponent({
                  event: 'component.created',
                  seq: -1,
                  component_id: block.component_id,
                  revision: read.revision,
                  type: block.type,
                  catalog_version: read.catalog_version,
                  min_catalog_version: read.catalog_version,
                  payload: read.payload,
                  fact_summary: facts,
                  provenance: provenanceOfRead(read),
                  warnings: read.warnings,
                  unit_change: stored?.unit_change ?? null,
                  card_changes: stored?.card_changes ?? null,
                  ...(stored && {
                      created_from: {
                          step_id: '',
                          plan_version_id: stored.plan_version_id ?? null,
                          plan_step_id: stored.plan_step_id ?? null,
                      },
                  }),
              });
    } catch {
        return null;
    }
};

/** What the page does about the harness's latest turn. `resume` is for a running turn nobody has,
 *  and `wait` while another stream has it. A pause stored without its frames cannot be shown, so it
 *  is `none`. */
export type AttachStep =
    | { kind: 'none' }
    | { kind: 'pause'; turnIndex: number; frames: StudioFrame[] }
    | { kind: 'resume'; turnIndex: number }
    | { kind: 'wait'; turnIndex: number; seconds: number };

export const attachStep = (read: ConversationRead): AttachStep => {
    const turn = read.turn;

    if (!turn) {
        return { kind: 'none' };
    }

    if (turn.status === 'paused') {
        return read.pause && read.pause.frames.length > 0
            ? { kind: 'pause', turnIndex: turn.index, frames: read.pause.frames }
            : { kind: 'none' };
    }

    if (turn.status === 'running') {
        return turn.lease_live
            ? {
                  kind: 'wait',
                  turnIndex: turn.index,
                  seconds: Math.max(1, turn.retry_after_seconds ?? DEFAULT_WAIT_SECONDS),
              }
            : { kind: 'resume', turnIndex: turn.index };
    }

    return { kind: 'none' };
};

const CLOSED_FRAME: StudioFrame = { event: 'done', seq: -1, trace_id: '', composition: null };

/**
 * Carries on the harness's open turn from `first` as one stream into `handlers`, until a pause or a
 * `done`. `onCarry` hears true once the harness grants a resume, and false when it refuses one and
 * before each wait.
 * A resume refused 409 or 503 `transient_unavailable` reads the state again after a wait. A read
 * with a later open turn goes to `onRead`, ends this turn with a `done`, and goes to `onNextTurn`,
 * which carries the later turn on under its own handlers.
 * A read whose latest turn is earlier than this one, or that has no turn, comes from a session the
 * harness began afresh under the same id. It is not merged, and goes to `handlers.onSessionGone`,
 * which ends the turn.
 * Any other refused resume, and a `StateRefusal`, goes to `handlers.onRefusal`. Rejects when a
 * refusal is not dealt with, when `onSessionGone` is missing, after `RESUME_ATTEMPTS` refused
 * resumes, or when a read fails, and with an `AbortError` when `signal` aborts.
 */
export const carryOnTurn = async ({
    conversationId,
    first,
    handlers,
    signal,
    since,
    onRead,
    onNextTurn,
    onCarry,
    resume = runResume,
    read = readConversation,
    sleep = abortableSleep,
}: {
    conversationId: string;
    first: AttachStep;
    handlers: StreamHandlers;
    signal: AbortSignal;
    since: () => number;
    onRead: (read: ConversationRead) => void;
    onNextTurn: (read: ConversationRead) => void;
    onCarry?: (own: boolean) => void;
    resume?: typeof runResume;
    read?: (
        conversationId: string,
        since: number,
        signal?: AbortSignal,
    ) => Promise<ConversationRead | StateRefusal | null>;
    sleep?: typeof abortableSleep;
}): Promise<void> => {
    let refusals = 0;

    for (let step = first; ;) {
        if (step.kind === 'pause') {
            step.frames.forEach(handlers.onFrame);

            return;
        }

        if (step.kind === 'none') {
            handlers.onFrame(CLOSED_FRAME);

            return;
        }

        if (step.kind === 'resume') {
            let refused: StreamRefusal | null = null;
            let granted = false;
            const grant = () => {
                if (!granted) {
                    granted = true;
                    onCarry?.(true);
                }
            };

            await resume(
                conversationId,
                step.turnIndex,
                {
                    ...handlers,
                    onTurnIndex: (index) => {
                        grant();
                        handlers.onTurnIndex?.(index);
                    },
                    onFrame: (frame) => {
                        grant();
                        handlers.onFrame(frame);
                    },
                    onRefusal: (refusal) => {
                        refused = refusal;

                        return true;
                    },
                },
                signal,
            );

            if (refused === null) {
                return;
            }

            onCarry?.(false);

            const final: StreamRefusal = refused;
            const wait = resumeRetryAfter(final);

            if (wait === null && handlers.onRefusal?.(final)) {
                return;
            }

            refusals += 1;

            if (wait === null || refusals >= RESUME_ATTEMPTS) {
                throw new Error(`the turn could not be resumed: HTTP ${final.status}`);
            }

            await sleep(wait * 1000, signal);
        } else {
            onCarry?.(false);
            await sleep(step.seconds * 1000, signal);
        }

        const answer = await read(conversationId, since(), signal);

        if (answer && isStateRefusal(answer) && handlers.onRefusal?.(answer.http)) {
            return;
        }

        if (!answer || isStateRefusal(answer)) {
            throw new Error('the conversation state could not be read');
        }

        if ((answer.turn?.index ?? 0) < step.turnIndex) {
            if (handlers.onSessionGone) {
                handlers.onSessionGone();

                return;
            }

            throw new Error('the harness began the conversation afresh');
        }

        handlers.onKeepAlive?.();
        onRead(answer);

        const next = attachStep(answer);

        if (next.kind !== 'none' && next.turnIndex > step.turnIndex) {
            handlers.onFrame(CLOSED_FRAME);
            onNextTurn(answer);

            return;
        }

        step = next;
    }
};
