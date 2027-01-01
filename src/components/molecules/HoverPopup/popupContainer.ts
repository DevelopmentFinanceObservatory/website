'use client';

import { createContext } from 'react';

/**
 * A dialog's scroll lock cancels wheel and touch-move events on anything outside its content, so a
 * HoverPopup portalled to the body could not scroll. Null outside a dialog.
 */
export const PopupContainer = createContext<HTMLElement | null>(null);
