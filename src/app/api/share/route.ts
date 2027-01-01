import { after, NextResponse, type NextRequest } from 'next/server';

import { getUser } from '@/lib/auth/session';
import { SharesError } from '@/lib/chat/apisShares';
import { makeStudioShare } from '@/lib/chat/makeStudioShare';
import { sharesReadFailure, sharesRefusal } from '@/lib/chat/shareRefusal';
import { readStudioShareRequest, shareCreateProps } from '@/lib/chat/shareMode';
import { getShare, makeShare, ownLinks, slotDepsFor } from '@/lib/chat/shareStore';
import { buildStudioShare, readShareJson, studioShareRefusal } from '@/lib/chat/studioShare';
import type { MadeShare } from '@/lib/components/sharePages';
import { problem, requestInvalidProblem, unauthorizedProblem } from '@/lib/proxy/problem';
import { logAccount } from '@/lib/proxy/requestLog';
import { track, userWho } from '@/lib/events/track';
import { createSearchVersionShare } from '@/lib/search/createVersionShare';
import { isVersionShareBody, readVersionShareRequest } from '@/lib/search/versionShare';

// The error's `retryable`, or true for a call never answered, which `fetch` rejects as a TypeError
// with a cause or a TimeoutError.
const isRetryable = (error: Error & { retryable?: unknown }): boolean =>
    error.retryable === true ||
    error.name === 'TimeoutError' ||
    (error instanceof TypeError && error.cause !== undefined);

// Dataset references only, no numbers. A signed-in sharer's write token is kept, and a guest's
// share stays as made. A body without `identity_version: 2` comes from a page loaded before the v2
// search and answers 410 `route_removed`.
const shareSearch = async (body: unknown, headers: Headers) => {
    if (!isVersionShareBody(body)) {
        return problem({
            status: 410,
            code: 'route_removed',
            detail: 'The legacy search editor no longer creates shares.',
            retryable: false,
        });
    }

    const request = readVersionShareRequest(body);

    if (!request) {
        return requestInvalidProblem('The request is not a search share.');
    }

    const user = await getUser();

    let created: { id: string };

    try {
        created = await createSearchVersionShare(headers, user?.id ?? null, request);
    } catch (error) {
        if (error instanceof SharesError) {
            return sharesRefusal(error);
        }

        // Stores no link that cannot open.
        const { message, cause } = error as Error;
        const { code } = error as { code?: unknown };
        // A code of the API's, and no other error's words.
        const refused = [code, message].find(
            (word) => typeof word === 'string' && /^\w+$/.test(word),
        );
        const retryable = isRetryable(error as Error);

        console.error('share: search share capture failed', {
            mode: request.mode,
            specIds: request.parts.map((part) => part.dataset),
            error: message,
            cause: cause instanceof Error ? cause.message : undefined,
        });

        return problem({
            status: 502,
            code: 'platform_refused',
            detail: retryable
                ? 'The data platform could not take this result right now. Try again in a minute.'
                : 'The data platform could not capture this result.',
            retryable,
            // The platform's code, which the share box words for the viewer.
            extra: { upstream_code: refused ?? 'platform_refused' },
        });
    }

    // Recorded after the response, so the link does not wait on analytics.
    after(() =>
        Promise.all([
            track(
                'share.create',
                shareCreateProps({ id: created.id, kind: 'search', mode: request.mode }),
                { ...userWho(user), headers },
            ),
            logAccount(headers, '/api/share', async () => user?.id ?? null),
        ]),
    );

    return NextResponse.json(created);
};

// The most links one read asks for.
const MAX_LINKS = 100;

// GET /api/share?id=<id>&id=<id>… → { links: [{ id, shareCode?, mode? }] }
// Which of these shares are in force and the signed-in caller's to remove.
export const GET = async (request: NextRequest) => {
    const user = await getUser();

    if (!user) return unauthorizedProblem();

    const ids = request.nextUrl.searchParams.getAll('id');

    if (!ids.length || ids.length > MAX_LINKS) {
        return requestInvalidProblem(`Give 1 to ${MAX_LINKS} ids.`);
    }

    try {
        return NextResponse.json(
            { links: await ownLinks(request.headers, { ids, userId: user.id }) },
            { headers: { 'Cache-Control': 'no-store' } },
        );
    } catch (error) {
        if (error instanceof SharesError) return sharesReadFailure(error);

        throw error;
    }
};

// A snapshot's slots begin to show their frames when it is made. Null when the row cannot be read,
// and the share stands.
const snapshotServedAt = async (id: string): Promise<string | null> => {
    try {
        return (await getShare(id))?.createdAt ?? null;
    } catch (error) {
        console.error('share: a new snapshot could not be read back for its date', {
            share: id,
            error: error instanceof SharesError ? error.code : String(error),
        });

        return null;
    }
};

// POST /api/share { kind, conversation, cardId?, mode? } → { id, title, servedAt?, shareCode? }
// A signed-in sharer's write token is kept, and a guest's share stays as made. A request that names
// no `mode` stores a snapshot. A live share is checked before it is made, so none is left behind
// when its cards fail. A snapshot whose frames dfo-apis can no longer pin is made with every card
// stored. `shareCode` is the code the share's address shows, while every write to the share takes
// `id`.
export const POST = async (request: NextRequest) => {
    const body: unknown = await readShareJson(request.body);

    if (body instanceof Response) {
        return body;
    }

    if (typeof body === 'object' && body !== null && 'kind' in body && body.kind === 'search') {
        return shareSearch(body, request.headers);
    }

    const read = readStudioShareRequest(body);

    if (read instanceof Response) {
        return read;
    }

    const share = await buildStudioShare(slotDepsFor(request.headers), read);

    if (share instanceof Response) {
        return share;
    }

    const user = await getUser();
    let created: MadeShare;

    try {
        created = await makeStudioShare(read, share, (body) =>
            makeShare(request.headers, user?.id ?? null, body),
        );
    } catch (error) {
        if (error instanceof SharesError) {
            return studioShareRefusal(read, error);
        }

        throw error;
    }

    // Recorded after the response, so the link does not wait on analytics.
    after(() =>
        Promise.all([
            track(
                'share.create',
                shareCreateProps({ id: created.id, kind: read.kind, mode: read.mode }),
                { ...userWho(user), headers: request.headers },
            ),
            logAccount(request.headers, '/api/share', async () => user?.id ?? null),
        ]),
    );

    const servedAt = share.latest ? null : await snapshotServedAt(created.id);

    return NextResponse.json({
        id: created.id,
        ...(created.shareCode && { shareCode: created.shareCode }),
        title: share.title,
        ...(servedAt ? { servedAt } : {}),
    });
};
