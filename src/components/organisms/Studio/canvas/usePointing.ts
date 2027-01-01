'use client';

import { useCallback, useEffect, useRef } from 'react';

import { liveMenus } from './cardPress';

// How long the pointer or focus rests on a card before it counts as pointed at, so the marks it
// drives do not flicker as the pointer crosses cards.
export const POINT_REST_MS = 150;

/**
 * The card the pointer or keyboard focus rests on, reported through `onPoint`. Nothing is pointed
 * at while a card's menu is open. `forgetGone` drops the menus of cards that left the sheet, which
 * close without saying so.
 */
export const usePointing = (onPoint: ((id: string | null) => void) | undefined) => {
    const timer = useRef(0);
    const pointed = useRef<string | null>(null);
    const openMenus = useRef<ReadonlySet<string>>(new Set<string>());

    useEffect(() => () => window.clearTimeout(timer.current), []);

    const unpoint = useCallback(
        (id?: string) => {
            window.clearTimeout(timer.current);

            if (pointed.current !== null && (id === undefined || pointed.current === id)) {
                pointed.current = null;
                onPoint?.(null);
            }
        },
        [onPoint],
    );

    const pointLater = useCallback(
        (id: string) => {
            if (!onPoint || openMenus.current.size > 0 || pointed.current === id) {
                return;
            }

            window.clearTimeout(timer.current);
            timer.current = window.setTimeout(() => {
                pointed.current = id;
                onPoint(id);
            }, POINT_REST_MS);
        },
        [onPoint],
    );

    const menuOpenChange = useCallback(
        (id: string, open: boolean) => {
            const next = new Set(openMenus.current);

            if (open) {
                next.add(id);
                unpoint();
            } else {
                next.delete(id);
            }

            openMenus.current = next;
        },
        [unpoint],
    );

    const menuOpen = useCallback(() => openMenus.current.size > 0, []);

    const forgetGone = useCallback((isLive: (id: string) => boolean) => {
        openMenus.current = liveMenus(openMenus.current, isLive);
    }, []);

    const pointedId = useCallback(() => pointed.current, []);

    return { pointLater, unpoint, menuOpenChange, menuOpen, pointedId, forgetGone };
};
