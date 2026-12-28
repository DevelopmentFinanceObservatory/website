'use client';

import type { StoredVersionsJson } from '@developmentfinance/client/types';
import {
    createContext,
    use,
    useEffect,
    useEffectEvent,
    useLayoutEffect,
    useRef,
    useState,
    type ReactNode,
} from 'react';

import { liveClient, pacer, pickLane } from '#lib/pacing.ts';
import { StoredCheckContext, useStoredCheck } from '#lib/useStoredCheck.ts';

import type { CountsData, Donor, LiveData, Offer, Prices, SeriesKey } from '../_data/types.ts';
import type { BuiltCounts } from '../_lib/derive.ts';
import { DEFAULT_DONOR, findDonor } from '../_lib/counts.ts';
import { loadRefresh } from '../_lib/refresh.ts';
import {
    basisKey,
    basisOf as donorBasisOf,
    builtUnit,
    fetchUnit,
    isBuilt,
    liveDonor,
    resumePick,
    wasLimited,
    withPrices,
    type LiveBasis,
    type Shown,
    type Unit,
    type UnitFigures,
} from '../_lib/live.ts';

/**
 * How long one series of a pick may take, from when it leaves the pick lane's queue, before the
 * page gives up on it. DFO builds each series' version the first time anyone asks for a unit, so
 * a unit no reader has picked takes nine builds, of which it allows an address 10 a minute. Every
 * later reader of the unit gets the stored versions.
 */
const REQUEST_TIMEOUT_MS = 60_000;

/** Why the last pick could not be fetched: the address's allowance was spent, or anything else. */
export type Failure = 'rate_limited' | 'error';

type LiveUnits = {
    /** the figures in US dollars, as the build read them or the page read them again */
    data: CountsData;
    /** the citation of the reads the figures come from */
    citation: string;
    offer: Offer;
    /** the donor and unit the controls show, which lead `shown` while a fetch runs */
    picked: Shown;
    /** the donor and unit whose figures are on screen */
    shown: Shown;
    /** the shown donor, its series in the shown unit */
    donor: Donor;
    /** the price basis the axes hold to, or null when they span both (see `donorTicks`) */
    lead: Prices | null;
    /** true while the picked figures are being fetched */
    pending: boolean;
    /** why the last pick could not be fetched, or null when it was */
    failed: Failure | null;
    pickDonor: (donorId: string) => void;
    pickUnit: (unit: Unit) => void;
};

const Context = createContext<LiveUnits | null>(null);

/** The donor and unit the page shows, for every component under `LiveUnitsProvider`. */
export const useLiveUnits = (): LiveUnits => {
    const value = use(Context);

    if (value === null) {
        throw new Error('useLiveUnits needs a LiveUnitsProvider above it');
    }

    return value;
};

const sameShown = (a: Shown, b: Shown): boolean =>
    a.donorId === b.donorId &&
    a.unit.currency === b.unit.currency &&
    a.unit.prices === b.unit.prices &&
    a.unit.baseYear === b.unit.baseYear;

/** A donor's built series at one price basis. */
const builtBasis = (donor: Donor, prices: Prices): LiveBasis =>
    Object.fromEntries(
        Object.entries(donor.series).map(([key, byPrices]) => [key, byPrices[prices]]),
    ) as Record<SeriesKey, (number | null)[]>;

/** The key a donor's pair of price bases in one currency and base year shares. */
const pairKey = ({ donorId, unit }: Shown): string =>
    `${donorId} ${unit.currency} ${unit.baseYear}`;

/** Whether a rejection is an aborted request's: the client rejects with the signal's reason,
 *  an `AbortError` when the provider aborts it. */
const isAbort = (error: unknown): boolean =>
    error instanceof DOMException && error.name === 'AbortError';

