'use client';

import { useEffect, useRef, useState } from 'react';

import type { CatalogueCounts } from '@/lib/search/catalogue';
import type { PublisherOption } from '@/lib/sources/search';
import {
    fetchCounts,
    fetchSources,
    type Half,
    needsRead,
    READING,
    settledHalf,
    UNREAD,
} from '@/lib/studio/dataAvailability';

/**
 * The "What data is available?" drawer. Each half is read when the drawer opens and kept once read
 * for as long as the landing stays mounted. A failed half is read again on the next open. Reads
 * start from the open itself, so nothing re-reads while the drawer sits open.
 */
export const useDataAvailability = () => {
    const [open, setOpen] = useState(false);
    const [counts, setCounts] = useState<Half<CatalogueCounts>>(UNREAD);
    const [sources, setSources] = useState<Half<PublisherOption[]>>(UNREAD);
    const controllerRef = useRef<AbortController | null>(null);

    useEffect(
        () => () => {
            controllerRef.current?.abort();
            controllerRef.current = null;
        },
        [],
    );

    const read = <T>(
        half: Half<T>,
        setHalf: (half: Half<T>) => void,
        fetchHalf: (signal: AbortSignal) => Promise<T | null>,
    ) => {
        if (!needsRead(half)) {
            return;
        }

        controllerRef.current ??= new AbortController();
        const { signal } = controllerRef.current;

        setHalf(READING);
        void fetchHalf(signal).then((value) => {
            if (!signal.aborted) {
                setHalf(settledHalf(value));
            }
        });
    };

    const onOpenChange = (next: boolean) => {
        setOpen(next);

        if (next) {
            read(counts, setCounts, fetchCounts);
            read(sources, setSources, fetchSources);
        }
    };

    return { open, onOpenChange, counts, sources };
};
