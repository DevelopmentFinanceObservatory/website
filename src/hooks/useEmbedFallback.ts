'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { asksAgain, type EmbedFallback, embedFallbackOf } from '@/lib/studio/embedSnippet';

// How long after an ask that is not answered in full the hook asks again,
// once per entry.
const RETRY_MS = [4_000, 12_000];

// `record` without the entry under `key`.
const without = <T>(record: Record<string, T>, key: string): Record<string, T> =>
    Object.fromEntries(Object.entries(record).filter(([other]) => other !== key));

export type EmbedFallbackAsk = {
    /** The last answer `url` gave, until it is forgotten. */
    fallback: EmbedFallback | undefined;
    /** Whether an ask of `url` has ended, either way. */
    settled: boolean;
    /** Whether an ask of `url` is in flight. */
    asking: boolean;
    /** Drops what is known of `path` and asks it afresh while active. */
    forget: (path: string) => void;
};

/**
 * Asks `url`, a route that answers the text after an embed frame
 * (src/lib/studio/embedSnippet.ts), while `active`. A failed ask, or an
 * answer that is not `complete` (`asksAgain`), is asked again the next time
 * `active` turns on and after each of `RETRY_MS`. A complete answer is kept
 * and asked no more. Each url keeps its own answers, so a component can move
 * between several.
 */
export function useEmbedFallback(url: string | null, active: boolean): EmbedFallbackAsk {
    const [fallbacks, setFallbacks] = useState<Record<string, EmbedFallback>>({});
    const [settled, setSettled] = useState<Record<string, true>>({});
    const [asking, setAsking] = useState<Record<string, true>>({});
    // Bumped by a timed retry or `forget`, so the ask runs again.
    const [tick, setTick] = useState(0);
    // The ask in flight or answered in full for each url. A url without one
    // is asked on the next activation, and an answer to an ask the map does
    // not hold is dropped.
    const askedRef = useRef<Map<string, object>>(new Map());
    // The timed retries made so far, by url, and the timers pending.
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
