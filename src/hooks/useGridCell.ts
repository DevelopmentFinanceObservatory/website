import { useEffect, useState } from 'react';

import { GRID_CELL } from '@/components/atoms/GridPattern/GridPattern';
import { PHONE_QUERY } from '@/hooks/useMediaQuery';

// On a phone the widest card kind (22 cells) fits between the canvas' insets. Below the minimum,
// card type overflows its cells.
const PHONE_MIN_CELL = 14;
const PHONE_CARD_CELLS = 22;
const PHONE_INSETS = 20;

/**
 * The root font-size scales with the viewport, so the cells scale with it and keep their proportion
 * to rem-sized content.
 */
export const gridCell = (): number => {
    const base = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const fluid = (GRID_CELL * base) / 16;

    if (!window.matchMedia(PHONE_QUERY).matches) {
        return fluid;
    }

    const fit = Math.floor((window.innerWidth - PHONE_INSETS) / PHONE_CARD_CELLS);

    return Math.max(PHONE_MIN_CELL, Math.min(fluid, fit));
};

export const useGridCell = (): number => {
    const [cell, setCell] = useState(GRID_CELL);

    useEffect(() => {
        let raf = 0;

        const measure = () => setCell(gridCell());

        const queue = () => {
            cancelAnimationFrame(raf);
            raf = requestAnimationFrame(measure);
        };

        measure();
        window.addEventListener('resize', queue);

        return () => {
            cancelAnimationFrame(raf);
            window.removeEventListener('resize', queue);
        };
    }, []);

    return cell;
};
