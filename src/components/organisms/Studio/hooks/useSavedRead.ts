import { useCallback, useEffect, useRef, useState } from 'react';

import type { SavedConversation } from '@/lib/chat/history';
import { fetchConversation } from '@/lib/chat/historyClient';

/** The saved conversation being read, or whose read did not open it: `gone` when the account has no
 *  such conversation, `failed` when the read did not say, and `retrying` once it is asked again. */
export type SavedRead = { id: string; status: 'loading' | 'retrying' | 'failed' | 'gone' };

/**
 * Reads the saved conversation the page is to open, one at a time, whichever way in asks for it. A
 * later `read`, or `drop`, which whatever the reader begins calls, ends the one under way, so its
 * answer opens nothing.
 */
export const useSavedRead = () => {
    const [reading, setReading] = useState<SavedRead | null>(null);
    const underWay = useRef<AbortController | null>(null);

    const drop = useCallback(() => {
        underWay.current?.abort();
        underWay.current = null;
        setReading(null);
    }, []);

    useEffect(() => () => underWay.current?.abort(), []);

    const read = useCallback(
        async (id: string, open: (saved: SavedConversation) => void, onGone?: () => void) => {
            const controller = new AbortController();

            underWay.current?.abort();
            underWay.current = controller;
            setReading((last) => ({
                id,
                status: last?.id === id && last.status === 'failed' ? 'retrying' : 'loading',
            }));

            const found = await fetchConversation(id, controller.signal).catch((error: unknown) => {
                if (!controller.signal.aborted) {
                    console.warn('studio: a saved conversation did not load', error);
                }

                return 'failed' as const;
            });

            if (controller.signal.aborted) return;

            if (found === 'failed') {
                setReading({ id, status: 'failed' });
            } else if (found === null) {
                setReading({ id, status: 'gone' });
                onGone?.();
            } else {
                drop();
                open(found);
            }
        },
        [drop],
    );

    return { reading, read, drop };
};
