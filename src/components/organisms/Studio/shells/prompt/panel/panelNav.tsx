import { createContext, useContext } from 'react';

import type { PanelPage } from '@/lib/studio/promptShell';

export type PanelNav = {
    /**
     * `opener` names the control that opened `page` (its `data-sp-key`), which takes focus when the
     * reader comes back.
     */
    show: (page: PanelPage, opener?: string) => void;
    back: () => void;
    backLabel: string;
    /** The page behind this one is a source's, so `backLabel` is its name. */
    backToSource: boolean;
    fly: (id: string) => void;
};

export const PanelNavContext = createContext<PanelNav | null>(null);

export const usePanelNav = (): PanelNav => {
    const nav = useContext(PanelNavContext);

    if (!nav) {
        throw new Error('usePanelNav needs the session panel above it');
    }

    return nav;
};
