import 'server-only';

import type { NextRequest } from 'next/server';

import { limitHeaders, type LimitScope } from '@/lib/proxy/access';
import { apisCall } from '@/lib/apis/call';
import { asRecord } from '@/lib/asRecord';
import { apisFirstPartyFetch } from '@/lib/apisAuth';
import { countAnonymous } from '@/lib/proxy/forward';
import {
    isWithdrawnRefusal,
    THIS_VERSION_REPLACED,
    THIS_VERSION_WITHDRAWN,
    versionReplacement,
    type VersionReplacement,
} from '@/lib/search/withdrawn';
import type { DatasetFormat } from '@/lib/search/searchClient';
import { searchApiBase } from '@/lib/searchApi';

/** The server half of the site's download redirects. A version `/v2` does not know is read from the
 *  API's archive of files, which answers a freshly signed URL. */

const STORAGE_ORIGIN = 'https://storage.googleapis.com';

const VERSION_READ_TIMEOUT_MS = 20_000;

/** Counts the call on the proxy's `api` surface as an anonymous call, off the daily allowances.
 *  `refusal` is the 429 when the call is over its allowance, and `scope` says whether the visitor's
 *  or the address's count refused it. */
export const downloadAllowance = async (
    req: NextRequest,
): Promise<{ refusal?: Response; scope?: LimitScope; headers: Record<string, string> }> => {
    const access = await countAnonymous(req, 'api', { daily: false });
    const headers = limitHeaders(access);

    return access.refusal
        ? {
              refusal: access.refusal,
              scope: access.scope,
              headers: { ...headers, 'Retry-After': String(access.verdict?.reset ?? 0) },
          }
        : { headers };
};

const LEGACY_ARTIFACT =
    /^\/api\/(?:v1\/)?datasets\/(spec_[a-z0-9]+)\/(cv_[a-z0-9]+)\/files\/((?:sha256(?::|%3[aA]))?[a-f0-9]{64})$/;

export type FileResult =
    { url: string } | ({ status: 404 | 410 | 502; message: string } & Partial<VersionReplacement>);
export type HistoricalVersion = { specId: string; contentVersion: string };

const LOCAL_STORAGE_ORIGIN = /^http:\/\/(?:127\.0\.0\.1|localhost):58083$/;
const LOCAL_MEDIA_PATH =
    /^\/download\/storage\/v1\/b\/[a-z0-9][a-z0-9._-]*\/o\/((?:[a-zA-Z0-9._~-]|%[0-9a-fA-F]{2})+)$/;
const LOCAL_MEDIA_PARAMS = new Set([
    'alt',
    'response-content-type',
    'response-content-disposition',
]);

// The local stack signs media URLs on the API's own port, including response overrides.
const localMediaUrl = (url: URL, apiBase: string): boolean => {
    if (
        process.env.K_SERVICE ||
        process.env.CLOUD_RUN_JOB ||
        !LOCAL_STORAGE_ORIGIN.test(url.origin) ||
        url.origin !== new URL(apiBase).origin
    )
        return false;

    const object = LOCAL_MEDIA_PATH.exec(url.pathname)?.[1];
    const query = url.searchParams;
    if (
        !object ||
        query.get('alt') !== 'media' ||
        ![...query.keys()].every(
            (key) => LOCAL_MEDIA_PARAMS.has(key) && query.getAll(key).length === 1,
        )
    )
        return false;

    try {
        const name = decodeURIComponent(object);
        return (
            !name.includes('\\') && !name.split('/').some((part) => part === '.' || part === '..')
        );
    } catch {
        return false;
    }
};

const readHistoricalFile = async (
    { specId, contentVersion }: HistoricalVersion,
    member: string,
    signal?: AbortSignal,
): Promise<FileResult> => {
    if (!/^(?:spec|ops)_[a-z0-9]+$/.test(specId) || !/^o?cv_[a-z0-9]+$/.test(contentVersion)) {
        return { status: 404, message: 'No stored file for this version' };
    }
    return readStoredFile(
        `datasets/${encodeURIComponent(specId)}/versions/${encodeURIComponent(contentVersion)}/${member}`,
        signal,
    );
};

