'use client';

import { useSearchParams } from 'next/navigation';
import { createContext, useCallback, useContext, useMemo } from 'react';

import {
    exploreHref,
    readCarried,
    readExplore,
    moveHref,
    type Carried,
    type ExploreState,
    type ExploreView,
} from '@/lib/graphExplorer/explore';
import type { DatasetFilter, Model } from '@/lib/graphExplorer/model';

export type ExploreNavigation = {
    readonly state: ExploreState;
    readonly hrefFor: (view: ExploreView) => string;
    readonly go: (view: ExploreView) => void;
    readonly setShow: (show: DatasetFilter) => void;
};

const NavigationContext = createContext<ExploreNavigation | null>(null);
const ModelContext = createContext<Model | null>(null);
const FullModelContext = createContext<Model | null>(null);

export const useCarried = (): Carried => {
    const params = useSearchParams();
    return useMemo(() => readCarried(params), [params]);
};

/** Explore's state from the URL query. Views move with `history.pushState`, which Next's router
 *  follows, so `useSearchParams` re-reads on every move, back and forward included, with no server
 *  round trip. */
export const useExploreState = (): ExploreNavigation => {
    const params = useSearchParams();
    const state = useMemo(() => readExplore(params), [params]);

    const hrefFor = useCallback((view: ExploreView) => exploreHref({ ...state, view }), [state]);

    const go = useCallback(
        (view: ExploreView) => {
            const href = moveHref(state, view);
            if (href === null) return;
            window.history.pushState(null, '', href);
            window.scrollTo({ top: 0, behavior: 'instant' });
        },
        [state],
    );

    const setShow = useCallback(
        (show: DatasetFilter) => {
            window.history.replaceState(null, '', exploreHref({ ...state, show }));
        },
        [state],
    );

    return useMemo(() => ({ state, hrefFor, go, setShow }), [state, hrefFor, go, setShow]);
};

export const NavigationProvider = NavigationContext.Provider;
export const ModelProvider = ModelContext.Provider;
export const FullModelProvider = FullModelContext.Provider;

export const useOptionalExplore = (): ExploreNavigation | null => useContext(NavigationContext);

export const useExplore = (): ExploreNavigation => {
    const navigation = useContext(NavigationContext);
    if (!navigation) throw new Error('useExplore is used outside GraphExplorer');
    return navigation;
};

export const useModel = (): Model => {
    const model = useContext(ModelContext);
    if (!model) throw new Error('useModel is used before the model is loaded');
    return model;
};

/** The full model, over every usage document loaded whatever the switches say, for a chosen dataset
 *  the switches leave out. Throws where no FullModelProvider is above. */
export const useFullModel = (): Model => {
    const model = useContext(FullModelContext);
    if (!model) throw new Error('useFullModel is used outside a FullModelProvider');
    return model;
};
