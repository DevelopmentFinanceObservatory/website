'use client';

import { useSearchParams } from 'next/navigation';
import {
    type Dispatch,
    type RefObject,
    type SetStateAction,
    useCallback,
    useEffect,
    useEffectEvent,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
    useSyncExternalStore,
} from 'react';

import { effectiveKind } from '../canvas/layout';
import type { BoardActions } from '../canvas/Whiteboard';
import type { CiteAsk, CitedSnapshot } from '../modals/CardInfoPanel';
import type { ShareDatum } from '../modals/ShareModal';
import { useStudioModals } from '../modals/useStudioModals';
import type { PromptField } from '../prompt/PromptForm';
import type { ChatTab } from '../workspace/ChatPanel';
import type { GatherAction } from '../workspace/WidgetChips';
import { useCanvasDocument } from './useCanvasDocument';
import { type ChatMessage, useChat } from './useChat';
import { useConversationSave } from './useConversationSave';
import { useLandingHistory } from './useLandingHistory';
import { useSavedRead } from './useSavedRead';
import { useLiveCards } from './useLiveCards';
import { type TidyButton, useTidyButton } from './useTidyButton';
import { type Opening, openingOf, useWithdrawnCards } from './useWithdrawnCards';

import { GRID_CELL } from '@/components/atoms/GridPattern/GridPattern';
import { useGridCell } from '@/hooks/useGridCell';
import { type GridFill, useGridFills } from '@/hooks/useGridFills';
import { useIsPhone } from '@/hooks/useMediaQuery';
import { useReveal } from '@/hooks/useReveal';
import { actionKeys } from '@/lib/actionKeys';
import type { SlotPin } from '@/lib/chat/apisShares';
import { isHarnessCard, withUnheldShownCards } from '@/lib/chat/canvas';
import { openedSave } from '@/lib/chat/fork';
import type { SavedConversation } from '@/lib/chat/history';
import { liveTitle } from '@/lib/chat/sessionTitle';
import type { ShareKind } from '@/lib/chat/shareStore';
import type { Widget } from '@/lib/chat/widgets';
import { track } from '@/lib/events/client';
import { editedCanvasCards, pinEdit } from '@/lib/studio/canvasEdits';
import { type CardChangeRequest, placesChange, yearsChange } from '@/lib/studio/cardChange';
import { standingTarget } from '@/lib/studio/cardReplace';
import { cardUnitChange, type CardUnitChange } from '@/lib/studio/cardUnit';
import type { EditTarget } from '@/lib/studio/composer';
import { liveDataThrough } from '@/lib/studio/dataThrough';
import {
    arrivalDraftHref,
    HANDOFF_HOLD_PARAM,
    handoffPromptSource,
    questionParam,
    routedArrival,
    STUDIO_DRAFT_PARAM,
} from '@/lib/studio/examples';
import {
    putGuestSessionAside,
    returnGuestSession,
    stashGuestSession,
    takeGuestSession,
} from '@/lib/studio/guestStash';
import {
    type CiteLink,
    citeLinkKey,
    citeLinkOf,
    citeLinkOnce,
    logRefusedDescriptions,
} from '@/lib/studio/infoPanel';
import { guestCheckBlocks, guestCheckClear, readGuestCheck } from '@/lib/studio/guestCheck';
import { useGuestCheck } from '@/lib/studio/useGuestCheck';
import {
    addGuestPrompts,
    GUEST_PROMPTS,
    guestOutOfPrompts,
    guestPromptsUsed,
    promptEvent,
    type PromptIntent,
} from '@/lib/studio/promptAllowance';
import { takeSeeds } from '@/lib/studio/seedStore';
import { latestTurn } from '@/lib/studio/cardPageChange';
import { mintOnce } from '@/lib/studio/shareDialog';
import { type HeldTurn, takeHeldTurn } from '@/lib/studio/studioClient';
import { deriveTheme, type ThemeDerived } from '@/lib/studio/theme';
import { isPrompt, isRefundedPrompt } from '@/lib/studio/transcript';
import type { StudioVariant } from '@/lib/studio/variant';
import { widgetTitle } from '@/lib/studio/widgetTitle';
import { NOTHING_WITHHELD, withholdWithdrawn, type Withheld } from '@/lib/studio/withdrawnCards';
import type { PlaceOption, PromptSource, Seed, UnitChoice } from '@/lib/studio/wire';
import { uuid } from '@/lib/uuid';

// Light-canvas cell tints (hardcoded hex by the canvas-layer convention).
const FILL_SHADES = ['#ffffff', '#eceada', '#dedcc6', '#cfceb6'];

// Landing → workspace choreography: the landing staggers out first, then the
// workspace mounts (pattern morphs, chat slides in, bar actions cascade).
const STAGE_OUT_MS = 560;

// How long the first prompt of a new session waits to learn what its recap may
// quote.
const RECAP_WAIT_MS = 5_000;
// The chat line a turn opens with (useChat's send), shown on a handed-over
// question until its turn starts.
const ARRIVAL_STATUS = 'Resolving the question';

/** The Studio's stage: the landing, its stage-out, the workspace. */
export type StudioMode = 'start' | 'leaving' | 'workspace';

export type StudioProps = {
    // A public share (/s/<id>): the Studio opens straight on the stored
    // conversation, read-only, with no input, card actions, saving, way
    // back or account: logo, title, filters and the sheet. A `live`
    // share's data cards arrive drawn on current data (`drawn`), settled as
    // drawing nothing (`unreadable`) or held, and a held card is filled from
    // the refresh route (see useLiveCards), as a snapshot's `undrawn` cards
    // are, each on the card and frame `pins` names. `slots` names the slot
    // that draws each card, whose rows a download serves.
    // `servedAt` is when each snapshot card's slot began to show its data,
    // `createdAt` when the share was made, and `citeAs` the absolute address
    // a snapshot card's citation names (`SharedView.citeAs`).
    shared?: {
        id: string;
        kind: ShareKind;
        saved: SavedConversation;
        live?: boolean;
        undrawn?: string[];
        pins?: Record<string, SlotPin>;
        drawn?: string[];
        unreadable?: string[];
        slots?: Record<string, number>;
        servedAt?: Record<string, string>;
        createdAt?: string;
        citeAs: string;
    };
    // /studio/<id>: the conversation to open on arrival (a refresh, a link
    // from history, a fresh fork).
    openId?: string;
    // Signed out: `guestPrompts` prompts, then the wall; nothing is saved
    // (that needs an account), and shares are unowned snapshots.
    guest?: boolean;
    // The deployment's free prompts a day (guestPromptAllowance, read by the
    // page). A share takes no prompt and passes none.
    guestPrompts?: number;
    // The landing's example prompts for this visit (pickExamples, drawn by
    // the page). A share has no landing and passes none.
    examples?: readonly string[];
    // The layout the page picked from the `studio_variant` cookie. A share
    // passes none and shows the classic layout.
    variant?: StudioVariant;
};

