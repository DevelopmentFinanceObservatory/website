/**
 * The search page's links on the `/v2` version path, read while
 * V2_SEARCH_ENABLED (with V2_VERSIONS_ENABLED) is on:
 *
 * - `/data?share=<id>` opens a search share (`GET /api/share/<id>`). A
 *   snapshot part opens the version it stored (route 10), a live part the
 *   latest version of its dataset (route 8).
 * - `/data?spec=<id>&v=<cv>` opens one version (route 10), and
 *   `/data?spec=<id>[&spec=<id>...]` the latest version of each dataset
 *   (route 8). This is also the permalink of an edited answer.
 *
 * An edited search's permalink from the v1 page (`/data?s=<state>`) is
 * restored through the first-party Search restore route.
 *
 * A share or link stored on the v1 path names identity version 1 ids. The
 * API's id map answers them: route 6 and route 8 answer 308 to the dataset's
 * identity version 2 id, route 10 answers 308 to a pinned version's kept
 * `cv_`, and any other old version 404 with `next` naming the new dataset,
 * which opens at its latest version. `fetch` follows each 308, and the facts
 * name the dataset and version they belong to.
 *
 * No DOM or Node dependency, so `node --test` imports it directly.
 */

import { apisCall, globalFetch } from '../../apis/call.ts';
import { asRecord } from '../../asRecord.ts';
import { SHARE_ID } from '../../chat/apisShares.ts';
import type { DescriptionUnit } from '../../studio/description.ts';
import { figureText, shownUnit } from '../../studio/statFace.ts';
import { SEARCH_BASE } from '../searchClient.ts';
import { LINK_FORMAT_PARAM } from '../searchPage.ts';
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

/** A dataset id the version routes take: an identity version 2 `spec_`, or
 *  an old `spec_` or `ops_` id the id map answers. */
export const DATASET_ID = /^(spec|ops)_[a-z0-9]+$/;

/** A version id: a `cv_`, or an old `ocv_` the id map answers. */
export const VERSION_ID = /^o?cv_[a-z0-9]+$/;

/** The most datasets one link opens: the most parts an answer has. */
export const MAX_LINK_DATASETS = 6;

/** One dataset a link opens, at `version` or, with none, at its latest. */
export type VersionTarget = {
    partIndex: number;
    dataset: string;
    version: string | null;
    question: string | null;
    liveFallback?: boolean;
    savedFileHref?: string;
    /** A standalone spec/cv link can offer a saved file if its v2 version is unknown. */
    standalone?: true;
};

/** What a search page URL asks the v2 page to open, or null for none. */
export type OpenLink =
    { kind: 'share'; id: string } | { kind: 'datasets'; targets: VersionTarget[] };

type Params = { get(name: string): string | null; getAll(name: string): string[] };

/** The link `params` carry, first match of share and `spec`, or null. */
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

/** The permalink of the datasets an answer shows, each at its latest
 *  version, or of one version when `version` is given, marked as a v2
 *  link (LINK_FORMAT_PARAM), so it opens on the v2 page whatever
 *  V2_SEARCH_ENABLED says (searchPageFor). */
export const datasetLinkHref = (datasets: readonly string[], version?: string): string => {
    const query = new URLSearchParams(datasets.map((dataset) => ['spec', dataset]));

    if (version && datasets.length === 1) {
        query.set('v', version);
    }

    query.set(LINK_FORMAT_PARAM, '2');

    return `/data?${query}`;
};

/** The members of a search share (`GET /api/share/<id>`) this module reads. */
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

/** A historical capture names a saved file by its version and digest. */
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

/** The datasets a share opens: a snapshot part at its recorded version,
 * or a live part at its latest. */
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

/** A version's facts, the members the page reads (routes 8 and 10). */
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
    /** The short name, and the complete text that no other dataset has. */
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
    cite_text?: string;
    next?: NextRequest[];
};

/** A dataset a link opened: the facts of the version read, and, when that is
 *  not the link's own, which it is: the `latest` where the link's is not kept,
 *  or the `successor` that replaced it. */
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
    /** Whether the reader is signed out, for the limit a refusal names. */
    guest?: boolean;
} & Pick<RequestVersionOptions, 'sleep' | 'now' | 'deadlineMs'>;