/**
 * Holds the donor and the unit the page shows, and fetches every donor's figures from DFO in any
 * unit the built figures do not hold. A pick shows at once when its figures are at hand.
 * Otherwise the previous figures stay on screen while the picked unit loads through the page's
 * pick lane. The other price basis of the same currency loads when the reader picks it, since each
 * basis can take nine of the ten builds DFO allows an address a minute. A pick drawn before its
 * other basis is in becomes the pair's `lead`: the axes hold to it, and move once when the other
 * basis lands only if a figure would fall off them. Figures are cached per unit for the session,
 * so a change of donor in one unit never waits. A newer pick aborts every request it does not
 * need. A failed pick returns to the figures on screen, or to the new donor in US dollars, and
 * sets `failed`, which says whether DFO's limits stopped it. A request the provider aborted itself
 * sets nothing.
 *
 * The figures in US dollars are the build's `counts`, read at `retrieved`, until a check after
 * paint finds DFO has stored newer data than `stored`, the versions the build read, and the read
 * again succeeds (lib/storedCheck.ts). When the counts change, before the browser paints them, the
 * provider drops every conversion and lead fetched for the old counts and aborts the requests
 * in flight, then resumes the reader's pick on the new counts (`resumePick`). Everything else on
 * the page, such as the year shown, stays.
 */
