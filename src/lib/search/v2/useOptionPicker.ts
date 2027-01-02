'use client';

/**
 * One role picker's options: the pages of route 7 for a dataset and axis
 * (`role`, with `currency` for `axis=base_year`), read through
 * useSearchRunV2's `options`, which reads each page once. A page holds up to
 * OPTIONS_PAGE_SIZE (datasets.ts) options, so most axes need one read.
 *
 * - `load()` reads the first page. The picker calls it when its menu opens,
 *   so nothing is read before. It does nothing while that page is loading or
 *   once every page read is in whole, nor after a refusal that stands
 *   (run.ts's isFinal), which stays shown. It reads again after any other
 *   failure or when a page read was cut short (route 7's `partial: true`).
 * - `more()` reads the next page and appends its items.
 * - `readAll()` reads every page left, one after another, appending each as
 *   it arrives, with `loadingMore` set until the last. Route 7 takes no
 *   search term, so a filter over a role's options needs them all.
 *
 * A new dataset, role or currency, or a new `options` (useSearchRunV2 makes
 * one per run), starts over at `idle`, so a picker read in one run, an empty
 * one included, is read again in the next. A read that answers after it
 * changed is dropped.
 */

import { useCallback, useRef, useState } from 'react';

import type { OptionsRead } from './datasets.ts';
import { isFinal, type RunFailure } from './run.ts';
import type { Edit, OptionItem, OptionOther, OptionPage, SpecId } from './types.ts';
import { failureOf } from './useSearchRunV2.ts';

export type ReadOptions = (
    dataset: SpecId,
    axis: string,
    pageToken?: string,
    currency?: string,
) => Promise<OptionsRead>;

export type OptionPickerState = {
    phase: 'idle' | 'loading' | 'ready' | 'failed';
    items: (OptionItem | OptionOther)[];
    /** the first page's `clear` edit, which leaves an entity role unstated */
    clear: Edit | null;
    /** the next page's token, null on the last page */
    next: string | null;
    loadingMore: boolean;
    /** why the first page, or the last `more()`, failed */
    failure: RunFailure | null;
    /** a page read was cut short, so the next `load()` reads again */
    cut: boolean;
};

type Held = OptionPickerState & { key: string };

const IDLE: OptionPickerState = {
    phase: 'idle',
    items: [],
    clear: null,
    next: null,
    loadingMore: false,
    failure: null,
    cut: false,
};

// A number per `options` function, so the picker's key changes with it.
const readerIds = new WeakMap<ReadOptions, number>();
let lastReaderId = 0;

const readerId = (options: ReadOptions): number => {
    let id = readerIds.get(options);

    if (id === undefined) {
        id = ++lastReaderId;
        readerIds.set(options, id);
    }

    return id;
};

const appended = (
    items: (OptionItem | OptionOther)[],
    page: OptionPage,
): (OptionItem | OptionOther)[] => {
    const seen = new Set(items.map((item) => item.id));

    return [...items, ...page.items.filter((item) => !seen.has(item.id))];
};

export const useOptionPicker = ({
    options,
    dataset,
    role,
    currency,
}: {
    options: ReadOptions;
    dataset: SpecId;
    role: string;
    currency?: string;
}) => {
    const key = JSON.stringify([readerId(options), dataset, role, currency ?? null]);
    const [held, setHeld] = useState<Held>({ key, ...IDLE });
    // The read whose answer counts, per key; an older one's is dropped.
    const reads = useRef(0);
    // The read number of the readAll() walk in progress, so a second call
    // while it runs reads nothing.
    const walking = useRef(0);

    const state: OptionPickerState = held.key === key ? held : IDLE;

    const update = useCallback(
        (read: number, change: (prev: Held) => Held) =>
            setHeld((prev) => (prev.key === key && reads.current === read ? change(prev) : prev)),
        [key],
    );

    const load = useCallback(() => {
        if (state.phase === 'loading' || (state.phase === 'ready' && !state.cut)) return;
        if (state.phase === 'failed' && state.failure && isFinal(state.failure)) return;

        const read = ++reads.current;

        setHeld({ key, ...IDLE, phase: 'loading' });
        options(dataset, role, undefined, currency).then(
            ({ page, complete }) =>
                update(read, (prev) => ({
                    ...prev,
                    phase: 'ready',
                    items: page.items,
                    clear: page.clear ?? null,
                    next: page.next_page_token ?? null,
                    failure: null,
                    cut: !complete,
                })),
            (error: unknown) =>
                update(read, (prev) => ({ ...prev, phase: 'failed', failure: failureOf(error) })),
        );
    }, [state.phase, state.cut, state.failure, key, options, dataset, role, currency, update]);

    const more = useCallback(() => {
        const next = state.next;

        if (state.phase !== 'ready' || !next || state.loadingMore) return;

        const read = ++reads.current;

        setHeld((prev) => ({ ...prev, loadingMore: true, failure: null }));
        options(dataset, role, next, currency).then(
            ({ page, complete }) =>
                update(read, (prev) => ({
                    ...prev,
                    items: appended(prev.items, page),
                    next: page.next_page_token ?? null,
                    loadingMore: false,
                    cut: prev.cut || !complete,
                })),
            (error: unknown) =>
                update(read, (prev) => ({
                    ...prev,
                    loadingMore: false,
                    failure: failureOf(error),
                })),
        );
    }, [state.phase, state.next, state.loadingMore, options, dataset, role, currency, update]);

    const readAll = useCallback(() => {
        const first = state.next;

        if (state.phase !== 'ready' || !first || walking.current === reads.current) return;

        // Supersedes a `more()` in flight: its page is read again, from the cache.
        const read = ++reads.current;

        walking.current = read;

        setHeld((prev) => ({ ...prev, loadingMore: true, failure: null }));

        const walk = async () => {
            let token: string | undefined = first;

            while (token && reads.current === read) {
                const at: string = token;

                try {
                    const { page, complete } = await options(dataset, role, at, currency);

                    token = page.next_page_token;
                    update(read, (prev) => ({
                        ...prev,
                        items: appended(prev.items, page),
                        next: page.next_page_token ?? null,
                        loadingMore: page.next_page_token !== undefined,
                        cut: prev.cut || !complete,
                    }));
                } catch (error) {
                    update(read, (prev) => ({
                        ...prev,
                        next: at,
                        loadingMore: false,
                        failure: failureOf(error),
                    }));

                    return;
                }
            }
        };

        void walk().finally(() => {
            if (walking.current === read) walking.current = 0;
        });
    }, [state.phase, state.next, options, dataset, role, currency, update]);

    return { ...state, load, more, readAll };
};
