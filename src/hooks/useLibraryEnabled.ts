'use client';

import { useEffect, useState } from 'react';

import { siteHref } from '@/lib/site';

/**
 * Asked in the browser, because a prerendered page has the build's environment. Null until the
 * answer arrives.
 */
export const useLibraryEnabled = (): boolean | null => {
    const [enabled, setEnabled] = useState<boolean | null>(null);

    useEffect(() => {
        const controller = new AbortController();

        const ask = async () => {
            try {
                const response = await fetch(siteHref('/api/library/enabled'), {
                    signal: controller.signal,
                });
                const body: unknown = response.ok ? await response.json() : null;

                if (typeof body === 'object' && body !== null && 'enabled' in body) {
                    setEnabled(body.enabled === true);
                }
            } catch {
                // Aborted on unmount, or unreachable, so the answer stays null.
            }
        };

        void ask();

        return () => controller.abort();
    }, []);

    return enabled;
};
