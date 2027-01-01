'use client';

import { useEffect, useRef } from 'react';

/**
 * Puts the caret in a dialog's field when it opens, after any text already there.
 *
 * The field's `autoFocus` cannot do it: Modal keeps focus out of the dialog by default, and that
 * blocking lands after React's autofocus. Letting the dialog take focus would send it to the first
 * tabbable element, a header button. A frame after opening, the dialog has finished its focus work
 * and nothing takes the caret back.
 */
export const useOpenFocus = <T extends HTMLInputElement | HTMLTextAreaElement>(open: boolean) => {
    const ref = useRef<T>(null);

    useEffect(() => {
        if (!open) {
            return;
        }

        const frame = requestAnimationFrame(() => {
            const field = ref.current;

            if (!field) {
                return;
            }

            field.focus();

            const end = field.value.length;

            field.setSelectionRange(end, end);
        });

        return () => cancelAnimationFrame(frame);
    }, [open]);

    return ref;
};
