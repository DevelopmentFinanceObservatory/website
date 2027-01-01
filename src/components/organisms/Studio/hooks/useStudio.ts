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
import { deriveTheme, type ThemeDerived } from '@/lib/studio/theme';
import { isPrompt, isRefundedPrompt } from '@/lib/studio/transcript';
import type { StudioVariant } from '@/lib/studio/variant';
import { widgetTitle } from '@/lib/studio/widgetTitle';
import { NOTHING_WITHHELD, withholdWithdrawn, type Withheld } from '@/lib/studio/withdrawnCards';
import type { PlaceOption, PromptSource, Seed, UnitChoice } from '@/lib/studio/wire';
import { uuid } from '@/lib/uuid';

// Hardcoded hex, by the canvas-layer convention.
const FILL_SHADES = ['#ffffff', '#eceada', '#dedcc6', '#cfceb6'];

const STAGE_OUT_MS = 560;

const RECAP_WAIT_MS = 5_000;
const ARRIVAL_STATUS = 'Resolving the question';

export type StudioMode = 'start' | 'leaving' | 'workspace';

export type StudioProps = {
    // A public share (/s/<id>), which opens read-only on the stored conversation. A `live` share's
    // data cards arrive drawn on current data (`drawn`), settled as drawing nothing (`unreadable`)
    // or waiting to be filled (see useLiveCards), as a snapshot's `undrawn` cards are. `slots`
    // names the slot that draws each card, whose rows a download serves. `servedAt` is when each
    // snapshot card's slot began to show its data, `createdAt` when the share was made, and
    // `citeAs` the absolute address a snapshot card's citation names.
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
    openId?: string;
    // Signed out: `guestPrompts` prompts, then the wall. Nothing is saved, and shares are unowned
    // snapshots.
    guest?: boolean;
    guestPrompts?: number;
    examples?: readonly string[];
    variant?: StudioVariant;
};

// The guest's prompt count in this browser, which decides when the wall goes up. The proxy enforces
// the allowance (src/lib/studio/spendPrompt): a guest past it, from a cleared browser too, gets its
// refusal as the reply.
const guestListeners = new Set<() => void>();
const readGuestUsed = () => guestPromptsUsed(localStorage);
const addGuestUsed = (delta: number) => {
    addGuestPrompts(() => localStorage, delta);
    guestListeners.forEach((listener) => listener());
};
const subscribeNothing = () => () => {};
const onClient = () => true;
const onServer = () => false;
// The count is of a UTC day, so a tab left open reads it again when the reader comes back to it.
const subscribeGuest = (listener: () => void) => {
    guestListeners.add(listener);
    window.addEventListener('focus', listener);

    return () => {
        guestListeners.delete(listener);
        window.removeEventListener('focus', listener);
    };
};

type Setter<T> = Dispatch<SetStateAction<T>>;

export type CardTab = { id: string; label: string; count: number };

