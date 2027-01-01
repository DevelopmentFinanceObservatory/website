'use client';

import { createContext, useContext } from 'react';

import type { StudioModel } from './useStudio';

import type { StudioVariant } from '@/lib/studio/variant';

const StudioContext = createContext<StudioModel | null>(null);

export const StudioProvider = StudioContext.Provider;

export const useStudioModel = (): StudioModel => {
    const model = useContext(StudioContext);

    if (!model) {
        throw new Error('useStudioModel needs a StudioProvider above it');
    }

    return model;
};

export const useStudioVariant = (): StudioVariant =>
    useContext(StudioContext)?.variant ?? 'classic';
