'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import type { CanvasDocument } from './useCanvasDocument';
import type { useChat } from './useChat';
import type { SavedBoard } from '../canvas/useSlots';
import type { SaveNoticeKind } from '../workspace/SaveNotice';

import type { CardLayout, ReaderMarks, SavedConversation, ShareMark } from '@/lib/chat/history';
import { pushConversation } from '@/lib/chat/historyClient';
import { createSaveQueue } from '@/lib/chat/saveQueue';
import { savedTitle } from '@/lib/chat/sessionTitle';
import type { ShareMode, StudioShareKind } from '@/lib/chat/shareMode';
import { CANVAS_EMPTY_CODE, isEmptyCanvasShare } from '@/lib/chat/sharePrune';
import { savedCards } from '@/lib/studio/comingCards';
import { createSaveStamp, createSaveWaiters } from '@/lib/studio/saveWaiters';
import { readShareAnswer, type ShareMint, sharedDataCards } from '@/lib/studio/shareDialog';
import { isPrompt } from '@/lib/studio/transcript';
import { widgetTitle } from '@/lib/studio/widgetTitle';
import { type Withheld, withholdWithdrawn } from '@/lib/studio/withdrawnCards';

type UseConversationSaveArgs = {
    chat: ReturnType<typeof useChat>;
    doc: CanvasDocument;
    readOnly: boolean;
    initialLayout?: CardLayout;
    initialOrder?: string[][][];
    initialPads?: Record<string, number>;
    initialMine?: ReaderMarks;
    // What withdrawn data hides (useWithdrawnCards): `settled` resolves once every check has
    // answered, `withhold` leaves out what was found so far, and `mark` is what a save keeps of it.
    withdrawn: {
        settled: () => Promise<Withheld>;
        withhold: (saved: SavedConversation) => SavedConversation;
        mark: SavedConversation['withheld'];
    };
};

type OpenedBoard = {
    layout: CardLayout;
    order?: string[][][];
    pads?: Record<string, number>;
    mine?: ReaderMarks;
};

const SHARE_FAILED: ShareMint = { refusal: { code: 'failed' } };

/**
 * The conversation as one saveable document. Saves are debounced and keyed by a conversation id
 * minted on the first send. A Chat + Canvas share marks the transcript so everything after stays
 * private.
 */
