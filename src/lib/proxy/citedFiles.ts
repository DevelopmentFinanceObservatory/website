import 'server-only';

import type { NextRequest } from 'next/server';

import { SHARE_ID } from '@/lib/chat/apisShares';
import { slotDepsFor } from '@/lib/chat/shareStore';
import { LEGACY_CARD_ID } from '@/lib/components/paths';
import {
    downloadAllowance,
    readExactHistoricalFile,
    readStoredExport,
    readStoredRendering,
    type FileResult,
} from '@/lib/search/storedFile';
import { VERSION_WITHDRAWN } from '@/lib/search/withdrawn';
import { cachedSlotCheck, freshShareCards } from '@/lib/share/cachedReads';
import { savedCardFile } from '@/lib/studio/savedCardProxy';
import { bundleOf, slotDataResponse } from '@/lib/studio/slotCards';

import { datasetReadAllowOrigin } from './datasetCors';
import { legacyRoute } from './legacyRoutes';
import { problem, unreachableProblem } from './problem';

/** The version 1 addresses that people cite or keep for a data file, as the contract writes them. */
export const CITED_FILE_PATHS = {
    file: '/api/datasets/{dataset}/{version}/file',
    digest: '/api/datasets/{dataset}/{version}/files/{digest}',
    derivedFile: '/api/datasets/derived/{ops}/{ocv}/file',
    derivedDigest: '/api/datasets/derived/{ops}/{ocv}/files/{digest}',
    export: '/api/datasets/exports/{id}',
    slot: '/api/presentation/shares/{id}/slots/{id2}/data',
    card: '/api/presentation/components/{id}/revisions/{revision}/data',
} as const;

type Rendering = Parameters<typeof readStoredRendering>[1];

/** The rendering a version 1 file address names, or null for one with any other selection. */
const renderingOf = (query: URLSearchParams): Rendering | null => {
    const format = query.get('format') ?? 'csv';
    const bundle = bundleOf(query);
    const layout = query.get('layout');

    if (
        (format !== 'csv' && format !== 'xlsx' && format !== 'parquet') ||
        bundle === undefined ||
        (layout !== null && layout !== 'frame') ||
        [...query.keys()].some((name) => !['format', 'bundle', 'layout'].includes(name))
    ) {
        return null;
    }

    return { format, bundle, frame: layout !== null };
};

/** Where v2 writes the rendering of a version again, or null for one that it does not write. */
const versionFile = (
    specId: string,
    contentVersion: string,
    { format, bundle, frame }: Rendering,
): string | null => {
    if (frame) return null;

    if (!bundle) return `/v2/datasets/${specId}/versions/${contentVersion}/data?format=${format}`;

    return format === 'csv'
        ? `/v2/datasets/${specId}/versions/${contentVersion}/data?format=bundle`
        : null;
};