// The guest's prompt count in this browser, which decides when the wall goes
// up. The proxy holds the allowance (src/lib/studio/spendPrompt): a
// guest past it, from a cleared browser too, gets its refusal as the reply.
const guestListeners = new Set<() => void>();
const readGuestUsed = () => guestPromptsUsed(localStorage);
const addGuestUsed = (delta: number) => {
    addGuestPrompts(() => localStorage, delta);
    guestListeners.forEach((listener) => listener());
};
// True once the page renders on the client: false on the server and for the
// hydration pass, true from the first render of a client navigation.
const subscribeNothing = () => () => {};
const onClient = () => true;
const onServer = () => false;
// The count is of a UTC day, so a tab left open reads it again when the reader
// comes back to it.
const subscribeGuest = (listener: () => void) => {
    guestListeners.add(listener);
    window.addEventListener('focus', listener);

    return () => {
        guestListeners.delete(listener);
        window.removeEventListener('focus', listener);
    };
};

type Setter<T> = Dispatch<SetStateAction<T>>;

/** One card-type filter over the canvas, with its live count. */
export type CardTab = { id: string; label: string; count: number };

/**
 * Everything a Studio layout draws from, as useStudio builds it. Plain
 * values and handlers, regrouped from what the classic layout's JSX reads.
 */
export type StudioModel = {
    /** The layout the page picked (`classic` for a share). */
    variant: StudioVariant;
    /** The props the page passed through to the layout. */
    shared: StudioProps['shared'];
    examples: readonly string[];

    /** A share: no input, no card actions, no saving. */
    readOnly: boolean;
    /** Signed in and not read-only: history and saving. */
    account: boolean;
    /** A canvas-only or one-card share: no chat, the sheet takes the width. */
    solo: boolean;
    guest: boolean;
    /** A guest past the free prompts, queued ones counted, or whose bot check
     *  did not pass. */
    walled: boolean;
    /** The guest's last free prompts wait for the bot check and are not spent. */
    promptsWaiting: boolean;
    /** The free prompts a day the wall names. */
    guestPrompts: number;
    /** Below the phone breakpoint (false on the server and in hydration). */
    phone: boolean;

    /** The conversation, with `send`, `applyChoice`, `applyUnit` and
     *  `applyChange` behind the guest gate, which also records
     *  `studio.prompt`. A handed-over question shows here as its own first
     *  turn, pending, until that turn starts (`arrival`). */
    chat: ReturnType<typeof useChat>;
    doc: ReturnType<typeof useCanvasDocument>;
    save: ReturnType<typeof useConversationSave>;
    modals: ReturnType<typeof useStudioModals>;
    landingHistory: ReturnType<typeof useLandingHistory>;

    /** The stage and the moves between its states. */
    mode: {
        current: StudioMode;
        leaving: boolean;
        inWorkspace: boolean;
        /** A new conversation from the landing's field or an example.
         *  `held` is the turn Get Data started for the question, or
         *  `adopted` when this page load took it already. */
        begin: (
            text: string,
            source?: PromptSource,
            seeds?: Seed[],
            held?: HeldTurn | 'adopted',
        ) => void;
        /** A follow-up typed into the landing's field while it leaves. */
        sendDraft: (text: string, source?: PromptSource) => void;
        /** New Chat: `clear`, asking first (modals.clear) when that would
         *  lose a guest's cards or answers, an answer on its way, or a plan
         *  or question that waits. `onLeave` runs once
         *  the canvas is about to go, and not when the guest cancels. */
        startNew: (onLeave?: () => void) => void;
        /** Save, record the session's end, back to the landing. */
        clear: () => void;
        /** Lets the canvas reopen for a guest who leaves to sign in and comes
         *  back without doing so. False when the browser could not store it. */
        putAside: () => boolean;
    };

    /** The section and the grid backdrop. */
    stage: {
        sectionRef: RefObject<HTMLElement | null>;
        gridCell: number;
        gridScale: number;
        fills: GridFill[];
        theme: ThemeDerived;
        /** Phone: the filters take a tools row of their own over the sheet. */
        filtersRow: boolean;
        /** Phone: the chat is on screen and the sheet hides behind it. */
        chatShown: boolean;
    };

    /** The landing's field, the follow-up field, and the card a follow-up
     *  is about. */
    drafts: {
        query: string;
        setQuery: Setter<string>;
        followDraft: string;
        setFollowDraft: Setter<string>;
        inputRef: RefObject<PromptField | null>;
        editTarget: EditTarget | null;
        setEditTarget: Setter<EditTarget | null>;
    };

    /** The chat column's tab and fold, and the card-type filters. */
    view: {
        chatTab: ChatTab;
        setChatTab: Setter<ChatTab>;
        chatCollapsed: boolean;
        setChatCollapsed: Setter<boolean>;
        cardTabs: CardTab[];
        /** The selected filter, `all` once its type has left the canvas. */
        cardsTab: string;
        setCardsTab: Setter<string>;
        showFilters: boolean;
    };

    /** A question handed over from Get Data (`/studio?q=…`), shown on the
     *  workspace from the first render; null once New Chat leaves it. */
    arrival: string | null;
    /** A question the search API's router moved here, for the line that
     *  says why and offers the way back (RouteArrival); null once New Chat
     *  or a saved conversation replaces it. */
    routed: ReturnType<typeof routedArrival>;

    /** The cards on the canvas and what a card's controls do. */
    canvas: {
        widgets: Widget[];
        /** The cards whose data was withdrawn, each with its sentence. */
        unavailable: Record<string, string>;
        live: ReturnType<typeof useLiveCards>['live'];
        /** How far a live share's data runs (liveDataThrough), for its note. */
        liveDataThrough: ReturnType<typeof liveDataThrough> | undefined;
        /** Set by the whiteboard to its fly-to-card function. */
        flyToCardRef: RefObject<((id: string) => void) | null>;
        /** The turn each chat card came in, so the board lands a turn's
         *  cards together. */
        turns: Record<string, number>;
        isOnCanvas: (id: string) => boolean;
        titleOf: (id: string) => string;
        flyTo: (id: string) => void;
        /** Move card `id` to `unit`. Each change returns whether a turn went
         *  (sent or queued): false when the card's offer does not take it,
         *  a plan or a question holds changes (`chat.changesHeld`), or the
         *  guest gate stopped it. */
        changeUnit: (id: string, unit: UnitChoice) => boolean;
        /** A card page's change of years: redraw card `id` over `from` to `to`. */
        changeYears: (id: string, from: number, to: number) => boolean;
        /** A card page's change of places: show `places` in role `role`. */
        changePlaces: (id: string, role: string, places: PlaceOption[]) => boolean;
        add: (id: string) => void;
        remove: (id: string) => void;
        togglePin: (id: string) => void;
        askFollowUp: (id: string, title: string) => void;
    };

    /** The board's Tidy, Undo and Gather actions, and the one Undo window
     *  every layout shares. */
    board: {
        /** Set by the whiteboard to its Tidy, Undo and Gather. */
        actionsRef: RefObject<BoardActions | null>;
        /** True while the board holds a snapshot Undo can restore. */
        canUndo: boolean;
        /** The whiteboard's `onUndoChange`. */
        onUndoChange: (available: boolean) => void;
        /** The Tidy canvas button's face and presses. */
        tidy: TidyButton;
        /** Gather a question's cards on the canvas, and its Undo. */
        gather: GatherAction;
        /** Set by the layout drawn to its polite live region, which reads
         *  each outcome of Tidy, Gather and Undo. */
        announceRef: RefObject<((text: string) => void) | null>;
    };

    /** More Info, Download Data, and the Share dialog's Data tab. */
    panels: {
        infoCardId: string | null;
        setInfoCardId: Setter<string | null>;
        infoWidget: Widget | null;
        /** The More Info card's citation link, asked for or made. */
        infoCiteLink: CitedSnapshot | CiteAsk | undefined;
        /** Asks for the More Info card's citation link; undefined when read-only. */
        citeInfoCard: (() => void) | undefined;
        downloadWidget: Widget | null;
        setDownloadCardId: Setter<string | null>;
        shareData: ShareDatum[];
    };

    /** The conversation's title: the reader's, the harness's, or what an
     *  unnamed one shows (liveTitle). */
    title: string;
    firstPrompt: string;
};

