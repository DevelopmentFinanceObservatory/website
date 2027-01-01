import 'server-only';

import { isBotRequest } from '@/lib/bot';
import { db } from '@/lib/db';
import { trustedHops } from '@/lib/proxy/caller';
import { event } from '../../../db/schema';
import { isBrowserEventName } from './browserEvents';
import { dayVisitorResolver } from './dayVisitor';
import { logEvent } from './eventLog';
import { LAYOUT_EVENT_NAMES } from './studioLayoutEvents';
import { parseInternalEng, withInternalEng } from './internalEng';
import { redactSharePage, safeErrorCode } from './limits';
import { posthogConfigured, sendEventToPosthog } from './posthog';

/**
 * Usage events, written as one JSON log line, stored in our own `event` table and, when POSTHOG_KEY
 * and POSTHOG_HOST are set, forwarded server-side to PostHog (EU cloud): no cookies, no
 * browser-side analytics script, no Studio prompt text. The search events have the first 500
 * characters of the query. page.view is sent whatever the visitor's consent. No code emits
 * gallery.open, but the event table has older rows, which the export reads.
 *
 * Every event from a signed-out visitor's page is stored with its daily visitor key (./dayVisitor).
 * A signed-in user's events have none, so a signed-out visit cannot be tied to the account it signs
 * in to later that day. share.open, embed.view, data.view and feedback.submit have none, since they
 * are built to name no visitor or account.
 */
export const EVENT_NAMES = [
    'search.query',
    'search.empty',
    'search.edit',
    'search.error',
    'search.abandon',
    'search.action',
    'search.start_point',
    'search.studio_handoff',
    'search.route_stay',
    'studio.prompt',
    'studio.card',
    'studio.session_end',
    'studio.route_back',
    'auth.signin',
    'guest.wall_hit',
    'feedback.submit',
    'embed.view',
    'share.create',
    'share.copy',
    'share.open',
    'gallery.open',
    'studio.download',
    'data.view',
    'page.view',
    'docs.search',
    'docs.action',
    ...LAYOUT_EVENT_NAMES,
] as const;

export type EventName = (typeof EVENT_NAMES)[number];

export type EventProps = Record<string, unknown>;

/**
 * `headers` are the incoming browser request's, or null for an event with no browser request behind
 * it. Required, so a caller with a request cannot leave it out.
 */
export type Who = {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    visitorId?: string | null;
    page?: string | null;
    headers: Headers | null;
};

export const userWho = (
    user: { id: string; email?: string | null; emailVerified?: boolean | null } | null | undefined,
): Pick<Who, 'userId' | 'email' | 'emailVerified'> => ({
    userId: user?.id ?? null,
    email: user?.email ?? null,
    emailVerified: user?.emailVerified ?? null,
});

const dayVisitor = dayVisitorResolver(db, trustedHops(process.env));

/**
 * A failed insert or forward is logged by its error code alone, since the error's message lists the
 * query's values. An event from a crawler, link-preview fetcher or script is recorded nowhere,
 * since no stored row keeps the user agent to tell it apart afterwards.
 */
export const track = async (name: EventName, incoming: EventProps, given: Who) => {
    if (isBotRequest(given.headers)) {
        return;
    }

    const who: Who = { ...given, page: given.page ? redactSharePage(given.page) : null };

    // Set here, after the browser's own props, so a caller cannot claim it.
    const props = withInternalEng(incoming, who, parseInternalEng(process.env.INTERNAL_ENG_EMAILS));

    logEvent(name, props, who);

    // One moment for created_at and the visitor key, so a key always belongs to its row's UTC day.
    const at = new Date();

    try {
        await db.insert(event).values({
            createdAt: at,
            name,
            props,
            userId: who.userId ?? null,
            visitorId: who.visitorId ?? null,
            dayVisitor:
                isBrowserEventName(name) && !who.userId ? await dayVisitor(who.headers, at) : null,
            page: who.page ?? null,
        });
    } catch (error) {
        console.warn('event not recorded', name, safeErrorCode(error));
    }

    if (posthogConfigured()) {
        try {
            await sendEventToPosthog(name, props, who);
        } catch (error) {
            console.warn('event not forwarded to PostHog', name, safeErrorCode(error));
        }
    }
};
