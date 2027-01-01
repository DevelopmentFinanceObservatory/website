import { randomUUID } from 'node:crypto';

import type { EventName, EventProps, Who } from './track';

// No db or server-only imports, so a test can run it under plain node.

export const posthogConfigured = (): boolean =>
    Boolean(process.env.POSTHOG_KEY && process.env.POSTHOG_HOST);

const visitorCountry = (headers: Headers | null): string | null => {
    const code = headers?.get('cf-ipcountry')?.trim().toUpperCase();

    return code && /^[A-Z]{2}$/.test(code) && code !== 'XX' ? code : null;
};

/**
 * One PostHog project serves every environment, so each event has ENVIRONMENT. distinct_id is the
 * consent-gated random visitor id when the browser sent one, else the account id. An event with
 * neither gets a fresh random id and $process_person_profile false, so it creates no person.
 *
 * Every event sets $geoip_disable, since PostHog would otherwise locate the server, and no event
 * has the visitor's IP. data.view leaves out `caller`, a digest of the visitor's address. Event
 * props cannot set PostHog's `$` properties.
 */
export const sendEventToPosthog = async (name: EventName, props: EventProps, who: Who) => {
    const person = who.visitorId ?? who.userId;
    const userAgent = who.headers?.get('user-agent');
    const ownProps = Object.fromEntries(
        Object.entries(props).filter(
            ([key]) => !key.startsWith('$') && !(name === 'data.view' && key === 'caller'),
        ),
    );

    const response = await fetch(`${process.env.POSTHOG_HOST}/i/v0/e/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            api_key: process.env.POSTHOG_KEY,
            event: name,
            distinct_id: person ?? randomUUID(),
            properties: {
                ...ownProps,
                environment: process.env.ENVIRONMENT ?? 'unknown',
                page: who.page ?? null,
                signed_in: Boolean(who.userId),
                country: visitorCountry(who.headers),
                ...(userAgent && { $raw_user_agent: userAgent }),
                $geoip_disable: true,
                ...(!person && { $process_person_profile: false }),
            },
            timestamp: new Date().toISOString(),
        }),
        signal: AbortSignal.timeout(3000),
    });

    if (!response.ok) {
        throw new Error(`PostHog answered ${response.status}`);
    }
};
