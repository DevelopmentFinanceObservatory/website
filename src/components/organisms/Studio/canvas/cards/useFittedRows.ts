'use client';

import { type RefObject, useCallback, useEffect, useRef, useState } from 'react';

import type { FitReport } from './types';

import { gridCell } from '@/hooks/useGridCell';

export type Fit = Omit<FitReport, 'width'>;

// The fit of a card whose height is its content's: it takes `rows`, and a pad may keep it up to
// `max` rows.
export const contentFit = (rows: number, max: number): Fit => ({
    rows,
    settled: true,
    shaped: false,
    flex: { min: rows, max: Math.max(rows, max), ideal: rows },
});

type FittedRows<TReading> = {
    cardRef: RefObject<HTMLElement | null>;
    widthCells: number;
    token: unknown;
    // The rows the card needs at this cell, or null while it cannot tell. `reading` is the last one
    // the card handed in (see below).
    measure: (card: HTMLElement, cell: number, reading: TReading | null) => Fit | null;
    onFit: (report: FitReport) => void;
};

export const cardEdges = (
    cs: CSSStyleDeclaration,
    axis: 'vertical' | 'horizontal',
): { padding: number; border: number } => {
    const px = (length: string): number => parseFloat(length) || 0;

    return axis === 'vertical'
        ? {
              padding: px(cs.paddingTop) + px(cs.paddingBottom),
              border: px(cs.borderTopWidth) + px(cs.borderBottomWidth),
          }
        : {
              padding: px(cs.paddingLeft) + px(cs.paddingRight),
              border: px(cs.borderLeftWidth) + px(cs.borderRightWidth),
          };
};

/**
 * Measures a card and reports the rows its content needs through `onFit`, once per `token`. Type
 * and cell scale by the same factor, so a viewport change never changes how many cells a card
 * needs: measuring again there only re-rounds (±1 row), and a row is permanent for the neighbours
 * it moves.
 * Returns a function for a card whose content settles outside the DOM (a chart's layout): it takes
 * a reading of that content, keeps it for `measure`, and asks for a measurement on the next frame.
 */
export const useFittedRows = <TReading = never>({
    cardRef,
    widthCells,
    token,
    measure,
    onFit,
}: FittedRows<TReading>): ((reading: TReading) => void) => {
    // The latest callbacks, so that the measuring effect does not re-subscribe on every parent
    // render.
    const latest = useRef({ measure, onFit });

    useEffect(() => {
        latest.current = { measure, onFit };
    }, [measure, onFit]);

    const measuredFor = useRef<{ token: unknown } | null>(null);
    const queueRef = useRef<(() => void) | null>(null);
    const readingRef = useRef<TReading | null>(null);

    useEffect(() => {
        const card = cardRef.current;

        if (!card) {
            return;
        }

        const run = () => {
            const cell = gridCell();

            // Skips the transient frames where rem type has re-wrapped while the slot still has the
            // previous cell's px width, and the slot's width transition. The observer calls again.
            if (Math.abs(card.offsetWidth - widthCells * cell) > 1.5) {
                return;
            }

            if (measuredFor.current && Object.is(measuredFor.current.token, token)) {
                return;
            }

            const fit = latest.current.measure(card, cell, readingRef.current);

            if (!fit) {
                return;
            }

            if (fit.settled) {
                measuredFor.current = { token };
            }

            latest.current.onFit({ ...fit, width: widthCells });
        };

        let raf = 0;
        const queue = () => {
            cancelAnimationFrame(raf);
            raf = requestAnimationFrame(run);
        };
        const observer = new ResizeObserver(queue);

        queueRef.current = queue;
        queue();
        observer.observe(card);

        for (const child of card.children) {
            observer.observe(child);
        }

        return () => {
            cancelAnimationFrame(raf);
            observer.disconnect();
            queueRef.current = null;
        };
    }, [cardRef, widthCells, token]);

    return useCallback((reading: TReading) => {
        readingRef.current = reading;
        queueRef.current?.();
    }, []);
};

/** Whether the page's font faces have loaded. Text measured on a canvas before then is measured in
 *  the fallback face, and nothing measures it again unless asked. */
export const useFontsReady = (): boolean => {
    const [ready, setReady] = useState(false);

    useEffect(() => {
        let mounted = true;

        const settle = async () => {
            await document.fonts.ready;

            if (mounted) {
                setReady(true);
            }
        };

        void settle();

        return () => {
            mounted = false;
        };
    }, []);

    return ready;
};
