'use client';

import { type RefObject, useEffect, useRef } from 'react';

/**
 * Call the returned function just before the state update. The element scrolls into view once `deps`
 * change, so it lands on the new content.
 */
export const usePendingScroll = (ref: RefObject<HTMLElement | null>, deps: unknown[]) => {
    const pending = useRef(false);

    useEffect(() => {
        if (!pending.current) {
            return;
        }

        pending.current = false;

        const frame = requestAnimationFrame(() => {
            ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });

        return () => cancelAnimationFrame(frame);
        // The caller's deps are the trigger.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, deps);

    return () => {
        pending.current = true;
    };
};
