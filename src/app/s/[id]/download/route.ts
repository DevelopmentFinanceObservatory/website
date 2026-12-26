import type { NextRequest } from 'next/server';

import { getUser } from '@/lib/auth/session';
import { sharesBackendFor } from '@/lib/chat/shareStore';
import { isWithdrawal as componentWithdrawn, readComponent } from '@/lib/components/client';
import { COMPONENT_ID } from '@/lib/components/paths';
import { readSharedBundle } from '@/lib/components/shareDrawing';
import { savedCalculationReader } from '@/lib/search/savedCalculationRead';
import { getSearchShare } from '@/lib/search/storedSearchShare';
import {
    acceptsHtml,
    createWaitGate,
    MAX_UPSTREAM_WAITS,
    selectShareDownload,
    serveLatestVersionDownload,
    serveLiveDownload,
    serveVersionDownload,
    shareDownloadText,
    sharedSnapshotFile,
    type DownloadAnswer,
    type PinServed,
    shareDownloadReader,
} from '@/lib/search/shareDownload';
import { citeDownloadedVersion, pinDownload } from '@/lib/search/snapshot';
import {
    downloadAllowance,
    readVersionFile,
    resolveRetiredArtifact,
} from '@/lib/search/storedFile';
import { pinVersionOnce } from '@/lib/search/versionPin';
import { isWithdrawal } from '@/lib/search/withdrawn';
import { endCallerOf } from '@/lib/search/versionShare';
import { SPEC_SHAPE, VERSION_SHAPE } from '@/lib/search/versionLink';
import { versionsEnabled } from '@/lib/search/versionsSetting';
import { searchApiBase } from '@/lib/searchApi';
import { mintDownloadCitationToken } from '@/lib/tokens/sign';
import { visitorToken } from '@/lib/tokens/visitor';

const EVERY_RESPONSE = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' };
const NOT_PREPARED = 'The dataset could not be prepared. Open the share to download it.';
// The 429 text, by whose count refused the click (downloadAllowance's scope).
const TOO_MANY = {
    visitor: 'Too many requests from this browser. Try again in a minute.',
    address: 'Too many requests from this address. Try again in a minute.',
} as const;

// This instance's requests held open on the Datasets API.
const upstreamWaits = createWaitGate(MAX_UPSTREAM_WAITS);

type Reply = (status: number, text: string, headers?: Record<string, string>) => Response;
type Redirect = (status: 302 | 303, location: string) => Response;

