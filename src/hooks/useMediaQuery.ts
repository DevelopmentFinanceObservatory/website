'use client';

import { useSyncExternalStore } from 'react';

export const PHONE_QUERY = '(max-width: 659px)';
export const TABLET_QUERY = '(min-width: 660px) and (max-width: 1023px)';

export const useMediaQuery = (query: string): boolean =>
    useSyncExternalStore(
        (onChange) => {
            const media = window.matchMedia(query);

            media.addEventListener('change', onChange);

            return () => media.removeEventListener('change', onChange);
        },
        () => window.matchMedia(query).matches,
        () => false,
    );

export const useIsPhone = () => useMediaQuery(PHONE_QUERY);
