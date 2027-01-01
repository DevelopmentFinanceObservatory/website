import type { NextRequest } from 'next/server';

import { getUser } from '@/lib/auth/session';
import { orFileOfCode, sharesBackendFor } from '@/lib/chat/shareStore';
import { readComponent } from '@/lib/components/client';
import { COMPONENT_ID } from '@/lib/components/paths';
import { readSharedBundle } from '@/lib/components/shareDrawing';
import { problem, type ProblemStatus } from '@/lib/proxy/problem';
import { refusalRetryable } from '@/lib/search/refusalRetryable';
import { DATASET_FORMATS } from '@/lib/search/searchClient';
import { getSearchShare } from '@/lib/search/storedSearchShare';
import {
    createWaitGate,
    MAX_UPSTREAM_WAITS,
    selectShareDownload,
    serveLatestVersionDownload,
    serveVersionDownload,
    shareDownloadText,
    type DownloadAnswer,
    shareDownloadReader,
} from '@/lib/search/shareDownload';
import { signedInUser } from '@/lib/proxy/v2';
import { citeDownloadedVersion } from '@/lib/search/snapshot';
import {
    downloadAllowance,
    readExactHistoricalFile,
    readHistoricalVersionDownload,
    resolveRetiredArtifact,
} from '@/lib/search/storedFile';
import { isWithdrawal, THIS_VERSION_WITHDRAWN, VERSION_WITHDRAWN } from '@/lib/search/withdrawn';
import { endCallerOf } from '@/lib/search/versionShare';
import { SPEC_SHAPE, VERSION_SHAPE } from '@/lib/search/versionLink';
import { searchApiBase } from '@/lib/searchApi';
import { cardDataOptionsOf } from '@/lib/studio/cardDownload';
import { mintDownloadCitationToken } from '@/lib/tokens/sign';
import { visitorToken } from '@/lib/tokens/visitor';

const FORMATS = DATASET_FORMATS.map(({ id }) => id).join(', ');
// The code of each refusal, for a client that reads problem documents.
const REFUSAL_CODES: Partial<Record<number, { status: ProblemStatus; code: string }>> = {
    400: { status: 400, code: 'request_invalid' },
    401: { status: 401, code: 'unauthenticated' },
    404: { status: 404, code: 'version_unknown' },
    409: { status: 409, code: 'version_changed' },
    410: { status: 410, code: VERSION_WITHDRAWN },
    422: { status: 422, code: 'format_unavailable' },
    429: { status: 429, code: 'rate_limited' },
    502: { status: 502, code: 'transient_unavailable' },
    503: { status: 503, code: 'file_pending' },
};
const EVERY_RESPONSE = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' };
const NOT_PREPARED = 'The dataset could not be prepared. Open the share to download it.';
// The 429 text, by whose count refused the click (downloadAllowance's scope).
const TOO_MANY = {
    visitor: 'Too many requests from this browser. Try again in a minute.',
    address: 'Too many requests from this address. Try again in a minute.',
} as const;

// This instance's requests held open on the API.
const upstreamWaits = createWaitGate(MAX_UPSTREAM_WAITS);

type Reply = (
    status: number,
    text: string,
    headers?: Record<string, string>,
    successor?: string,
    /** The API's own reason for refusing the caller, in place of the status's code. */
    caller?: { code?: string; cause?: string },
) => Response;
type Redirect = (status: 302 | 303, location: string) => Response;

// GET /s/<id>/download[?part=&format=&bundle=] → 302 to the file of one
// dataset behind a search share, at its stable link; selectShareDownload
// (lib/search/shareDownload) says which part, and shareDownloadReader how it is
// read: a snapshot part its version's bundle (serveVersionDownload), and a live
// part its dataset's latest version (serveLatestVersionDownload), each such
// read holding a slot of the waits gate. A bundle's version is cited before the
// redirect, because CPU is throttled once the response is sent, and the file is
// served without a citation that fails, unless the data was withdrawn. 404 for a
// missing or non-search share or an unknown part, 400 for a bad query, 429 past
// the `api` allowance or the visitor's own at dfo-apis, 401 for a build only a
// signed-in visitor may make, 503 with `Retry-After` when busy, and the API's
// own 400 or 422 passed on; 502 when the API, or the share store, fails
// otherwise. Every body is plain text
// that links back to the share, or for a component a problem document where the
// client takes one, and every link is a path, because on Cloud
// Run the request's origin is the container's bind address.
export const GET = async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
    const { id } = await params;
    const allowance = await downloadAllowance(req);

    const readsProblems =
        COMPONENT_ID.test(id) && req.headers.get('accept')?.includes('application/problem+json');

    const reply: Reply = (status, text, headers = {}, successor, caller) => {
        const sent = { ...allowance.headers, ...EVERY_RESPONSE, ...headers };
        const refusal = readsProblems && REFUSAL_CODES[status];

        return refusal
            ? problem({
                  ...refusal,
                  ...(caller?.code && { code: caller.code }),
                  detail: text,
                  retryable:
                      caller?.code !== 'allowance_exhausted' && refusalRetryable(null, status),
                  headers: sent,
                  ...(caller?.cause && { extra: { cause: caller.cause } }),
              })
            : new Response(shareDownloadText(id, text, successor), {
                  status,
                  headers: { 'Content-Type': 'text/plain; charset=utf-8', ...sent },
              });
    };
    const redirect: Redirect = (status, location) =>
        new Response(null, {
            status,
            headers: { ...allowance.headers, ...EVERY_RESPONSE, Location: location },
        });

    if (allowance.refusal) {
        return reply(429, TOO_MANY[allowance.scope === 'visitor' ? 'visitor' : 'address']);
    }

    try {
        const answer = await serve({
            id,
            query: req.nextUrl.searchParams,
            headers: req.headers,
            signal: req.signal,
        });

        if (answer.kind === 'redirect') {
            const file = await resolveRetiredArtifact(answer.location, req);

            return 'url' in file
                ? redirect(answer.status, file.url)
                : reply(file.status, file.message, undefined, file.next?.[0]?.href);
        }

        return orFileOfCode(
            req,
            id,
            reply(
                answer.status,
                answer.text,
                answer.retryAfter ? { 'Retry-After': answer.retryAfter } : {},
                answer.next?.[0]?.href,
                answer.status === 401 || answer.status === 429 ? answer : undefined,
            ),
        );
    } catch (error) {
        if (isWithdrawal(error)) return reply(410, THIS_VERSION_WITHDRAWN);

        console.error('share-download: the download failed', {
            share: id,
            error: error instanceof Error ? error.message : String(error),
        });

        return reply(502, NOT_PREPARED);
    }
};

