'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import type { useSavedRead } from './useSavedRead';

import type { SavedConversation } from '@/lib/chat/history';
import { type ConversationMeta, fetchHistory } from '@/lib/chat/historyClient';

type UseLandingHistoryArgs = {
    onLanding: boolean;
    openId?: string;
    disabled: boolean;
    onOpen: (saved: SavedConversation) => void;
    savedRead: ReturnType<typeof useSavedRead>;
};

export const useLandingHistory = ({
    onLanding,
    openId,
    disabled,
    onOpen,
    savedRead: { reading, read },
}: UseLandingHistoryArgs) => {
    const [history, setHistory] = useState<ConversationMeta[]>([]);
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

    const openedId = useRef<string>(undefined);

    useEffect(() => {
        if (!openId || disabled || openedId.current === openId) return;

        openedId.current = openId;
        open(openId);
    }, [openId, disabled, open]);

    useEffect(
        () => () => {
            openedId.current = undefined;
        },
        [],
    );

    return { history, reading, open };
};