export type StudioModel = {
    variant: StudioVariant;
    shared: StudioProps['shared'];
    examples: readonly string[];

    readOnly: boolean;
    account: boolean;
    solo: boolean;
    guest: boolean;
    walled: boolean;
    guestPrompts: number;
    phone: boolean;

    /**
     * The conversation, with its sends behind the guest gate. A handed-over question shows here as
     * its first turn, pending, until that turn starts (`arrival`).
     */
    chat: ReturnType<typeof useChat>;
    doc: ReturnType<typeof useCanvasDocument>;
    save: ReturnType<typeof useConversationSave>;
    modals: ReturnType<typeof useStudioModals>;
    landingHistory: ReturnType<typeof useLandingHistory>;

    mode: {
        current: StudioMode;
        leaving: boolean;
        inWorkspace: boolean;
        begin: (text: string, source?: PromptSource, seeds?: Seed[]) => void;
        sendDraft: (text: string, source?: PromptSource) => void;
        /**
         * New Chat: `clear`, asking first when that would lose a guest's cards or answers, an
         * answer on its way, or a plan or question that waits. `onLeave` runs once the canvas is
         * about to go, and not when the guest cancels.
         */
        startNew: (onLeave?: () => void) => void;
        clear: () => void;
        /**
         * Lets the canvas reopen for a guest who leaves to sign in and comes back without doing so.
         * False when the browser could not store it.
         */
        putAside: () => boolean;
    };

    stage: {
        sectionRef: RefObject<HTMLElement | null>;
        gridCell: number;
        gridScale: number;
        fills: GridFill[];
        theme: ThemeDerived;
        filtersRow: boolean;
        chatShown: boolean;
    };

    drafts: {
        query: string;
        setQuery: Setter<string>;
        followDraft: string;
        setFollowDraft: Setter<string>;
        inputRef: RefObject<PromptField | null>;
        editTarget: EditTarget | null;
        setEditTarget: Setter<EditTarget | null>;
    };

    view: {
        chatTab: ChatTab;
        setChatTab: Setter<ChatTab>;
        chatCollapsed: boolean;
        setChatCollapsed: Setter<boolean>;
        cardTabs: CardTab[];
        cardsTab: string;
        setCardsTab: Setter<string>;
        showFilters: boolean;
    };

    arrival: string | null;
    routed: ReturnType<typeof routedArrival>;

    canvas: {
        widgets: Widget[];
        unavailable: Record<string, string>;
        live: ReturnType<typeof useLiveCards>['live'];
        liveDataThrough: ReturnType<typeof liveDataThrough> | undefined;
        flyToCardRef: RefObject<((id: string) => void) | null>;
        turns: Record<string, number>;
        isOnCanvas: (id: string) => boolean;
        titleOf: (id: string) => string;
        flyTo: (id: string) => void;
        /**
         * Each change returns whether a turn went (sent or queued): false when the card's offer
         * does not take it, a plan or a question stops changes (`chat.changesHeld`), or the guest
         * gate stopped it.
         */
        changeUnit: (id: string, unit: UnitChoice) => boolean;
        changeYears: (id: string, from: number, to: number) => boolean;
        changePlaces: (id: string, role: string, places: PlaceOption[]) => boolean;
        add: (id: string) => void;
        remove: (id: string) => void;
        togglePin: (id: string) => void;
        askFollowUp: (id: string, title: string) => void;
    };

    board: {
        actionsRef: RefObject<BoardActions | null>;
        canUndo: boolean;
        onUndoChange: (available: boolean) => void;
        tidy: TidyButton;
        gather: GatherAction;
        announceRef: RefObject<((text: string) => void) | null>;
    };

    panels: {
        infoCardId: string | null;
        setInfoCardId: Setter<string | null>;
        infoWidget: Widget | null;
        infoCiteLink: CitedSnapshot | CiteAsk | undefined;
        citeInfoCard: (() => void) | undefined;
        downloadWidget: Widget | null;
        setDownloadCardId: Setter<string | null>;
        shareData: ShareDatum[];
    };

    title: string;
    firstPrompt: string;
};

