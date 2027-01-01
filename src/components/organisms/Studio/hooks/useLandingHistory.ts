'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import type { useSavedRead } from './useSavedRead';

import type { SavedConversation } from '@/lib/chat/history';
import { type ConversationMeta, fetchHistory } from '@/lib/chat/historyClient';

type UseLandingHistoryArgs = {
    // The landing is showing (the list is fetched every time it is).
    onLanding: boolean;
    // /studio/<id>: the conversation to open on arrival.
    openId?: string;
    // A share never opens anything from history.
    disabled: boolean;
    onOpen: (saved: SavedConversation) => void;
    savedRead: ReturnType<typeof useSavedRead>;
};

/**
 * The account's conversations for the landing (My History) and the ways
 * into one: a history row, or /studio/<id> on arrival.
 */
export const useLandingHistory = ({
    onLanding,
    openId,
    disabled,
    onOpen,
    savedRead: { reading, read },
}: UseLandingHistoryArgs) => {
    const [history, setHistory] = useState<ConversationMeta[]>([]);
    // Latest opener, so a read opens with the page as it then is.
    const onOpenRef = useRef(onOpen);

    useEffect(() => {
        onOpenRef.current = onOpen;
    }, [onOpen]);

    useEffect(() => {
        if (!onLanding) {
            return;
        }

        let active = true;

        fetchHistory().then((list) => {
            if (active) {
                setHistory(list);
            }
        });

        return () => {
            active = false;
        };
    }, [onLanding]);

    const open = useCallback(
        (id: string) =>
            void read(
                id,
                (saved) => onOpenRef.current(saved),
                () => window.history.replaceState(null, '', '/studio'),
            ),
        [read],
    );

    // /studio/<id>: open it once, as soon as the landing mounts, and not again
    // when the session goes and comes back.
    const openedId = useRef<string>(undefined);

    useEffect(() => {
        if (!openId || disabled || openedId.current === openId) return;

        openedId.current = openId;
        open(openId);
    }, [openId, disabled, open]);

    // An unmount ends the read (useSavedRead), so a mount after it asks again.
    useEffect(
        () => () => {
            openedId.current = undefined;
        },
        [],
    );

    return { history, reading, open };
};
