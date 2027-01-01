'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import {
    endTurnActivity,
    recordApproval,
    recordStep,
    restoreActivity,
    type ActivityEntry,
    type SavedActivityEntry,
} from '@/lib/studio/activity';
import { withTurnStamps } from '@/lib/studio/activityView';
import { restoreCardRevisions } from '@/lib/studio/cardDownload';
import { changeTurns, currentCard, replacementsOf } from '@/lib/studio/cardIdentity';
import { rowValues } from '@/lib/studio/changeNote';
import type { ChangeRefusalCode } from '@/lib/studio/changeRefusalCodes';
import {
    comingAfter,
    comingCards,
    comingEnded,
    comingStopped,
    type ComingState,
    NO_COMING,
    placeholderOf,
    plannedCards,
} from '@/lib/studio/comingCards';
import {
    type CardHistory,
    placeCard,
    recordOf,
    takenOver,
    withReplacedCard,
} from '@/lib/studio/cardReplace';
import {
    changeRefusalCode,
    changeRefusalDetail,
    changeRefusalStale,
    changesHeld,
    type ChangePause,
    dropChangesForPause,
    retargetChange,
    type CardChangeRequest,
    type ChangeEdit,
    type DroppedChange,
} from '@/lib/studio/cardChange';
import {
    changeUnitText,
    retargetUnitChange,
    unitRefusalDetail,
    unitRefusalStale,
    withoutCardOffers,
    type CardUnitChange,
} from '@/lib/studio/cardUnit';
import {
    busyWaitLine,
    createStallWatch,
    createStepLine,
    createWorkingGrace,
    IDLE,
    OPENING,
    preambleLine,
    stoppedReply,
    WORKING,
    type ChatLine,
} from '@/lib/studio/chatLine';
import {
    createCanvasEdits,
    refusedRemoves,
    shownCanvas,
    shownPins,
    withCardsSent,
    withCardsSettled,
    withPinsSent,
    withPinsSettled,
    type EditAgainst,
    type PendingCards,
    type PendingPins,
} from '@/lib/studio/canvasEdits';
import {
    chipAction,
    chipLine,
    chipRefusalDetail,
    splitSuggestions,
    withoutChips,
    withRefusedChip,
} from '@/lib/studio/chips';
import {
    clarifyAnswer,
    clarifyFromFrame,
    clarifyNote,
    clarifyReply,
    type Clarify,
    type ClarifyAnswers,
    type ClarifyReply,
} from '@/lib/studio/clarify';
import {
    createLegacyCanvas,
    legacyHiddenCards,
    restoreCanvas,
    sessionLeftCards,
    takeManifest,
    withoutRemovedCards,
    type CanvasBaseline,
    type LegacyCanvas,
    type LegacyLocal,
} from '@/lib/studio/composition';
import {
    confirm,
    forgive,
    knownRevision,
    owe,
    owedIds,
    owedRemovalsOf,
    drainOwedRemovals,
    nextResend,
    owedRetryAfter,
    againstWhenSent,
    settle,
    type OwedRemoval,
    type ResendOutcome,
} from '@/lib/studio/owedRemovals';
import {
    approvalKeys,
    attachStep,
    cardTurns,
    isOpenTurn,
    carryOnTurn,
    mergeClosedTurns,
    recordedPromptText,
    owedNewQuestion,
    producedCards,
    readConversation,
    placeReplacing,
    reconcileStoredCards,
    replacementLinks,
    storedReplacements,
    drawManifestCards,
    sendNewQuestion,
    storedCards,
    takeApproval,
    turnApprovalKeys,
    widgetFromRead,
    withMovedQuestion,
    withOwedQuestion,
    withQuestionOffered,
    withTurnApprovals,
} from '@/lib/studio/conversationState';
import { plainTextFromNote } from '@/lib/studio/note';
import { placeLists } from '@/lib/studio/placeLists';
import {
    approveReply,
    planFromFrame,
    refusedSwitch,
    stalePlan,
    startSwitch,
    stoppedQueuedSwitch,
    switchEnded,
    endedSwitch,
    switchLine,
    switchReply,
    unreachableSwitch,
    optionLabel,
    withApprovedPlan,
    questionPause,
    withQuestion,
    answeredPause,
    type ApprovedPlan,
    type HeldPause,
    type Pause,
    type PlanState,
} from '@/lib/studio/plan';
import {
    ensureTurn,
    heldTurns,
    keyUnkeyedSave,
    promptTurns,
    readSince,
    pageTurnReplyAt,
    withAnswer,
    offeredQuestionPageTurns,
    offeredQuestionTurn,
    withFollowup,
    withHarnessTurn,
    withNewQuestion,
    withOfferedQuestion,
    withReadPrompts,
    withRefundedPrompt,
    withReplyAt,
    withSessionLeft,
} from '@/lib/studio/transcript';
import {
    cancelTurn,
    cardChangesOf,
    CompositionRefusal,
    handoffExtras,
    fetchComponentRevision,
    isNoBlock,
    isSessionGone,
    isSignInRequired,
    isStaleRevision,
    isConversationUnconvertible,
    isStateRefusal,
    mutateComposition,
    runApplyChange,
    runApplyChoice,
    runApplyUnit,
    runInterrupt,
    runPlaceOptions,
    runResume,
    runTurn,
    STOP_GRACE_MS,
    SWITCH_STOP_GRACE_MS,
    watchAdmission,
    whileBusy,
    type PlaceOptionsRead,
    type StopAction,
    type StreamAsk,
    type StreamHandlers,
    type StreamRefusal,
} from '@/lib/studio/studioClient';
import { createReplyStore, type ReplyStream } from '@/lib/studio/replyStream';
import { sessionLeftChat, sessionRecap } from '@/lib/studio/sessionLeft';
import { reviseWidget, widgetFromComponent } from '@/lib/studio/widgets';
import type {
    ApplyChoiceSuggestion,
    CompositionManifest,
    ConversationRead,
    InterruptResponse,
    MutationOperation,
    PromptSource,
    Seed,
    StoredCard,
    StudioFrame,
    ToolError,
} from '@/lib/studio/wire';
import { uuid } from '@/lib/uuid';
import type { CardRef, Widget } from '@/lib/chat/widgets';

// `turn` is the page turn a prompt opened, which numbers its cards, its Activity entry and its plan
// wherever the prompt sits. `harnessTurn` is the harness's index of that turn, from the stream's
// x-dfo-turn-index header or a state read.
//
// `refunded` marks a prompt whose turn was refused, which the site's prompt meter gave back.
// `inherited` marks a message a fork copied, whose turn keys belong to another conversation's
// session. `unkeyed` marks a prompt whose turn the harness's record does not name, so it numbers no
// harness turn. `fromNewQuestion` names the harness turn that handed the question back, so it is
// sent once. `edit` marks the prompt of a card change, which asks nothing new of the conversation.
//
// On a bot turn, `newQuestion` is offered among `followups` for the user to send, `chips` switch a
// scope choice of the answer's readings, and `refusal` is the harness's code for a refused card
// change.
export type ChatMessage =
    | {
          role: 'user';
          text: string;
          card?: { title: string };
          cardId?: string;
          answer?: true;
          asked?: string;
          refunded?: true;
          harnessTurn?: number;
          turn?: number;
          fromNewQuestion?: number;
          inherited?: true;
          unkeyed?: true;
          edit?: ChangeEdit;
          chip?: true;
      }
    | {
          role: 'bot';
          text: string;
          inherited?: true;
          followups?: string[];
          newQuestion?: string;
          chips?: ApplyChoiceSuggestion[];
          plan?: ApprovedPlan;
          refusal?: ChangeRefusalCode;
      };

// A widget stamped with the send() turn it arrived in. `madeIn` is the turn of the question that
// made the first card of a replacement's chain, and `replaced` and `changedIn` the chain's ids and
// the card change turns that drew it. A card that replaced none has none of them, and older saves
// lack the last two. `placeholderId` is the announced placeholder a card filled when it landed.
export type TurnWidget = Widget & {
    turn: number;
    madeIn?: number;
    placeholderId?: string;
} & CardHistory;

const PLACES_READ_MS = 10_000;

export type { PlanState };

export type CardTarget = {
    componentId: string;
    intent: 'follow_up' | 'edit';
    title?: string;
};

// A message sent while a request was in flight, which enters the transcript when it is sent. A
// clicked chip and a card change wait the same way. `handedBack` marks a new question that joined
// the queue without passing the page's prompt gate (admitHandedBack).
export type QueuedMessage = {
    id: string;
    text: string;
    card?: CardTarget;
    seeds?: Seed[];
    source?: PromptSource;
    chip?: ApplyChoiceSuggestion;
    unit?: CardUnitChange;
    change?: CardChangeRequest;
    fromNewQuestion?: number;
    handedBack?: true;
};

export type ChatState = {
    messages: ChatMessage[];
    widgets: TurnWidget[];
    queued: QueuedMessage[];
    // Card changes the queue could not send, since the card they were asked of was replaced by one
    // that does not take them, or left the canvas.
    dropped: DroppedChange[];
    activity: ActivityEntry[];
    status: string | null;
    statusDetail: string | null;
    statusSince: number | null;
    stalled: boolean;
    thinking: boolean;
    clarify: Clarify | null;
    plan: PlanState | null;
};

export type ChatSnapshot = {
    sessionId: string | null;
    componentRefs?: CardRef[];
    messages: ChatMessage[];
    widgets: TurnWidget[];
    activity?: SavedActivityEntry[];
    turnCount: number;
    canvas?: CanvasBaseline | null;
    localIds?: string[];
    owedRemovals?: OwedRemoval[];
    pinnedIds?: string[];
    removedIds?: string[];
    graceIds?: string[];
    graceTurn?: number;
};

const NO_LOCAL: LegacyLocal = { shown: [], hidden: [] };

// The reply when a guest asked about a conversation an account owns (isSignInRequired).
const SIGN_IN_NOTE = '_Sign in to the account that owns this conversation to continue it._';

// The reply when the harness has no session for the conversation (isSessionGone). The next turn
// starts afresh with a recap.
const SESSION_GONE_NOTE =
    '_The server no longer holds this conversation. Send your message again to continue it._';

const UNCONVERTIBLE_NOTE =
    '_This conversation can no longer be opened. Start a new conversation to continue._';

const NO_LINE = { status: null, statusDetail: null, statusSince: null, stalled: false } as const;
const REREAD_TIMEOUT_MS = 15_000;

const withLine = (prev: ChatState, status: string, statusDetail: string | null = null) => ({
    ...prev,
    status,
    statusDetail,
    statusSince: status === prev.status ? prev.statusSince : Date.now(),
});

const lineOf = (state: ChatState): ChatLine | null =>
    state.status === null ? null : { label: state.status, detail: state.statusDetail };

const withChatLine = (prev: ChatState, line: ChatLine | null): ChatState =>
    line
        ? withLine(prev, line.label, line.detail)
        : { ...prev, status: null, statusDetail: null, statusSince: null };

// `sent` is false for a stream stopped while it waited in the queue, whose request never went.
type StreamEnding = {
    error: ToolError | null;
    done: boolean;
    stopped: boolean;
    failed: boolean;
    sent: boolean;
};

// What a stream's request can ask of its stream. `carry(true)` marks a carried-on turn (`carries`)
// as this page's, so leaving the conversation cancels it, and `carry(false)` marks it as another
// stream's.
type StreamControl = { stopped: () => boolean; carry: (own: boolean) => void };

// The stream whose request runs, as leaving the conversation (reset, hydrate) sees it. `leave` asks
// the harness to cancel its turn in `session` when this page carries the turn. It returns true when
// the request must stay open until the harness names its turn, which is then cancelled, so the
// caller must not close it. A carried-on turn whose resume the harness has not granted is left as
// the page found it.
type RunningStream = { leave: (session: string) => boolean };

const hasAnswer = (messages: ChatMessage[], turn: number): boolean => {
    const reply = messages[pageTurnReplyAt(messages, turn)];

    return reply?.role === 'bot' && !!reply.text;
};

const endTurn = (
    prev: ChatState,
    turn: number,
    open?: 'skipped' | 'failed',
    answered = hasAnswer(prev.messages, turn),
): ChatState => ({
    ...prev,
    activity: endTurnActivity(prev.activity, turn, open, answered),
    ...NO_LINE,
    thinking: false,
});

// A saved transcript as the chat shows it. Without its harness session the harness has none of the
// answers that offered chips, so the chips go. Each prompt is stamped with its page turn before any
// state read merges turns in.
const restoredMessages = (saved: ChatSnapshot): ChatMessage[] =>
    withTurnStamps(
        saved.sessionId ? saved.messages : withoutChips(saved.messages),
        restoreActivity(saved.activity),
    );

const restoredTurnCount = (saved: number, messages: readonly ChatMessage[]): number =>
    Math.max(
        saved,
        ...messages.map((message) => (message.role === 'user' ? (message.turn ?? 0) : 0)),
    );

// The transcript the next turn opens a new session with a recap of.
type RecapSource = { messages: ChatMessage[]; refused?: number };

const recapSource = (messages: ChatMessage[], refused?: number): RecapSource | null =>
    sessionRecap(messages, refused) && { messages, refused };

// Without the saved harness session no card can change its unit, years or places, so the offers
// go. A save is read back as data, so its offers are narrowed as a frame's are (cardChangesOf).
const restoredWidgets = (saved: ChatSnapshot): TurnWidget[] =>
    saved.sessionId
        ? saved.widgets.map((widget) => {
              if (widget.kind === 'text' || widget.cardChanges === undefined) return widget;

              const cardChanges = cardChangesOf(widget.cardChanges);

              return cardChanges
                  ? { ...widget, cardChanges }
                  : { ...widget, cardChanges: undefined };
          })
        : withoutCardOffers(saved.widgets);

/**
 * Drives one Studio conversation against the harness's `/api/studio/*` frames. A pause
 * (`plan.proposed`, `elicitation.request`) ends the stream and is answered on `/interrupt`, which
 * streams the same turn onward.
 *
 * `onCardReplaced` hears of a card the harness redrew under a new id in the same update that swaps
 * it, so the canvas moves the old card's settings across. `onTitle` hears each title the harness
 * has for the conversation, from a stream (`streamed`) or a read.
 */
