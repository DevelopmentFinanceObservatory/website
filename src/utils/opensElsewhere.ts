import type { MouseEvent } from 'react';

/** A click the browser opens in a new tab or window or downloads, which a handler lets through. */
export const opensElsewhere = (event: MouseEvent): boolean =>
    event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
