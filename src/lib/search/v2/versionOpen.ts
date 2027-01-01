/**
 * The search page's links on the `/v2` version path: `/data?share=<id>` opens a search share,
 * `/data?spec=<id>&v=<cv>` one version, and `/data?spec=<id>[&spec=<id>...]` the latest version of
 * each dataset.
 * Old links and shares name identity version 1 ids. The API answers 308 to the new dataset or to a
 * pinned version's kept `cv_`, which `fetch` follows. Any other old version answers 404 with `next`
 * naming the new dataset, which opens at its latest version.
 * No DOM or Node dependency, so `node --test` imports this module directly.
 */

import { apisCall, globalFetch } from '../../apis/call.ts';
import { asRecord } from '../../asRecord.ts';
import { SHARE_ID } from '../../chat/apisShares.ts';
import type { DescriptionUnit } from '../../studio/description.ts';
import { figureText, shownUnit } from '../../studio/statFace.ts';
import { SEARCH_BASE } from '../searchClient.ts';
import { shareRefused, type ShareRefused } from '../shareMessage.ts';
import { SPEC_SHAPE, VERSION_SHAPE, versionDownloadHref } from '../versionLink.ts';
import {
    namedWithdrawal,
    VERSION_REPLACED,
    VERSION_WITHDRAWN,
    versionSuccessors,
} from '../withdrawn.ts';
import {
    fileReady,
    openableFile,
    refusalSentence,
    requestVersionFacts,
    requestVersionFile,
    type RequestVersionOptions,
    type VersionDownload,
    type VersionPathError,
} from '../versionRequest.ts';
import { isWithdrawn } from '../withdrawn.ts';

import { spentAllowanceText } from '../problemText.ts';
import { DatasetsRequestError } from './datasets.ts';
import type { PreviewRows, ShownPart } from './run.ts';
import type { Coverage, DatasetRef, FileDigest, NextRequest, Problem, Warning } from './types.ts';
import { isOverlap, warningSentences, warningsOf } from './warnings.ts';

/** An identity version 2 `spec_`, or an old `spec_` or `ops_` id. */
export const DATASET_ID = /^(spec|ops)_[a-z0-9]+$/;

/** A `cv_`, or an old `ocv_`. */
export const VERSION_ID = /^o?cv_[a-z0-9]+$/;

export const MAX_LINK_DATASETS = 6;

export type VersionTarget = {
    partIndex: number;
    dataset: string;
    version: string | null;
    question: string | null;
    liveFallback?: boolean;
    savedFileHref?: string;
    /** A standalone spec and version link can offer a saved file if its v2 version is unknown. */
    standalone?: true;
};

export type OpenLink =
    { kind: 'share'; id: string } | { kind: 'datasets'; targets: VersionTarget[] };

type Params = { get(name: string): string | null; getAll(name: string): string[] };

export const openLinkOf = (params: Params): OpenLink | null => {
    const share = params.get('share');

    if (share) {
        return { kind: 'share', id: share };
    }

    const datasets = params.getAll('spec');

    if (datasets.length > 0) {
        if (
            datasets.length > MAX_LINK_DATASETS ||
            !datasets.every((dataset) => DATASET_ID.test(dataset))
        ) {
            return null;
        }

        const version = params.get('v');

        if (version !== null && (datasets.length > 1 || !VERSION_ID.test(version))) {
            return null;
        }

        return {
            kind: 'datasets',
            targets: datasets.map((dataset, partIndex) => ({
                partIndex,
                dataset,
                version,
                question: null,
                ...(version &&
                    SPEC_SHAPE.test(dataset) &&
                    VERSION_SHAPE.test(version) && {
                        standalone: true as const,
                    }),
            })),
        };
    }

    return null;
};

// The format of a dataset link, `2` for one with identity version 2 ids. A link without it was
// written on the v1 path, by the v1 page or in a downloaded bundle.
const LINK_FORMAT_PARAM = 'iv';

