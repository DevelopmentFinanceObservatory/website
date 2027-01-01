'use client';

import { type RefObject, useEffect } from 'react';

/**
 * For browsers without `field-sizing` (Safari before 26.2, Firefox before 152). A late web font and
 * a window resize change the height too. Browsers with `field-sizing` skip it, since an inline
 * height would override the CSS.
 */
export function useGrowFallback(
    ref: RefObject<HTMLElement | null>,
    value: string,
    enabled = true,
): void {
    useEffect(() => {
        const el = ref.current;

        if (
            !enabled ||
            !(el instanceof HTMLTextAreaElement) ||
            CSS.supports('field-sizing', 'content')
        ) {
            return;
        }

        // A hidden field measures 0, so it keeps `auto` until the next measure.
        const measure = () => {
            el.style.height = 'auto';

            if (el.scrollHeight > 0) {
                el.style.height = `${el.scrollHeight}px`;
            }
        };

        measure();
        window.addEventListener('resize', measure);
        document.fonts.addEventListener('loadingdone', measure);

        return () => {
            window.removeEventListener('resize', measure);
            document.fonts.removeEventListener('loadingdone', measure);
        };
    }, [ref, value, enabled]);
}