const datasetFile = async (
    req: NextRequest,
    path: string,
    value: (name: string) => string,
): Promise<Response | null> => {
    const rendering =
        path === CITED_FILE_PATHS.file || path === CITED_FILE_PATHS.derivedFile
            ? renderingOf(req.nextUrl.searchParams)
            : undefined;

    if (rendering === null) return null;

    const allowance = await downloadAllowance(req);
    const origin = datasetReadAllowOrigin(req.headers);
    const headers: Record<string, string> = {
        ...allowance.headers,
        'Cache-Control': 'no-store',
        ...(origin && {
            'Access-Control-Allow-Origin': origin,
            'Access-Control-Expose-Headers': 'Location, Retry-After, X-DFO-Trace-Id',
        }),
        ...(origin !== '*' && { Vary: 'Origin' }),
    };

    if (allowance.refusal) {
        for (const [name, held] of Object.entries(headers))
            allowance.refusal.headers.set(name, held);

        return allowance.refusal;
    }

    const version = () => ({
        specId: value('ops') || value('dataset'),
        contentVersion: value('ocv') || value('version'),
    });
    const read = async (): Promise<FileResult> => {
        if (path === CITED_FILE_PATHS.export) return readStoredExport(value('id'), req.signal);

        if (!rendering) {
            return readExactHistoricalFile({ ...version(), digest: value('digest') }, req.signal);
        }

        const stored = await readStoredRendering(version(), rendering, req.signal);

        // A version kept for its citations can have its CSV alone.
        return 'status' in stored &&
            stored.status === 404 &&
            rendering.format === 'csv' &&
            rendering.bundle
            ? readStoredRendering(version(), { ...rendering, bundle: false }, req.signal)
            : stored;
    };
    const file = await read();
    const redirect = (location: string) =>
        new Response(null, { status: 302, headers: { ...headers, Location: location } });

    if ('url' in file) return redirect(file.url);

    if (file.status === 410) {
        return problem({
            status: 410,
            code: file.code ?? VERSION_WITHDRAWN,
            detail: file.message,
            retryable: false,
            headers,
            ...(file.next && { extra: { action: 'fix', next: file.next } }),
        });
    }

    if (file.status === 502) return unreachableProblem(file.message, headers);

    // The API can write a dataset version again in another format. A computed result it cannot.
    const { specId, contentVersion } = version();
    const written =
        rendering && specId.startsWith('spec_')
            ? versionFile(specId, contentVersion, rendering)
            : null;

    return written === null ? null : redirect(written);
};

const slotFile = async (req: NextRequest, id: string, slot: string): Promise<Response> => {
    const query = new URLSearchParams(req.nextUrl.searchParams);
    const { shares } = slotDepsFor(req.headers);

    // Version 1 took a frame without its card, which is then the card the slot shows.
    if (query.has('spec_id') && query.has('content_version') && !query.has('component_id')) {
        const share = await freshShareCards(shares, id).catch(() => null);

        if (!share) return unreachableProblem('The share could not be read.', {});

        const shown = share.slotCards.find((page) => String(page.slot) === slot)?.target?.card;

        if (shown) {
            query.set('component_id', shown.component_id);
            query.set('revision', String(shown.revision));
        } else if (share.refused) {
            // Without the frame, the read answers why the share shows nothing.
            query.delete('spec_id');
            query.delete('content_version');
        } else {
            return new Response(null, { status: 404 });
        }
    }

    query.set('slot', slot);
    if (!query.has('format')) query.set('format', 'json');
    if (!query.has('bundle')) query.set('bundle', 'false');

    const answer = await slotDataResponse({ shares }, id, query, cachedSlotCheck(id));

    answer.headers.set('Access-Control-Allow-Origin', '*');

    return answer;
};

const found = (answer: Response): Response | null => (answer.status === 404 ? null : answer);

/**
 * The file behind a version 1 data address, or null for any other address and for a file that is
 * not stored, which `retiredRoute` answers.
 */
export const citedFile = async (req: NextRequest): Promise<Response | null> => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return null;

    const matched = legacyRoute(req.method, req.nextUrl.pathname);

    if (!matched) return null;

    const value = (name: string): string => matched.captures.get(name) ?? '';

    switch (matched.row.path) {
        case CITED_FILE_PATHS.file:
        case CITED_FILE_PATHS.digest:
        case CITED_FILE_PATHS.derivedFile:
        case CITED_FILE_PATHS.derivedDigest:
        case CITED_FILE_PATHS.export:
            return datasetFile(req, matched.row.path, value);
        case CITED_FILE_PATHS.slot:
            return SHARE_ID.test(value('id'))
                ? found(await slotFile(req, value('id'), value('id2')))
                : null;
        case CITED_FILE_PATHS.card:
            return LEGACY_CARD_ID.test(value('id'))
                ? found(await savedCardFile(req, value('id'), value('revision')))
                : null;
        default:
            return null;
    }
};
