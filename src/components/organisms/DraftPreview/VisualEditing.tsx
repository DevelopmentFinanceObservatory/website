'use client';

import { perspectiveCookieName } from '@sanity/preview-url-secret/constants';
import type {
    HistoryAdapter,
    HistoryAdapterNavigate,
    VisualEditing as SanityOverlay,
} from '@sanity/visual-editing/react';
import dynamic from 'next/dynamic';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { type ComponentProps, useEffect, useMemo, useState } from 'react';

// The root layout imports this module on every page, so the overlay's code
// is a chunk of its own, which a page loads in the Studio alone: in its frame
// or in the window it opens. Elsewhere a click on a text would open its field
// at an address of this site.
const Overlay = dynamic<ComponentProps<typeof SanityOverlay>>(
    () =>
        window.self !== window.top || window.opener !== null
            ? import('@sanity/visual-editing/react').then(({ VisualEditing }) => VisualEditing)
            : Promise.resolve(() => null),
    { ssr: false },
);

/**
 * Sanity's overlay, in draft mode (DraftPreview). It outlines each text that
 * carries Sanity's characters (draft.ts) and opens its field in the Studio on
 * a click. Inside the Presentation tool the page follows the tool's address
 * bar, the tool follows the page's links, and each edit renders the page again
 * with the drafts. A pick in the Studio's perspective menu is kept in the
 * cookie the preview route sets, which `loadDraft` reads, and renders the page
 * again. The only client module that loads Sanity's code, and only in draft
 * mode.
 */
const VisualEditing = ({ perspective }: { perspective: string }) => {
    const router = useRouter();
    const pathname = usePathname();
    const searchParams = useSearchParams();
    const [navigate, setNavigate] = useState<HistoryAdapterNavigate>();

    useEffect(() => {
        const search = searchParams.toString();

        navigate?.({ type: 'push', url: search ? `${pathname}?${search}` : pathname });
    }, [navigate, pathname, searchParams]);

    const history = useMemo<HistoryAdapter>(
        () => ({
            subscribe: (next) => {
                setNavigate(() => next);

                return () => setNavigate(undefined);
            },
            update: ({ type, url }) => {
                if (type === 'push') {
                    router.push(url);
                } else if (type === 'replace') {
                    router.replace(url);
                } else {
                    router.back();
                }
            },
        }),
        [router],
    );

    return (
        <Overlay
            portal
            history={history}
            refresh={() => {
                router.refresh();

                return Promise.resolve();
            }}
            onPerspectiveChange={(picked) => {
                const value = Array.isArray(picked) ? picked.join(',') : picked;

                if (value === perspective) {
                    return;
                }

                // The attributes the preview route gives the cookie.
                const site =
                    process.env.NODE_ENV === 'development'
                        ? 'SameSite=Lax'
                        : 'SameSite=None; Secure';

                document.cookie = `${perspectiveCookieName}=${encodeURIComponent(value)}; Path=/; ${site}`;
                router.refresh();
            }}
            onSuspiciousStega={(reports) => {
                // A text that carries the characters where they break the
                // page, such as an address or the page's title, is a field
                // to add to UNMARKED in draft.ts. The page's own payload
                // carries every text, and the menus' labels and the
                // buttons' rolling words read the same with them.
                const breaking = reports.filter(
                    ({ kind, attribute = '' }) =>
                        kind !== 'script' && !/^(aria-label|data-word)$/.test(attribute),
                );

                if (breaking.length > 0) {
                    console.warn('cms: preview characters where they break the page', breaking);
                }
            }}
        />
    );
};

export default VisualEditing;