const serve = async ({
    id,
    query,
    headers,
    signal,
}: {
    id: string;
    query: URLSearchParams;
    headers: Headers;
    signal: AbortSignal;
}): Promise<DownloadAnswer> => {
    const nameCaller = endCallerOf(headers, await signedInUser(headers));
    // Keeps the version link printed in a bundle opening.
    const cite = (specId: string, contentVersion: string, artifactDigest: string) =>
        citeDownloadedVersion({
            base: searchApiBase(),
            specId,
            contentVersion,
            artifactDigest,
            nameCaller,
            mintToken: mintDownloadCitationToken,
        });

    if (COMPONENT_ID.test(id)) {
        const format = query.get('format');
        const rendering =
            format === null
                ? undefined
                : cardDataOptionsOf(new URLSearchParams({ format, bundle: 'false' }));

        if (rendering === null || query.getAll('format').length > 1) {
            return {
                kind: 'reply',
                status: 400,
                text: `Choose a format of ${FORMATS}, or none for the bundle.`,
            };
        }

        if (query.has('page_revision')) {
            const named = new URLSearchParams(query);

            named.delete('format');

            const drawing = await readSharedBundle(
                { ...sharesBackendFor(headers), signal },
                id,
                named,
            );

            if (!drawing) {
                return {
                    kind: 'reply',
                    status: 404,
                    text: 'This share does not show the requested version.',
                };
            }

            return serveVersionDownload({
                base: searchApiBase(),
                specId: drawing.dataset,
                version: drawing.version,
                rendering,
                cite,
                nameCaller,
                signal,
            });
        }

        const revision = query.get('revision');
        const expected = query.get('version');

        if (
            !revision ||
            !/^[1-9][0-9]{0,9}$/.test(revision) ||
            query.getAll('revision').length !== 1 ||
            query.getAll('version').length > 1 ||
            [...query.keys()].some((key) => !['revision', 'version', 'format'].includes(key))
        ) {
            return {
                kind: 'reply',
                status: 400,
                text: 'Choose the saved component revision to download.',
            };
        }

        const read = await readComponent({ ...sharesBackendFor(headers), signal }, id, {
            revision: Number(revision),
            token: visitorToken(headers, (await getUser())?.id ?? null),
        });
        const component = read?.component;
        const dataset = component?.dataset;
        const version =
            component?.drawnVersion ?? component?.revisionVersion ?? component?.sourceVersion;

        if (!dataset || !SPEC_SHAPE.test(dataset) || !version || !VERSION_SHAPE.test(version)) {
            return { kind: 'reply', status: 404, text: 'This component has no version bundle.' };
        }

        if (expected !== null && expected !== version) {
            return {
                kind: 'reply',
                status: 409,
                text: 'The component now draws a different version. Open it again.',
            };
        }

        return serveVersionDownload({
            base: searchApiBase(),
            specId: dataset,
            version,
            rendering,
            cite,
            nameCaller,
            signal,
        });
    }

    const share = await getSearchShare(id);

    if (!share) {
        return { kind: 'reply', status: 404, text: 'No dataset is shared at this link.' };
    }

    const target = selectShareDownload({ share, query });

    if (target.kind === 'refused') {
        return { kind: 'reply', status: target.status, text: target.message };
    }

    const reader = shareDownloadReader({ share, target });

    if (reader.kind === 'refused') {
        return { kind: 'reply', status: reader.status, text: reader.message };
    }

    if (reader.kind === 'latest') {
        return serveLatestVersionDownload({
            base: searchApiBase(),
            specId: reader.specId,
            rendering: reader.rendering,
            signal,
            cite,
            nameCaller,
            gate: upstreamWaits,
        });
    }

    return serveVersionDownload({
        base: searchApiBase(),
        specId: reader.specId,
        version: reader.version,
        ...(reader.kind === 'version'
            ? { artifactDigest: reader.artifactDigest, exactFile: readExactHistoricalFile }
            : { archivedVersionFile: readHistoricalVersionDownload }),
        signal,
        cite,
        nameCaller,
    });
};