export const useConversationSave = ({
    chat,
    doc,
    readOnly,
    initialLayout,
    initialOrder,
    initialPads,
    initialMine,
    withdrawn: { settled, withhold, mark },
}: UseConversationSaveArgs) => {
    const conversationIdRef = useRef<string | null>(null);
    const layoutRef = useRef<CardLayout>(initialLayout ?? {});
    const orderRef = useRef<string[][][] | undefined>(initialOrder);
    const padsRef = useRef<Record<string, number> | undefined>(initialPads);
    const mineRef = useRef<ReaderMarks | undefined>(initialMine);
    const [opened, setOpened] = useState<OpenedBoard & { id: string | null }>(() => ({
        id: null,
        layout: initialLayout ?? {},
        order: initialOrder,
        pads: initialPads,
        mine: initialMine,
    }));
    const saveTimer = useRef(0);
    const { snapshot: takeChatSnapshot, withStreamedReply } = chat;
    const snapshotRef = useRef<{
        messages: typeof chat.messages;
        widgets: typeof chat.widgets;
        activity: typeof chat.activity;
        mark: SavedConversation['withheld'];
        doc: Pick<
            CanvasDocument,
            | 'pinnedIds'
            | 'removedIds'
            | 'localIds'
            | 'graceIds'
            | 'graceTurn'
            | 'theme'
            | 'views'
            | 'ratios'
            | 'pitches'
            | 'shownRows'
            | 'textCards'
            | 'titles'
            | 'notes'
            | 'conversationTitle'
            | 'shareMarks'
        >;
    } | null>(null);

    // This page's writer id and snapshot sequence number, by which the server keeps an older save
    // that lands last from changing anything.
    const [saveStamp] = useState(() => createSaveStamp());

    const buildSnapshot = useCallback((): SavedConversation | null => {
        const id = conversationIdRef.current;
        const snap = snapshotRef.current;
        const firstUser = snap?.messages.find((message) => message.role === 'user');

        if (!id || !snap || !firstUser) {
            return null;
        }

        return {
            id,
            ...takeChatSnapshot(),
            ...savedTitle(snap.doc.conversationTitle, firstUser.text),
            updatedAt: Date.now(),
            ...saveStamp(),
            messages: withStreamedReply(snap.messages),
            widgets: savedCards(snap.widgets),
            activity: snap.activity,
            pinnedIds: snap.doc.pinnedIds,
            removedIds: snap.doc.removedIds,
            localIds: snap.doc.localIds,
            graceIds: snap.doc.graceIds,
            graceTurn: snap.doc.graceTurn,
            layout: layoutRef.current,
            order: orderRef.current,
            pads: padsRef.current,
            mine: mineRef.current,
            withheld: snap.mark,
            theme: snap.doc.theme,
            views: snap.doc.views,
            ratios: snap.doc.ratios,
            pitches: snap.doc.pitches,
            shownRows: snap.doc.shownRows,
            textCards: snap.doc.textCards,
            titles: snap.doc.titles,
            notes: snap.doc.notes,
            shareMarks: snap.doc.shareMarks,
        };
    }, [takeChatSnapshot, withStreamedReply, saveStamp]);

    const [waiters] = useState(createSaveWaiters);
    const queueRef = useRef(createSaveQueue(undefined, pushConversation));
    const [met, setMet] = useState<{ id: string; notice: 'deleted' | 'behind' } | null>(null);
    // The conversation whose session part another page wrote since this one opened it, until this
    // page opens that one. A new object for each save that finds it so.
    const [behind, setBehind] = useState<{ id: string } | null>(null);

    const persistNow = useCallback(() => {
        const saved = buildSnapshot();

        if (saved) {
            const answered = waiters.sending(saved.id);

            void queueRef.current.save(saved).then((outcome) => {
                answered(outcome === 'saved' || outcome === 'behind');

                if (outcome === 'deleted' || outcome === 'behind') {
                    setMet({ id: saved.id, notice: outcome });
                }

                if (outcome === 'behind') setBehind({ id: saved.id });
            });
        }
    }, [buildSnapshot, waiters]);

    const scheduleSave = useCallback(() => {
        if (readOnly) {
            return;
        }

        window.clearTimeout(saveTimer.current);
        saveTimer.current = window.setTimeout(persistNow, 600);
    }, [persistNow, readOnly]);

    const flush = useCallback(() => {
        window.clearTimeout(saveTimer.current);
        persistNow();
    }, [persistNow]);

    useEffect(() => () => window.clearTimeout(saveTimer.current), []);

    // The prompts the last snapshot had, and how many have their harness turn. A turn's stream
    // changes the transcript faster than the save debounce, so a new prompt, and the turn index its
    // stream names, are saved at once.
    const promptsRef = useRef(0);
    const namedRef = useRef<number>(undefined);

    // A layout effect, so the snapshot takes a commit's transcript in the same commit phase as the
    // reply store drops the text that transcript took (useChat's prune). No save timer runs between
    // them, so a save has that text once.
    useLayoutEffect(() => {
        snapshotRef.current = {
            messages: chat.messages,
            widgets: chat.widgets,
            activity: chat.activity,
            mark,
            doc: {
                pinnedIds: doc.pinnedIds,
                removedIds: doc.removedIds,
                localIds: doc.localIds,
                graceIds: doc.graceIds,
                graceTurn: doc.graceTurn,
                theme: doc.theme,
                views: doc.views,
                ratios: doc.ratios,
                pitches: doc.pitches,
                shownRows: doc.shownRows,
                textCards: doc.textCards,
                titles: doc.titles,
                notes: doc.notes,
                conversationTitle: doc.conversationTitle,
                shareMarks: doc.shareMarks,
            },
        };

        const prompts =
            chat.messages.filter(isPrompt).length +
            chat.messages.filter((message) => message.role === 'user' && message.harnessTurn)
                .length;
        const opened = prompts > promptsRef.current;

        promptsRef.current = prompts;

        const named = doc.conversationTitle.typedAt !== namedRef.current;

        namedRef.current = doc.conversationTitle.typedAt;

        if ((opened || named) && !readOnly) {
            window.clearTimeout(saveTimer.current);
            persistNow();
        } else {
            scheduleSave();
        }
    }, [
        mark,
        chat.messages,
        chat.widgets,
        chat.activity,
        chat.canvas,
        chat.owedRemovals,
        doc.pinnedIds,
        doc.removedIds,
        doc.localIds,
        doc.graceIds,
        doc.graceTurn,
        doc.theme,
        doc.views,
        doc.ratios,
        doc.pitches,
        doc.shownRows,
        doc.textCards,
        doc.titles,
        doc.notes,
        doc.conversationTitle,
        doc.shareMarks,
        persistNow,
        readOnly,
        scheduleSave,
    ]);

    const handleLayoutChange = useCallback(
        ({ layout, order, pads, mine }: SavedBoard) => {
            layoutRef.current = layout;
            orderRef.current = order;
            padsRef.current = pads;
            mineRef.current = mine;
            scheduleSave();
        },
        [scheduleSave],
    );

    // A public copy of what is on screen, for the whole canvas or one card. A snapshot keeps the
    // values it was made with. A live canvas or card redraws them when it opens.
    const { addShareMark } = doc;
    const shareSnapshot = useCallback((): SavedConversation | null => {
        const saved = buildSnapshot();

        return saved && withhold(saved);
    }, [buildSnapshot, withhold]);
    const publicSnapshot = useCallback(async (): Promise<SavedConversation | null> => {
        const saved = buildSnapshot();

        return saved && withholdWithdrawn(saved, await settled());
    }, [buildSnapshot, settled]);
    const createShare = useCallback(
        async (
            kind: StudioShareKind,
            cardId: string | undefined,
            mode: ShareMode,
            idempotencyKey: string,
        ): Promise<ShareMint> => {
            const saved = await publicSnapshot();

            if (!saved) {
                return SHARE_FAILED;
            }

            if (isEmptyCanvasShare(saved, kind)) {
                return { refusal: { code: CANVAS_EMPTY_CODE } };
            }

            const cards = sharedDataCards(saved, kind, cardId, widgetTitle);

            try {
                const res = await fetch('/api/share', {
                    method: 'POST',
                    headers: {
                        'content-type': 'application/json',
                        'idempotency-key': idempotencyKey,
                    },
                    body: JSON.stringify({ kind, cardId, mode, conversation: saved }),
                });
                const answer = readShareAnswer(res.ok, await res.json().catch(() => null));

                if ('id' in answer) {
                    const made: ShareMark = {
                        messageIndex: saved.messages.length,
                        userMessages: saved.messages.filter((message) => message.role === 'user')
                            .length,
                        shareId: answer.id,
                        at: Date.now(),
                        turnCount: saved.turnCount,
                        ...(kind !== 'conversation' && { kind }),
                        ...(kind === 'card' && {
                            title:
                                cards[0]?.title ??
                                saved.titles?.[cardId!] ??
                                saved.textCards?.find(({ id }) => id === cardId)?.title,
                        }),
                    };

                    if (conversationIdRef.current === saved.id) {
                        addShareMark(made);
                    } else if (!readOnly) {
                        // The reader opened another conversation meanwhile, so the link alone goes
                        // to the saved copy of this one. With no stamp, it puts no later save of it
                        // out of date.
                        void pushConversation({
                            ...saved,
                            updatedAt: made.at,
                            saveWriter: undefined,
                            saveSeq: undefined,
                            shareMarks: [...(saved.shareMarks ?? []), made],
                            changed: [['shareMarks', made.shareId]],
                        });
                    }
                }

                return { ...answer, cards };
            } catch {
                return SHARE_FAILED;
            }
        },
        [publicSnapshot, addShareMark, readOnly],
    );

    const track = useCallback(
        (
            id: string | null,
            layout: CardLayout,
            order?: string[][][],
            pads?: Record<string, number>,
            mine?: ReaderMarks,
            stored?: SavedConversation,
        ) => {
            conversationIdRef.current = id;
            queueRef.current = createSaveQueue(stored, pushConversation);
            layoutRef.current = layout;
            orderRef.current = order;
            padsRef.current = pads;
            mineRef.current = mine;
            setOpened({ id, layout, order, pads, mine });
            setBehind(null);
            waiters.track(id);
        },
        [waiters],
    );

    const over = useCallback(
        (newer: SavedConversation): SavedConversation => {
            const page = buildSnapshot();

            return page ? queueRef.current.over(newer, page) : newer;
        },
        [buildSnapshot],
    );
    const goOn = useCallback(() => setMet((now) => (now?.notice === 'behind' ? null : now)), []);

    const newer = behind !== null && behind.id === opened.id ? behind : null;
    const told: SaveNoticeKind | null = met !== null && met.id === opened.id ? met.notice : null;

    const notice: SaveNoticeKind | null = told === 'behind' && newer === null ? 'opened' : told;

    return {
        notice,
        behind: newer,
        over,
        goOn,
        openedLayout: opened.layout,
        openedOrder: opened.order,
        openedPads: opened.pads,
        openedMine: opened.mine,
        buildSnapshot,
        shareSnapshot,
        publicSnapshot,
        flush,
        handleLayoutChange,
        createShare,
        track,
        whenSaved: waiters.wait,
        conversationId: () => conversationIdRef.current,
    };
};