const DATASET_HREF = /^\/v2\/datasets\/([^/?#]+)(?:[/?#]|$)/;

/** The dataset a 404's `next` names, the identity version 2 dataset of an
 *  old version the id map holds no kept version for. */
export const nextDataset = (problem: Pick<Problem, 'next'> | null): string | null => {
    for (const request of problem?.next ?? []) {
        const match = DATASET_HREF.exec(request.href);

        if (match?.[1]) {
            return decodeURIComponent(match[1]);
        }
    }

    return null;
};

/** Route 10's address of `version` of `dataset`. */
export const versionHref = (dataset: string, version: string): string =>
    `/v2/datasets/${encodeURIComponent(dataset)}/versions/${encodeURIComponent(version)}`;

const readProblem = async (response: Response): Promise<Problem | null> => {
    const body = (await response.json().catch(() => null)) as Problem | null;

    return body && typeof body.code === 'string' ? namedWithdrawal(body) : null;
};

class UnmappedStandaloneVersion extends DatasetsRequestError {}

/**
 * Opens `target`: the facts of its version (route 10), or of its dataset's
 * latest version (route 8, following a build's job). An old version the id
 * map keeps no copy of opens at the latest version of the dataset its 404
 * names. A refusal rejects with a DatasetsRequestError carrying the problem.
 */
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

/** A dataset of a link that did not open: `failure` says why, null for
 *  withdrawn data. */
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

/** Opens each of a link's targets (openVersion), in order. One that does not
 *  open keeps its place with no facts, so the others still show. One whose
 *  version was replaced opens at the successor its `410 version_replaced`
 *  names, and reads as withdrawn when it names none, as it does once the
 *  successor was itself replaced, or when the successor answers 410. */
export const openVersions = (
    targets: readonly VersionTarget[],
    options: OpenVersionOptions = {},
): Promise<(OpenedVersion | UnopenedVersion)[]> =>
    Promise.all(targets.map((target) => openTarget(target, options)));

/** The files a version offers for download, in the sheet's order, each
 *  under its key in the facts' `files`. */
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

/**
 * The download links of a version: each file the facts list, at the route
 * 11 address they give, which answers 302 to a signed storage URL. A file
 * is ready by fileReady, the rule fileFor reads by. A file still being
 * written keeps its link, marked pending, so the sheet lists it. A link that
 * is no path or http(s) URL (openableFile) is left out.
 * Every CSV and Excel file holds every enrichment column, so a link names a
 * format and nothing else.
 */
export const versionDownloads = (facts: Pick<OpenedFacts, 'files'>): VersionDownloadLink[] =>
    DOWNLOAD_FORMATS.flatMap(({ format, label }) => {
        const file = facts.files?.[format];

        const href = file?.href ? openableFile(file.href) : null;

        return file && href ? [{ format, label, href, pending: !fileReady(file) }] : [];
    });

/** The address of the CSV at `href` with the `kept` ones of its `optional`
 *  columns: `href` itself, the whole file, where all are kept. The API adds the
 *  columns every CSV has, so `value` alone asks for no optional one. */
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

/** What heads an opened version, and its full description where that says more. A version
 *  without a title is headed by its sentence. */
export const versionHeading = ({
    title,
    sentence,
}: Pick<OpenedFacts, 'title' | 'sentence'>): { title?: string; description?: string } =>
    title && sentence && title !== sentence.replace(/\.$/, '')
        ? { title, description: sentence }
        : { title: title || sentence };

/** The sentences of a version's warnings, those about amounts counted twice first. */
export const versionCautions = (facts: Pick<OpenedFacts, 'warnings'>): string[] => {
    const warnings = warningsOf(facts.warnings);

    return warningSentences([
        ...warnings.filter(({ code }) => isOverlap(code)),
        ...warnings.filter(({ code }) => !isOverlap(code)),
    ]);
};

/** A row per series of the facts: its label, unit in words, span and latest
 *  value. */
export const seriesRows = (facts: Pick<OpenedFacts, 'series'>): SeriesRow[] =>
    (facts.series ?? []).map((series) => ({
        label: series.label ?? '—',
        unit: shownUnit(series.unit),
        points:
            series.first && series.latest ? `${series.first.period}–${series.latest.period}` : '—',
        latest: pointText(series.latest, series.unit),
    }));

/** The file a download format names among a version's files. */
const fileChoice = (format: VersionDownloadLink['format']) => ({
    format,
    bundle: format === 'bundle',
});

/**
 * The file of `format` in the latest version of `dataset`. The browser
 * downloads its `open`, the route 11 link the facts list (fileFor), which
 * answers 302 to the signed storage URL. A refusal rejects
 * with a VersionPathError: route 8's, `file_pending` for a file not written
 * yet, or `format_unavailable` for one the version does not list.
 */
export const latestFile = (
    dataset: string,
    format: VersionDownloadLink['format'],
    options: RequestVersionOptions = {},
): Promise<VersionDownload> =>
    requestVersionFile(dataset, fileChoice(format), { base: SEARCH_BASE, ...options });

/** What a failed read or download of a version says (refusalSentence). */
export const versionFailureText = (error: unknown, guest: boolean): string =>
    error instanceof Error && error.message
        ? refusalSentence(error, guest)
        : 'The data could not be read.';

/** One definite part of a v2 answer a share names, with the `cv_` its
 *  chart was drawn from, null when none was drawn. */
export type VersionSharePart = {
    partIndex: number;
    dataset: string;
    question: string | null;
    version: string | null;
};

/** The parts a v2 answer's share names: each definite part on screen, by
 *  the version its preview was drawn from, which a snapshot keeps, and the
 *  dataset that version's facts name, which for a mapped id is the id it
 *  maps to. A part whose preview is not ready names its own dataset and no
 *  version. A part whose data was withdrawn is left out. */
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

/** The body of a v2 answer's share (`POST /api/share`, read by
 *  src/lib/search/versionShare). */
export const versionShareBody = (
    mode: 'live' | 'snapshot',
    query: string,
    parts: readonly VersionSharePart[],
) => ({ kind: 'search', identity_version: 2, mode, query, parts });

/** Posts a v2 answer's share: its id, or dfo-apis' refusal code from the
 *  route's `upstream_code`, as `code:cause` when the refusal names a cause
 *  (`frame_unavailable:expired`), and whether a retry can succeed, which
 *  shareFailure words. */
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