export const LiveUnitsProvider = ({
    counts,
    retrieved,
    stored,
    live,
    children,
}: {
    counts: BuiltCounts;
    retrieved: string;
    stored: StoredVersionsJson;
    live: LiveData;
    children: ReactNode;
}) => {
    const { value, ...checked } = useStoredCheck(counts, retrieved, stored, loadRefresh);
    const { data, citation } = value;
    const start: Shown = { donorId: DEFAULT_DONOR, unit: builtUnit(data) };
    const [picked, setPicked] = useState<Shown>(start);
    const [shown, setShown] = useState<Shown>(start);
    const [cache, setCache] = useState<ReadonlyMap<string, UnitFigures>>(new Map());
    // The lead basis of each pair drawn before its other basis was in, by `pairKey`.
    const [leads, setLeads] = useState<ReadonlyMap<string, Prices>>(new Map());
    const [failed, setFailed] = useState<Failure | null>(null);
    // Requests in flight, by the cache key they fill.
    const inflight = useRef(
        new Map<string, { promise: Promise<UnitFigures>; controller: AbortController }>(),
    );
    // Mirrors `cache` for the async code, which must not read a stale render's copy.
    const cached = useRef(new Map<string, UnitFigures>());
    const latest = useRef(start);
    // The figures on screen, for the async code.
    const onScreen = useRef(start);
    // The counts the cache and the requests belong to, and how many times they changed, so an
    // answer to a request made on older counts is dropped.
    const counted = useRef(data);
    const generation = useRef(0);

    const donorOf = (donorId: string): Donor => {
        const donor = findDonor(data, donorId) ?? data.donors[0];

        if (donor === undefined) {
            throw new Error('The built figures hold no donors');
        }

        return donor;
    };

    const available = (unit: Unit): boolean =>
        isBuilt(unit, data) || cached.current.has(basisKey(unit));

    const fetchPick = (unit: Unit): { promise: Promise<UnitFigures>; signal: AbortSignal } => {
        const key = basisKey(unit);
        const running = inflight.current.get(key);

        if (running !== undefined) {
            return { promise: running.promise, signal: running.controller.signal };
        }

        // A newer pick that does not need this basis aborts it, as a change of counts does.
        const controller = new AbortController();
        const made = generation.current;
        const promise: Promise<UnitFigures> = fetchUnit({
            client: liveClient(),
            lane: pickLane,
            live,
            unit,
            years: data.years,
            timeoutMs: REQUEST_TIMEOUT_MS,
            signal: controller.signal,
        })
            .then((figures) => {
                if (generation.current === made) {
                    cached.current.set(key, figures);
                    setCache(new Map(cached.current));
                }

                return figures;
            })
            .finally(() => {
                // An aborted request settles after a newer one for the same key may have
                // taken its place, so it removes only its own entry.
                if (inflight.current.get(key)?.promise === promise) {
                    inflight.current.delete(key);
                }
            });

        inflight.current.set(key, { promise, controller });

        return { promise, signal: controller.signal };
    };

    /** The other price basis of `target`'s currency. */
    const siblingOf = (target: Shown): Unit =>
        withPrices(target.unit, target.unit.prices === 'current' ? 'constant' : 'current');

    const show = (target: Shown) => {
        const pair = pairKey(target);

        if (!available(siblingOf(target))) {
            setLeads((current) =>
                current.has(pair) ? current : new Map(current).set(pair, target.unit.prices),
            );
        }

        onScreen.current = target;
        setShown(target);
    };

    /** Shows `target`, at once when its figures are at hand, else once they are fetched. */
    const request = (target: Shown) => {
        if (available(target.unit)) {
            show(target);

            return;
        }

        const made = generation.current;
        const { promise, signal } = fetchPick(target.unit);
        const current = () => generation.current === made && sameShown(latest.current, target);

        promise.then(
            () => {
                if (current()) {
                    show(target);
                }
            },
            (error: unknown) => {
                // The provider aborted the request itself: a newer pick, new counts, or its
                // own unmount, as Strict Mode runs one.
                if (signal.aborted || isAbort(error) || !current()) {
                    return;
                }

                console.error('ODA counts: could not convert the figures live', error);

                // Back to the figures on screen, or to the new donor in US dollars.
                const fallback: Shown =
                    onScreen.current.donorId === target.donorId
                        ? onScreen.current
                        : {
                              donorId: target.donorId,
                              unit: {
                                  ...builtUnit(data),
                                  prices: target.unit.prices,
                              },
                          };

                latest.current = fallback;
                setPicked(fallback);
                show(fallback);
                setFailed(wasLimited(error, pacer) ? 'rate_limited' : 'error');
            },
        );
    };

    const choose = (target: Shown) => {
        latest.current = target;
        setPicked(target);
        setFailed(null);

        // Keep only the request the target needs.
        const needed = basisKey(target.unit);

        for (const [key, { controller }] of inflight.current) {
            if (key !== needed) {
                controller.abort();
                inflight.current.delete(key);
            }
        }

        request(target);
    };

    /** Aborts every request in flight and forgets it. */
    const abortAll = (running: Map<string, { controller: AbortController }>) => {
        for (const { controller } of running.values()) {
            controller.abort();
        }

        running.clear();
    };

    // New counts: drop what was fetched for the old ones and resume the reader's pick on them.
    const startOver = useEffectEvent(() => {
        if (counted.current === data) {
            return;
        }

        counted.current = data;
        generation.current += 1;
        abortAll(inflight.current);
        cached.current = new Map();
        setCache(new Map());
        setLeads(new Map());
        setFailed(null);

        const next = resumePick(latest.current, start, data);

        latest.current = next.picked;
        setPicked(next.picked);
        onScreen.current = next.shown;
        setShown(next.shown);

        if (!sameShown(next.picked, next.shown)) {
            request(next.picked);
        }
    });

    // Before paint, so no conversion of the old counts is drawn beside the new ones.
    useLayoutEffect(() => {
        startOver();
    }, [data]);

    useEffect(() => {
        const running = inflight.current;

        return () => abortAll(running);
    }, []);

    const donor = donorOf(shown.donorId);
    const basisOf = (prices: Prices): LiveBasis | undefined => {
        const unit = withPrices(shown.unit, prices);

        if (isBuilt(unit, data)) {
            return builtBasis(donor, prices);
        }

        const figures = cache.get(basisKey(unit));

        return figures && donorBasisOf(figures, shown.donorId, data.years);
    };
    const view = isBuilt(withPrices(shown.unit, 'constant'), data)
        ? donor
        : liveDonor(donor, { current: basisOf('current'), constant: basisOf('constant') });

    return (
        <StoredCheckContext value={checked}>
            <Context
                value={{
                    data,
                    citation,
                    offer: live.offer,
                    picked,
                    shown,
                    donor: view,
                    lead: leads.get(pairKey(shown)) ?? null,
                    pending: !sameShown(picked, shown),
                    failed,
                    pickDonor: (donorId) => choose({ donorId, unit: picked.unit }),
                    pickUnit: (unit) => choose({ donorId: picked.donorId, unit }),
                }}
            >
                {children}
            </Context>
        </StoredCheckContext>
    );
};
