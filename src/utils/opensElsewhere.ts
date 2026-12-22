import type { MouseEvent } from 'react';

/** Whether the browser turns this click on a link into a new tab, a new
 *  window or a download, so an in-page handler lets it through. */
export const opensElsewhere = (event: MouseEvent): boolean =>
    event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