const readStoredFile = async (member: string, signal?: AbortSignal): Promise<FileResult> => {
    const path = `/internal/presentation/${member}`;
    const base = searchApiBase();
    const response = await apisCall(apisFirstPartyFetch, `${base}${path}`, {
        cache: 'no-store',
        signal: signal
            ? AbortSignal.any([signal, AbortSignal.timeout(VERSION_READ_TIMEOUT_MS)])
            : AbortSignal.timeout(VERSION_READ_TIMEOUT_MS),
    }).catch(() => null);
    if (response && [403, 404, 409, 410].includes(response.status)) {
        const body: unknown = await response.json().catch(() => null);
        const replacement = response.status === 410 && versionReplacement(body);
        if (replacement) return { status: 410, message: THIS_VERSION_REPLACED, ...replacement };

        // Any other 403 refuses the site's own proof, which says nothing of the file.
        if (response.status === 403 && asRecord(body)?.code !== 'licence_not_redistributable') {
            return { status: 502, message: 'The file could not be read' };
        }

        return isWithdrawnRefusal(body)
            ? { status: 410, message: THIS_VERSION_WITHDRAWN }
            : { status: 404, message: 'No stored file for this version' };
    }
    if (response && !response.ok) await response.body?.cancel();
    const body: unknown = response?.ok ? await response.json().catch(() => null) : null;
    const url = body && typeof body === 'object' && 'url' in body ? body.url : null;
    if (
        typeof url !== 'string' ||
        [...url].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) ||
        !URL.canParse(url)
    )
        return { status: 502, message: 'The file could not be read' };
    const parsed = new URL(url);
    if (
        parsed.username ||
        parsed.password ||
        parsed.hash ||
        (parsed.origin !== STORAGE_ORIGIN && !localMediaUrl(parsed, base))
    ) {
        return { status: 502, message: 'The file could not be read' };
    }
    return { url };
};

/** Reads only the exact recorded artifact, without following a first-party redirect. */
export const readExactHistoricalFile = async (
    { digest, ...version }: HistoricalVersion & { digest: string },
    signal?: AbortSignal,
): Promise<FileResult> => {
    if (!/^(?:sha256:)?[a-f0-9]{64}$/.test(digest)) {
        return { status: 404, message: 'No stored file for this version' };
    }
    return readHistoricalFile(version, `files/${encodeURIComponent(digest)}`, signal);
};

export const readHistoricalVersionDownload = (
    version: HistoricalVersion,
    signal?: AbortSignal,
): Promise<FileResult> => readHistoricalFile(version, 'download', signal);

export const readStoredRendering = async (
    version: HistoricalVersion,
    { format, bundle, frame }: { format: DatasetFormat; bundle: boolean; frame: boolean },
    signal?: AbortSignal,
): Promise<FileResult> => {
    const query = new URLSearchParams({ format, bundle: String(bundle) });

    if (frame) query.set('layout', 'frame');

    return readHistoricalFile(version, `download?${query}`, signal);
};

export const readStoredExport = (id: string, signal?: AbortSignal): Promise<FileResult> =>
    readStoredFile(`exports/${encodeURIComponent(id)}`, signal);

export const resolveRetiredArtifact = async (
    url: string,
    request: Pick<Request, 'headers' | 'signal'>,
): Promise<FileResult> => {
    const parsed = URL.canParse(url, 'https://local.invalid')
        ? new URL(url, 'https://local.invalid')
        : null;
    if (!parsed) return { status: 404, message: 'No stored file for this version' };
    const match = LEGACY_ARTIFACT.exec(parsed.pathname);
    if (!match || parsed.search || parsed.hash) {
        return /^\/api\/(?:v1\/)?datasets\/[^/]+\/[^/]+\/files\//.test(parsed.pathname)
            ? { status: 404, message: 'No stored file for this version' }
            : { url };
    }
    return readExactHistoricalFile(
        { specId: match[1]!, contentVersion: match[2]!, digest: decodeURIComponent(match[3]!) },
        request.signal,
    );
};
