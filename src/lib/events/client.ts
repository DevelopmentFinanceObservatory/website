'use client';

import { hasServiceConsent, onServiceConsent, USAGE_STATS_SERVICE } from '@/lib/consent';

import type { BrowserEventName } from './browserEvents';
import type { LayoutEventName, LayoutEventProps } from './studioLayoutEvents';
import type { EventProps } from './track';
import { visitor } from './visitor';

// Read synchronously, so track() works for events sent as a page unloads.
const browser = visitor(() => localStorage);

if (typeof window !== 'undefined') {
    let heard = false;

    onServiceConsent(USAGE_STATS_SERVICE, (given) => {
        heard = true;
        browser.report(given);
    });

    // UC_CONSENT may have fired before this module loaded, so ask once. A CMP
    // that is still loading answers no here, so only a yes counts.
    void hasServiceConsent(USAGE_STATS_SERVICE).then((given) => {
        if (!heard && given) browser.report(true);
    });
}

/**
 * Whether `docs.search` carries the text typed in the docs search box: only for
 * visitors who accept usage statistics as it is sent.
 */
export const sendsTypedQuery = (): boolean => browser.id() !== null;

/**
 * Record a usage event from the browser (POST /api/events). Fire-and-forget
 * with `keepalive`, so an event sent on the way out of a page still lands.
 * `page` defaults to the current path; an event sent after a navigation passes
 * the page it describes.
 */
export const track = (
    name: BrowserEventName,
    props: EventProps = {},
    page: string = location.pathname,
) => {
    try {
        void fetch('/api/events', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
                name,
                props,
                visitorId: browser.id(),
                page,
            }),
            keepalive: true,
        }).catch(() => undefined);
    } catch {
        // Analytics never break the page.
    }
};

/** A Prompt layout event, typed by the members STUDIO_LAYOUT_EVENTS lists for it. */
export const trackLayout = <N extends LayoutEventName>(name: N, props: LayoutEventProps<N>) =>
    track(name, props);