export const useChat = (
    initial?: ChatSnapshot,
    {
        onCardReplaced,
        onTitle,
        readsState = false,
        admitHandedBack,
        shownCards,
        pausesHoldChanges = false,
        holdRemovals = false,
        recapOf,
    }: {
        onCardReplaced?: (from: string, to: string) => void;
        onTitle?: (title: string, streamed: boolean) => void;
        // The page may read the harness's state (reattach), which is refused to a guest.
        readsState?: boolean;
        // The page's prompt gate for a new question a harness turn handed back. It runs `send` when
        // the prompt may go. `queued` counts the prompts still waiting.
        admitHandedBack?: (text: string, queued: number, send: () => void) => boolean;
        shownCards?: () => readonly string[];
        // A waiting plan or question stops card changes: `applyUnit` and `applyChange` return
        // false, and queued changes are dropped. Without it a change sent while a plan waits goes,
        // and a queued one waits for the answer.
        pausesHoldChanges?: boolean;
        // Every stream asks the harness to send a removal's canvas frame only after the turn's next
        // drawing line (`hold_removals`), so the Prompt layout's canvas moves cards in one step.
        holdRemovals?: boolean;
        recapOf?: (messages: ChatMessage[]) => Promise<ChatMessage[]>;
    } = {},
) => {
    const askRef = useRef<StreamAsk>({ holdRemovals });

    useEffect(() => {
        askRef.current = { holdRemovals };
    }, [holdRemovals]);
    const [restored] = useState(() => (initial ? restoredMessages(initial) : []));
    const [state, setState] = useState<ChatState>(() => ({
        messages: restored,
        widgets: initial ? restoredWidgets(initial) : [],
        queued: [],
        dropped: [],
        activity: restoreActivity(initial?.activity),
        ...NO_LINE,
        thinking: false,
        clarify: null,
        plan: null,
    }));
    const changeHold = pausesHoldChanges ? changesHeld(state.plan, state.clarify) : null;
    const changeHoldRef = useRef(changeHold);

    useEffect(() => {
        changeHoldRef.current = changeHold;
    }, [changeHold]);
    // The answer text a stream has received since the transcript last took it (replyStream.ts), and
    // the number of the transcript's latest commit of that text. Only the components that draw a
    // reply read the store, so a delta re-renders nothing else.
    const [replyStore] = useState(createReplyStore);
    const replyAtRef = useRef(0);
    const [replyAt, setReplyAt] = useState(0);

    useLayoutEffect(() => {
        replyStore.prune(replyAt);
    }, [replyStore, replyAt]);

    const replyStream = useMemo<ReplyStream>(
        () => ({ store: replyStore, at: replyAt }),
        [replyStore, replyAt],
    );
    const commitReply = useCallback(
        (turn: number, fn: (reply: Extract<ChatMessage, { role: 'bot' }>) => ChatMessage) => {
            replyAtRef.current += 1;
            setReplyAt(replyAtRef.current);
            setState((prev) => {
                const messages = withReplyAt(
                    prev.messages,
                    pageTurnReplyAt(prev.messages, turn),
                    fn,
                );

                return messages === prev.messages ? prev : { ...prev, messages };
            });
        },
        [],
    );
    const flushReply = useCallback(
        (turn: number) => {
            const pending = replyStore.since(turn, replyAtRef.current);

            if (pending) {
                commitReply(turn, (reply) => ({ ...reply, text: reply.text + pending }));
            }
        },
        [replyStore, commitReply],
    );
    const flushReplies = useCallback(() => {
        const pending = replyStore
            .turns()
            .map((turn) => [turn, replyStore.since(turn, replyAtRef.current)] as const)
            .filter(([, text]) => text);

        if (pending.length === 0) return;

        replyAtRef.current += 1;
        setReplyAt(replyAtRef.current);
        setState((prev) => {
            const messages = pending.reduce(
                (held, [turn, text]) =>
                    withReplyAt(held, pageTurnReplyAt(held, turn), (reply) => ({
                        ...reply,
                        text: reply.text + text,
                    })),
                prev.messages,
            );

            return messages === prev.messages ? prev : { ...prev, messages };
        });
    }, [replyStore]);
    const dropReply = useCallback(() => {
        replyAtRef.current += 1;
        setReplyAt(replyAtRef.current);
    }, []);

    const sessionRef = useRef<string | null>(initial?.sessionId ?? null);
    // The places each card's roles can change to, read once per conversation, card revision and
    // role. Past PLACES_READ_MS a read counts as no answer.
    const [lists] = useState(() =>
        placeLists(({ conversation, componentId, role }, signal) =>
            runPlaceOptions(
                conversation,
                componentId,
                role,
                AbortSignal.any([signal, AbortSignal.timeout(PLACES_READ_MS)]),
            ),
        ),
    );
    const abortRef = useRef<AbortController | null>(null);
    const haltRef = useRef<(() => void) | null>(null);
    const runningRef = useRef<RunningStream | null>(null);
    // The harness cards the user took off whose removal the harness has not confirmed
    // (owedRemovals.ts), which stay off the canvas and its saves, and the ones with a `remove` in
    // flight.
    const [owedRemovals, setOwedRemovals] = useState<OwedRemoval[]>(() =>
        initial ? owedRemovalsOf(initial) : [],
    );
    const owedRef = useRef(owedRemovals);
    const setOwed = useCallback((update: (prev: OwedRemoval[]) => OwedRemoval[]) => {
        owedRef.current = update(owedRef.current);
        setOwedRemovals(owedRef.current);
    }, []);
    const removingRef = useRef(new Map<string, number>());
    const awaitingStoredRef = useRef(new Set<string>());
    // How many times this page load sent each owed removal again, and whether a reopened page still
    // waits for the harness's state before it sends any.
    const resentRef = useRef(new Map<string, number>());
    const owedRetryRef = useRef<{ runs: number; timer?: ReturnType<typeof setTimeout> }>({
        runs: 0,
    });
    const unmountedRef = useRef(false);
    const [owedHeld, setOwedHeldState] = useState(false);
    const owedHeldRef = useRef(false);
    const setOwedHeld = useCallback((held: boolean) => {
        owedHeldRef.current = held;
        setOwedHeldState(held);
    }, []);
    const queueRef = useRef<QueuedMessage[]>([]);
    // Requests run one after another on this chain, since the harness serves one per conversation
    // at a time.
    const chainRef = useRef<Promise<void>>(Promise.resolve());
    const inFlightRef = useRef(0);
    // Bumped by reset and hydrate so a late settle cannot act on the conversation that replaced its
    // conversation.
    const generationRef = useRef(0);
    const drainRef = useRef<() => void>(() => {});
    const catchUpRef = useRef<(signal: AbortSignal) => Promise<void>>(async () => {});
    const turnCount = useRef(initial ? restoredTurnCount(initial.turnCount, restored) : 0);
    const messagesRef = useRef<ChatMessage[]>([]);

    useEffect(() => {
        messagesRef.current = state.messages;
    }, [state.messages]);
    const [restoredApprovals] = useState(() => approvalKeys(restored));
    const approvalsRef = useRef(restoredApprovals);
    // Set the moment a frame or a read places a card and mirrored into state (setWidgets), so the
    // queue and the state reads see a card before React renders it.
    const widgetsRef = useRef<TurnWidget[]>(state.widgets);
    // Each card that took another's place since the page loaded, mapped to the card it replaced. It
    // is replaced whole, never changed in place, since cardIdentity indexes each map once.
    const [initialReplaced] = useState<Record<string, string>>(() =>
        initial ? replacementsOf(initial.widgets) : {},
    );
    const replacedRef = useRef(initialReplaced);
    const setWidgets = useCallback((next: (widgets: TurnWidget[]) => TurnWidget[]) => {
        const widgets = next(widgetsRef.current);

        if (widgets === widgetsRef.current) return;

        widgetsRef.current = widgets;
        setState((prev) => ({ ...prev, widgets }));
    }, []);
    const recapRef = useRef<RecapSource | null>(
        initial && !initial.sessionId ? recapSource(restored) : null,
    );
    const pendingInterruptRef = useRef<Pause | null>(null);
    // The page turn of the stream that offered the pending pause. The answer's stream continues
    // that turn, so it writes into that turn's reply.
    const pauseTurnRef = useRef(0);
    // The page turn of a card change sent while a pause waits and not yet admitted, or null. Until
    // the harness says whether the change closes the pause, an answer to the pause sends nothing,
    // since an admitted change closes it.
    const unadmittedRef = useRef<number | null>(null);
    // The cards on their way (comingCards.ts). They come from the stream's frames alone, and no
    // save has them.
    const comingRef = useRef<ComingState>(NO_COMING);
    const [coming, setComing] = useState<ComingState>(NO_COMING);
    const takeComing = useCallback((next: ComingState) => {
        if (next === comingRef.current) return;

        comingRef.current = next;
        setComing(next);
    }, []);
    // The latest plan this turn offered, or is waiting on a switch of. A fresh plan.proposed takes
    // its baseline (what the turn's first plan had) and learns which choice its switch moved.
    const turnPlanRef = useRef<PlanState | null>(null);
    // The card an in-flight `edit` turn is changing. The harness answers an edit with a replacement
    // component under a new id, not a component.revised, so the canvas has to retire the original.
    const editingRef = useRef<string | null>(null);
    // Whether the turn streaming is a card change, whose replacement card keeps the old card's turn
    // (see placeCard).
    const unitTurnRef = useRef(false);
    const onCardReplacedRef = useRef(onCardReplaced);

    useEffect(() => {
        onCardReplacedRef.current = onCardReplaced;
    }, [onCardReplaced]);
    const onTitleRef = useRef(onTitle);

    useEffect(() => {
        onTitleRef.current = onTitle;
    }, [onTitle]);
    const cardReplaced = useCallback(
        (from: string, to: string) => {
            lists.drop(from);
            onCardReplacedRef.current?.(from, to);
        },
        [lists],
    );
    // component_id → the revision the page has. A card-scoped turn sends both, and the contract
    // rejects a stale revision.
    const revisionsRef = useRef(restoreCardRevisions(initial));
    // The harness's latest canvas manifest as this page saw it, whose ids are the harness cards the
    // canvas shows. A share's copy has no session, so it shows the canvas it was saved with.
    const canvasRef = useRef<CanvasBaseline | null>(restoreCanvas(initial));
    const [canvas, setCanvas] = useState<CanvasBaseline | null>(
        () => restoreCanvas(initial) ?? initial?.canvas ?? null,
    );
    // Every manifest goes through here, and a late, older one is ignored. While the canvas is
    // legacy (see createLegacyCanvas) the manifest goes to it first.
    const canvasEditsRef = useRef<ReturnType<typeof createCanvasEdits> | null>(null);
    const legacyRef = useRef<LegacyCanvas | null>(null);
    const editFailuresRef = useRef(new WeakMap<MutationOperation[], unknown>());
    // Bumped each time the page leaves a harness session, so an answer to a canvas edit sent to the
    // old session acts on nothing.
    const sessionLeftRef = useRef(0);
    const [localCards, setLocalCards] = useState<LegacyLocal>(NO_LOCAL);
    // Settles the legacy canvas's `produced` read: reattach's state read resolves it with the cards
    // the session's turns drew, or null when the read failed. A legacy canvas takes no manifest
    // before it settles.
    const producedRef = useRef<((cards: ReadonlySet<string> | null) => void) | null>(null);
    const applyManifest = useCallback(
        (manifest: CompositionManifest) => {
            if (legacyRef.current) {
                void legacyRef.current.offer(manifest);

                return;
            }

            const taken = takeManifest(canvasRef.current, manifest);

            setOwedHeld(false);

            if (taken) {
                canvasRef.current = taken.baseline;
                setCanvas(taken.baseline);

                if (taken.local.length > 0) {
                    const owed = owedIds(owedRef.current);

                    setLocalCards({
                        shown: taken.local.filter((id) => !owed.has(id)),
                        hidden: taken.local.filter((id) => owed.has(id)),
                    });
                }
            }
        },
        [setOwedHeld],
    );
    // A legacy canvas that hydrate restored is brought to the harness's manifest once one arrives
    // and reattach has read the cards the session's turns drew, by removing the cards the save hid.
    // Until then it shows the legacy cards and the cards drawn since. A share's copy runs no turn
    // and edits nothing, so it starts none.
    const startLegacy = useCallback(
        (saved: ChatSnapshot, baseline: CanvasBaseline | null) => {
            const session = saved.sessionId;

            producedRef.current = null;

            if (!session || baseline?.compositionId !== null) {
                legacyRef.current = null;

                return;
            }

            const generation = generationRef.current;
            const produced = new Promise<ReadonlySet<string> | null>((resolve) => {
                producedRef.current = resolve;
            });
            const legacy = createLegacyCanvas({
                ids: baseline.ids,
                hidden: legacyHiddenCards(saved, baseline, restoreCardRevisions(saved)),
                pinned: (saved.pinnedIds ?? []).filter((id) => !saved.localIds?.includes(id)),
                produced,
                mutate: (operations, expectedRevision) =>
                    mutateComposition(session, operations, expectedRevision),
                onTake: (manifest) => {
                    if (generationRef.current !== generation) {
                        return;
                    }

                    if (legacyRef.current === legacy) {
                        legacyRef.current = null;
                    }

                    applyManifest(manifest);
                },
                onLocal: (local) => {
                    if (generationRef.current === generation) {
                        setLocalCards(local);
                    }
                },
                onChange: (ids) => {
                    if (generationRef.current === generation) {
                        canvasRef.current = { compositionId: null, revision: -1, ids };
                        setCanvas(canvasRef.current);
                    }
                },
            });

            legacyRef.current = legacy;
        },
        [applyManifest],
    );
    const askedRef = useRef(new Set<number>());
    // A turn the harness ended because the user's change to its plan asked something else. The text
    // goes to the front of the queue as the turn that follows `turnIndex`, so of two pages that
    // send it the harness begins one turn.
    const askNewQuestion = useCallback((turnIndex: number, text: string) => {
        if (askedRef.current.has(turnIndex)) {
            return;
        }

        const queued: QueuedMessage = {
            id: uuid(),
            text,
            fromNewQuestion: turnIndex,
            handedBack: true,
        };

        askedRef.current.add(turnIndex);
        queueRef.current.unshift(queued);
        setState((prev) => ({ ...prev, queued: [queued, ...prev.queued] }));
    }, []);
    // The pin and unpin edits the harness has not answered yet. Each shows at once. Once answered
    // the manifest decides again: the answer's, or for a refused edit the one from before it.
    const [pendingPins, setPendingPins] = useState<PendingPins>(() => new Map());
    const [pendingCards, setPendingCardsState] = useState<PendingCards>(() => new Map());
    const pendingCardsRef = useRef<PendingCards>(pendingCards);
    const setPendingCards = useCallback((update: (prev: PendingCards) => PendingCards) => {
        pendingCardsRef.current = update(pendingCardsRef.current);
        setPendingCardsState(pendingCardsRef.current);
    }, []);
    const shownCardsRef = useRef(shownCards);

    useEffect(() => {
        shownCardsRef.current = shownCards;
    }, [shownCards]);
    // Called when the harness has no session for this conversation: a read or a request said so
    // (isSessionGone), or a new turn was admitted at an index a prompt already has, since `/turn`
    // begins a new conversation under an id the harness lacks and numbers its turns from 1 again.
    // The page leaves the session as a fork leaves the one it copies: the transcript is inherited,
    // chips and offers go, and the harness's cards become local, shown or hidden as the canvas
    // shows them.
    //
    // With `turn`, the page turn of the prompt the new session admitted, that turn and the id stay.
    // Without it the next turn opens a new id with a recap of the transcript, which stops before
    // the prompt of `refused`, since the user sends that prompt again.
    const leaveSession = useCallback(
        (turn?: number, { refused }: { refused?: number } = {}) => {
            const pageIds = shownCardsRef.current?.() ?? [];
            const owed = owedIds(owedRef.current);
            const shownIds = (
                shownCanvas(canvasRef.current, pendingCardsRef.current, pageIds)?.ids ?? pageIds
            ).filter((id) => !owed.has(id));
            const cards = sessionLeftCards(
                canvasRef.current ? shownIds : null,
                widgetsRef.current,
                shownIds,
            );
            const left = (messages: ChatMessage[]) => withoutChips(withSessionLeft(messages, turn));

            sessionLeftRef.current += 1;

            messagesRef.current = left(messagesRef.current);
            widgetsRef.current = withoutCardOffers(widgetsRef.current);

            if (turn === undefined) {
                sessionRef.current = null;
                lists.clear();
                recapRef.current = recapSource(messagesRef.current, refused);
            }

            pendingInterruptRef.current = null;
            turnPlanRef.current = null;

            approvalsRef.current = approvalKeys(messagesRef.current);
            askedRef.current.clear();
            revisionsRef.current.clear();
            canvasRef.current = null;
            setCanvas(null);
            legacyRef.current = null;
            producedRef.current?.(null);
            producedRef.current = null;
            canvasEditsRef.current?.reset();
            setPendingPins(new Map());
            setPendingCards(() => new Map());
            setOwed(() => []);
            removingRef.current.clear();
            awaitingStoredRef.current.clear();
            clearTimeout(owedRetryRef.current.timer);
            owedRetryRef.current.runs = 0;

            if (cards.shown.length > 0 || cards.hidden.length > 0) {
                setLocalCards(cards);
            }

            setState((prev) => sessionLeftChat(prev, turn));
            drainRef.current();
        },
        [lists, setOwed, setPendingCards],
    );
    // A new question the page sent once and the harness never admitted is offered on the reply of
    // the turn that asked it, and goes again only on the user's click. Its unsent prompt leaves the
    // transcript. `droppedRefunds` counts the refunded prompts that leave the transcript, for a
    // guest's meter, which counts refunds on the transcript.
    const [droppedRefunds, setDroppedRefunds] = useState(0);
    const offerNewQuestion = useCallback((turnIndex: number, text: string) => {
        const offer = (messages: ChatMessage[]) => withOfferedQuestion(messages, turnIndex, text);
        const dropped = new Set(offeredQuestionPageTurns(messagesRef.current, turnIndex));
        const { messages: kept, refunds } = withQuestionOffered(
            messagesRef.current,
            turnIndex,
            text,
        );

        while (dropped.has(turnCount.current)) {
            turnCount.current -= 1;
        }

        if (refunds > 0) {
            setDroppedRefunds((prev) => prev + refunds);
        }

        messagesRef.current = kept;
        setState((prev) => ({
            ...prev,
            messages: offer(prev.messages),
            activity:
                dropped.size === 0
                    ? prev.activity
                    : prev.activity.filter((entry) => !dropped.has(entry.turn)),
        }));
    }, []);
    // Sends the user's edit of a harness card (Remove, Pin, Add) to the harness, whose manifest
    // then decides, so the canvas the agent reads matches this one. The edit shows at once. A
    // refusal rolls it back, and one saying the session is gone keeps it, as the cards turn local.
    // Edits go one after another, so a Remove then an Add land in order.
    const syncCanvas = useCallback(
        (operations: MutationOperation[], against?: EditAgainst): Promise<ResendOutcome> => {
            const session = sessionRef.current;

            if (!session) {
                return Promise.resolve('failed');
            }

            const generation = generationRef.current;

            setPendingPins((prev) => withPinsSent(prev, operations));
            setPendingCards((prev) => withCardsSent(prev, operations));

            for (const operation of operations) {
                if (operation.op === 'add') {
                    legacyRef.current?.keep(operation.component_id);
                } else if (operation.op === 'remove') {
                    legacyRef.current?.drop(operation.component_id);
                } else if (operation.op === 'pin') {
                    legacyRef.current?.pin(operation.component_id);
                } else if (operation.op === 'unpin') {
                    legacyRef.current?.unpin(operation.component_id);
                }
            }

            // A Remove is owed until the harness confirms it, and an Add takes the card out of the
            // owed set first, so a late remove cannot take an added card off.
            const removes = operations.flatMap((operation) =>
                operation.op === 'remove' ? [operation.component_id] : [],
            );

            setOwed((prev) =>
                operations.reduce(
                    (owed, operation) =>
                        operation.op === 'remove'
                            ? owe(
                                  owed,
                                  operation.component_id,
                                  knownRevision(
                                      canvasRef.current,
                                      revisionsRef.current,
                                      operation.component_id,
                                  ),
                              )
                            : operation.op === 'add'
                              ? forgive(owed, operation.component_id)
                              : owed,
                    prev,
                ),
            );
            removes.forEach((id) =>
                removingRef.current.set(id, (removingRef.current.get(id) ?? 0) + 1),
            );

            const entries = owedRef.current.filter((entry) => removes.includes(entry.id));

            canvasEditsRef.current ??= createCanvasEdits({
                mutate: (edited, edits, sentAgainst) =>
                    mutateComposition(
                        edited,
                        edits,
                        sentAgainst?.revision,
                        sentAgainst?.compositionId,
                    ),
                // A busy answer while this page's turn runs is sent again until the turn ends.
                ownTurn: () => inFlightRef.current > 0,
                onManifest: applyManifest,
                onFailure: (failedOperations, error) => {
                    editFailuresRef.current.set(failedOperations, error);
                },
            });

            const legacy = legacyRef.current;
            const sessionLeft = sessionLeftRef.current;

            return canvasEditsRef.current
                .enqueue(session, operations, against)
                .then((answered): ResendOutcome => {
                    removes.forEach((id) => {
                        const left = (removingRef.current.get(id) ?? 1) - 1;

                        if (left > 0) {
                            removingRef.current.set(id, left);
                        } else {
                            removingRef.current.delete(id);
                        }
                    });

                    if (
                        generationRef.current !== generation ||
                        sessionLeftRef.current !== sessionLeft
                    ) {
                        return 'failed';
                    }

                    const error = answered ? null : editFailuresRef.current.get(operations);
                    const refusal = error instanceof CompositionRefusal ? error : null;

                    if (refusal && isSessionGone(refusal)) {
                        leaveSession();

                        return 'failed';
                    }

                    setPendingPins((prev) => withPinsSettled(prev, operations));
                    setPendingCards((prev) => withCardsSettled(prev, operations));

                    if (answered) {
                        setOwed((prev) => entries.reduce(confirm, prev));

                        return 'answered';
                    }

                    if (refusal && isStaleRevision(refusal)) {
                        return 'stale';
                    }

                    const removed = refusedRemoves(operations, error);

                    if (removed.length === 0) {
                        if (!(refusal && isNoBlock(refusal))) {
                            console.warn(
                                'Studio: this canvas edit did not reach the harness',
                                operations,
                                error,
                            );
                        }

                        return 'failed';
                    }

                    // A remove refused for a card the manifest had: the harness has taken it off
                    // already, so it goes from the baseline and the next manifest is taken.
                    const next = withoutRemovedCards(canvasRef.current, removed);

                    if (next) {
                        canvasRef.current = next;
                        setCanvas(next);

                        return 'gone';
                    }

                    for (const id of removed) {
                        legacy?.unheld(id);
                    }

                    return 'gone';
                });
        },
        [applyManifest, leaveSession, setOwed, setPendingCards],
    );
    const pins = useMemo(() => shownPins(canvas, pendingPins), [canvas, pendingPins]);
    // With `pausesHoldChanges`, a pause drops the card changes queued behind its turn: the queue
    // loses them now, and the returned update moves them from `queued` to `dropped`.
    const dropQueuedChanges = useCallback(
        (pause: ChangePause) => {
            const { kept, dropped } = pausesHoldChanges
                ? dropChangesForPause(queueRef.current, pause)
                : { kept: queueRef.current, dropped: [] };

            queueRef.current = kept;

            return (prev: ChatState): ChatState =>
                dropped.length === 0
                    ? prev
                    : {
                          ...prev,
                          queued: prev.queued.filter((item) =>
                              kept.some((other) => other.id === item.id),
                          ),
                          dropped: [...prev.dropped, ...dropped],
                      };
        },
        [pausesHoldChanges],
    );
    const offerPlan = useCallback(
        (plan: PlanState) => {
            const drop = dropQueuedChanges('plan');

            pendingInterruptRef.current = { interruptId: plan.interruptId, plan };
            turnPlanRef.current = plan;
            setState((prev) => drop({ ...prev, ...NO_LINE, thinking: false, plan }));
        },
        [dropQueuedChanges],
    );
    const patchWidget = useCallback(
        (id: string, fn: (widget: TurnWidget) => TurnWidget) => {
            setWidgets((widgets) =>
                widgets.map((widget) => (widget.id === id ? fn(widget) : widget)),
            );
        },
        [setWidgets],
    );

    const requestCancel = useCallback((turnIndex: number | null) => {
        const conversation = sessionRef.current;

        if (!conversation) {
            return;
        }

        const cancelled = cancelTurn(conversation, turnIndex);

        chainRef.current = chainRef.current.then(async () => {
            await cancelled;
        });
    }, []);

    // `onRefusal` answers an HTTP refusal, and `onUnreachable` a request that got no response. Each
    // returns true when it has dealt with it, and anything else ends the turn as an error. `onEnd`
    // gets how the stream ended and ends the turn on screen, in place of `endOwn`. A caller with
    // one (a switch, whose harness may re-offer the plan after a Stop) also keeps the frames after
    // Stop, for up to SWITCH_STOP_GRACE_MS. `onSettled` runs once after that end, unless reset or
    // hydrate has left the stream.
    //
    // `metered` marks a turn whose prompt the site's meter gives back on a refusal. `carries` is
    // the harness turn a stream continues. Leaving the conversation does not cancel that turn on
    // the harness, except while `start` carries it (its `control`).
    const stream = useCallback(
        (
            turn: number,
            start: (
                handlers: StreamHandlers,
                signal: AbortSignal,
                control: StreamControl,
            ) => Promise<void>,
            {
                onRefusal,
                onUnreachable,
                onEnd,
                onSettled,
                ready,
                metered = false,
                carries = null,
            }: {
                onRefusal?: (refusal: StreamRefusal) => boolean;
                onUnreachable?: () => boolean;
                onEnd?: (ending: StreamEnding) => void;
                onSettled?: () => void;
                ready?: Promise<unknown> | null;
                metered?: boolean;
                carries?: number | null;
            } = {},
        ) => {
            const controller = new AbortController();
            const generation = generationRef.current;
            let stopped = false;
            let muted = false;
            let harnessError: ToolError | null = null;
            let done = false;
            let failed = false;
            let sent = false;
            let finished = false;
            let stopGrace: ReturnType<typeof setTimeout> | null = null;
            // The session the page left while this stream's request was on its way. Once the
            // harness names the turn it admitted, that turn is cancelled there and the request
            // closes.
            let leftSession: string | null = null;
            const stall = createStallWatch((stalled) => {
                if (generationRef.current === generation && !muted) {
                    setState((prev) => ({ ...prev, stalled }));
                }
            });

            const grace = createWorkingGrace(() => {
                if (generationRef.current === generation && !stopped) {
                    setState((prev) => withLine(prev, WORKING));
                }
            });

            const showLine = (label: string, detail: string | null = null) => {
                if (!stopped) {
                    setState((prev) =>
                        prev.status === label && prev.statusDetail === detail
                            ? prev
                            : withLine(prev, label, detail),
                    );
                }
            };

            const patchActivity = (fn: (entry: ActivityEntry) => ActivityEntry) =>
                setState((prev) => ({
                    ...prev,
                    activity: prev.activity.map((entry) =>
                        entry.turn === turn ? fn(entry) : entry,
                    ),
                }));

            const patchBot = (
                fn: (message: Extract<ChatMessage, { role: 'bot' }>) => ChatMessage,
            ) =>
                setState((prev) => {
                    const messages = withReplyAt(
                        prev.messages,
                        pageTurnReplyAt(prev.messages, turn),
                        fn,
                    );

                    return messages === prev.messages ? prev : { ...prev, messages };
                });

            // Deltas before any step are the agent's preamble, whose first sentence the chat line
            // shows. Deltas after the steps are the answer, which waits in the reply store until a
            // commit (flushReply).
            let sawStep = false;
            let preamble = '';
            const stepLine = createStepLine();

            // The harness's index of the turn this stream carries. A new turn admitted at an index
            // a prompt already has opened a new harness conversation under the same id, so the page
            // leaves the old session first (leaveSession).
            let turnIndex: number | null = null;

            const keyTurn = (index: number) => {
                if (generationRef.current !== generation) {
                    return;
                }

                if (metered && index <= heldTurns(messagesRef.current)) {
                    leaveSession(turn);
                }

                turnIndex = index;
                setState((prev) => {
                    const messages = withHarnessTurn(prev.messages, turn, index);

                    return messages === prev.messages ? prev : { ...prev, messages };
                });
            };

            const handle = (frame: StudioFrame) => {
                if (generationRef.current !== generation) {
                    return;
                }

                // The title belongs to the conversation, so a stopped turn's title counts too.
                if (frame.event === 'session.title') {
                    onTitleRef.current?.(frame.title, true);
                }

                if (muted) {
                    return;
                }

                stall.beat();
                takeComing(comingAfter(comingRef.current, frame, turn));

                switch (frame.event) {
                    case 'message.delta':
                        if (!sawStep) {
                            preamble += frame.text;
                            const label = preambleLine(preamble);

                            if (label) {
                                grace.cancel();
                                showLine(label);
                            }

                            break;
                        }

                        grace.cancel();
                        showLine('Writing the answer');
                        replyStore.append(turn, replyAtRef.current, frame.text);
                        break;
                    case 'message.complete':
                        // The authoritative text replaces the deltas. Pause decisions ("Plan
                        // approved.") show on the status line and do not enter the record.
                        commitReply(turn, (last) => ({ ...last, text: frame.text }));
                        break;
                    case 'activity.step': {
                        sawStep = true;

                        // A step that ends hands the line back to the step still running, else
                        // keeps its label for a grace period and then shows "Working".
                        const line = stepLine(frame);

                        if (line === IDLE) {
                            grace.idle();
                        } else if (line) {
                            grace.cancel();
                            showLine(line.label, line.detail);
                        }

                        const arrived = Date.now();

                        patchActivity((entry) => recordStep(entry, frame, arrived));

                        break;
                    }
                    case 'component.created': {
                        const widget = widgetFromComponent(frame);

                        revisionsRef.current.set(frame.component_id, frame.revision);

                        if (!widget) {
                            break;
                        }

                        // A card that takes over another (the one its frame `replaces`, else the
                        // card this edit turn set out to edit) takes that card's slot, and on a
                        // card change turn its turn.
                        const takeover = {
                            replaces: frame.replaces ?? null,
                            editing: editingRef.current,
                        };
                        const keepTurn = unitTurnRef.current;
                        const from = takenOver(widget.id, takeover);

                        editingRef.current = null;

                        if (from)
                            replacedRef.current = { ...replacedRef.current, [widget.id]: from };

                        legacyRef.current?.keep(widget.id);

                        if (from) {
                            legacyRef.current?.drop(from);

                            // The canvas baseline names the replacement in the same render, so the
                            // canvas never lacks both cards while the manifest frame is on its way.
                            const renamed = withReplacedCard(canvasRef.current, from, widget.id);

                            if (renamed !== canvasRef.current) {
                                canvasRef.current = renamed;
                                setCanvas(renamed);
                            }
                        }

                        setWidgets((widgets) => {
                            const old = from && widgets.find((other) => other.id === from);
                            const kept =
                                old && old.kind !== 'text' && widget.kind !== 'text'
                                    ? { ...widget, planStep: widget.planStep ?? old.planStep }
                                    : widget;

                            const placeholderId = placeholderOf(frame.created_from);

                            return placeCard(
                                widgets,
                                { ...kept, turn, ...(placeholderId && { placeholderId }) },
                                { ...takeover, keepTurn, values: rowValues },
                            );
                        });

                        if (from) {
                            cardReplaced(from, widget.id);
                        }

                        break;
                    }
                    case 'component.revised': {
                        revisionsRef.current.set(frame.component_id, frame.revision);
                        lists.drop(frame.component_id);

                        const revise = (revised: typeof frame) =>
                            patchWidget(revised.component_id, (widget) => ({
                                ...(reviseWidget(widget, revised) as TurnWidget),
                                turn: widget.turn,
                            }));

                        if (frame.payload) {
                            revise(frame);
                        } else {
                            // The card keeps what it shows until the revision's payload is read by
                            // id. A newer revision, or a reset, makes the read stale.
                            void fetchComponentRevision(frame.component_id, frame.revision).then(
                                (read) => {
                                    if (
                                        read &&
                                        generationRef.current === generation &&
                                        revisionsRef.current.get(frame.component_id) ===
                                            frame.revision
                                    ) {
                                        revise({ ...frame, ...read });
                                    }
                                },
                            );
                        }

                        break;
                    }
                    case 'plan.proposed': {
                        stall.stop();
                        grace.cancel();
                        flushReply(turn);
                        pauseTurnRef.current = turn;
                        offerPlan(planFromFrame(frame, turnPlanRef.current ?? undefined));

                        if (haltRef.current === halt) {
                            haltRef.current = null;
                        }

                        release();
                        break;
                    }
                    case 'plan.approved': {
                        // Comes first on the approve's stream, so the reply it writes into is the
                        // transcript's last message. A resume and an /interrupt retry open with the
                        // approvals the turn already took, which are ignored by revision
                        // (takeApproval).
                        const approved = takeApproval(frame, turnIndex, approvalsRef.current);

                        if (!approved) {
                            break;
                        }

                        const approvedAt = Date.now();

                        setState((prev) => ({
                            ...prev,
                            messages: withApprovedPlan(
                                prev.messages,
                                approved,
                                pageTurnReplyAt(prev.messages, turn),
                            ),
                            activity: prev.activity.map((entry) =>
                                entry.turn === turn ? recordApproval(entry, approvedAt) : entry,
                            ),
                        }));
                        break;
                    }
                    case 'plan.versioned':
                        break;
                    case 'elicitation.request': {
                        const clarify = clarifyFromFrame(frame);

                        stall.stop();
                        grace.cancel();
                        flushReply(turn);
                        pauseTurnRef.current = turn;
                        pendingInterruptRef.current = questionPause(
                            clarify,
                            pendingInterruptRef.current,
                        );

                        const drop = dropQueuedChanges('question');

                        setState((prev) =>
                            drop(withQuestion({ ...prev, ...NO_LINE, thinking: false }, clarify)),
                        );
                        release();
                        break;
                    }
                    case 'suggestions': {
                        const { followups, chips } = splitSuggestions(frame.items);

                        if (followups.length > 0 || chips.length > 0) {
                            patchBot((last) => ({
                                ...last,
                                ...(followups.length > 0 && { followups }),
                                ...(chips.length > 0 && { chips }),
                            }));
                        }

                        break;
                    }
                    case 'composition.updated':
                        // The whiteboard keeps its layout. A manifest only says which cards are on
                        // the canvas.
                        applyManifest(frame.manifest);
                        break;
                    case 'error':
                        stall.stop();
                        grace.cancel();
                        harnessError = frame.error;
                        finish();
                        break;
                    case 'done':
                        stall.stop();
                        grace.cancel();
                        done = true;

                        if (frame.composition) {
                            applyManifest(frame.composition);
                        }

                        if (frame.new_question) {
                            const question = frame.new_question;
                            const origin = turnIndex;

                            setState((prev) => {
                                const messages = withNewQuestion(
                                    prev.messages,
                                    question,
                                    pageTurnReplyAt(prev.messages, turn),
                                );

                                return {
                                    ...prev,
                                    messages:
                                        origin === null
                                            ? withFollowup(messages, null, question)
                                            : messages,
                                };
                            });

                            if (origin !== null) {
                                askNewQuestion(origin, question);
                            }
                        }

                        finish();
                        break;
                }
            };

            const carryOut = (action: StopAction) => {
                if (leftSession !== null) {
                    if (action.cancel === 'now') {
                        void cancelTurn(leftSession, admission.turnIndex());
                    }

                    leftSession = null;
                    controller.abort();

                    return;
                }

                if (generationRef.current !== generation) {
                    return;
                }

                if (action.refunded) {
                    setState((prev) => ({ ...prev, messages: withRefundedPrompt(prev.messages) }));
                }

                if (action.cancel === 'now') {
                    requestCancel(admission.turnIndex());
                }

                if (stopGrace !== null) {
                    clearTimeout(stopGrace);
                    stopGrace = null;
                }

                if (action.abort === 'now') {
                    controller.abort();
                } else {
                    stopGrace = setTimeout(
                        () => controller.abort(),
                        onEnd ? SWITCH_STOP_GRACE_MS : STOP_GRACE_MS,
                    );
                }
            };

            // Stop ends the turn on screen at once and keeps what arrived. The stream is read until
            // the harness ends it, so the request counts as in flight and queued sends wait until
            // the conversation is free. A caller that ends the turn itself keeps the frames. A Stop
            // before the request left, or while it waits on another stream, sends nothing more.
            // A Stop after the request left asks the harness to cancel the turn as soon as it has
            // named it (stopAction), and only once: a second cancel on a switch would end the stream
            // before the harness re-offers the plan.
            const halt = () => {
                if (stopped || generationRef.current !== generation) {
                    return;
                }

                const action = admission.stop(metered);

                stopped = true;
                grace.cancel();
                carryOut(action);
                takeComing(comingStopped(comingRef.current, turn));

                if (onEnd) {
                    if (action.abort === 'now') {
                        if (haltRef.current === halt) {
                            haltRef.current = null;
                        }

                        finish();

                        return;
                    }

                    setState((prev) => withLine(prev, 'Stopping'));

                    return;
                }

                muted = true;
                stall.stop();
                flushReply(turn);

                setState((prev) => {
                    const messages = withReplyAt(
                        prev.messages,
                        pageTurnReplyAt(prev.messages, turn),
                        (reply) =>
                            reply.text ? reply : { ...reply, text: stoppedReply(preamble) },
                    );

                    return endTurn({ ...prev, messages }, turn, 'skipped');
                });
            };

            // The end of a turn without `onEnd`. A stream that paused leaves the turn open, and one
            // the user stopped ended on screen at the Stop.
            const endOwn = (ending: StreamEnding) => {
                if (ending.stopped) {
                    return;
                }

                const detail = ending.error?.detail;

                if (detail !== undefined) {
                    setState((prev) => {
                        const messages = withReplyAt(
                            prev.messages,
                            pageTurnReplyAt(prev.messages, turn),
                            (reply) => (reply.text ? reply : { ...reply, text: `_${detail}_` }),
                        );

                        return endTurn(
                            { ...prev, messages },
                            turn,
                            'failed',
                            hasAnswer(prev.messages, turn),
                        );
                    });
                } else if (ending.failed || ending.done) {
                    setState((prev) => endTurn(prev, turn, ending.failed ? 'failed' : undefined));
                }
            };

            const release = () => {
                if (runningRef.current === running) {
                    runningRef.current = null;
                }
            };

            const finish = () => {
                release();

                if (!finished) {
                    finished = true;
                    flushReply(turn);

                    if (generationRef.current === generation) {
                        takeComing(comingEnded(comingRef.current));
                    }

                    (onEnd ?? endOwn)({ error: harnessError, done, stopped, failed, sent });
                    onSettled?.();
                }
            };

            // A refusal of a stream that reset or hydrate left, or that the user stopped, is
            // dropped. A switch the user stopped then ends as stopped (its `onEnd`), since the
            // cancel has made the live card's buttons useless. A refusal saying the session is gone
            // leaves it (leaveSession). That one, and a guest's refusal on a conversation an
            // account owns, end a turn without `onEnd` with a note saying what to do.
            const refuse = (refusal: StreamRefusal): boolean => {
                if (generationRef.current !== generation) {
                    return true;
                }

                if (metered) {
                    setState((prev) => ({ ...prev, messages: withRefundedPrompt(prev.messages) }));
                }

                const gone = isSessionGone(refusal);

                if (gone) {
                    leaveSession(undefined, { refused: turn });
                }

                if (muted || stopped) {
                    return true;
                }

                const note = gone
                    ? SESSION_GONE_NOTE
                    : isSignInRequired(refusal)
                      ? SIGN_IN_NOTE
                      : isConversationUnconvertible(refusal)
                        ? UNCONVERTIBLE_NOTE
                        : null;

                if (note === null || onEnd) {
                    return onRefusal?.(refusal) ?? false;
                }

                failWith(note);

                return true;
            };
            const failWith = (note: string) => {
                flushReply(turn);
                setState((prev) => {
                    const messages = withReplyAt(
                        prev.messages,
                        pageTurnReplyAt(prev.messages, turn),
                        (reply) => (reply.text ? reply : { ...reply, text: note }),
                    );

                    return endTurn(
                        { ...prev, messages },
                        turn,
                        'failed',
                        hasAnswer(prev.messages, turn),
                    );
                });
            };
            const sessionGone = () => {
                if (generationRef.current !== generation) {
                    return;
                }

                leaveSession(undefined, { refused: turn });

                if (!muted && !stopped) {
                    failWith(SESSION_GONE_NOTE);
                }
            };
            let heldLine: ChatLine | null = null;
            const busy = (seconds: number | null) => {
                if (generationRef.current !== generation || stopped) {
                    return;
                }

                setState((prev) => {
                    const next = busyWaitLine(lineOf(prev), heldLine, seconds);

                    heldLine = next.held;

                    return withChatLine(prev, next.line);
                });
            };
            const unreachable = (): boolean =>
                generationRef.current !== generation ||
                muted ||
                stopped ||
                (onUnreachable?.() ?? false);
            const admission = watchAdmission(
                {
                    onFrame: handle,
                    onTurnIndex: keyTurn,
                    onKeepAlive: stall.beat,
                    onRefusal: refuse,
                    onUnreachable: unreachable,
                    onBusyWait: busy,
                    onSessionGone: sessionGone,
                },
                { onStopChange: carryOut, admittedTurn: carries },
            );
            let own = carries === null;
            const control: StreamControl = {
                stopped: () => stopped,
                carry: (carried) => {
                    own = carried;
                },
            };
            const running: RunningStream = {
                leave: (session) => {
                    if (!own) {
                        return false;
                    }

                    const action = admission.stop(metered);

                    if (action.cancel === 'now') {
                        void cancelTurn(session, admission.turnIndex());
                    }

                    if (action.cancel !== 'on-admit') {
                        return false;
                    }

                    leftSession = session;

                    return true;
                },
            };

            // The controller is published when the request starts, so reset aborts the fetch that
            // is running, not one still waiting here. A switch's halt is published at once when no
            // stream has Stop, so a Stop while it waits skips its request. A resume has no such
            // halt: it has already cleared its card, so skipping its request would lose the
            // approval while the pause waits.
            if (onEnd && haltRef.current === null) {
                haltRef.current = halt;
            }

            inFlightRef.current += 1;
            chainRef.current = chainRef.current
                .then(async () => {
                    if (generationRef.current !== generation || stopped) {
                        return;
                    }

                    abortRef.current = controller;
                    haltRef.current = halt;
                    runningRef.current = running;

                    if (ready) {
                        await Promise.race([
                            ready.catch(() => {}),
                            new Promise((resolve) =>
                                controller.signal.addEventListener('abort', resolve),
                            ),
                        ]);

                        if (generationRef.current !== generation || controller.signal.aborted) {
                            return;
                        }
                    }

                    sent = true;
                    admission.start();
                    stall.beat();

                    return start(admission.handlers, controller.signal, control)
                        .catch((error: Error) => {
                            if (
                                error.name !== 'AbortError' &&
                                generationRef.current === generation
                            ) {
                                failed = true;
                            }
                        })
                        .then(() => {
                            stall.stop();

                            return done && generationRef.current === generation
                                ? catchUpRef.current(controller.signal)
                                : undefined;
                        })
                        .catch((error: unknown) => {
                            console.error('studio: the read at the end of a turn failed', error);
                        });
                })
                .finally(() => {
                    stall.stop();
                    grace.cancel();

                    if (stopGrace !== null) {
                        clearTimeout(stopGrace);
                    }

                    if (haltRef.current === halt) {
                        haltRef.current = null;
                    }

                    release();

                    if (generationRef.current !== generation) {
                        return;
                    }

                    finish();

                    inFlightRef.current -= 1;

                    // A stream that broke mid-way says nothing about whether the harness has let go
                    // of the conversation, so the queue waits until the user acts again.
                    if (!failed) {
                        drainRef.current();
                    }
                });
        },
        [
            applyManifest,
            askNewQuestion,
            cardReplaced,
            commitReply,
            dropQueuedChanges,
            flushReply,
            leaveSession,
            lists,
            offerPlan,
            patchWidget,
            replyStore,
            requestCancel,
            setWidgets,
            takeComing,
        ],
    );

    // During a pause a new turn also waits behind turns already queued, so it cannot overtake them.
    // Returns whether the turn was queued.
    const holdTurn = useCallback((item: Omit<QueuedMessage, 'id'>): boolean => {
        if (
            inFlightRef.current === 0 &&
            (queueRef.current.length === 0 || pendingInterruptRef.current === null)
        ) {
            return false;
        }

        const queued: QueuedMessage = { id: uuid(), ...item };

        queueRef.current.push(queued);
        setState((prev) => ({ ...prev, queued: [...prev.queued, queued] }));

        return true;
    }, []);

    // Opens a turn on screen. A new turn on a paused conversation abandons the pause (the
    // contract's rule), so its card goes too. A card change keeps the pause (`keepPause`) until the
    // harness admits its turn, since the harness refuses some changes before any turn opens and the
    // pause then still waits.
    const startTurn = useCallback(
        (user: ChatMessage & { role: 'user' }, line: string, { keepPause = false } = {}) => {
            const conversation = sessionRef.current ?? uuid();

            sessionRef.current = conversation;
            turnCount.current += 1;
            const turn = turnCount.current;

            if (!keepPause) {
                pendingInterruptRef.current = null;
                turnPlanRef.current = null;
            }

            editingRef.current = null;
            unitTurnRef.current = false;
            setState((prev) => ({
                ...withLine(prev, line),
                messages: [...prev.messages, { ...user, turn }, { role: 'bot', text: '' }],
                activity: [
                    ...prev.activity,
                    { turn, prompt: user.text, startedAt: Date.now(), tools: [] },
                ],
                thinking: true,
                ...(!keepPause && { clarify: null, plan: null }),
            }));

            return { turn, conversation };
        },
        [],
    );
    const dropPause = useCallback(() => {
        pendingInterruptRef.current = null;
        turnPlanRef.current = null;
        setState((prev) =>
            prev.clarify || prev.plan ? { ...prev, clarify: null, plan: null } : prev,
        );
    }, []);

    // A new question the harness refused because a later turn began first leaves the transcript
    // with its empty reply. A page that reads state then reads in the turns it lacks (reattach),
    // and a guest's keeps the question offered on the turn's reply. The prompt leaves refunded, as
    // the site's meter gave it back.
    const reattachRef = useRef<() => void>(() => {});
    const readsStateRef = useRef(readsState);

    useEffect(() => {
        readsStateRef.current = readsState;
    }, [readsState]);

    const dropMovedQuestion = useCallback((turn: number, turnIndex: number, text: string) => {
        const reads = readsStateRef.current;
        const moved = (messages: ChatMessage[]) =>
            withMovedQuestion(messages, turnIndex, text, reads).messages;
        const { messages: kept, refunds } = withMovedQuestion(
            messagesRef.current,
            turnIndex,
            text,
            reads,
        );

        if (turnCount.current === turn) {
            turnCount.current -= 1;
        }

        if (refunds > 0) {
            setDroppedRefunds((prev) => prev + refunds);
        }

        messagesRef.current = kept;
        setState((prev) => ({
            ...prev,
            ...NO_LINE,
            thinking: false,
            messages: moved(prev.messages),
            activity: prev.activity.filter((entry) => entry.turn !== turn),
        }));

        if (reads) {
            reattachRef.current();
        }
    }, []);

    // `fromNewQuestion` is the harness turn whose new question this sends. The request names that
    // turn as the one it follows, so a turn another page began first refuses it `turn_moved`. A
    // send the harness never admits is offered for the user to send, and not sent again by itself
    // (offerNewQuestion).
    const send = useCallback(
        (
            message: string,
            card?: CardTarget,
            seeds?: Seed[],
            asked?: number,
            source?: PromptSource,
        ) => {
            const text = message.trim();
            const fromNewQuestion =
                asked ??
                (card || seeds ? undefined : offeredQuestionTurn(messagesRef.current, text));

            if (!text || holdTurn({ text, card, seeds, fromNewQuestion, source })) {
                return;
            }

            const { turn, conversation } = startTurn(
                {
                    role: 'user',
                    text,
                    ...(card?.title && { card: { title: card.title } }),
                    ...(card && { cardId: card.componentId }),
                    ...(fromNewQuestion !== undefined && { fromNewQuestion }),
                },
                OPENING,
            );
            const quoted = recapRef.current;
            const recapping =
                quoted &&
                Promise.resolve(recapOf?.(quoted.messages) ?? quoted.messages).then((messages) =>
                    sessionRecap(messages, quoted.refused),
                );

            editingRef.current = card?.intent === 'edit' ? card.componentId : null;

            const revision = card ? revisionsRef.current.get(card.componentId) : undefined;
            const componentRef =
                card && revision
                    ? {
                          component_id: card.componentId,
                          revision,
                          intent: card.intent,
                      }
                    : undefined;

            const run = async (
                handlers: StreamHandlers,
                signal: AbortSignal,
                afterTurn?: number,
            ) => {
                const recap = recapping && (await recapping);

                return runTurn(
                    conversation,
                    recap ? `${recap.text}${text}` : text,
                    {
                        ...handlers,
                        onTurnIndex: (index) => {
                            if (recapRef.current === quoted) recapRef.current = null;

                            handlers.onTurnIndex?.(index);
                        },
                    },
                    signal,
                    {
                        ...(componentRef && { component_ref: componentRef }),
                        ...(recap && { authored: { message: text, earlier: recap.questions } }),
                        ...handoffExtras(seeds, source),
                        ...(afterTurn !== undefined && { after_turn: afterTurn }),
                    },
                    askRef.current,
                );
            };

            const generation = generationRef.current;
            let admitted = false;
            let moved = false;

            stream(
                turn,
                (handlers, signal) => {
                    if (fromNewQuestion === undefined) {
                        return whileBusy((busy) => run(busy, signal), handlers, signal);
                    }

                    return sendNewQuestion({
                        turnIndex: fromNewQuestion,
                        send: (afterTurn, busy) => run(busy, signal, afterTurn),
                        handlers: {
                            ...handlers,
                            onTurnIndex: (index) => {
                                admitted = true;
                                handlers.onTurnIndex?.(index);
                            },
                        },
                        signal,
                        onMoved: () => {
                            moved = true;

                            if (generationRef.current === generation) {
                                dropMovedQuestion(turn, fromNewQuestion, text);
                            }
                        },
                    });
                },
                {
                    metered: true,
                    ready: recapping,
                    ...(fromNewQuestion !== undefined && {
                        onSettled: () => {
                            if (!admitted && !moved && generationRef.current === generation) {
                                offerNewQuestion(fromNewQuestion, text);
                            }
                        },
                    }),
                },
            );
        },
        [dropMovedQuestion, holdTurn, offerNewQuestion, recapOf, startTurn, stream],
    );

    const unqueue = useCallback(
        (id: string) => {
            const item = queueRef.current.find((other) => other.id === id);

            queueRef.current = queueRef.current.filter((other) => other.id !== id);
            setState((prev) => ({
                ...prev,
                queued: prev.queued.filter((other) => other.id !== id),
            }));

            if (item?.fromNewQuestion !== undefined) {
                offerNewQuestion(item.fromNewQuestion, item.text);
            }
        },
        [offerNewQuestion],
    );

    // A switch's stream, while `waiting` is the pending plan. A fresh plan.proposed, its
    // `switch_failed` included, replaces the card through the stream. After Stop the frames are
    // still read, so the plan the harness re-offers on cancel ends the switch. A stream that ends
    // without a plan ends the card read-only.
    //
    // `refuse` gives the card for a refusal, which stays up when live and is the read-only end
    // otherwise. `unreached` and `unsent` give the live card for a request that never reached the
    // harness and one stopped before it started.
    const streamSwitch = useCallback(
        (
            turn: number,
            waiting: PlanState,
            start: (handlers: StreamHandlers, signal: AbortSignal) => Promise<void>,
            {
                refuse,
                unreached,
                unsent,
            }: {
                refuse?: (refusal: StreamRefusal) => PlanState;
                unreached?: () => PlanState;
                unsent?: () => PlanState;
            } = {},
        ) => {
            let refused: PlanState | null = null;

            stream(turn, start, {
                onRefusal:
                    refuse &&
                    ((refusal) => {
                        const card = refuse(refusal);

                        if (card.live) {
                            offerPlan(card);
                        } else {
                            refused = card;
                        }

                        return true;
                    }),
                onUnreachable:
                    unreached &&
                    (() => {
                        offerPlan(unreached());

                        return true;
                    }),
                onEnd: ({ error, stopped, sent }) => {
                    if (pendingInterruptRef.current?.plan !== waiting) {
                        return;
                    }

                    if (!sent && unsent) {
                        offerPlan(unsent());

                        return;
                    }

                    const { plan: ended, activity } = endedSwitch(waiting, {
                        error,
                        stopped,
                        refused,
                    });

                    pendingInterruptRef.current = null;
                    turnPlanRef.current = null;
                    setState((prev) => {
                        const after = switchEnded(prev, waiting, ended);

                        return after === prev
                            ? prev
                            : endTurn(after, turn, activity, hasAnswer(prev.messages, turn));
                    });
                },
            });
        },
        [offerPlan, stream],
    );

    // Continues a paused turn on /interrupt. `answer` is what the user chose or wrote, which enters
    // the transcript. An approve sent from an out-of-date card is refused with the current card, to
    // be answered again. The answer to a question a switch's replan asked puts the waiting card
    // back and resumes as the switch (streamSwitch).
    const resume = useCallback(
        (
            reply: ClarifyReply | Pick<InterruptResponse, 'decision' | 'plan_revision'>,
            note: string | null,
            answer?: string,
            asked?: string,
        ) => {
            const conversation = sessionRef.current;
            const pending = pendingInterruptRef.current;
            const after = answeredPause(pending);
            const turn = pauseTurnRef.current;

            if (!conversation) {
                pendingInterruptRef.current = null;
                setState((prev) => ({
                    ...prev,
                    ...NO_LINE,
                    thinking: false,
                    clarify: null,
                    plan: null,
                }));

                return;
            }

            pendingInterruptRef.current = after;

            setState((prev) => ({
                // The user's answer stays in the transcript once, before the paused turn's reply: a
                // repeated click finds no pause left to answer.
                ...withLine(prev, note ? plainTextFromNote(note) : 'Thinking'),
                messages:
                    answer && pending
                        ? withAnswer(
                              prev.messages,
                              answer,
                              pageTurnReplyAt(prev.messages, turn),
                              asked,
                          )
                        : prev.messages,
                thinking: true,
                clarify: null,
                plan: after?.plan ?? null,
            }));

            if (!pending) {
                return;
            }

            const start = (handlers: StreamHandlers, signal: AbortSignal) =>
                runInterrupt(
                    conversation,
                    pending.interruptId,
                    reply,
                    handlers,
                    signal,
                    askRef.current,
                );

            if (after?.plan) {
                streamSwitch(turn, after.plan, start);

                return;
            }

            stream(turn, start, {
                onRefusal: (refusal) => {
                    const current = stalePlan(refusal, pending?.plan);

                    if (current) {
                        offerPlan(current);
                    }

                    return current !== null;
                },
            });
        },
        [offerPlan, stream, streamSwitch],
    );

    const answerClarify = useCallback(
        (answers: ClarifyAnswers) => {
            const clarify = pendingInterruptRef.current?.clarify;

            if (!clarify || unadmittedRef.current !== null) {
                return;
            }

            const note = clarifyNote(clarify, answers);

            resume(
                clarifyReply(clarify, answers),
                `_${note}_`,
                clarifyAnswer(clarify, answers),
                clarify.questions.map((question) => question.question).join(' '),
            );
        },
        [resume],
    );

    // Sends an explicit skip when the elicitation permits one, and the agent continues on its
    // default. Otherwise it only dismisses the picker: the turn stays paused and the next message
    // abandons it.
    const skipClarify = useCallback(() => {
        const pending = pendingInterruptRef.current;

        if (pending?.clarify?.skippable) {
            resume({ decision: 'skip' }, '_Skipped._');

            return;
        }

        pendingInterruptRef.current = null;
        setState((prev) => ({ ...prev, clarify: null }));
        drainRef.current();
    }, [resume]);

    const respondPlan = useCallback(
        (decision: 'approve' | 'amend' | 'reject', payload?: string) => {
            if (!pendingInterruptRef.current?.plan || unadmittedRef.current !== null) {
                return;
            }

            const note =
                decision === 'approve'
                    ? '_Plan approved._'
                    : decision === 'reject'
                      ? '_Plan rejected._'
                      : `_Change requested: ${payload ?? ''}_`;

            resume(
                decision === 'approve'
                    ? approveReply(pendingInterruptRef.current?.plan)
                    : { decision, ...(decision === 'amend' ? { payload } : {}) },
                note,
                decision === 'amend' ? payload : undefined,
            );
        },
        [resume],
    );

    // An option picked on the plan card. The card stays, its controls waiting, until the harness
    // re-offers the plan. The page sets no deadline, since a planner decision's replan takes tens
    // of seconds. A refusal that leaves the pause alone keeps the card live, a stale one is
    // answered with the current card, and any other ends the card read-only. A request that never
    // reached the harness keeps the card live, with "Try again".
    const switchChoice = useCallback(
        (choiceId: string, optionId: string) => {
            const conversation = sessionRef.current;
            const pending = pendingInterruptRef.current;
            const plan = pending?.plan;
            const reply = plan ? switchReply(plan, choiceId, optionId) : null;

            if (!conversation || !pending || !plan || !reply || unadmittedRef.current !== null) {
                return;
            }

            const label = optionLabel(plan.decisions, choiceId, optionId);
            const turn = pauseTurnRef.current;

            // The pause stays pending with the waiting plan, so switchReply refuses a second pick
            // while it waits.
            const waiting = startSwitch(plan, { choiceId, optionId });

            pendingInterruptRef.current = { interruptId: pending.interruptId, plan: waiting };
            turnPlanRef.current = waiting;
            setState((prev) => ({
                ...withLine(prev, switchLine(choiceId, label)),
                thinking: true,
                plan: waiting,
            }));

            streamSwitch(
                turn,
                waiting,
                (handlers, signal) =>
                    runInterrupt(
                        conversation,
                        pending.interruptId,
                        reply,
                        handlers,
                        signal,
                        askRef.current,
                    ),
                {
                    refuse: (refusal) => {
                        if (!refusal.error && refusal.detail) {
                            console.warn('Studio: a switch was refused', refusal);
                        }

                        return refusedSwitch(waiting, refusal);
                    },
                    unreached: () => unreachableSwitch(waiting),
                    unsent: () => stoppedQueuedSwitch(waiting),
                },
            );
        },
        [streamSwitch],
    );

    // A clicked `apply_choice` chip runs a turn with the chip's choice and no message. A refused
    // one leaves the reply saying why, with the answer's other chips.
    const applyChoice = useCallback(
        (chip: ApplyChoiceSuggestion) => {
            if (holdTurn({ text: chipAction(chip), chip })) {
                return;
            }

            const { turn, conversation } = startTurn(
                { role: 'user', text: chipAction(chip), chip: true },
                chipLine(chip),
            );

            stream(
                turn,
                (handlers, signal) =>
                    whileBusy(
                        (busyHandlers) =>
                            runApplyChoice(
                                conversation,
                                chip,
                                busyHandlers,
                                signal,
                                askRef.current,
                            ),
                        handlers,
                        signal,
                    ),
                {
                    metered: true,
                    onRefusal: (refusal) => {
                        const detail = chipRefusalDetail(refusal);

                        if (detail === null) {
                            return false;
                        }

                        setState((prev) =>
                            endTurn(
                                { ...prev, messages: withRefusedChip(prev.messages, chip, detail) },
                                turn,
                                'failed',
                                hasAnswer(prev.messages, turn),
                            ),
                        );

                        return true;
                    },
                },
            );
        },
        [holdTurn, startTurn, stream],
    );

    // A card change: a turn that redraws one card with no message and no model reply. The harness
    // redraws the card under a new id that `replaces` the old one. A change asked while a request
    // is in flight waits in the queue. A refusal leaves the reply saying why, and a stale one
    // clears the card's offer (`clearStale`). Returns whether the change went or was queued.
    const applyEdit = useCallback(
        ({
            text,
            title,
            componentId,
            edit,
            line,
            queued,
            run,
            refusalDetail,
            clearStale,
        }: {
            text: string;
            title: string;
            componentId: string;
            edit: NonNullable<Extract<ChatMessage, { role: 'user' }>['edit']>;
            line: string;
            queued: Pick<QueuedMessage, 'unit' | 'change'>;
            run: (
                conversation: string,
                handlers: StreamHandlers,
                signal: AbortSignal,
            ) => Promise<void>;
            refusalDetail: (refusal: StreamRefusal) => { detail: string; stale: boolean } | null;
            clearStale: (widget: TurnWidget) => TurnWidget;
        }): boolean => {
            if (changeHoldRef.current !== null) return false;

            const card = { title };

            setState((prev) =>
                prev.dropped.length === 0
                    ? prev
                    : {
                          ...prev,
                          dropped: prev.dropped.filter(
                              (item) =>
                                  item.card !== edit.card ||
                                  item.row !== edit.row ||
                                  item.role !== edit.role,
                          ),
                      },
            );

            if (
                holdTurn({
                    text,
                    card: { componentId, intent: 'edit', ...card },
                    ...queued,
                })
            ) {
                return true;
            }

            const { turn, conversation } = startTurn(
                { role: 'user', text, card, cardId: componentId, edit },
                line,
                {
                    keepPause: true,
                },
            );

            editingRef.current = componentId;
            unitTurnRef.current = true;

            if (pendingInterruptRef.current) unadmittedRef.current = turn;

            const settleAdmission = () => {
                if (unadmittedRef.current === turn) unadmittedRef.current = null;
            };

            // The turn counts as admitted once the harness names it or, when it names none, once a
            // frame other than an error arrives: a request that failed before any turn opened ends
            // in an error frame. A page that moved on to another conversation, or left this one's
            // session, keeps its pause.
            let admitted = false;
            const generation = generationRef.current;
            const sessionLeft = sessionLeftRef.current;
            const admit = () => {
                if (admitted) return;

                admitted = true;
                settleAdmission();

                if (
                    generationRef.current === generation &&
                    sessionLeftRef.current === sessionLeft
                ) {
                    dropPause();
                }
            };

            stream(
                turn,
                (handlers, signal) =>
                    whileBusy(
                        (busyHandlers) => run(conversation, busyHandlers, signal),
                        {
                            ...handlers,
                            onTurnIndex: (index) => {
                                admit();
                                handlers.onTurnIndex?.(index);
                            },
                            onFrame: (frame) => {
                                if (frame.event !== 'error') admit();

                                handlers.onFrame(frame);
                            },
                        },
                        signal,
                    ),
                {
                    metered: true,
                    // The change's card and turn kind end with its stream, so a later stream that
                    // starts no turn (the answer to a plan the change kept waiting) places its
                    // cards as new ones.
                    onSettled: () => {
                        settleAdmission();

                        if (turnCount.current === turn) {
                            editingRef.current = null;
                            unitTurnRef.current = false;
                        }
                    },
                    onRefusal: (refusal) => {
                        const refused = refusalDetail(refusal);

                        if (refused === null) {
                            return false;
                        }

                        if (refused.stale) {
                            patchWidget(componentId, clearStale);
                        }

                        setState((prev) => {
                            const messages = prev.messages.slice();
                            const last = messages.at(-1);

                            const code = changeRefusalCode(refusal);

                            if (last?.role === 'bot' && !last.text) {
                                messages[messages.length - 1] = {
                                    ...last,
                                    text: `_${refused.detail}_`,
                                    ...(code && { refusal: code }),
                                };
                            }

                            return endTurn(
                                { ...prev, messages },
                                turn,
                                'failed',
                                hasAnswer(prev.messages, turn),
                            );
                        });

                        return true;
                    },
                },
            );

            return true;
        },
        [dropPause, holdTurn, patchWidget, startTurn, stream],
    );

    const applyUnit = useCallback(
        (change: CardUnitChange) =>
            applyEdit({
                text: changeUnitText(change),
                title: change.title,
                componentId: change.request.component_id,
                edit: { card: change.request.component_id, row: 'unit' },
                line: `Switching to ${changeUnitText(change)}`,
                queued: { unit: change },
                run: (conversation, handlers, signal) =>
                    runApplyUnit(conversation, change.request, handlers, signal, askRef.current),
                refusalDetail: (refusal) => {
                    const detail = unitRefusalDetail(refusal);

                    return detail === null ? null : { detail, stale: unitRefusalStale(refusal) };
                },
                clearStale: (widget) =>
                    widget.kind === 'text' ? widget : { ...widget, unitChange: undefined },
            }),
        [applyEdit],
    );

    const applyChange = useCallback(
        (change: CardChangeRequest) =>
            applyEdit({
                text: change.words,
                title: change.title,
                componentId: change.request.component_id,
                edit: {
                    card: change.request.component_id,
                    row: change.row,
                    ...(change.role !== undefined && { role: change.role }),
                },
                line: `Redrawing for ${change.words}`,
                queued: { change },
                run: (conversation, handlers, signal) =>
                    runApplyChange(conversation, change.request, handlers, signal, askRef.current),
                refusalDetail: (refusal) => {
                    const detail = changeRefusalDetail(refusal);

                    return detail === null ? null : { detail, stale: changeRefusalStale(refusal) };
                },
                clearStale: (widget) =>
                    widget.kind === 'text' ? widget : { ...widget, cardChanges: undefined },
            }),
        [applyEdit],
    );

    // The places role `role` of card `componentId` can change to. Callers share a read, and each
    // passes `signal` to leave it: its promise then rejects, and the read stops once every caller
    // has left.
    const placeOptions = useCallback(
        (componentId: string, role: string, signal?: AbortSignal): Promise<PlaceOptionsRead> => {
            const conversation = sessionRef.current;

            if (!conversation) {
                return Promise.resolve({
                    kind: 'failed',
                    status: null,
                    code: null,
                    detail: null,
                    retry: false,
                });
            }

            return lists.read(
                {
                    conversation,
                    componentId,
                    // It can be ahead of the card on screen while a revision's payload is read, and
                    // a picker open on that card closes once the card redraws. Revision 0 matches
                    // no card.
                    revision: revisionsRef.current.get(componentId) ?? 0,
                    role,
                },
                signal,
            );
        },
        [lists],
    );

    const admitHandedBackRef = useRef(admitHandedBack);

    useEffect(() => {
        admitHandedBackRef.current = admitHandedBack;
    }, [admitHandedBack]);

    // The queue waits while a plan or question does, since a new turn would abandon the pause. A
    // handed-back question goes through the page's prompt gate, which the user's prompts passed
    // when they were queued. One the gate refuses is offered on its turn's reply.
    useEffect(() => {
        // The latest of card `id`'s replacements the canvas shows, read from what the frames
        // applied so far placed. Null once the chain left the canvas. A legacy canvas names no
        // cards here, so every card counts.
        const standingCard = (id: string): TurnWidget | null => {
            const shown =
                canvasRef.current && !legacyRef.current
                    ? shownCanvas(canvasRef.current, pendingCardsRef.current)
                    : null;
            const owed = owedIds(owedRef.current);

            return currentCard(
                id,
                widgetsRef.current,
                replacedRef.current,
                shown ? new Set(shown.ids.filter((shownId) => !owed.has(shownId))) : null,
            );
        };

        const sendQueuedChange = ({ unit, change }: QueuedMessage) => {
            const asked = unit?.request.component_id ?? change?.request.component_id;

            if (asked === undefined) return;

            const standing = standingCard(asked);

            if (unit) {
                const ready = standing && retargetUnitChange(unit, standing);

                if (ready) {
                    applyUnit(ready);

                    return;
                }
            } else if (change) {
                const ready = standing && retargetChange(change, standing);

                if (ready) {
                    applyChange(ready);

                    return;
                }
            }

            const words = unit ? changeUnitText(unit) : (change?.words ?? '');
            const drop: DroppedChange = {
                card: standing?.id ?? asked,
                row: unit ? 'unit' : (change?.row ?? 'years'),
                ...(change?.role !== undefined && { role: change.role }),
                detail: standing
                    ? `The card changed before this change went, and it does not offer ${words}.`
                    : 'The card left the canvas before this change went.',
            };

            setState((prev) => ({ ...prev, dropped: [...prev.dropped, drop] }));
            drainRef.current();
        };

        drainRef.current = () => {
            if (inFlightRef.current > 0 || pendingInterruptRef.current) {
                return;
            }

            const next = queueRef.current.shift();

            if (!next) {
                return;
            }

            setState((prev) => ({
                ...prev,
                queued: prev.queued.filter((item) => item.id !== next.id),
            }));

            if (next.chip) {
                applyChoice(next.chip);
            } else if (next.unit || next.change) {
                sendQueuedChange(next);
            } else if (next.handedBack && next.fromNewQuestion !== undefined) {
                const turnIndex = next.fromNewQuestion;
                const sendNext = () =>
                    send(next.text, next.card, next.seeds, turnIndex, next.source);
                const gate = admitHandedBackRef.current;

                if (!gate) {
                    sendNext();
                } else if (!gate(next.text, queueRef.current.length, sendNext)) {
                    offerNewQuestion(turnIndex, next.text);
                    drainRef.current();
                }
            } else {
                send(next.text, next.card, next.seeds, next.fromNewQuestion, next.source);
            }
        };
    }, [applyChange, applyChoice, applyUnit, offerNewQuestion, send]);

    const stop = useCallback(() => {
        haltRef.current?.();
    }, []);

    const cardReadsRef = useRef(new Set<string>());
    // Draws the cards a state read's manifest names that the page lacks or has at an older
    // revision, each as its frame would have drawn it. A new card joins the turn that made it, when
    // `turnOf` names that turn, else the latest. One a card change turn (`changes`) drew in another
    // card's place keeps that card's turn. A read answered after a newer revision or a reset is
    // dropped, and a failed one leaves the card for the next state read.
    const drawCards = useCallback(
        (
            manifest: CompositionManifest,
            turnOf: ReadonlyMap<string, number>,
            stored: ReadonlyMap<string, StoredCard>,
            turnOpen: boolean,
            changes: ReadonlySet<number>,
        ) => {
            const generation = generationRef.current;
            const sessionLeft = sessionLeftRef.current;
            const onCanvas = new Set(manifest.blocks.map((block) => block.component_id));

            void drawManifestCards({
                manifest,
                held: revisionsRef.current,
                seen: new Set(widgetsRef.current.map((widget) => widget.id)),
                inFlight: cardReadsRef.current,
                isCurrent: () =>
                    generationRef.current === generation && sessionLeftRef.current === sessionLeft,
                keep: (id) => legacyRef.current?.keep(id),
                onDrawn: (block, read) => {
                    const id = block.component_id;
                    const card = stored.get(id);
                    const isNew = !widgetsRef.current.some((widget) => widget.id === id);
                    const chain = isNew
                        ? storedReplacements(
                              id,
                              stored,
                              (other) =>
                                  !onCanvas.has(other) &&
                                  widgetsRef.current.some((widget) => widget.id === other),
                          )
                        : [];
                    const from = chain[0];

                    if (from) {
                        replacedRef.current = {
                            ...replacedRef.current,
                            ...replacementLinks([...chain, id]),
                        };
                    }

                    if (isNew && !card && turnOpen) {
                        awaitingStoredRef.current.add(id);
                    }

                    setWidgets((widgets) => {
                        const held = widgets.find((widget) => widget.id === id);
                        const widget = widgetFromRead(block, read, held, card);

                        if (!widget) {
                            return widgets;
                        }

                        if (held) {
                            return widgets.map((other) =>
                                other.id === id
                                    ? {
                                          ...widget,
                                          turn: held.turn,
                                          ...recordOf(held),
                                      }
                                    : other,
                            );
                        }

                        const turn = turnOf.get(id) ?? turnCount.current;

                        return from
                            ? placeReplacing(widgets, { ...widget, turn }, chain, {
                                  stored,
                                  turnOf,
                                  changes,
                              })
                            : placeCard(widgets, { ...widget, turn }, {});
                    });

                    if (from && widgetFromRead(block, read, undefined, card)) {
                        legacyRef.current?.drop(from);
                        cardReplaced(from, id);
                    }
                },
            });
        },
        [cardReplaced, setWidgets],
    );

    // Brings the cards drawn from a read before their turn closed to what their frames would have
    // drawn, once `read` has their stored cards (`stored`): the unit offer, and the slot, settings
    // and, for a card change turn, the turn of the card each replaced.
    const reconcileCards = useCallback(
        (
            read: ConversationRead,
            stored: ReadonlyMap<string, StoredCard>,
            changes: ReadonlySet<number>,
            turnOf: ReadonlyMap<string, number>,
        ) => {
            // A card whose widget the page does not have yet waits while a turn is open. A read
            // with no open turn closed every turn, so after it no card waits.
            const ids = [...awaitingStoredRef.current].filter(
                (id) => stored.has(id) && widgetsRef.current.some((widget) => widget.id === id),
            );

            if (!isOpenTurn(read)) {
                awaitingStoredRef.current.clear();
            }

            if (ids.length === 0) {
                return;
            }

            const onCanvas = new Set(
                read.manifest?.blocks.map((block) => block.component_id) ??
                    canvasRef.current?.ids ??
                    [],
            );
            const { widgets, replaced } = reconcileStoredCards(
                widgetsRef.current,
                stored,
                ids,
                onCanvas,
                changes,
                turnOf,
            );

            ids.forEach((id) => awaitingStoredRef.current.delete(id));
            setWidgets(() => widgets);

            for (const chain of replaced) {
                const [from] = chain;
                const to = chain.at(-1);

                if (from === undefined || to === undefined) continue;

                replacedRef.current = { ...replacedRef.current, ...replacementLinks(chain) };
                legacyRef.current?.drop(from);
                cardReplaced(from, to);
            }
        },
        [cardReplaced, setWidgets],
    );

    // Gives the page's prompts the turns a state read shows they opened. A prompt whose stream
    // never named its turn takes it only where the read confirms it, and one the harness lacks
    // shows as unsent. A prompt already keyed keeps its turn.
    const keyPrompts = useCallback(({ closed_since: closed, turn: open }: ConversationRead) => {
        const recorded = [
            ...closed,
            ...(open &&
            open.user_message !== undefined &&
            !closed.some((turn) => turn.turn_index === open.index)
                ? [
                      {
                          turn_index: open.index,
                          user_message: open.user_message,
                          card_change: open.card_change,
                      },
                  ]
                : []),
        ];
        const keyed = (messages: ChatMessage[]) =>
            withReadPrompts(keyUnkeyedSave(messages, recorded), recorded);

        messagesRef.current = keyed(messagesRef.current);
        setState((prev) => {
            const messages = keyed(prev.messages);

            return messages === prev.messages ? prev : { ...prev, messages };
        });
    }, []);

    // Merges a state read into the conversation: closed turns the page lacks join the transcript,
    // and the manifest says which cards are on the canvas. A latest turn ended by a new question no
    // tab has sent yet queues it, as that turn's `done` would have. Returns the transcript with the
    // read's closed turns merged in.
    const takeRead = useCallback(
        (read: ConversationRead): ChatMessage[] => {
            flushReplies();
            keyPrompts(read);

            const before = messagesRef.current;
            const owed = owedNewQuestion(read, before);
            const firstTurn = turnCount.current + 1;
            const { messages: merged, appended } = mergeClosedTurns(
                before,
                read.closed_since,
                firstTurn,
            );
            const now = Date.now();

            turnCount.current += appended.length;

            const turnOf = cardTurns(merged, read.closed_since);
            const stored = storedCards(read.closed_since);
            const changes = changeTurns(merged);

            reconcileCards(read, stored, changes, turnOf);

            const approvals = [
                ...read.closed_since.map((turn) => [turn.turn_index, turn.approved] as const),
                ...(read.turn ? [[read.turn.index, read.turn.approved] as const] : []),
            ].filter(([, approved]) => approved?.length);
            const heldApprovals = approvalsRef.current;
            const approve = (messages: ChatMessage[]) => {
                const seen = new Set(heldApprovals);

                return approvals.reduce(
                    (current, [index, approved]) =>
                        withTurnApprovals(current, index, approved, seen),
                    messages,
                );
            };

            approvalsRef.current = new Set([
                ...heldApprovals,
                ...approvals.flatMap(([index, approved]) => turnApprovalKeys(index, approved)),
            ]);
            setState((prev) => {
                const { messages: closed } = mergeClosedTurns(
                    prev.messages,
                    read.closed_since,
                    firstTurn,
                );
                const messages = approve(closed);

                return messages === prev.messages
                    ? prev
                    : {
                          ...prev,
                          messages,
                          activity: [
                              ...prev.activity,
                              ...appended.map((turn, at) => ({
                                  turn: firstTurn + at,
                                  prompt: recordedPromptText(turn.user_message),
                                  startedAt: now,
                                  endedAt: now,
                                  tools: [],
                              })),
                          ],
                      };
            });

            if (owed?.tried) {
                askedRef.current.add(owed.turnIndex);
                offerNewQuestion(owed.turnIndex, owed.text);
            } else if (owed && !askedRef.current.has(owed.turnIndex)) {
                const held = owed.turnIndex <= heldTurns(before);

                setState((prev) => ({
                    ...prev,
                    messages: withOwedQuestion(prev.messages, owed.turnIndex, owed.text, held),
                }));
                askNewQuestion(owed.turnIndex, owed.text);
            }

            // A turn streaming elsewhere may have a later title than the stored one, so the read's
            // title is left. A turn that no stream holds has stored its title, and a resume does not
            // send the title again.
            if (read.title && !(read.turn?.status === 'running' && read.turn.lease_live)) {
                onTitleRef.current?.(read.title, false);
            }

            if (read.manifest) {
                applyManifest(read.manifest);
                drawCards(read.manifest, turnOf, stored, isOpenTurn(read), changes);
            }

            return merged;
        },
        [
            applyManifest,
            askNewQuestion,
            drawCards,
            flushReplies,
            keyPrompts,
            offerNewQuestion,
            reconcileCards,
        ],
    );

    // Reads the harness's state at the end of a turn when the page is behind it: another tab ran a
    // turn the transcript lacks, the canvas names a card the page never drew, or a card waits for
    // its stored card.
    const catchUp = useCallback(
        async (signal: AbortSignal) => {
            const session = sessionRef.current;
            const messages = messagesRef.current;
            const drawn = new Set(widgetsRef.current.map((widget) => widget.id));
            const behind =
                awaitingStoredRef.current.size > 0 ||
                readSince(messages) < heldTurns(messages) - 1 ||
                canvasRef.current?.ids.some(
                    (id) => !drawn.has(id) && !revisionsRef.current.has(id),
                );

            if (!session || !behind) {
                return;
            }

            const generation = generationRef.current;
            const sessionLeft = sessionLeftRef.current;
            const answer = await readConversation(
                session,
                readSince(messages),
                AbortSignal.any([signal, AbortSignal.timeout(REREAD_TIMEOUT_MS)]),
            ).catch(() => null);

            if (
                answer &&
                !isStateRefusal(answer) &&
                !signal.aborted &&
                generationRef.current === generation &&
                sessionLeftRef.current === sessionLeft &&
                sessionRef.current === session
            ) {
                takeRead(answer);
            }
        },
        [takeRead],
    );

    useEffect(() => {
        catchUpRef.current = catchUp;
    }, [catchUp]);

    const editCanvas = useCallback(
        (operations: MutationOperation[]) => {
            void syncCanvas(operations);
        },
        [syncCanvas],
    );
    // Reads the harness's state again after an owed removal's resend met a canvas that had moved
    // on. While a request is in flight, a read can lack the turn a prompt's POST is opening, so the
    // page then takes only the manifest and the cards it can place. True when the page took a newer
    // canvas.
    const rereadCanvas = useCallback(
        async (session: string): Promise<boolean> => {
            const generation = generationRef.current;
            const sessionLeft = sessionLeftRef.current;
            const before = canvasRef.current;
            const answer = await readConversation(
                session,
                readSince(messagesRef.current),
                AbortSignal.timeout(REREAD_TIMEOUT_MS),
            ).catch(() => null);

            if (
                generationRef.current !== generation ||
                sessionLeftRef.current !== sessionLeft ||
                sessionRef.current !== session ||
                !answer ||
                isStateRefusal(answer)
            ) {
                return false;
            }

            if (inFlightRef.current === 0) {
                takeRead(answer);
            } else if (answer.manifest) {
                const turnOf = cardTurns(messagesRef.current, answer.closed_since);
                const held = new Set(widgetsRef.current.map((widget) => widget.id));

                applyManifest(answer.manifest);
                drawCards(
                    {
                        ...answer.manifest,
                        blocks: answer.manifest.blocks.filter(
                            (block) =>
                                held.has(block.component_id) || turnOf.has(block.component_id),
                        ),
                    },
                    turnOf,
                    storedCards(answer.closed_since),
                    isOpenTurn(answer),
                    changeTurns(messagesRef.current),
                );
            }

            return canvasRef.current !== before;
        },
        [applyManifest, drawCards, takeRead],
    );

    // Owed removals the harness still has go again one card at a time, each against the canvas's
    // current revision, so one card the harness has dropped since refuses no other card's removal.
    // One run goes at a time per conversation. A run that left cards behind runs again after a wait
    // that doubles each time. A reopened page waits until it has taken the harness's state
    // (`owedHeld`).
    const drainingRef = useRef<number | null>(null);
    const [owedRetryTick, setOwedRetryTick] = useState(0);

    useEffect(() => {
        const retry = owedRetryRef.current;

        unmountedRef.current = false;

        return () => {
            unmountedRef.current = true;
            clearTimeout(retry.timer);
        };
    }, []);

    useEffect(() => {
        const settled = settle(owedRef.current, canvas, revisionsRef.current);

        if (settled !== owedRef.current) {
            setOwed(() => settled);
        }

        const session = sessionRef.current;
        const generation = generationRef.current;
        const sessionLeft = sessionLeftRef.current;

        if (!session || owedHeld || drainingRef.current === generation) {
            return;
        }

        drainingRef.current = generation;
        clearTimeout(owedRetryRef.current.timer);
        void drainOwedRemovals({
            next: (skip) => {
                if (
                    unmountedRef.current ||
                    generationRef.current !== generation ||
                    sessionLeftRef.current !== sessionLeft ||
                    sessionRef.current !== session
                ) {
                    return null;
                }

                const current = settle(owedRef.current, canvasRef.current, revisionsRef.current);

                if (current !== owedRef.current) {
                    setOwed(() => current);
                }

                return nextResend({
                    owed: current,
                    baseline: canvasRef.current,
                    inFlight: removingRef.current,
                    sent: resentRef.current,
                    held: owedHeldRef.current,
                    skip,
                });
            },
            send: ({ id, against }) =>
                syncCanvas([{ op: 'remove', component_id: id }], () =>
                    againstWhenSent({
                        id,
                        against,
                        owed: owedRef.current,
                        baseline: canvasRef.current,
                        drawn: revisionsRef.current,
                    }),
                ),
            reread: () => rereadCanvas(session),
            sent: resentRef.current,
            onCapped: (id, outcome) => {
                console.warn(
                    'Studio: this card stays owed removal until the conversation is reopened',
                    id,
                    outcome,
                );
            },
        })
            .then((left) => {
                if (
                    unmountedRef.current ||
                    generationRef.current !== generation ||
                    sessionLeftRef.current !== sessionLeft
                ) {
                    return;
                }

                const retry = owedRetryRef.current;

                retry.runs = left.length === 0 ? 0 : retry.runs + 1;

                const wait = owedRetryAfter(retry.runs);

                if (wait !== null) {
                    retry.timer = setTimeout(() => setOwedRetryTick((tick) => tick + 1), wait);
                }
            })
            .finally(() => {
                if (drainingRef.current === generation) {
                    drainingRef.current = null;
                }
            });
    }, [canvas, owedHeld, owedRemovals, owedRetryTick, rereadCanvas, setOwed, syncCanvas]);

    // Brings a reopened conversation up to the harness's copy (see conversationState.ts): closed
    // turns merge in, a pause comes back as its card, and a running turn is carried on. Sends made
    // while the state is read wait for it. Called after hydrate(), for a signed-in user's
    // conversation. The proxy answers 404 for anyone else, and the page then keeps its snapshot.
    const reattach = useCallback(() => {
        const openTurnCards = (answer: ConversationRead): string[] => {
            const messages = messagesRef.current;
            const at = [...promptTurns(messages)].find(
                ([, index]) => index === answer.turn?.index,
            )?.[0];
            const prompt = at === undefined ? undefined : messages[at];
            const turn = prompt?.role === 'user' ? prompt.turn : undefined;

            return widgetsRef.current
                .filter((widget) => turn !== undefined && widget.turn === turn)
                .map((widget) => widget.id);
        };
        const conversation = sessionRef.current;

        if (!conversation) {
            return;
        }

        const generation = generationRef.current;

        // Carries on the read's open turn in a stream bound to the reply of its prompt, `merged`
        // being the transcript with the read's closed turns in. The turn counts as this page's
        // while the harness grants its resume, and as another tab's while the page waits on that
        // tab's stream. A poll that finds a later turn open ends this turn and comes back here for
        // that one, unless the user stopped the stream.
        const follow = (read: ConversationRead, merged: ChatMessage[]) => {
            const step = attachStep(read);

            if (generationRef.current !== generation || step.kind === 'none') {
                return;
            }

            const held = heldTurns(merged);
            const holding = [...promptTurns(merged)].findLast(
                ([, index]) => index === step.turnIndex,
            )?.[0];
            const holder = holding === undefined ? undefined : merged[holding];
            let streamTurn = holder?.role === 'user' ? holder.turn : undefined;

            if (step.turnIndex > held) {
                const prompt = recordedPromptText(read.turn?.user_message ?? '');

                turnCount.current += 1;

                const turn = turnCount.current;

                streamTurn = turn;

                const approved = read.turn?.approved;

                approvalsRef.current = new Set([
                    ...approvalsRef.current,
                    ...turnApprovalKeys(step.turnIndex, approved),
                ]);
                setState((prev) => ({
                    ...prev,
                    messages: withTurnApprovals(
                        ensureTurn(
                            prev.messages,
                            step.turnIndex,
                            prompt,
                            turn,
                            read.turn?.card_change,
                        ),
                        step.turnIndex,
                        approved,
                        new Set(),
                    ),
                    activity: [
                        ...prev.activity,
                        { turn, prompt, startedAt: Date.now(), tools: [] },
                    ],
                }));
            }

            if (step.kind !== 'pause') {
                setState((prev) => ({
                    ...withLine(prev, WORKING),
                    thinking: true,
                }));
            }

            const change = read.turn?.index === step.turnIndex ? read.turn.card_change : undefined;

            unitTurnRef.current = !!change;
            editingRef.current = change?.component_id ?? null;

            stream(
                streamTurn ?? turnCount.current,
                (handlers, signal, { stopped, carry }) => {
                    let latest = merged;

                    return carryOnTurn({
                        conversationId: conversation,
                        first: step,
                        resume: (id, turnIndex, resumeHandlers, resumeSignal) =>
                            runResume(id, turnIndex, resumeHandlers, resumeSignal, askRef.current),
                        handlers,
                        signal,
                        since: () => readSince(messagesRef.current),
                        onRead: (next) => {
                            latest = takeRead(next);
                        },
                        onNextTurn: (next) => {
                            if (!stopped() && !signal.aborted) {
                                follow(next, latest);
                            }
                        },
                        onCarry: carry,
                    });
                },
                { carries: step.turnIndex },
            );
        };

        // The read waits behind any request in flight, as a turn does: a read made while a prompt's
        // POST is on its way lacks that turn and would mark its prompt unsent. Counting it in
        // flight at once makes the sends made meanwhile wait behind it.
        const readHarness = () => {
            if (generationRef.current !== generation) {
                return;
            }

            // A legacy canvas waits for the cards every turn of the session drew, so its read
            // starts at turn 0.
            const produced = producedRef.current;
            let read: ConversationRead | null = null;

            producedRef.current = null;

            return readConversation(conversation, produced ? 0 : readSince(messagesRef.current))
                .then((answer) => {
                    if (generationRef.current !== generation) {
                        return;
                    }

                    if (!answer || isStateRefusal(answer)) {
                        produced?.(null);

                        if (answer?.refusal === 'session_gone') {
                            leaveSession();
                        }

                        if (answer?.refusal === 'unconvertible') {
                            const noted = (messages: ChatMessage[]) =>
                                messages.some(
                                    (message) =>
                                        message.role === 'bot' &&
                                        message.text === UNCONVERTIBLE_NOTE,
                                )
                                    ? messages
                                    : [
                                          ...messages,
                                          { role: 'bot' as const, text: UNCONVERTIBLE_NOTE },
                                      ];

                            messagesRef.current = noted(messagesRef.current);
                            setState((prev) => ({ ...prev, messages: noted(prev.messages) }));
                        }

                        return;
                    }

                    read = answer;

                    keyPrompts(answer);
                    produced?.(producedCards(answer, openTurnCards(answer)));
                })
                .finally(() => {
                    if (generationRef.current !== generation) {
                        return;
                    }

                    inFlightRef.current -= 1;

                    if (read) {
                        setOwedHeld(false);
                        follow(read, takeRead(read));
                    }

                    drainRef.current();
                });
        };

        inFlightRef.current += 1;
        chainRef.current = chainRef.current.then(readHarness).catch((error: unknown) => {
            console.error('studio: the harness state read failed', error);
        });
    }, [keyPrompts, leaveSession, setOwedHeld, stream, takeRead]);

    useEffect(() => {
        reattachRef.current = reattach;
    }, [reattach]);

    const leaveStream = useCallback((): boolean => {
        const running = runningRef.current;
        const session = sessionRef.current;

        runningRef.current = null;

        return running !== null && session !== null && running.leave(session);
    }, []);

    const reset = useCallback(() => {
        // The cancel names the turn, since closing the fetch reaches the harness late, or not at
        // all, through the proxy. A turn this page only watches, or a state read, ends here alone.
        // A kept request closes itself (RunningStream), so a later leave must not close it first.
        if (leaveStream()) {
            abortRef.current = null;
        } else {
            abortRef.current?.abort();
        }

        generationRef.current += 1;
        chainRef.current = Promise.resolve();
        inFlightRef.current = 0;
        queueRef.current = [];
        sessionRef.current = null;
        revisionsRef.current.clear();
        lists.clear();
        canvasRef.current = null;
        setCanvas(null);
        legacyRef.current = null;
        setLocalCards(NO_LOCAL);
        setPendingPins(new Map());
        setPendingCards(() => new Map());
        setOwed(() => []);
        removingRef.current.clear();
        resentRef.current.clear();
        clearTimeout(owedRetryRef.current.timer);
        owedRetryRef.current.runs = 0;
        setOwedHeld(false);
        awaitingStoredRef.current.clear();
        askedRef.current.clear();
        cardReadsRef.current.clear();
        canvasEditsRef.current?.reset();
        turnCount.current = 0;
        approvalsRef.current = new Set();
        messagesRef.current = [];
        widgetsRef.current = [];
        replacedRef.current = {};
        takeComing(NO_COMING);
        unadmittedRef.current = null;
        pendingInterruptRef.current = null;
        turnPlanRef.current = null;
        recapRef.current = null;
        dropReply();
        setState({
            messages: [],
            widgets: [],
            queued: [],
            dropped: [],
            activity: [],
            ...NO_LINE,
            thinking: false,
            clarify: null,
            plan: null,
        });
    }, [dropReply, leaveStream, lists, setOwed, setOwedHeld, setPendingCards, takeComing]);

    const hydrate = useCallback(
        (saved: ChatSnapshot) => {
            if (leaveStream()) {
                abortRef.current = null;
            } else {
                abortRef.current?.abort();
            }

            generationRef.current += 1;
            chainRef.current = Promise.resolve();
            inFlightRef.current = 0;
            queueRef.current = [];
            replacedRef.current = replacementsOf(saved.widgets);
            takeComing(NO_COMING);
            unadmittedRef.current = null;
            pendingInterruptRef.current = null;
            turnPlanRef.current = null;
            sessionRef.current = saved.sessionId;
            revisionsRef.current = restoreCardRevisions(saved);
            lists.clear();
            canvasRef.current = restoreCanvas(saved);
            setCanvas(canvasRef.current ?? saved.canvas ?? null);
            startLegacy(saved, canvasRef.current);
            setLocalCards(NO_LOCAL);
            setPendingPins(new Map());
            setPendingCards(() => new Map());
            askedRef.current.clear();
            cardReadsRef.current.clear();
            canvasEditsRef.current?.reset();
            recapRef.current = saved.sessionId ? null : recapSource(restoredMessages(saved));
            messagesRef.current = restoredMessages(saved);
            turnCount.current = restoredTurnCount(saved.turnCount, messagesRef.current);
            approvalsRef.current = approvalKeys(messagesRef.current);
            widgetsRef.current = restoredWidgets(saved);
            dropReply();
            setState({
                messages: messagesRef.current,
                widgets: widgetsRef.current,
                queued: [],
                dropped: [],
                activity: restoreActivity(saved.activity),
                ...NO_LINE,
                thinking: false,
                clarify: null,
                plan: null,
            });

            removingRef.current.clear();
            resentRef.current.clear();
            clearTimeout(owedRetryRef.current.timer);
            owedRetryRef.current.runs = 0;
            awaitingStoredRef.current.clear();
            setOwed(() => owedRemovalsOf(saved));
            // The saved canvas can be older than the harness's, so the owed removals wait for
            // reattach's read before any goes again.
            setOwedHeld(saved.sessionId !== null);
        },
        [
            dropReply,
            leaveStream,
            lists,
            setOwed,
            setOwedHeld,
            setPendingCards,
            startLegacy,
            takeComing,
        ],
    );

    const withStreamedReply = useCallback(
        (messages: ChatMessage[]): ChatMessage[] =>
            replyStore.turns().reduce((withText, turn) => {
                const pending = replyStore.since(turn, 0);

                return withReplyAt(withText, pageTurnReplyAt(withText, turn), (reply) => ({
                    ...reply,
                    text: reply.text + pending,
                }));
            }, messages),
        [replyStore],
    );

    // The plan or question the page waits on, to open again after hydrate(). A guest's page keeps
    // it, since the harness refuses its state to a guest and gives an account its pause back
    // through reattach.
    const heldPause = useCallback((): HeldPause | null => {
        const pause = pendingInterruptRef.current;

        return pause && { turn: pauseTurnRef.current, pause, turnPlan: turnPlanRef.current };
    }, []);
    const reopenPause = useCallback(
        (held: HeldPause | null) => {
            setOwedHeld(false);

            if (!held) return;

            const { turn, pause, turnPlan } = held;

            pauseTurnRef.current = turn;
            pendingInterruptRef.current = pause;
            turnPlanRef.current = pause.plan ?? turnPlan;
            setState((prev) => ({
                ...prev,
                plan: pause.plan ?? null,
                clarify: pause.clarify ?? null,
            }));
        },
        [setOwedHeld],
    );

    const snapshot = useCallback(
        () => ({
            sessionId: sessionRef.current,
            componentRefs: Array.from(revisionsRef.current, ([component_id, revision]) => ({
                component_id,
                revision,
            })),
            turnCount: turnCount.current,
            canvas: canvasRef.current,
            owedRemovals: owedRef.current,
        }),
        [],
    );

    const waitingPlan = state.plan?.live ? state.plan : null;
    const comingList = useMemo(
        () =>
            comingCards(
                coming.announced,
                plannedCards({
                    state: coming,
                    waiting: waitingPlan && {
                        steps: waitingPlan.steps,
                        answerStepId: waitingPlan.answerStepId,
                    },
                    cards: state.widgets,
                }),
            ),
        [coming, waitingPlan, state.widgets],
    );

    return {
        ...state,
        changesHeld: changeHold,
        coming: comingList,
        droppedRefunds,
        localCards,
        syncCanvas: editCanvas,
        canvas,
        pendingCards,
        replyStream,
        withStreamedReply,
        owedRemovals,
        pins,
        send,
        unqueue,
        answerClarify,
        skipClarify,
        respondPlan,
        switchChoice,
        applyChoice,
        applyUnit,
        applyChange,
        placeOptions,
        stop,
        reset,
        hydrate,
        reattach,
        heldPause,
        reopenPause,
        snapshot,
    };
};