// GET /s/<id>/download[?part=&format=&bundle=] → 302 to the file of one
// dataset behind a search share, at its stable link; selectShareDownload
// (lib/search/shareDownload) says which part and which door. A live share
// reads the definition door and gets the latest data, pinned like a download
// from the search page (pinVersionOnce). serveLiveDownload decides the
// answer, including the wait for a definition too large for the door's sync
// budget. A snapshot share serves the file its capture pinned, or a
// `/v2` version's plain CSV when the version lists that file no more
// (sharedSnapshotFile). A part captured on the `/v2` version path while
// V2_VERSIONS_ENABLED is on reads routes 10 and 11 for its version's zip, or
// the CSV of a version with no zip (serveVersionDownload). A v2 answer's share reads the
// `/v2` version path whatever the switches say: a snapshot routes 10 and 11
// for its version's bundle, a live part routes 8 and 11 (serveLatestVersionDownload),
// each read holding a slot of the waits gate (shareDownloadReader). 404 for
// a missing or non-search share or an unknown part, 400 for a bad query, 429 past the `api` allowance, 503 with
// `Retry-After` when busy, and the door's own 400 or 422 passed on; 502 when
// the door, or the share store, fails otherwise. Every body is plain text
// that links back to the share, and every link is a path, because on Cloud
// Run the request's origin is the container's bind address.
export const GET = async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
    const { id } = await params;
    const allowance = await downloadAllowance(req);

    const reply: Reply = (status, text, headers = {}) =>
        new Response(shareDownloadText(id, text), {
            status,
            headers: {
                ...allowance.headers,
                ...EVERY_RESPONSE,
                'Content-Type': 'text/plain; charset=utf-8',
                ...headers,
            },
        });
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
            html: acceptsHtml(req.headers.get('accept')),
            headers: req.headers,
            signal: req.signal,
        });

        if (answer.kind === 'redirect') {
            const file = await resolveRetiredArtifact(answer.location, req);

            return 'url' in file
                ? redirect(answer.status, file.url)
                : reply(file.status, file.message);
        }

        return reply(
            answer.status,
            answer.text,
            answer.retryAfter ? { 'Retry-After': answer.retryAfter } : {},
        );
    } catch (error) {
        if (componentWithdrawn(error) || isWithdrawal(error))
            return reply(410, 'This share was withdrawn.');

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
    html,
    headers,
    signal,
}: {
    id: string;
    query: URLSearchParams;
    html: boolean;
    headers: Headers;
    signal: AbortSignal;
}): Promise<DownloadAnswer> => {
    const cite =
        process.env.V2_DOWNLOAD_CITATIONS_ENABLED === 'true'
            ? (specId: string, contentVersion: string, artifactDigest: string) =>
                  citeDownloadedVersion({
                      base: searchApiBase(),
                      specId,
                      contentVersion,
                      artifactDigest,
                      nameCaller: endCallerOf(headers, null),
                      mintToken: mintDownloadCitationToken,
                  })
            : undefined;

    const component = COMPONENT_ID.test(id);
    if (component && (query.has('revision') || query.has('page_revision'))) {
        if (query.has('page_revision')) {
            const drawing = await readSharedBundle(
                { ...sharesBackendFor(headers), signal },
                id,
                query,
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
                cite,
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
            [...query.keys()].some((key) => key !== 'revision' && key !== 'version')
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
        const version = component?.drawnVersion ?? component?.sourceVersion;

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
            cite,
            signal,
        });
    }

    const share = await getSearchShare(id);

    if (!share) {
        return { kind: 'reply', status: 404, text: 'No dataset is shared at this link.' };
    }

    const csvOnly = (component || share.historical) && query.has('file');
    const partQuery = new URLSearchParams(query);
    if (csvOnly) {
        if (
            query.get('file') !== 'csv' ||
            query.getAll('file').length !== 1 ||
            query.getAll('part').length > 1 ||
            [...query.keys()].some((key) => key !== 'part' && key !== 'file')
        ) {
            return { kind: 'reply', status: 400, text: 'Choose one part to download as CSV.' };
        }

        partQuery.delete('file');
    }

    const target = selectShareDownload({ share, query: partQuery });

    if (target.kind === 'refused') {
        return { kind: 'reply', status: target.status, text: target.message };
    }

    const reader = shareDownloadReader({ share, target, versions: versionsEnabled() });

    if (reader.kind === 'refused') {
        return { kind: 'reply', status: reader.status, text: reader.message };
    }

    if (reader.kind === 'latest') {
        return serveLatestVersionDownload({
            base: searchApiBase(),
            specId: reader.specId,
            rendering: csvOnly ? { format: 'csv', bundle: false } : reader.rendering,
            signal,
            cite,
            gate: upstreamWaits,
        });
    }

    if (reader.kind === 'version') {
        const base = searchApiBase();
        return serveVersionDownload({
            base,
            specId: reader.specId,
            version: reader.version,
            artifactDigest: reader.artifactDigest,
            csvOnly,
            exact: reader.exact,
            ...(reader.exact && { readReference: savedCalculationReader(base, headers) }),
            signal,
            cite,
        });
    }

    if (target.kind === 'snapshot') {
        const file = await readVersionFile({
            ...target,
            pick: (manifest) => sharedSnapshotFile(manifest, target),
        });

        return 'status' in file
            ? {
                  kind: 'reply',
                  status: file.status,
                  text: file.status === 410 ? file.message : `${file.message}.`,
              }
            : { kind: 'redirect', status: 302, location: file.url };
    }

    return serveLiveDownload({
        shareId: share.id,
        target,
        html,
        base: searchApiBase(),
        gate: upstreamWaits,
        pin: pinServed,
        signal,
    });
};

// Pins the served version, as the search page pins its own downloads
// (/api/download-pin), so the version link printed in the bundle keeps
// opening. Awaited before the redirect, because CPU is throttled once the
// response is sent. A failure is logged and the download goes ahead, except
// that withdrawn data is thrown on, since its file is refused too.
const pinServed: PinServed = async ({ manifest, specId, digest }) => {
    const contentVersion = manifest.content_version;
    const servedSpecId = manifest.definition?.spec_id ?? specId;

    if (!contentVersion || !digest) {
        return;
    }

    await pinVersionOnce({ specId: servedSpecId, contentVersion }, (principal) =>
        pinDownload({
            base: searchApiBase(),
            specId: servedSpecId,
            contentVersion,
            artifactDigest: digest,
            principal,
        }),
    ).catch((error: unknown) => {
        const { message, cause } = error as Error;

        if (isWithdrawal(error)) {
            throw error;
        }

        console.error('share-download: the served version is not pinned', {
            spec: servedSpecId,
            cv: contentVersion,
            error: message,
            cause: cause instanceof Error ? cause.message : undefined,
        });
    });
};
