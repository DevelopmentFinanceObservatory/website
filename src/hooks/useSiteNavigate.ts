'use client';

import { useRouter } from 'next/navigation';
import { useCallback } from 'react';

import { IS_SITE, siteHref } from '@/lib/site';

/**
 * The prototypes app's router would prefix its basePath, and its static export has no site page.
 */
export const useSiteNavigate = (): ((path: string) => void) => {
    const router = useRouter();

    return useCallback(
        (path: string) => {
            if (IS_SITE) {
                router.push(path);
            } else {
                window.location.assign(siteHref(path));
            }
        },
        [router],
    );
};
