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
import { cachedSlotCheck } from '@/lib/share/cachedReads';
import { savedCardFile } from '@/lib/studio/savedCardProxy';
import { slotDataResponse } from '@/lib/studio/slotCards';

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
    const bundle = query.get('bundle') ?? 'true';
    const layout = query.get('layout');

    if (
        (format !== 'csv' && format !== 'xlsx' && format !== 'parquet') ||
        (bundle !== 'true' && bundle !== 'false') ||
        (layout !== null && layout !== 'frame') ||
        [...query.keys()].some((name) => !['format', 'bundle', 'layout'].includes(name))
    ) {
        return null;
    }

    return { format, bundle: bundle === 'true', frame: layout !== null };
};

const versionData = (
    specId: string,
    contentVersion: string,
    { format, bundle, frame }: Rendering,
): string =>
    `/v2/datasets/${specId}/versions/${contentVersion}/data?format=${bundle ? 'bundle' : frame ? 'frame' : format}`;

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

    const derived =
        path === CITED_FILE_PATHS.derivedFile || path === CITED_FILE_PATHS.derivedDigest;
    const version = () => ({
        specId: value(derived ? 'ops' : 'dataset'),
        contentVersion: value(derived ? 'ocv' : 'version'),
    });
    const read = (): Promise<FileResult> => {
        if (path === CITED_FILE_PATHS.export) return readStoredExport(value('id'), req.signal);

        return rendering
            ? readStoredRendering(version(), rendering, req.signal)
            : readExactHistoricalFile({ ...version(), digest: value('digest') }, req.signal);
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
    return rendering && !derived
        ? redirect(versionData(version().specId, version().contentVersion, rendering))
        : null;
};

const slotFile = async (req: NextRequest, id: string, slot: string): Promise<Response> => {
    const query = new URLSearchParams(req.nextUrl.searchParams);

    query.set('slot', slot);
    if (!query.has('format')) query.set('format', 'json');
    if (!query.has('bundle')) query.set('bundle', 'false');

    const answer = await slotDataResponse(slotDepsFor(req.headers), id, query, cachedSlotCheck(id));

    answer.headers.set('Access-Control-Allow-Origin', '*');

    return answer;
};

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
            return SHARE_ID.test(value('id')) ? slotFile(req, value('id'), value('id2')) : null;
        case CITED_FILE_PATHS.card:
            return LEGACY_CARD_ID.test(value('id'))
                ? savedCardFile(req, value('id'), value('revision'))
                : null;
        default:
            return null;
    }
};
