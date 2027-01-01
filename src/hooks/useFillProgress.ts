'use client';

import { RefObject, useEffect } from 'react';

import { travelProgress } from '@/utils/scroll';

// Share of the remaining distance covered each frame, so the fill trails the scroll slightly.
const SMOOTHING = 0.12;
const EPSILON = 0.0005;

export function useFillProgress(ref: RefObject<HTMLElement | null>, enabled: boolean) {
    useEffect(() => {
        if (!enabled) {
            return;
        }

        let frame = 0;
        let running = false;
        let current: number | null = null;

        const tick = () => {
            const el = ref.current;

            if (!el) {
                running = false;

                return;
            }

            const target = travelProgress(el.getBoundingClientRect(), window.innerHeight);

            // The first frame snaps, so the fill does not sweep in on load.
            current = current === null ? target : current + (target - current) * SMOOTHING;

            if (Math.abs(target - current) < EPSILON) {
                current = target;
            }

            el.style.setProperty('--fill-progress', current.toFixed(4));

            if (current === target) {
                running = false;

                return;
            }

            frame = requestAnimationFrame(tick);
        };

        const start = () => {
            if (!running) {
                running = true;
                frame = requestAnimationFrame(tick);
            }
        };

        start();
        window.addEventListener('scroll', start, { passive: true });
        window.addEventListener('resize', start);

        return () => {
            cancelAnimationFrame(frame);
            window.removeEventListener('scroll', start);
            window.removeEventListener('resize', start);
        };
    }, [ref, enabled]);
}