/** Each dataset at its latest version, or one version when `version` is given. */
export const datasetLinkHref = (datasets: readonly string[], version?: string): string => {
    const query = new URLSearchParams(datasets.map((dataset) => ['spec', dataset]));

    if (version && datasets.length === 1) {
        query.set('v', version);
    }

    query.set(LINK_FORMAT_PARAM, '2');

    return `/data?${query}`;
};

export type OpenedShare = {
    withdrawnParts?: number[];
    identityVersion?: 2;
    id: string;
    mode: 'live' | 'snapshot';
    query: string;
    refs: {
        partIndex: number;
        variableText: string | null;
        specId: string;
        contentVersion: string | null;
        artifactDigest?: string | null;
        version?: string;
    }[];
};

const partIndex = (value: unknown): value is number =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

export const openedShareOf = (value: unknown, id: string): OpenedShare | null => {
    const share = asRecord(value);
    if (
        !SHARE_ID.test(id) ||
        share?.id !== id ||
        (share.mode !== 'live' && share.mode !== 'snapshot') ||
        typeof share.query !== 'string' ||
        (share.identityVersion !== undefined && share.identityVersion !== 2) ||
        (share.withdrawnParts !== undefined &&
            (!Array.isArray(share.withdrawnParts) || !share.withdrawnParts.every(partIndex))) ||
        !Array.isArray(share.refs) ||
        !share.refs.every((value: unknown) => {
            const ref = asRecord(value);

            return (
                ref &&
                partIndex(ref.partIndex) &&
                typeof ref.specId === 'string' &&
                (ref.variableText === null || typeof ref.variableText === 'string') &&
                (ref.contentVersion === null || typeof ref.contentVersion === 'string') &&
                (ref.version === undefined || typeof ref.version === 'string') &&
                (ref.artifactDigest == null || typeof ref.artifactDigest === 'string')
            );
        })
    ) {
        return null;
    }

    return share as OpenedShare;
};

const CAPTURED_DIGEST = /^(?:sha256:)?[a-f0-9]{64}$/;

const capturedFileHref = (share: OpenedShare, ref: OpenedShare['refs'][number]): string | null =>
    share.mode === 'snapshot' &&
    share.identityVersion === undefined &&
    SHARE_ID.test(share.id) &&
    partIndex(ref.partIndex) &&
    share.refs.filter((candidate) => candidate.partIndex === ref.partIndex).length === 1 &&
    SPEC_SHAPE.test(ref.specId) &&
    ref.contentVersion !== null &&
    VERSION_SHAPE.test(ref.contentVersion) &&
    (ref.version === undefined || ref.version === ref.contentVersion) &&
    typeof ref.artifactDigest === 'string' &&
    CAPTURED_DIGEST.test(ref.artifactDigest)
        ? `/s/${share.id}/download?part=${ref.partIndex}`
        : null;

export const shareTargets = (share: OpenedShare): VersionTarget[] =>
    share.refs.flatMap((ref) => {
        if (share.withdrawnParts?.includes(ref.partIndex)) return [];

        const stored = ref.version ?? ref.contentVersion;
        const savedFileHref = capturedFileHref(share, ref);

        return [
            {
                partIndex: ref.partIndex,
                dataset: ref.specId,
                version: share.mode === 'snapshot' ? (stored ?? null) : null,
                question: ref.variableText,
                ...(share.mode === 'snapshot' && stored == null ? { liveFallback: true } : {}),
                ...(savedFileHref && { savedFileHref }),
            },
        ];
    });

export type SeriesPoint = { period: string; value: number };

export type Series = {
    label?: string;
    unit?: string;
    first?: SeriesPoint;
    latest?: SeriesPoint;
    lowest?: SeriesPoint;
    highest?: SeriesPoint;
    change?: number | null;
};

export type FactsFile = Pick<FileDigest, 'href' | 'state' | 'bytes'>;

