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
import { legacySearch } from '@/lib/search/legacySearchComposition';
import { createSearchVersionShare } from '@/lib/search/createVersionShare';
import { readSearchShareRequest } from '@/lib/search/searchShareRequest';
import { searchV2Enabled } from '@/lib/search/searchV2Setting';
import { isVersionShareBody, readVersionShareRequest } from '@/lib/search/versionShare';

// Whether asking again can succeed after a failed register or capture: the
// error's own `retryable`, which is the platform's or a failed identity
// token's (apisAuth), or true for a call the platform never answered, which
// `fetch` rejects as a TypeError with a cause or a TimeoutError.
const isRetryable = (error: Error & { retryable?: unknown }): boolean =>
    error.retryable === true ||
    error.name === 'TimeoutError' ||
    (error instanceof TypeError && error.cause !== undefined);

// POST /api/share { kind: 'search', mode, query, parts } → { id }
// A search result's link: dataset references only, no numbers. The search
// page is public, so an account is optional here. A signed-in sharer's
// write token is kept. A guest's share stays as made.
// A v2 answer's share (`identity_version: 2`, versionShare.ts) names each
// part's dataset and the `cv_` its chart was drawn from, and is taken only
// while V2_SEARCH_ENABLED is on. dfo-apis composes its payload from them.
const shareSearch = async (body: unknown, headers: Headers) => {
    const versioned = isVersionShareBody(body);
    const useV2 = searchV2Enabled();

    if (versioned && !useV2) {
        return requestInvalidProblem('The v2 search is not open on this site.');
    }

    const v1 = versioned ? null : readSearchShareRequest(body);
    const v2 = versioned ? readVersionShareRequest(body) : null;
    const request = v1 ?? v2;

    if (!request) {
        return requestInvalidProblem('The request is not a search share.');
    }

    const writeLegacyShare = legacySearch.writeShare;
    if (v1 && (useV2 || !writeLegacyShare)) {
        return problem({
            status: 410,
            code: 'route_removed',
            detail: 'The legacy search editor no longer creates shares.',
            retryable: false,
        });
    }

    const user = await getUser();

    let created: { id: string };

    try {
        created = v2
            ? await createSearchVersionShare(headers, user?.id ?? null, v2)
            : await writeLegacyShare!(
                  headers,
                  user?.id ?? null,
                  request.mode,
                  request.query,
                  v1!.parts,
              );
    } catch (error) {
        if (error instanceof SharesError) {
            return sharesRefusal(error);
        }

        // The platform refused the register/mint, or a v2 share's route 8
        // read — say which, don't store a link that can't open. The log
        // names the datasets and the cause.
        const { message, cause } = error as Error;
        const { code } = error as { code?: unknown };
        // A code of the API's or of the capture, and no other error's words.
        const refused = [code, message].find(
            (word) => typeof word === 'string' && /^\w+$/.test(word),
        );
        const retryable = isRetryable(error as Error);

        console.error('share: search share capture failed', {
            mode: request.mode,
            specIds: v2
                ? v2.parts.map((part) => part.dataset)
                : v1!.parts.map((part) => part.specId),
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
            // The platform's own code, which the share box words for the
            // viewer: `platform_code` on the v1 page, `upstream_code` on the v2
            // page, which reads it from every share refusal.
            extra: {
                platform_code: refused ?? 'platform_refused',
                upstream_code: refused ?? 'platform_refused',
            },
        });
    }

    // Recorded after the response, so the link does not wait on analytics.
    // A signed-in sharer's request also writes its account line (logAccount).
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
// Which of these shares are in force and the signed-in caller's to remove
// (DELETE /api/share/<id>), for the Share dialog's list of a conversation's links.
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

// The moment a new snapshot is of: the share row's `createdAt`, since its
// slots begin to show their frames when it is made. Null when the row
// cannot be read; the answer then gives no date and the share stands.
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

// POST /api/share { kind, conversation, cardId?, mode? } → { id, title, servedAt? }
// A pruned copy of what the caller is looking at, made in dfo-apis
// (src/lib/chat/sharePayload, src/lib/chat/apisShares) under a short public
// id. An account is optional. A signed-in sharer's write token is kept, so
// they can switch the share to a snapshot or remove it later. A guest's
// share, live or snapshot, stays as made. dfo-apis counts shares per
// network address (429 `share_limit`).
// `mode` is 'live' or 'snapshot' for a canvas or a card and 'snapshot' for a
// conversation. A request that names none stores a snapshot. A live share is
// checked before it is made (`liveCardsRefusal`), so none is left behind
// when its cards fail: 400 `live_cards_blocked` names a data card it shows
// that names no component revision, or one that cannot follow newer data,
// and 400 `live_too_many_cards` gives the cap.
// A snapshot canvas or conversation share whose frames dfo-apis can no
// longer pin is made with every card stored (`makeStudioShare`).
// A snapshot's answer adds `servedAt`, the moment it was made, which the
// card's citation gives as "snapshot of" where the day its data was read is
// not known (`snapshotServedAt`).
// The answer adds `shareCode` when the share's address shows a code in place of
// its `id`, which every write to the share takes.
// Every refusal is a problem document (src/lib/proxy/problem).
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
    // A signed-in sharer's request also writes its account line (logAccount).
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