/**
 * The Studio's state and wiring, shared by every layout: the stage and its
 * transitions, the chat behind the guest gate, the canvas document, saving,
 * the modals and the panels, and the usage events. A shell reads it through
 * StudioProvider and draws it.
 */
export const useStudio = ({
    shared,
    openId,
    guest = false,
    guestPrompts = GUEST_PROMPTS,
    examples = [],
    variant = 'classic',
}: StudioProps): StudioModel => {
    // A share keeps the cards its page showed that its harness never held,
    // as the owner's reopened copy does (openedSave).
    const sharedSaved = useMemo(
        () => (shared ? withUnheldShownCards(shared.saved) : undefined),
        [shared],
    );

    const readOnly = !!shared;
    // What a signed-in user has and a guest lacks: history and saving.
    const account = !readOnly && !guest;
    // A canvas-only or one-card share has no chat: the sheet takes the
    // whole width and only the filters stay above it.
    const solo = !!shared && shared.kind !== 'conversation';
    const sectionRef = useReveal<HTMLElement>();
    // Fluid-scaled cell: the studio grid (pattern + landing fills + the
    // whiteboard) rides the root font-size like the rest of the page.
    const gridCell = useGridCell();
    const gridScale = gridCell / GRID_CELL;
    const searchParams = useSearchParams();
    // A question handed over from Get Data (`/studio?q=…`, studioHref in
    // src/lib/search/studioHandoff.ts) opens straight on the workspace, the
    // question and a pending line already in its transcript (`shownChat`),
    // so the page Get Data's move carries in is the page that stays. The
    // section's `data-arrival` holds the workspace's entrance animations
    // until New Chat leaves it. Read once, at mount. A blank question is no
    // arrival, and opens the landing.
    const [arrival, setArrival] = useState(() =>
        shared || openId ? null : questionParam(searchParams, 'q'),
    );
    const [mode, setMode] = useState<StudioMode>(shared || arrival ? 'workspace' : 'start');
    // Cols/rows span a full desktop viewport; off-viewport cells on smaller
    // screens clip.
    const fills = useGridFills({
        shades: FILL_SHADES,
        cols: 96,
        rows: 54,
        active: mode === 'start',
    });
    // The landing's opener is a growing textarea; the type covers both.
    const inputRef = useRef<PromptField>(null);
    // A guest's handed-over question, once its turn started, comes back as
    // a draft (`/studio?draft=`, arrivalDraftHref): the landing opens with
    // it in the opener, unsent.
    const [query, setQuery] = useState(
        () =>
            sharedSaved?.title ?? arrival ?? questionParam(searchParams, STUDIO_DRAFT_PARAM) ?? '',
    );
    // The chat's follow-up field, kept here so text typed into the landing's
    // field while it leaves carries into it (see `leaving` below).
    const [followDraft, setFollowDraft] = useState('');
    const [chatTab, setChatTab] = useState<ChatTab>('chat');
    const [cardsTab, setCardsTab] = useState('all');
    // A canvas/card share has no chat to show, so it opens collapsed.
    const [chatCollapsed, setChatCollapsed] = useState(solo);
    // The card a pending follow-up is scoped to (chip above
    // the chat input); cleared once that message is sent.
    const [editTarget, setEditTarget] = useState<EditTarget | null>(null);
    // The card whose More Info panel is open (its attribution line opens it).
    const [infoCardId, setInfoCardId] = useState<string | null>(null);
    // The snapshot links asked for to cite cards, by card and the data it
    // draws (`citeLinkKey`): being made, refused or made. Kept for the
    // session, beside the requests in flight, so More Info opened again on
    // an unchanged card shows its request or reuses its link and makes no
    // second public share.
    const [citeLinks, setCiteLinks] = useState<Record<string, CitedSnapshot | CiteAsk>>({});
    const citeLinksInFlight = useRef(new Map<string, Promise<CiteLink>>());
    // Their idempotency keys, which asking again after a failure repeats.
    const [citeKeys] = useState(actionKeys);
    // The card whose Download Data dialog is open (its download button opens it).
    const [downloadCardId, setDownloadCardId] = useState<string | null>(null);
    // The canvas hands up its fly-to-card function (Activity → "View on
    // whiteboard", the chat chips).
    const flyToCardRef = useRef<((id: string) => void) | null>(null);
    // The canvas hands up Tidy, Undo and Gather the same way.
    const boardActionsRef = useRef<BoardActions | null>(null);
    const announceRef = useRef<((text: string) => void) | null>(null);
    const tidyButton = useTidyButton(boardActionsRef, (text) => announceRef.current?.(text));
    // Whether the board holds a snapshot Undo can restore.
    const [canUndo, setCanUndo] = useState(false);
    const leaveTimer = useRef(0);

    const doc = useCanvasDocument(sharedSaved);
    // What the reader begins, a question or New Chat, drops the read under way.
    const savedRead = useSavedRead();
    const { read: readSaved, drop: dropRead } = savedRead;
    // The guest canvas restored after sign-in whose first save has not landed.
    // The harness state read answers 404 until it does, so the page reads no
    // state meanwhile.
    const [unsavedGuestId, setUnsavedGuestId] = useState<string | null>(null);
    // The ids of the cards the canvas shows, as last painted, for a chat
    // that leaves its session before any manifest arrived.
    const shownIdsRef = useRef<string[]>([]);
    const settledRef = useRef<(within?: number) => Promise<Withheld>>(async () => NOTHING_WITHHELD);
    const recapOf = useCallback(
        async (messages: ChatMessage[]) =>
            withholdWithdrawn({ widgets: [], messages }, await settledRef.current(RECAP_WAIT_MS))
                .messages,
        [],
    );
    // A card the harness redrew under a new id keeps the old card's settings.
    const conversation = useChat(sharedSaved, {
        onCardReplaced: doc.renameWidget,
        onTitle: doc.takeWrittenTitle,
        shownCards: () => shownIdsRef.current,
        recapOf,
        readsState: account && unsavedGuestId === null,
        // A new question a turn handed back joins the queue past the gate
        // below, so the queue sends it through the gate.
        admitHandedBack: (text, queued, run) => prompt(undefined, text.trim().length, run, queued),
        // The Prompt layout holds every card change, from its card pages
        // and from the canvas card menu, while a plan or a question waits.
        pausesHoldChanges: variant === 'prompt',
        // The Prompt layout's canvas moves cards in one step with the cards
        // on their way, so it asks the harness to hold removals.
        holdRemovals: variant === 'prompt',
    });
    // Everything drawn reads `withheld`; saves keep the conversation as it is.
    const [opening, setOpening] = useState<Opening | null>(null);
    const [askedFrom, setAskedFrom] = useState(Infinity);
    const {
        withheld,
        shown: withoutWithdrawn,
        unavailable,
        settled,
        mark,
    } = useWithdrawnCards(conversation, opening, askedFrom);
    const withhold = useCallback(
        (saved: SavedConversation) => withholdWithdrawn(saved, withheld),
        [withheld],
    );

    useLayoutEffect(() => {
        settledRef.current = settled;
    }, [settled]);
    // Guest prompts spent so far (0 on the server and for the hydration pass).
    const guestUsed = useSyncExternalStore(subscribeGuest, readGuestUsed, () => 0);
    const clientRendered = useSyncExternalStore(subscribeNothing, onClient, onServer);
    // A prompt counts once it is actually sent (a queued one can still be
    // removed): the count follows the user turns in the transcript, so the
    // queue's own drain is covered too. A prompt the harness refused before
    // its turn started comes back, as the server's meter gives it back, also
    // when it then left the transcript (droppedRefunds). Only growth counts,
    // of either: New Chat empties the transcript without giving prompts back.
    // A turn Get Data started and this page adopted counts here as Studio's
    // own; Get Data counts one this page did not adopt.
    const sentCount = conversation.messages.filter(isPrompt).length;
    const refundedCount =
        conversation.messages.filter(isRefundedPrompt).length + conversation.droppedRefunds;
    const sentRef = useRef(sentCount);
    const refundedRef = useRef(refundedCount);
    // Set as a guest's own canvas comes back, whose prompts were counted when
    // they were sent.
    const reopeningRef = useRef(false);

    const guestCheck = useGuestCheck();
    const checked = guestCheckClear(guestCheck);
    // Prompts asked that wait for the bot check. An answer to a plan or a
    // question waits for it too and is no prompt.
    const [held, setHeld] = useState(0);

    useEffect(() => {
        // A question that waits for the bot check is not sent yet.
        if (!checked && !reopeningRef.current) {
            sentRef.current = Math.min(sentRef.current, sentCount);

            const unsent = sentCount - sentRef.current;

            // A stopped question that leaves the transcript (droppedRefunds)
            // gives back a prompt that `unsent` no longer has, so refunds
            // past `unsent` are settled.
            refundedRef.current = Math.max(
                Math.min(refundedRef.current, refundedCount),
                refundedCount - unsent,
            );
            setHeld(unsent - (refundedCount - refundedRef.current));

            return;
        }

        const spent = Math.max(0, sentCount - sentRef.current);
        const refunded = Math.max(0, refundedCount - refundedRef.current);

        sentRef.current = sentCount;
        refundedRef.current = refundedCount;
        setHeld(0);

        if (reopeningRef.current) {
            reopeningRef.current = false;

            return;
        }

        if (guest && spent !== refunded) {
            addGuestUsed(spent - refunded);
        }
    }, [guest, checked, sentCount, refundedCount]);

    // Queued prompts hold their place in the limit until sent or removed, as
    // does the one that waits for the bot check.
    const outOfPrompts = guestOutOfPrompts({
        guest,
        used: guestUsed + conversation.queued.length + held,
        allowance: guestPrompts,
    });
    const walled = guestCheckBlocks(guestCheck) || outOfPrompts;
    const promptsWaiting = outOfPrompts && !checked && guestUsed < guestPrompts;
    // Every prompt (landing, follow-up, card menu, a clicked chip) goes
    // through here: past the limit a guest's is dropped, the rest are counted
    // as usage (turn, intent and a typed prompt's length, never the text). A
    // prompt the chat queues is counted here once; the queue's drain sends it
    // inside the chat, past this gate, except a new question a turn handed
    // back, which the drain sends through here with the count of prompts
    // still queued behind it (`queued`). `source` names the example a picked
    // question came from. Returns whether the prompt went.
    const prompt = (
        intent: PromptIntent | undefined,
        length: number | undefined,
        run: () => void,
        queued = conversation.queued.length,
        source?: PromptSource,
    ): boolean => {
        // Read the count afresh: the `?q=` handover fires from the first
        // render's closure, before the stored count has synced in.
        const event = promptEvent({
            guest,
            allowance: guestPrompts,
            used: readGuestUsed() + held,
            queued,
            sent: sentCount,
            intent,
            length,
            source,
        });

        if (!event || guestCheckBlocks(readGuestCheck())) {
            return false;
        }

        track('studio.prompt', { ...event, variant });
        dropRead();
        setAskedFrom((turn) => Math.min(turn, latestTurn(conversation.messages) + 1));
        run();

        return true;
    };
    // A held turn (takeHeldTurn) the gate drops is cancelled.
    const send: typeof conversation.send = (text, options, seeds, asked, source, held) => {
        const went = prompt(
            options?.intent,
            text.trim().length,
            () => conversation.send(text, options, seeds, asked, source, held),
            undefined,
            source,
        );

        if (!went) {
            void held?.cancel();
        }
    };
    const applyChoice: typeof conversation.applyChoice = (chip) =>
        prompt('apply_choice', undefined, () => conversation.applyChoice(chip));
    // A card change the chat holds (changesHeld) sends nothing, so it
    // spends no prompt of the reader's allowance.
    const applyUnit = (change: CardUnitChange): boolean =>
        conversation.changesHeld === null &&
        prompt('apply_unit', undefined, () => conversation.applyUnit(change));
    const applyChange = (change: CardChangeRequest): boolean =>
        conversation.changesHeld === null &&
        prompt(change.row === 'years' ? 'apply_years' : 'apply_places', undefined, () =>
            conversation.applyChange(change),
        );
    // The answer to a plan or a question that waited joins the turn that asked.
    const answered =
        <Args extends unknown[]>(answer: (...args: Args) => void) =>
        (...args: Args) => {
            setAskedFrom((turn) => Math.min(turn, latestTurn(conversation.messages)));
            answer(...args);
        };
    const chat = {
        ...conversation,
        send,
        applyChoice,
        applyUnit,
        applyChange,
        answerClarify: answered(conversation.answerClarify),
        skipClarify: answered(conversation.skipClarify),
        respondPlan: answered(conversation.respondPlan),
    };

    // Usage: each card the harness puts on the canvas, once (a reopened or
    // shared conversation's cards were counted when they were made).
    const trackedCards = useRef(new Set((sharedSaved?.widgets ?? []).map((widget) => widget.id)));

    useEffect(() => {
        for (const widget of conversation.widgets) {
            if (trackedCards.current.has(widget.id)) {
                continue;
            }

            trackedCards.current.add(widget.id);
            const source = widget.info?.sourceId;

            track('studio.card', {
                kind: widget.kind,
                turn: widget.turn,
                ...(source ? { source } : {}),
                years: widget.info?.years ?? null,
                unit: widget.info?.unit ?? null,
                guest,
                variant,
            });
        }
    }, [conversation.widgets, guest, variant]);

    // Usage: the session's size on the way out (New Chat or leaving the page).
    const sessionStats = useRef({ turns: 0, cards: 0, pins: 0 });

    const endSession = () => {
        if (sessionStats.current.turns > 0) {
            track('studio.session_end', { ...sessionStats.current, guest, variant });
        }
    };

    useEffect(() => {
        if (readOnly) {
            return;
        }

        window.addEventListener('pagehide', endSession);

        return () => window.removeEventListener('pagehide', endSession);
        // The listener reads the stats ref; the closure needs no refresh.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [readOnly]);

    // Usage: a guest running into the wall, once per visit.
    const wallTracked = useRef(false);

    useEffect(() => {
        if (outOfPrompts && !wallTracked.current) {
            wallTracked.current = true;
            track('guest.wall_hit', { prompts: guestUsed, variant });
        }
    }, [outOfPrompts, guestUsed, variant]);

    useEffect(() => {
        logRefusedDescriptions(sharedSaved?.widgets ?? []);
    }, [sharedSaved]);

    const pinCount = doc.pinnedIds.length;
    const cardCount = conversation.widgets.length;

    useEffect(() => {
        sessionStats.current = { turns: sentCount, cards: cardCount, pins: pinCount };
    }, [sentCount, cardCount, pinCount]);

    const save = useConversationSave({
        chat,
        doc,
        readOnly: !account,
        initialLayout: sharedSaved?.layout,
        initialOrder: sharedSaved?.order,
        initialPads: sharedSaved?.pads,
        initialMine: sharedSaved?.mine,
        withdrawn: { settled, withhold, mark },
    });
    const { buildSnapshot, goOn } = save;

    useEffect(() => {
        if (askedFrom < Infinity) goOn();
    }, [askedFrom, goOn]);

    // A guest leaving the page, most often for the sign-in the wall points
    // at, takes the canvas with them: the snapshot waits in this tab, and
    // the restore below puts it back once there is an account to save it to.
    // The hook is on the leaving itself, so the header's sign-in and every
    // other way out are covered alike: the cleanup catches a route change
    // inside the app (the wall's own `router.push`, which fires no page
    // event), and `pagehide` catches the load that leaves the site.
    useEffect(() => {
        if (!guest) {
            return;
        }

        const stash = () => stashGuestSession(() => window.sessionStorage, buildSnapshot());

        window.addEventListener('pagehide', stash);

        return () => {
            window.removeEventListener('pagehide', stash);
            stash();
        };
    }, [guest, buildSnapshot]);

    const modals = useStudioModals();
    const derivedTheme = deriveTheme(doc.theme);
    // On a phone the chat and the sheet take turns (one pill switches them).
    const phone = useIsPhone();

    useEffect(() => () => window.clearTimeout(leaveTimer.current), []);

    // The landing's stage-out, then the workspace. Under reduced motion the
    // stylesheets run no stage-out, so the workspace shows at once.
    const enterWorkspace = () => {
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
            setMode('workspace');

            return;
        }

        setMode('leaving');
        leaveTimer.current = window.setTimeout(() => setMode('workspace'), STAGE_OUT_MS);
    };

    // A new canvas from the prompt (or a suggestion).
    // A question handed over from the search page (`/studio?q=…&seed=…`),
    // with the token its seeds are stored under, the token of the turn Get
    // Data started for it (`hold`) and, for a search example, its source.
    // Consumed once, below, after `begin` exists.
    const handover = questionParam(searchParams, 'q');
    const seedToken = searchParams.get('seed');
    const holdToken = searchParams.get(HANDOFF_HOLD_PARAM);
    const handoverSource = handoffPromptSource(searchParams);
    const handedOver = useRef(false);
    // A question the search API's router moved here: its conversation says
    // why and offers the way back, until New Chat or a saved conversation
    // replaces it. Read once, since an account's first turn moves the URL.
    const [routed, setRouted] = useState(() => routedArrival(searchParams));

    // `source` names the example a picked question came from; a typed one
    // has none. `held` is the turn Get Data started for the question, or
    // `adopted` when this page load took it already and starts nothing more.
    const begin = (
        text: string,
        source?: PromptSource,
        seeds?: Seed[],
        held?: HeldTurn | 'adopted',
    ) => {
        const trimmed = text.trim();

        if (held === 'adopted') {
            return;
        }

        if (!trimmed) {
            void held?.cancel();
            inputRef.current?.focus();

            return;
        }

        const id = uuid();

        // The conversation gets its own URL, so a refresh comes back to it.
        // A guest's is not saved, so the URL stays /studio.
        if (account) {
            window.history.replaceState(null, '', `/studio/${id}`);
        }

        save.track(id, {});
        doc.reset();
        setQuery(trimmed);
        chat.send(trimmed, undefined, seeds, undefined, source, held);

        // A handed-over question is already on the workspace.
        if (mode === 'start') {
            enterWorkspace();
        }
    };

    // Reopen a saved conversation exactly as it was left, with the same
    // transcript, widgets, pins and card layout; follow-ups keep saving under
    // its id.
    // A guest canvas restored after sign-in (`fromGuest`) has no owner until
    // its first save claims it, and before then the harness state read
    // answers 404, so the restore reads the harness once that save lands.
    // `held` is the document the server holds, when the page opens another.
    const openSaved = (
        stored: SavedConversation,
        fromGuest = false,
        held: SavedConversation | undefined = fromGuest ? undefined : stored,
    ) => {
        // A fork's inherited turns and cards are marked as such (openedSave).
        const saved = openedSave(stored);

        setRouted(null);

        // A guest's canvas has no URL of its own (begin).
        if (account) {
            window.history.replaceState(null, '', `/studio/${saved.id}`);
        }

        saved.widgets.forEach((widget) => trackedCards.current.add(widget.id));
        logRefusedDescriptions(saved.widgets);
        save.track(saved.id, saved.layout, saved.order, saved.pads, saved.mine, held);
        doc.load(saved);
        setQuery(saved.title);
        chat.hydrate(saved);
        setOpening(openingOf(saved));
        setAskedFrom(Infinity);

        // The harness's copy of the conversation fills in what the snapshot
        // missed: a pending card, a turn that ended or paused after the page
        // left, a turn left running.
        if (account && fromGuest) {
            const { reattach } = chat;

            // A failed save leaves the wait open for the next save of this
            // conversation; the page leaving it ends the wait.
            const awaitLanding = () => {
                void save.whenSaved(saved.id).then((landed) => {
                    if (landed) {
                        setUnsavedGuestId((id) => (id === saved.id ? null : id));
                        reattach();
                    } else if (save.conversationId() === saved.id) {
                        console.warn(
                            'studio: the restored guest conversation did not save; the harness state is not read yet',
                            saved.id,
                        );
                        awaitLanding();
                    } else {
                        setUnsavedGuestId((id) => (id === saved.id ? null : id));
                    }
                });
            };

            setUnsavedGuestId(saved.id);
            awaitLanding();
        } else if (account) {
            chat.reattach();
        }

        if (mode !== 'workspace') enterWorkspace();
    };

    // Another tab wrote a newer session part, so this page opens that one.
    // A turn of this page ends first: reattach then reads it back from the
    // harness when both tabs are on one harness conversation.
    const { behind } = save;
    const busy =
        chat.thinking || !!chat.plan?.live || chat.clarify !== null || chat.queued.length > 0;
    const openNewer = useEffectEvent((stored: SavedConversation) =>
        openSaved(save.over(stored), false, stored),
    );

    useEffect(() => {
        if (!behind || busy) return;

        // After a read that fails, the next save finds it again.
        void readSaved(behind.id, openNewer);

        return dropRead;
    }, [behind, busy, readSaved, dropRead]);

    // Signed in, with a guest canvas waiting in this tab, Studio reopens it
    // instead of the empty landing. A guest gets back only the canvas they put
    // aside to sign in for (putAside), once. Saving is on by then, so hydrating it
    // also writes it to history. Deferred by a tick on purpose. `openSaved`
    // starts the landing's stage-out on a timer that the mount effect's
    // cleanup clears, and in development React mounts, cleans up and mounts
    // again; starting it inside that window would cancel the transition and
    // leave the page on a blank stage.
    const restored = useRef(false);

    useEffect(() => {
        if (readOnly || openId || shared || handover) {
            return;
        }

        const handle = window.setTimeout(() => {
            // Claimed inside the timer, not before it: development mounts,
            // cleans up and mounts again, and a flag set on the way in
            // would have the second pass skip the restore the first one
            // never got to run.
            if (restored.current) {
                return;
            }

            restored.current = true;

            if (guest) {
                const aside = returnGuestSession(() => window.sessionStorage);

                if (aside) {
                    reopeningRef.current = true;
                    openSaved(aside.saved);
                    chat.reopenPause(aside.pause);
                }

                return;
            }

            const saved = takeGuestSession(() => window.sessionStorage);

            if (saved) {
                openSaved(saved, true);
            }
        }, 0);

        return () => window.clearTimeout(handle);
        // `openSaved` is rebuilt every render; the ref is what makes this
        // run once.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [guest, readOnly, openId, shared, handover]);

    const landingHistory = useLandingHistory({
        onLanding: mode === 'start' && account,
        openId,
        disabled: !account,
        onOpen: openSaved,
        savedRead,
    });

    // Back to the landing: flush an account's pending save so the canvas
    // being left is not lost. A guest's is not saved.
    const onLeaveRef = useRef<(() => void) | undefined>(undefined);
    const clear = () => {
        onLeaveRef.current?.();
        onLeaveRef.current = undefined;
        endSession();
        dropRead();
        if (account) save.flush();

        save.track(null, {});
        window.history.replaceState(null, '', '/studio');
        window.clearTimeout(leaveTimer.current);
        setRouted(null);
        setArrival(null);
        setQuery('');
        setFollowDraft('');
        setEditTarget(null);
        setChatCollapsed(false);
        setChatTab('chat');
        doc.reset();
        modals.closeAll();
        chat.reset();
        setOpening(null);
        setMode('start');
    };
    const startNew = (onLeave?: () => void) => {
        onLeaveRef.current = onLeave;

        const working = chat.thinking || chat.plan?.live || chat.clarify !== null;
        const answered = chat.messages.some((message) => message.role === 'bot' && message.text);

        if (guest && (visibleWidgets.length > 0 || working || answered)) {
            modals.clear.show();
        } else {
            clear();
        }
    };
    const putAside = (): boolean => {
        const saved = save.buildSnapshot();

        // A running turn has no pause to answer.
        return (
            saved !== null &&
            putGuestSessionAside(
                () => window.sessionStorage,
                saved,
                chat.thinking ? null : chat.heldPause(),
            )
        );
    };

    // A live share's canvas: its data cards drawn on current data as each
    // refresh answers, and their states. A snapshot's cards its page could
    // not draw are filled the same way. The owner's own widgets pass
    // through untouched.
    const { canvas: harnessCanvas, pendingCards, owedRemovals } = conversation;
    const { widgets: turnWidgets } = withoutWithdrawn;
    const { visibleWidgets: canvasWidgetsOf } = doc;
    const editedWidgets = useMemo(
        () =>
            editedCanvasCards(harnessCanvas, pendingCards, (canvas) =>
                canvasWidgetsOf(turnWidgets, canvas, owedRemovals),
            ),
        [harnessCanvas, pendingCards, turnWidgets, owedRemovals, canvasWidgetsOf],
    );
    const { widgets: visibleWidgets, live: liveCanvas } = useLiveCards(shared, editedWidgets);

    // The turn each chat card came in, so the canvas lands a turn's cards
    // together.
    const cardTurns = useMemo(
        () => Object.fromEntries(chat.widgets.map((widget) => [widget.id, widget.turn])),
        [chat.widgets],
    );

    useLayoutEffect(() => {
        shownIdsRef.current = visibleWidgets.map((widget) => widget.id);
    }, [visibleWidgets]);

    const isOnCanvas = (id: string) => visibleWidgets.some((widget) => widget.id === id);
    // The follow-up's card follows its replacements to the card standing in
    // its place, and the target goes once no card of its chain is on the
    // canvas.
    const { titles } = doc;
    const cardTitleOf = useCallback(
        (id: string): string => {
            const widget = visibleWidgets.find((other) => other.id === id);

            return titles[id] ?? (widget ? widgetTitle(widget) : 'Card');
        },
        [visibleWidgets, titles],
    );
    const followedTarget = standingTarget(
        editTarget,
        { has: isOnCanvas },
        doc.replacedIds,
        cardTitleOf,
    );
    const flyToCard = (id: string) => flyToCardRef.current?.(id);
    // A question's cards → Gather on the canvas. The fly waits a frame, for
    // the rows the gather commits.
    const gatherCards: GatherAction = {
        can: (ids) => boardActionsRef.current?.canGather(ids) ?? false,
        run: (ids) => {
            if (boardActionsRef.current?.gather(ids) !== 'changed') {
                return;
            }

            tidyButton.gathered(ids);

            const [first] = ids;

            if (first) {
                requestAnimationFrame(() => flyToCard(first));
            }
        },
        undoable: (ids) => tidyButton.undoesGather(ids, canUndo),
        undo: tidyButton.undo,
    };
    // Card menu → Change unit → Send: a turn that moves the card to `unit`.
    const changeUnit = (id: string, unit: UnitChoice) => {
        const widget = chat.widgets.find((other) => other.id === id);
        const change = widget && cardUnitChange(widget, cardTitleOf(id), unit);

        return !!change && chat.applyUnit(change);
    };

    // A card page's change of years or places: a turn that redraws the card.
    const changeYears = (id: string, from: number, to: number) => {
        const widget = chat.widgets.find((other) => other.id === id);
        const change = widget && yearsChange(widget, cardTitleOf(id), from, to);

        return !!change && chat.applyChange(change);
    };
    const changePlaces = (id: string, role: string, places: PlaceOption[]) => {
        const widget = chat.widgets.find((other) => other.id === id);
        const change = widget && placesChange(widget, cardTitleOf(id), role, places);

        return !!change && chat.applyChange(change);
    };

    // A card the harness holds goes on and off the canvas by the harness's
    // manifest, so Add and Remove are edits sent to the harness. A text card
    // and a fork's inherited card live only here (isHarnessCard).
    const harnessCard = (id: string) =>
        isHarnessCard({ widgets: chat.widgets, localIds: doc.localIds }, id);

    // Chat chip → Add: back on the canvas.
    const addWidget = (id: string) => {
        if (harnessCard(id)) {
            chat.syncCanvas([{ op: 'add', component_id: id }]);
        } else {
            doc.addWidget(id);
        }
    };

    // The cards a legacy canvas's save held that its harness session never
    // held become local cards, before the frame that takes the manifest is
    // painted: the ones it showed stay on the canvas, and the ones it hid
    // stay off it, so Add brings one back on the page alone.
    const { localCards } = conversation;
    const { addLocalIds } = doc;

    useLayoutEffect(() => {
        addLocalIds(localCards.shown, localCards.hidden);
    }, [localCards, addLocalIds]);

    // A harness card's pin is the harness manifest's (chat.pins): the
    // document takes it, keeping the pins of the cards only the page holds,
    // the ones the effect above made local included.
    // A legacy canvas, whose manifest has not been taken, keeps the save's.
    const { pins, widgets: chatWidgets } = chat;
    const { takeHarnessPins } = doc;

    useLayoutEffect(() => {
        if (pins) {
            takeHarnessPins(pins, chatWidgets);
        }
    }, [pins, chatWidgets, takeHarnessPins]);

    // The card menu's Remove and Pin. A harness card's edit goes to the
    // harness, whose answer settles it; a legacy canvas shows its pin here
    // at once.
    const removeCard = (id: string) => {
        if (harnessCard(id)) {
            chat.syncCanvas([{ op: 'remove', component_id: id }]);
        } else {
            doc.removeWidget(id);
        }
    };
    const togglePin = (id: string) => {
        if (!harnessCard(id)) {
            doc.togglePin(id);

            return;
        }

        if (!pins) {
            doc.togglePin(id);
        }

        chat.syncCanvas([pinEdit(pins ?? doc.pinnedIds, id)]);
    };

    // Studio opens on the handed-over question instead of a blank canvas.
    // For an account, the id-bearing URL replaces this one as soon as the
    // turn starts, so a refresh continues the conversation. A guest's
    // conversation has no URL of its own, so its entry becomes the
    // question as a draft (arrivalDraftHref): Back, Forward, a reload or a
    // copied link open the landing with the question unsent, and spend no
    // second prompt. The question is already on the workspace, so the turn
    // starts here, after the commit that showed it. A turn Get Data started
    // during the move's hold is adopted, and a hard load or a reload, which
    // find none, post their own. A turn this page load adopted already
    // starts nothing more.
    useEffect(() => {
        if (!handover || handedOver.current) {
            return;
        }

        handedOver.current = true;
        // Seeds that cannot be read leave the question alone.
        begin(
            handover,
            handoverSource,
            (seedToken && takeSeeds(() => window.sessionStorage, seedToken)) || undefined,
            (holdToken && takeHeldTurn(holdToken, { seedToken, source: handoverSource })) ||
                undefined,
        );

        const draft = !account && arrivalDraftHref(new URLSearchParams(window.location.search));

        if (draft) {
            window.history.replaceState(null, '', draft);
        }
        // `begin` is rebuilt every render; the ref is what makes this run once.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [handover, handoverSource, seedToken, holdToken]);

    // Card menu → Ask follow up: the question itself is typed in the chat
    // input, so this only arms the card as its target (chip above the input)
    // and opens the chat to type into. The turn then carries the card's
    // component_ref, so the agent answers about, or reworks, that card
    // instead of re-deriving what "it" means from the transcript.
    const askFollowUp = (id: string, title: string) => {
        setChatCollapsed(false);
        setEditTarget({ id, title });
    };

    // The Data tab: every visible card with a revision to export.
    const shareData: ShareDatum[] = visibleWidgets.flatMap((widget) =>
        widget.kind !== 'text' && widget.ref && !unavailable[widget.id]
            ? [{ id: widget.id, title: cardTitleOf(widget.id), ref: widget.ref, kind: widget.kind }]
            : [],
    );
    const infoWidget = visibleWidgets.find((widget) => widget.id === infoCardId) ?? null;
    const downloadWidget = visibleWidgets.find((widget) => widget.id === downloadCardId) ?? null;

    // Card-type tabs are dynamic: a type only gets a tab once it exists on
    // the canvas (nothing to filter otherwise), each with its live count. If
    // the selected tab's type disappears (e.g. a reset), the view falls back
    // to All.
    const kindCounts = visibleWidgets.reduce<Record<string, number>>((acc, widget) => {
        const kind = effectiveKind(widget, doc.views[widget.id]);

        acc[kind] = (acc[kind] ?? 0) + 1;

        return acc;
    }, {});
    const tabFor = (id: string, label: string, kind: string) =>
        kindCounts[kind] ? [{ id, label, count: kindCounts[kind] }] : [];
    const cardTabItems = [
        { id: 'all', label: 'All', count: visibleWidgets.length },
        ...tabFor('stats', 'Stats', 'key_number'),
        ...tabFor('charts', 'Charts', 'chart'),
        ...tabFor('tables', 'Tables', 'table'),
        ...tabFor('notes', 'Notes', 'text'),
    ];
    const activeCardsTab = cardTabItems.some((tab) => tab.id === cardsTab) ? cardsTab : 'all';
    // A share shows the filters only when there's something to filter:
    // at least two kinds of card on the sheet.
    const showFilters =
        visibleWidgets.length > 0 && (!shared || Object.keys(kindCounts).length >= 2);

    // From the first send until the workspace mounts, the landing's field is
    // on screen and keeps focus, so a quick follow-up is typed into it.
    // It then holds the follow-up draft, so that text carries into the chat's
    // follow-up field, and Enter sends it as a follow-up.
    const leaving = mode === 'leaving';
    const sendDraft = (text: string, source?: PromptSource) => {
        if (text.trim()) {
            send(text, undefined, undefined, undefined, source);
            setFollowDraft('');
        }
    };

    // A handed-over question before its turn starts: shown as the turn will
    // show it, the question with its pending line. React runs the effects
    // of a commit that a view transition carries only once the transition
    // ends, so the turn the handover effect starts lands after Get Data's
    // move, and the move carries this transcript in. A guest's wall is known
    // only on the client, so a guest's hard load shows it from the first
    // client render, and a guest out of prompts never sees it.
    const shownChat =
        arrival && chat.messages.length === 0 && !walled && (!guest || clientRendered)
            ? {
                  ...chat,
                  messages: [{ role: 'user' as const, text: arrival, turn: 1 }],
                  thinking: true,
                  status: ARRIVAL_STATUS,
              }
            : { ...chat, ...withoutWithdrawn };
    const firstPrompt = chat.messages.find((message) => message.role === 'user')?.text ?? query;
    const title = liveTitle(doc.conversationTitle, firstPrompt, shownChat);
    const inWorkspace = mode === 'workspace';

    // Phone: the card filters get their own tools row while the sheet is on
    // screen; the section moves the sheet's top down for it.
    const filtersRow = phone && showFilters && (solo || chatCollapsed);
    // Phone: while the chat is on screen the sheet hides behind it.
    const chatShown = phone && inWorkspace && !solo && !chatCollapsed;
    // More Info → Cite: one snapshot link per card and the data it draws
    // (citeLinkKey), kept for the session.
    const citeInfoCard =
        infoWidget && !readOnly
            ? () => {
                  const key = citeLinkKey(infoWidget);

                  setCiteLinks((now) => ({ ...now, [key]: 'minting' }));
                  void citeLinkOnce(citeLinksInFlight.current, key, async () =>
                      citeLinkOf(
                          await mintOnce(citeKeys, key, (idempotencyKey) =>
                              save.createShare('card', infoWidget.id, 'snapshot', idempotencyKey),
                          ),
                      ),
                  )
                      .then((link): CitedSnapshot | CiteAsk => ('id' in link ? link : link.refusal))
                      .then((settled) => setCiteLinks((now) => ({ ...now, [key]: settled })));
              }
            : undefined;

    return {
        variant,
        shared,
        examples,
        readOnly,
        account,
        solo,
        guest,
        walled,
        promptsWaiting,
        guestPrompts,
        phone,
        chat: shownChat,
        doc,
        save,
        modals,
        landingHistory,
        mode: {
            current: mode,
            leaving,
            inWorkspace,
            begin,
            sendDraft,
            startNew,
            clear,
            putAside,
        },
        stage: {
            sectionRef,
            gridCell,
            gridScale,
            fills,
            theme: derivedTheme,
            filtersRow,
            chatShown,
        },
        drafts: {
            query,
            setQuery,
            followDraft,
            setFollowDraft,
            inputRef,
            editTarget: followedTarget,
            setEditTarget,
        },
        view: {
            chatTab,
            setChatTab,
            chatCollapsed,
            setChatCollapsed,
            cardTabs: cardTabItems,
            cardsTab: activeCardsTab,
            setCardsTab,
            showFilters,
        },
        canvas: {
            widgets: visibleWidgets,
            unavailable,
            live: liveCanvas,
            liveDataThrough: liveCanvas ? liveDataThrough(visibleWidgets, liveCanvas) : undefined,
            flyToCardRef,
            turns: cardTurns,
            isOnCanvas,
            titleOf: cardTitleOf,
            flyTo: flyToCard,
            changeUnit,
            changeYears,
            changePlaces,
            add: addWidget,
            remove: removeCard,
            togglePin,
            askFollowUp,
        },
        board: {
            actionsRef: boardActionsRef,
            canUndo,
            onUndoChange: setCanUndo,
            tidy: tidyButton,
            gather: gatherCards,
            announceRef,
        },
        panels: {
            infoCardId,
            setInfoCardId,
            infoWidget,
            infoCiteLink: infoWidget ? citeLinks[citeLinkKey(infoWidget)] : undefined,
            citeInfoCard,
            downloadWidget,
            setDownloadCardId,
            shareData,
        },
        arrival,
        routed,
        title,
        firstPrompt,
    };
};
