'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { asksAgain, type EmbedFallback, embedFallbackOf } from '@/lib/studio/embedSnippet';

const RETRY_MS = [4_000, 12_000];

const without = <T>(record: Record<string, T>, key: string): Record<string, T> =>
    Object.fromEntries(Object.entries(record).filter(([other]) => other !== key));

export type EmbedFallbackAsk = {
    fallback: EmbedFallback | undefined;
    settled: boolean;
    asking: boolean;
    forget: (path: string) => void;
};

/**
 * Asks `url` while `active`, and asks a failed or incomplete answer again when `active` next turns
 * on and after each of `RETRY_MS`.
 */
export function useEmbedFallback(url: string | null, active: boolean): EmbedFallbackAsk {
    const [fallbacks, setFallbacks] = useState<Record<string, EmbedFallback>>({});
    const [settled, setSettled] = useState<Record<string, true>>({});
    const [asking, setAsking] = useState<Record<string, true>>({});
    const [tick, setTick] = useState(0);
    // The ask in flight or answered in full for each url. An answer to an ask not in the map is
    // dropped.
    const askedRef = useRef<Map<string, object>>(new Map());
    const retriesRef = useRef<Map<string, number>>(new Map());
    const timersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());

    useEffect(() => {
        const timers = timersRef.current;

        return () => {
            timers.forEach(clearTimeout);
            timers.clear();
        };
    }, []);

    useEffect(() => {
        if (!active || !url || askedRef.current.has(url)) {
            return;
        }

        const ask = {};
        const asked = askedRef.current;

        asked.set(url, ask);
        void (async () => {
            setAsking((prev) => ({ ...prev, [url]: true }));

            let fallback: EmbedFallback | null = null;

            try {
                const response = await fetch(url);

                fallback = response.ok ? embedFallbackOf(await response.json()) : null;

                if (!fallback) {
                    console.warn('embed_fallback_failed', { url, status: response.status });
                }
            } catch (error) {
                console.warn('embed_fallback_failed', { url, error: String(error) });
            }

            if (asked.get(url) !== ask) {
                return;
            }

            if (asksAgain(fallback)) {
                asked.delete(url);

                const retries = retriesRef.current;
                const made = retries.get(url) ?? 0;
                const wait = RETRY_MS[made];

                if (wait !== undefined) {
                    retries.set(url, made + 1);

                    const timer = setTimeout(() => {
                        timersRef.current.delete(timer);
                        setTick((count) => count + 1);
                    }, wait);

                    timersRef.current.add(timer);
                }
            }

            if (fallback) {
                setFallbacks((prev) => ({ ...prev, [url]: fallback }));
            }

            setSettled((prev) => ({ ...prev, [url]: true }));
            setAsking((prev) => without(prev, url));
        })();
    }, [active, url, tick]);

    const forget = useCallback((path: string) => {
        askedRef.current.delete(path);
        retriesRef.current.delete(path);
        setFallbacks((prev) => without(prev, path));
        setSettled((prev) => without(prev, path));
        setAsking((prev) => without(prev, path));
        setTick((count) => count + 1);
    }, []);

    return {
        fallback: url ? fallbacks[url] : undefined,
        settled: !!url && !!settled[url],
        asking: !!url && !!asking[url],
        forget,
    };
}
