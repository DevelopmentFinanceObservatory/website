import { NextResponse } from 'next/server';

import { getSession } from '@/lib/auth/session';
import { boundedLookup } from '@/lib/events/boundedLookup';
import { fitsProps, MAX_PROPS_BYTES } from '@/lib/events/limits';
import { isBrowserEventName } from '@/lib/events/browserEvents';
import { isLayoutEventName, layoutEventProblem } from '@/lib/events/studioLayoutEvents';
import { track, userWho } from '@/lib/events/track';
import { problem, requestInvalidProblem } from '@/lib/proxy/problem';

/** Takes only names the site's pages send, with capped props. The page never waits on it. */
const MAX_ID = 64;
const MAX_PAGE = 300;

const clip = (value: unknown, max: number): string | null =>
    typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null;

export const POST = async (request: Request) => {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const name = body?.name;

    if (!isBrowserEventName(name)) {
        return requestInvalidProblem('The event name is not one the browser sends.', '/name');
    }

    const props =
        body?.props && typeof body.props === 'object' && !Array.isArray(body.props)
            ? (body.props as Record<string, unknown>)
            : {};

    // The Prompt layout's events take their listed members and nothing else.
    const off = isLayoutEventName(name) ? layoutEventProblem(name, props) : null;

    if (off !== null) {
        return requestInvalidProblem(
            'The event props are not the ones this event takes.',
            `/props${off}`,
        );
    }

    if (!fitsProps(props)) {
        return problem({
            status: 413,
            code: 'payload_too_large',
            detail: `The event props are over ${MAX_PROPS_BYTES} bytes.`,
            retryable: false,
        });
    }

    // A failed or stalled session read records the event as a signed-out one.
    const session = await boundedLookup(getSession, null, 'events: session read');

    // Awaited, since Cloud Run throttles an instance's CPU once its response is sent.
    await track(name, props, {
        ...userWho(session?.user),
        visitorId: clip(body?.visitorId, MAX_ID),
        page: clip(body?.page, MAX_PAGE),
        headers: request.headers,
    });

    return new NextResponse(null, { status: 204 });
};