export const useStudio = ({
    shared,
    openId,
    guest = false,
    guestPrompts = GUEST_PROMPTS,
    examples = [],
    variant = 'classic',
}: StudioProps): StudioModel => {
    // A share keeps the cards its page showed that its harness never had, as the owner's reopened
    // copy does (openedSave).
    const sharedSaved = useMemo(
        () => (shared ? withUnheldShownCards(shared.saved) : undefined),
        [shared],
    );

    const readOnly = !!shared;
    const account = !readOnly && !guest;
    const solo = !!shared && shared.kind !== 'conversation';
    const sectionRef = useReveal<HTMLElement>();
    const gridCell = useGridCell();
    const gridScale = gridCell / GRID_CELL;
    const searchParams = useSearchParams();
    // A question handed over from Get Data opens straight on the workspace with the question
    // already in its transcript (`shownChat`), so the page Get Data's move carries in is the page
    // that stays. `data-arrival` stops the workspace's entrance animations until New Chat leaves
    // it. Read once, at mount.
    const [arrival, setArrival] = useState(() =>
        shared || openId ? null : questionParam(searchParams, 'q'),
    );
    const [mode, setMode] = useState<StudioMode>(shared || arrival ? 'workspace' : 'start');
    const fills = useGridFills({
        shades: FILL_SHADES,
        cols: 96,
        rows: 54,
        active: mode === 'start',
    });
    const inputRef = useRef<PromptField>(null);
    const [query, setQuery] = useState(
        () =>
            sharedSaved?.title ?? arrival ?? questionParam(searchParams, STUDIO_DRAFT_PARAM) ?? '',
    );
    const [followDraft, setFollowDraft] = useState('');
    const [chatTab, setChatTab] = useState<ChatTab>('chat');
    const [cardsTab, setCardsTab] = useState('all');
    const [chatCollapsed, setChatCollapsed] = useState(solo);
    const [editTarget, setEditTarget] = useState<EditTarget | null>(null);
    const [infoCardId, setInfoCardId] = useState<string | null>(null);
    // The snapshot links asked for to cite cards, by card and the data it draws (`citeLinkKey`).
    // Kept for the session, so More Info opened again on an unchanged card makes no second public
    // share.
    const [citeLinks, setCiteLinks] = useState<Record<string, CitedSnapshot | CiteAsk>>({});
    const citeLinksInFlight = useRef(new Map<string, Promise<CiteLink>>());
    const [citeKeys] = useState(actionKeys);
    const [downloadCardId, setDownloadCardId] = useState<string | null>(null);
    const flyToCardRef = useRef<((id: string) => void) | null>(null);
    const boardActionsRef = useRef<BoardActions | null>(null);
    const announceRef = useRef<((text: string) => void) | null>(null);
    const tidyButton = useTidyButton(boardActionsRef, (text) => announceRef.current?.(text));
    const [canUndo, setCanUndo] = useState(false);
    const leaveTimer = useRef(0);

    const doc = useCanvasDocument(sharedSaved);
    const savedRead = useSavedRead();
    const { read: readSaved, drop: dropRead } = savedRead;
    // The guest canvas restored after sign-in whose first save has not landed. The harness state
    // read answers 404 until it does, so the page reads no state meanwhile.
    const [unsavedGuestId, setUnsavedGuestId] = useState<string | null>(null);
    const shownIdsRef = useRef<string[]>([]);
    const settledRef = useRef<(within?: number) => Promise<Withheld>>(async () => NOTHING_WITHHELD);
    const recapOf = useCallback(
        async (messages: ChatMessage[]) =>
            withholdWithdrawn({ widgets: [], messages }, await settledRef.current(RECAP_WAIT_MS))
                .messages,
        [],
    );
    const conversation = useChat(sharedSaved, {
        onCardReplaced: doc.renameWidget,
        onTitle: doc.takeWrittenTitle,
        shownCards: () => shownIdsRef.current,
        recapOf,
        readsState: account && unsavedGuestId === null,
        // A new question a turn handed back joins the queue past the gate below, so the queue sends
        // it through the gate.
        admitHandedBack: (text, queued, run) => prompt(undefined, text.trim().length, run, queued),
        pausesHoldChanges: variant === 'prompt',
        holdRemovals: variant === 'prompt',
    });
    // Everything drawn reads `withheld`. Saves keep the conversation as it is.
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
    const guestUsed = useSyncExternalStore(subscribeGuest, readGuestUsed, () => 0);
    const clientRendered = useSyncExternalStore(subscribeNothing, onClient, onServer);
    // A prompt counts once it is sent, by the user turns in the transcript, so the queue's drain is
    // covered too. A prompt the harness refused before its turn started comes back, as the server's
    // meter gives it back. Only growth counts, of either: New Chat empties the transcript without
    // giving prompts back. A turn Get Data started counts here if this page adopted it, and in Get
    // Data if not.
    const sentCount = conversation.messages.filter(isPrompt).length;
    const refundedCount =
        conversation.messages.filter(isRefundedPrompt).length + conversation.droppedRefunds;
    const sentRef = useRef(sentCount);
    const refundedRef = useRef(refundedCount);
    const reopeningRef = useRef(false);

    useEffect(() => {
        const spent = Math.max(0, sentCount - sentRef.current);
        const refunded = Math.max(0, refundedCount - refundedRef.current);

        sentRef.current = sentCount;
        refundedRef.current = refundedCount;

        if (reopeningRef.current) {
            reopeningRef.current = false;

            return;
        }

        if (guest && spent !== refunded) {
            addGuestUsed(spent - refunded);
        }
    }, [guest, sentCount, refundedCount]);

    const walled = guestOutOfPrompts({
        guest,
        used: guestUsed + conversation.queued.length,
        allowance: guestPrompts,
    });
    // Every prompt goes through here: past the limit a guest's is dropped, the rest are counted as
    // usage (turn, intent and a typed prompt's length, never the text). A queued prompt is counted
    // here once, and the queue's drain sends it past this gate, except a new question a turn handed
    // back, which comes through here with the count of prompts still queued (`queued`). Returns
    // whether the prompt went.
    const prompt = (
        intent: PromptIntent | undefined,
        length: number | undefined,
        run: () => void,
        queued = conversation.queued.length,
        source?: PromptSource,
    ): boolean => {
        // Read afresh: the `?q=` handover fires from the first render's closure, before the stored
        // count has synced in.
        const event = promptEvent({
            guest,
            allowance: guestPrompts,
            used: readGuestUsed(),
            queued,
            sent: sentCount,
            intent,
            length,
            source,
        });

        if (!event) {
            return false;
        }

        track('studio.prompt', { ...event, variant });
        dropRead();
        setAskedFrom((turn) => Math.min(turn, latestTurn(conversation.messages) + 1));
        run();

        return true;
    };
    const send: typeof conversation.send = (text, options, seeds, asked, source) => {
        prompt(
            options?.intent,
            text.trim().length,
            () => conversation.send(text, options, seeds, asked, source),
            undefined,
            source,
        );
    };
    const applyChoice: typeof conversation.applyChoice = (chip) =>
        prompt('apply_choice', undefined, () => conversation.applyChoice(chip));
    // A card change the chat stops (changesHeld) sends nothing, so it spends no prompt of the
    // reader's allowance.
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

    const wallTracked = useRef(false);

    useEffect(() => {
        if (walled && !wallTracked.current) {
            wallTracked.current = true;
            track('guest.wall_hit', { prompts: guestUsed, variant });
        }
    }, [walled, guestUsed, variant]);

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

    // A guest leaving the page, most often to sign in, takes the canvas with them: the snapshot
    // waits in this tab for the restore below. The cleanup catches a route change inside the app,
    // which fires no page event, and `pagehide` catches the load that leaves the site.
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
    const phone = useIsPhone();

    useEffect(() => () => window.clearTimeout(leaveTimer.current), []);

    const enterWorkspace = () => {
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
            setMode('workspace');

            return;
        }

        setMode('leaving');
        leaveTimer.current = window.setTimeout(() => setMode('workspace'), STAGE_OUT_MS);
    };

    const handover = questionParam(searchParams, 'q');
    const seedToken = searchParams.get('seed');
    const handoverSource = handoffPromptSource(searchParams);
    const handedOver = useRef(false);
    const [routed, setRouted] = useState(() => routedArrival(searchParams));

    const begin = (text: string, source?: PromptSource, seeds?: Seed[]) => {
        const trimmed = text.trim();

        if (!trimmed) {
            inputRef.current?.focus();

            return;
        }

        const id = uuid();

        // The conversation gets its URL, so a refresh comes back to it. A guest's is not saved, so
        // the URL stays /studio.
        if (account) {
            window.history.replaceState(null, '', `/studio/${id}`);
        }

        save.track(id, {});
        doc.reset();
        setQuery(trimmed);
        chat.send(trimmed, undefined, seeds, undefined, source);

        if (mode === 'start') {
            enterWorkspace();
        }
    };

    // Reopens a saved conversation exactly as it was left. A guest canvas restored after sign-in
    // (`fromGuest`) has no owner until its first save claims it, and before then the harness state
    // read answers 404, so the restore reads the harness once that save lands. `held` is the
    // document the server has, when the page opens another.
    const openSaved = (
        stored: SavedConversation,
        fromGuest = false,
        held: SavedConversation | undefined = fromGuest ? undefined : stored,
    ) => {
        const saved = openedSave(stored);

        setRouted(null);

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

        if (account && fromGuest) {
            const { reattach } = chat;

            // A failed save leaves the wait open for the next save of this conversation. The page
            // leaving it ends the wait.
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

    // Another tab wrote a newer session part, so this page opens that one. A turn of this page ends
    // first: reattach then reads it back from the harness when both tabs are on one harness
    // conversation.
    const { behind } = save;
    const busy =
        chat.thinking || !!chat.plan?.live || chat.clarify !== null || chat.queued.length > 0;
    const openNewer = useEffectEvent((stored: SavedConversation) =>
        openSaved(save.over(stored), false, stored),
    );

    useEffect(() => {
        if (!behind || busy) return;

        void readSaved(behind.id, openNewer);

        return dropRead;
    }, [behind, busy, readSaved, dropRead]);

    // Signed in, with a guest canvas waiting in this tab, Studio reopens it, and hydrating it also
    // writes it to history. A guest gets back only the canvas they put aside to sign in for
    // (putAside), once. Deferred by a tick, because `openSaved` starts a timer that the mount
    // effect's cleanup clears: React's development double mount would otherwise leave the page on a
    // blank stage.
    const restored = useRef(false);

    useEffect(() => {
        if (readOnly || openId || shared || handover) {
            return;
        }

        const handle = window.setTimeout(() => {
            // Claimed inside the timer, because a flag set earlier would make development's second
            // mount skip the restore the first one never got to run.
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

    // An account's pending save is flushed so the canvas being left is not lost. A guest's is not
    // saved.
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

        return (
            saved !== null &&
            putGuestSessionAside(
                () => window.sessionStorage,
                saved,
                chat.thinking ? null : chat.heldPause(),
            )
        );
    };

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

    const cardTurns = useMemo(
        () => Object.fromEntries(chat.widgets.map((widget) => [widget.id, widget.turn])),
        [chat.widgets],
    );

    useLayoutEffect(() => {
        shownIdsRef.current = visibleWidgets.map((widget) => widget.id);
    }, [visibleWidgets]);

    const isOnCanvas = (id: string) => visibleWidgets.some((widget) => widget.id === id);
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
    const changeUnit = (id: string, unit: UnitChoice) => {
        const widget = chat.widgets.find((other) => other.id === id);
        const change = widget && cardUnitChange(widget, cardTitleOf(id), unit);

        return !!change && chat.applyUnit(change);
    };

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

    // A harness card goes on and off the canvas by the harness's manifest, so Add and Remove are
    // edits sent to the harness. A text card and a fork's inherited card live only here
    // (isHarnessCard).
    const harnessCard = (id: string) =>
        isHarnessCard({ widgets: chat.widgets, localIds: doc.localIds }, id);

    const addWidget = (id: string) => {
        if (harnessCard(id)) {
            chat.syncCanvas([{ op: 'add', component_id: id }]);
        } else {
            doc.addWidget(id);
        }
    };

    // The cards a legacy canvas's save had that its harness session never had become local cards,
    // before the frame that takes the manifest is painted. The ones it hid stay off the canvas.
    const { localCards } = conversation;
    const { addLocalIds } = doc;

    useLayoutEffect(() => {
        addLocalIds(localCards.shown, localCards.hidden);
    }, [localCards, addLocalIds]);

    // A harness card's pin is the harness manifest's (chat.pins). The document keeps the pins of
    // the cards only the page has, the ones the effect above made local included. A legacy canvas,
    // whose manifest has not been taken, keeps the save's.
    const { pins, widgets: chatWidgets } = chat;
    const { takeHarnessPins } = doc;

    useLayoutEffect(() => {
        if (pins) {
            takeHarnessPins(pins, chatWidgets);
        }
    }, [pins, chatWidgets, takeHarnessPins]);

    // A harness card's edit goes to the harness, whose answer settles it. A legacy canvas shows its
    // pin here at once.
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

    // For an account, the URL with the id replaces this one as soon as the turn starts. A guest's
    // entry becomes the question as a draft (arrivalDraftHref), so Back, Forward, a reload or a
    // copied link spend no second prompt. The turn starts here, after the commit that showed the
    // question.
    useEffect(() => {
        if (!handover || handedOver.current) {
            return;
        }

        handedOver.current = true;
        begin(
            handover,
            handoverSource,
            (seedToken && takeSeeds(() => window.sessionStorage, seedToken)) || undefined,
        );

        const draft = !account && arrivalDraftHref(new URLSearchParams(window.location.search));

        if (draft) {
            window.history.replaceState(null, '', draft);
        }
        // `begin` is rebuilt every render; the ref is what makes this run once.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [handover, handoverSource, seedToken]);

    // Arms the card as the target of the next question and opens the chat to type it. The turn then
    // has the card's component_ref, so the agent works on that card instead of working out what
    // "it" means.
    const askFollowUp = (id: string, title: string) => {
        setChatCollapsed(false);
        setEditTarget({ id, title });
    };

    const shareData: ShareDatum[] = visibleWidgets.flatMap((widget) =>
        widget.kind !== 'text' && widget.ref && !unavailable[widget.id]
            ? [{ id: widget.id, title: cardTitleOf(widget.id), ref: widget.ref, kind: widget.kind }]
            : [],
    );
    const infoWidget = visibleWidgets.find((widget) => widget.id === infoCardId) ?? null;
    const downloadWidget = visibleWidgets.find((widget) => widget.id === downloadCardId) ?? null;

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
    const showFilters =
        visibleWidgets.length > 0 && (!shared || Object.keys(kindCounts).length >= 2);

    // From the first send until the workspace mounts, the landing's field is on screen and keeps
    // focus, so a quick follow-up is typed into it. It then edits the follow-up draft, and Enter
    // sends it as a follow-up.
    const leaving = mode === 'leaving';
    const sendDraft = (text: string, source?: PromptSource) => {
        if (text.trim()) {
            send(text, undefined, undefined, undefined, source);
            setFollowDraft('');
        }
    };

    // A handed-over question before its turn starts, shown as the turn will show it. React runs the
    // effects of a commit in a view transition only once the transition ends, so the turn starts
    // after Get Data's move. A guest's wall is known only on the client, so a guest's hard load
    // shows the question from the first client render, and a guest out of prompts never sees it.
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

    const filtersRow = phone && showFilters && (solo || chatCollapsed);
    const chatShown = phone && inWorkspace && !solo && !chatCollapsed;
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
