import 'server-only';

import type { NextRequest } from 'next/server';

import { limitHeaders, type LimitScope } from '@/lib/proxy/access';
import { apisCall } from '@/lib/apis/call';
import { apisFirstPartyFetch } from '@/lib/apisAuth';
import { STORAGE_ORIGIN } from '@/lib/proxy/datasetReads';
import { legacyDatasetsRetired } from '@/lib/proxy/retiredRoutes';
import { countAnonymous } from '@/lib/proxy/forward';
import { datasetsFetch } from '@/lib/search/datasetsFetch';
import { artifactHref } from '@/lib/search/searchClient';
import { storedDownload, type VersionLinkDocument } from '@/lib/search/versionLink';
import { searchV2Enabled } from '@/lib/search/searchV2Setting';
import {
    isWithdrawnRefusal,
    isWithdrawnReply,
    THIS_VERSION_REPLACED,
    THIS_VERSION_WITHDRAWN,
    versionReplacement,
    type VersionReplacement,
} from '@/lib/search/withdrawn';
import { searchApiBase } from '@/lib/searchApi';

/**
 * The server half of the site's download redirects (server only):
 * `/api/version-download/<spec>/<cv>` and `/s/<id>/download`. Each reads a
 * Datasets API manifest at click time and redirects to the stable link of
 * the file it lists, which the API answers with a freshly signed URL.
 */

// A manifest read, bounded as lib/search/snapshot bounds its door reads.
const VERSION_READ_TIMEOUT_MS = 20_000;

/**
 * Counts the call on the proxy's `api` surface as any anonymous site call
 * is counted, per visitor or per address (countAnonymous in
 * src/lib/proxy/forward), off the daily allowances. `refusal` is the 429
 * problem document when the call is over its allowance, and `scope` whose
 * count refused it, the visitor's or the address's. `headers` are the
 * X-RateLimit-* set and the limit tier, with `Retry-After` added on a
 * refusal.
 */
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
    const path = `/internal/presentation/datasets/${encodeURIComponent(specId)}/versions/${encodeURIComponent(contentVersion)}/${member}`;
    const base = searchApiBase();
    const response = await apisCall(apisFirstPartyFetch, `${base}${path}`, {
        cache: 'no-store',
        signal: signal
            ? AbortSignal.any([signal, AbortSignal.timeout(VERSION_READ_TIMEOUT_MS)])
            : AbortSignal.timeout(VERSION_READ_TIMEOUT_MS),
    }).catch(() => null);
    if (response?.status === 404 || response?.status === 409 || response?.status === 410) {
        const body: unknown = await response.json().catch(() => null);
        const replacement = response.status === 410 && versionReplacement(body);
        if (replacement) return { status: 410, message: THIS_VERSION_REPLACED, ...replacement };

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

/** Read only the exact recorded artifact, without following a first-party redirect. */
export const readExactHistoricalFile = async (
    { digest, ...version }: HistoricalVersion & { digest: string },
    signal?: AbortSignal,
): Promise<FileResult> => {
    if (!/^(?:sha256:)?[a-f0-9]{64}$/.test(digest)) {
        return { status: 404, message: 'No stored file for this version' };
    }
    return readHistoricalFile(version, `files/${encodeURIComponent(digest)}`, signal);
};

/** Resolve the archive's downloadable file for an exact standalone version link. */
export const readHistoricalVersionDownload = (
    version: HistoricalVersion,
    signal?: AbortSignal,
): Promise<FileResult> => readHistoricalFile(version, 'download', signal);

/** Resolve a retired public artifact link through the private exact-file reader. */
export const resolveRetiredArtifact = async (
    url: string,
    request: Pick<Request, 'headers' | 'signal'>,
): Promise<FileResult> => {
    if (!legacyDatasetsRetired() && !searchV2Enabled()) return { url };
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

/**
 * A stored version's file, read from the version door
 * (`GET /api/datasets/{spec}/{cv}`) and chosen by `pick`, which defaults to
 * `storedDownload`. 410 when the version's data was withdrawn. 404 when the
 * API serves no such version (404, or 410 for an expired one) or `pick` finds
 * no file. 502 when the read
 * fails otherwise, times out after VERSION_READ_TIMEOUT_MS, or answers with
 * a body that is not JSON.
 */
export const readVersionFile = async ({
    specId,
    contentVersion,
    pick = storedDownload,
}: {
    specId: string;
    contentVersion: string;
    pick?: (manifest: VersionLinkDocument) => { url: string } | null;
}): Promise<FileResult> => {
    const res = await datasetsFetch(`${searchApiBase()}/api/datasets/${specId}/${contentVersion}`, {
        cache: 'no-store',
        signal: AbortSignal.timeout(VERSION_READ_TIMEOUT_MS),
    }).catch(() => null);

    if (res?.status === 404 || res?.status === 410) {
        return (await isWithdrawnReply(res))
            ? { status: 410, message: THIS_VERSION_WITHDRAWN }
            : { status: 404, message: 'No such version' };
    }

    const manifest = res?.ok
        ? ((await res.json().catch(() => null)) as VersionLinkDocument | null)
        : null;

    if (!manifest) {
        console.error('stored-file: the manifest read failed', {
            spec: specId,
            cv: contentVersion,
            status: res?.status ?? 'unreachable',
        });

        return { status: 502, message: 'The version could not be read' };
    }

    const file = pick(manifest);

    return file
        ? { url: artifactHref(file.url) }
        : { status: 404, message: 'No stored file for this version' };
};