export type OpenedFacts = {
    id: string;
    dataset: DatasetRef;
    title?: string;
    sentence?: string;
    built_at?: string;
    series?: Series[];
    series_total?: number;
    coverage?: Coverage;
    dimensions?: { name: string; count?: number }[];
    preview?: Record<string, unknown>[];
    amounts_unit?: DescriptionUnit | null;
    warnings?: Warning[];
    files?: Record<string, FactsFile>;
    citation?: { source?: string; url?: string; licence?: string }[];
    next?: NextRequest[];
};

/** `instead` is `latest` where the link's own version is not kept, and `successor` where another
 *  replaced it. */
export type OpenedVersion = {
    target: VersionTarget;
    dataset: string;
    facts: OpenedFacts;
    instead: 'latest' | 'successor' | null;
};

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export type OpenVersionOptions = {
    base?: string;
    signal?: AbortSignal;
    fetchImpl?: Fetch;
    guest?: boolean;
} & Pick<RequestVersionOptions, 'sleep' | 'now' | 'deadlineMs'>;

const DATASET_HREF = /^\/v2\/datasets\/([^/?#]+)(?:[/?#]|$)/;

/** The identity version 2 dataset of an old version the id map has no kept version for. */
export const nextDataset = (problem: Pick<Problem, 'next'> | null): string | null => {
    for (const request of problem?.next ?? []) {
        const match = DATASET_HREF.exec(request.href);

        if (match?.[1]) {
            return decodeURIComponent(match[1]);
        }
    }

    return null;
};

export const versionHref = (dataset: string, version: string): string =>
    `/v2/datasets/${encodeURIComponent(dataset)}/versions/${encodeURIComponent(version)}`;

const readProblem = async (response: Response): Promise<Problem | null> => {
    const body = (await response.json().catch(() => null)) as Problem | null;

    return body && typeof body.code === 'string' ? namedWithdrawal(body) : null;
};

class UnmappedStandaloneVersion extends DatasetsRequestError {}

/** Opens one version or a dataset's latest. An old version the id map keeps no copy of opens at the
 *  latest version of the dataset its 404 names. A refusal rejects with a `DatasetsRequestError`. */
export const openVersion = async (
    target: VersionTarget,
    { base = SEARCH_BASE, signal, fetchImpl = globalFetch, ...wait }: OpenVersionOptions = {},
): Promise<OpenedVersion> => {
    const latest = async (
        dataset: string,
        instead: OpenedVersion['instead'],
    ): Promise<OpenedVersion> => {
        const facts = (await requestVersionFacts(dataset, {
            base,
            signal,
            fetchImpl,
            ...wait,
        }).catch((error: unknown) => {
            const refused = error as Partial<VersionPathError>;

            if (typeof refused.status !== 'number') {
                throw error;
            }

            throw new DatasetsRequestError(
                (error as Error).message,
                refused.status,
                refused.problem ?? null,
            );
        })) as OpenedFacts;

        return { target, dataset: facts.dataset.id, facts, instead };
    };

    if (!target.version) {
        return latest(target.dataset, null);
    }

    const response = await apisCall(
        fetchImpl,
        `${base}${versionHref(target.dataset, target.version)}`,
        {
            signal,
        },
    );

    if (response.ok) {
        const facts = (await response.json()) as OpenedFacts;

        return { target, dataset: facts.dataset.id, facts, instead: null };
    }

    const problem = await readProblem(response);
    if (
        target.standalone &&
        response.status === 404 &&
        problem?.code === 'version_unknown' &&
        !response.redirected
    ) {
        throw new UnmappedStandaloneVersion(
            problem.detail ?? problem.title ?? 'The version read answered 404.',
            response.status,
            problem,
        );
    }
    const moved = response.status === 404 && !target.savedFileHref ? nextDataset(problem) : null;

    if (moved) {
        return latest(moved, 'latest');
    }

    throw new DatasetsRequestError(
        problem?.detail ?? problem?.title ?? `The version read answered ${response.status}.`,
        response.status,
        problem,
    );
};

export type UnopenedVersion = {
    target: VersionTarget;
    facts: null;
    failure: string | null;
    savedFileHref?: string;
};

const UNREAD = 'The data could not be read.';

const openTarget = async (
    target: VersionTarget,
    options: OpenVersionOptions,
): Promise<OpenedVersion | UnopenedVersion> => {
    try {
        return await openVersion(target, options);
    } catch (error) {
        options.signal?.throwIfAborted();

        const problem = error instanceof DatasetsRequestError ? error.problem : null;
        const code = problem?.code;

        if (problem?.code === VERSION_REPLACED) {
            if (target.savedFileHref) return { target, facts: null, failure: null };

            const [successor] = versionSuccessors(problem.next);

            // With no version named, a build says this of data that lost a period.
            if (!successor) return { target, facts: null, failure: target.version ? null : UNREAD };

            try {
                const opened = await openVersion(
                    {
                        ...target,
                        dataset: successor.dataset,
                        version: successor.version,
                        standalone: undefined,
                    },
                    options,
                );

                return { ...opened, target, instead: 'successor' };
            } catch (failed) {
                options.signal?.throwIfAborted();

                const gone = failed instanceof DatasetsRequestError && failed.status === 410;

                return { target, facts: null, failure: gone ? null : UNREAD };
            }
        }

        const savedFileHref =
            error instanceof UnmappedStandaloneVersion
                ? versionDownloadHref({ specId: target.dataset, contentVersion: target.version })
                : code === 'version_unknown' &&
                    error instanceof DatasetsRequestError &&
                    error.status === 404
                  ? target.savedFileHref
                  : undefined;
        return {
            target,
            facts: null,
            ...(savedFileHref && { savedFileHref }),
            failure:
                code === VERSION_WITHDRAWN
                    ? null
                    : ((problem && spentAllowanceText(problem, options.guest ?? false)) ??
                      ((error instanceof Error && error.message) || UNREAD)),
        };
    }
};

/** A target that does not open keeps its place with no facts, so the others still show. A replaced
 *  version opens at the successor its 410 names, and reads as withdrawn when it names none or when
 *  the successor answers 410 too. */
export const openVersions = (
    targets: readonly VersionTarget[],
    options: OpenVersionOptions = {},
): Promise<(OpenedVersion | UnopenedVersion)[]> =>
    Promise.all(targets.map((target) => openTarget(target, options)));

export const DOWNLOAD_FORMATS = [
    { format: 'csv', label: 'CSV' },
    { format: 'xlsx', label: 'Excel' },
    { format: 'parquet', label: 'Parquet' },
    { format: 'bundle', label: 'Bundle (CSV with citation and sources)' },
] as const;

export type VersionDownloadLink = {
    format: (typeof DOWNLOAD_FORMATS)[number]['format'];
    label: string;
    href: string;
    pending: boolean;
};

/** A file still being written keeps its link, marked pending, so the sheet lists it. A link that is
 *  no path or http(s) URL is left out. Every CSV and Excel file has every enrichment column, so a
 *  link names only a format. */
export const versionDownloads = (facts: Pick<OpenedFacts, 'files'>): VersionDownloadLink[] =>
    DOWNLOAD_FORMATS.flatMap(({ format, label }) => {
        const file = facts.files?.[format];

        const href = file?.href ? openableFile(file.href) : null;

        return file && href ? [{ format, label, href, pending: !fileReady(file) }] : [];
    });

/** `href` itself where all columns are kept. The API adds the columns every CSV has, so `value`
 *  alone asks for no optional one. */
export const csvColumnsHref = (
    href: string,
    optional: readonly string[],
    kept: readonly string[],
): string =>
    kept.length === optional.length
        ? href
        : `${href}${href.includes('?') ? '&' : '?'}${new URLSearchParams({ columns: kept.join(',') || 'value' })}`;

export type SeriesRow = { label: string; unit: string | null; points: string; latest: string };

const pointText = (point: SeriesPoint | undefined, unit: Series['unit']): string =>
    point ? `${figureText(point.value, unit, 'grouped')} (${point.period})` : '—';

export const versionHeading = ({
    title,
    sentence,
}: Pick<OpenedFacts, 'title' | 'sentence'>): { title?: string; description?: string } =>
    title && sentence && title !== sentence.replace(/\.$/, '')
        ? { title, description: sentence }
        : { title: title || sentence };

export const versionCautions = (facts: Pick<OpenedFacts, 'warnings'>): string[] => {
    const warnings = warningsOf(facts.warnings);

    return warningSentences([
        ...warnings.filter(({ code }) => isOverlap(code)),
        ...warnings.filter(({ code }) => !isOverlap(code)),
    ]);
};

export const seriesRows = (facts: Pick<OpenedFacts, 'series'>): SeriesRow[] =>
    (facts.series ?? []).map((series) => ({
        label: series.label ?? '—',
        unit: shownUnit(series.unit),
        points:
            series.first && series.latest ? `${series.first.period}–${series.latest.period}` : '—',
        latest: pointText(series.latest, series.unit),
    }));

const fileChoice = (format: VersionDownloadLink['format']) => ({
    format,
    bundle: format === 'bundle',
});

/** The browser downloads the returned file's `open`, a route 11 link that answers 302 to the signed
 *  storage URL. A refusal rejects with a `VersionPathError`: route 8's, `file_pending` for a file
 *  not written yet, or `format_unavailable` for one the version does not list. */
export const latestFile = (
    dataset: string,
    format: VersionDownloadLink['format'],
    options: RequestVersionOptions = {},
): Promise<VersionDownload> =>
    requestVersionFile(dataset, fileChoice(format), { base: SEARCH_BASE, ...options });

export const versionFailureText = (error: unknown, guest: boolean): string =>
    error instanceof Error && error.message
        ? refusalSentence(error, guest)
        : 'The data could not be read.';

export type VersionSharePart = {
    partIndex: number;
    dataset: string;
    question: string | null;
    version: string | null;
};

/** Each definite part on screen, by the version its preview was drawn from and the dataset that
 *  version's facts name. A part whose preview is not ready names its own dataset and no version.
 *  Withdrawn data is left out. */
export const sharedVersionParts = (
    parts: readonly ShownPart[],
    previews: Readonly<Record<string, PreviewRows>>,
): VersionSharePart[] =>
    parts.flatMap(({ index, part }) => {
        if (part.status !== 'definite' || isWithdrawn(part)) return [];

        const preview = previews[part.dataset.id];
        const ready = preview?.phase === 'ready' ? preview : null;

        return [
            {
                partIndex: index,
                dataset: ready?.dataset ?? part.dataset.id,
                question: part.question ?? null,
                version: ready?.version ?? null,
            },
        ];
    });

export const versionShareBody = (
    mode: 'live' | 'snapshot',
    query: string,
    parts: readonly VersionSharePart[],
) => ({ kind: 'search', identity_version: 2, mode, query, parts });

export const postVersionShare = async (
    body: ReturnType<typeof versionShareBody>,
    fetchImpl: Fetch = globalFetch,
): Promise<{ id: string } | ShareRefused> => {
    try {
        const res = await apisCall(fetchImpl, '/api/share', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        });
        const answer = (await res.json().catch(() => null)) as {
            id?: unknown;
            upstream_code?: unknown;
            cause?: unknown;
        } | null;

        if (res.ok && typeof answer?.id === 'string') {
            return { id: answer.id };
        }

        const code = typeof answer?.upstream_code === 'string' ? answer.upstream_code : null;
        const cause = typeof answer?.cause === 'string' ? answer.cause : null;

        return shareRefused(answer, code && cause ? `${code}:${cause}` : code);
    } catch {
        return shareRefused(null, null);
    }
};
