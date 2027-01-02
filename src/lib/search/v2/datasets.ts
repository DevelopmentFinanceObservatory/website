/**
 * The Datasets reads and writes a v2 search run makes, each on the path the
 * contract names, through the site's `/v2` gateway (src/app/v2):
 *
 * - route 5, `POST /v2/datasets` with an edit (`{base, set, clear}`), stores
 *   the edited dataset and answers it, 200 when already stored, 201 when new;
 * - route 7, `GET /v2/datasets/{id}/options?axis=`, a page of an axis's
 *   options, OPTIONS_PAGE_SIZE at a time, `page_token` naming the next page;
 *   `axis=currency` lists the currencies the dataset converts to, and
 *   `axis=base_year&currency=` one currency's base years;
 * - route 8, `POST /v2/datasets/{id}/versions` with `{}`, the version a
 *   preview reads, waiting a few seconds for a stored one and never
 *   following a build's job;
 * - route 11, `GET /v2/datasets/{id}/versions/{cv}/data?format=json`, a page
 *   of a version's rows;
 * - route 12, `GET /v2/jobs/{id}`, a preview's pending build.
 *
 * A non-2xx answer rejects with a DatasetsRequestError carrying the problem
 * the API sent, when it sent one, and so does a 2xx body of the wrong shape,
 * with no problem. An abort rejects with the signal's reason.
 *
 * No DOM or Node dependency, so `node --test` imports it directly.
 */

import { apisCall, globalFetch } from '../../apis/call.ts';
import { SEARCH_BASE } from '../searchClient.ts';

import { isProblem } from './problem.ts';
import type { StoredDataset } from './run.ts';
import type {
    ConversionPrices,
    Edit,
    FrameRow,
    OptionItem,
    OptionOther,
    OptionPage,
    Problem,
    RowPage,
    SpecId,
    VersionSummary,
} from './types.ts';
import { namedWithdrawal } from '../withdrawn.ts';
import type { YearSpan } from '../../yearSpans.ts';

export const DATASETS_PATH = '/v2/datasets';

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export type DatasetsRequestOptions = {
    signal?: AbortSignal;
    fetchImpl?: Fetch;
};

export class DatasetsRequestError extends Error {
    readonly status: number;
    readonly problem: Problem | null;

    constructor(message: string, status: number, problem: Problem | null) {
        super(message);
        this.name = 'DatasetsRequestError';
        this.status = status;
        this.problem = problem;
    }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const isStoredDataset = (value: unknown): value is StoredDataset =>
    isRecord(value) &&
    (value.id === undefined || typeof value.id === 'string') &&
    (value.sentence === undefined || typeof value.sentence === 'string');

const isYearSpan = (value: unknown): value is YearSpan =>
    isRecord(value) && Number.isInteger(value.from) && Number.isInteger(value.to);

const isYearSpans = (value: unknown): value is YearSpan[] =>
    Array.isArray(value) && value.length > 0 && value.every(isYearSpan);

const isConversionPrices = (value: unknown): value is ConversionPrices =>
    isRecord(value) &&
    isYearSpan(value.coverage) &&
    typeof value.active === 'boolean' &&
    (value.years_without_rate === undefined || isYearSpans(value.years_without_rate)) &&
    (value.base_years === undefined || isYearSpans(value.base_years)) &&
    (value.base_year === undefined || Number.isInteger(value.base_year));

const OPTION_KINDS = new Set<string>(['entity', 'facet', 'slot', 'currency', 'base_year']);

const isOptionEdits = (value: unknown): boolean =>
    Array.isArray(value) &&
    value.every(
        (item) =>
            isRecord(item) &&
            typeof item.label === 'string' &&
            typeof item.change === 'string' &&
            isRecord(item.edit),
    );

/** One route 7 item of a kind the contract lists, with the members a picker
 *  reads in their types. */
const isKnownOption = (item: Record<string, unknown>): item is OptionItem => {
    if (!isOptionEdits(item.edits)) return false;

    switch (item.kind) {
        case 'entity':
        case 'facet':
        case 'slot':
            return true;
        case 'currency':
            return (
                (item.roles === undefined || Array.isArray(item.roles)) &&
                (item.current === undefined || isConversionPrices(item.current)) &&
                (item.constant === undefined || isConversionPrices(item.constant))
            );
        case 'base_year':
            return item.active === undefined || typeof item.active === 'boolean';
        default:
            return false;
    }
};

/** Route 7's page as the picker reads it, or null for a body of the wrong
 *  shape. An item of a kind the contract does not list keeps its `kind`,
 *  `id` and `label` alone, which is all a picker shows of it. */
const optionPageOf = (value: unknown): OptionPage | null => {
    if (
        !isRecord(value) ||
        typeof value.partial !== 'boolean' ||
        !Array.isArray(value.items) ||
        !(value.clear === undefined || isRecord(value.clear)) ||
        !(value.next_page_token === undefined || typeof value.next_page_token === 'string')
    ) {
        return null;
    }

    const items: (OptionItem | OptionOther)[] = [];

    for (const item of value.items as unknown[]) {
        if (
            !isRecord(item) ||
            typeof item.kind !== 'string' ||
            typeof item.id !== 'string' ||
            typeof item.label !== 'string'
        ) {
            return null;
        }
        if (!OPTION_KINDS.has(item.kind)) {
            items.push({ kind: item.kind, id: item.id, label: item.label });
        } else if (isKnownOption(item)) {
            items.push(item);
        } else {
            return null;
        }
    }

    return { ...(value as OptionPage), items };
};

/** Whether `value` holds the members a frame row's figure needs. An API
 *  older than `stat_var_label` leaves it out, which reads as a null one does:
 *  the row shows its variable's id. */
export const isFrameRow = (value: unknown): value is FrameRow =>
    isRecord(value) &&
    typeof value.stat_var === 'string' &&
    (value.stat_var_label == null || typeof value.stat_var_label === 'string') &&
    typeof value.time_period === 'string' &&
    (value.value === null || typeof value.value === 'number');

const isRowPage = (value: unknown): value is RowPage =>
    isRecord(value) &&
    Array.isArray(value.items) &&
    value.items.every(isFrameRow) &&
    (value.next_page_token === undefined || typeof value.next_page_token === 'string');

/** The members of a version's facts (routes 8 and 10) a preview reads: the
 *  version, the dataset whose rows it holds, and its summary. */
export type PreviewVersion = { id: string; dataset: { id: SpecId } } & VersionSummary;

const isPreviewVersion = (value: unknown): value is PreviewVersion =>
    isRecord(value) &&
    (value.cite_text === undefined || typeof value.cite_text === 'string') &&
    (value.citation === undefined ||
        (Array.isArray(value.citation) && value.citation.every(isRecord))) &&
    (value.coverage === undefined || isRecord(value.coverage)) &&
    (value.dimensions === undefined ||
        (Array.isArray(value.dimensions) && value.dimensions.every(isRecord))) &&
    typeof value.id === 'string' &&
    value.id !== '' &&
    isRecord(value.dataset) &&
    typeof value.dataset.id === 'string' &&
    value.dataset.id !== '';

/** `response`'s body as `T`, or a DatasetsRequestError: with the problem
 *  for a non-2xx answer, and with none for a 2xx body `isShape` rejects. */
const readJson = async <T>(
    response: Response,
    what: string,
    isShape: (value: unknown) => value is T,
    signal: AbortSignal | undefined,
): Promise<T> => {
    const body: unknown = await response.json().catch(() => {
        signal?.throwIfAborted();
        return null;
    });

    if (!response.ok) {
        const problem = isProblem(body) ? namedWithdrawal(body) : null;

        throw new DatasetsRequestError(
            problem?.detail ?? problem?.title ?? `${what} answered ${response.status}.`,
            response.status,
            problem,
        );
    }

    if (!isShape(body)) {
        throw new DatasetsRequestError(
            `${what} answered ${response.status} with a body the page cannot read.`,
            response.status,
            null,
        );
    }

    return body;
};

/** Route 5: store `edit` and answer the edited dataset. */
export const postEdit = async (
    edit: Edit,
    { signal, fetchImpl = globalFetch }: DatasetsRequestOptions = {},
): Promise<StoredDataset> => {
    const response = await apisCall(fetchImpl, `${SEARCH_BASE}${DATASETS_PATH}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(edit),
        signal,
    });

    return readJson(response, 'The edit', isStoredDataset, signal);
};

/** The options route 7 answers per page: the contract's maximum, so one
 *  read holds every option of most axes and a filter sees them all. */
export const OPTIONS_PAGE_SIZE = 500;

/** Route 7's address for `axis`'s options of `dataset`, at `pageToken`;
 *  `currency` names the currency whose base years `axis=base_year` lists. */
export const optionsHref = (
    dataset: SpecId,
    axis: string,
    pageToken?: string,
    currency?: string,
): string => {
    const query = new URLSearchParams({ axis, page_size: String(OPTIONS_PAGE_SIZE) });

    if (currency) {
        query.set('currency', currency);
    }

    if (pageToken) {
        query.set('page_token', pageToken);
    }

    return `${DATASETS_PATH}/${encodeURIComponent(dataset)}/options?${query}`;
};

type OptionsReadOptions = DatasetsRequestOptions & { currency?: string };

/** Route 7: one page of `axis`'s options of `dataset`, of `currency`'s
 *  base years for `axis=base_year`. */
export const readOptions = async (
    dataset: SpecId,
    axis: string,
    pageToken: string | undefined,
    options: OptionsReadOptions = {},
): Promise<OptionPage> => (await readOptionsPage(dataset, axis, pageToken, options)).page;

/** Route 7's page and whether it is `complete`: false for a page whose body
 *  says `partial: true`, one cut short by a read that did not finish, which
 *  a later read may answer in full, so the page is not kept. */
export type OptionsRead = { page: OptionPage; complete: boolean };

/** Route 7's page, as readOptions reads it, and whether it is complete. */
export const readOptionsPage = async (
    dataset: SpecId,
    axis: string,
    pageToken: string | undefined,
    { signal, fetchImpl = globalFetch, currency }: OptionsReadOptions = {},
): Promise<OptionsRead> => {
    const response = await apisCall(
        fetchImpl,
        `${SEARCH_BASE}${optionsHref(dataset, axis, pageToken, currency)}`,
        { signal },
    );
    const body = await readJson(response, 'The options read', isRecord, signal);
    const page = optionPageOf(body);

    if (!page) {
        throw new DatasetsRequestError(
            `The options read answered ${response.status} with a body the page cannot read.`,
            response.status,
            null,
        );
    }

    return { page, complete: !page.partial };
};

/** The rows a preview reads: route 11's largest page. */
export const PREVIEW_ROWS = 500;

/** The most rows a preview is read for unasked. Reading it builds the dataset's
 *  version, so a larger one waits for the reader to ask. */
export const AUTO_PREVIEW_ROWS = 50_000;

/** The order of route 11's rows: the file's, or the newest period first and the
 *  largest value first within one, which sorts the whole version. */
type RowOrder = 'file' | 'newest';

/** Route 11's address for the first `pageSize` of `version`'s rows as
 *  JSON. */
export const rowsHref = (
    dataset: SpecId,
    version: string,
    { pageSize = PREVIEW_ROWS, order = 'newest' }: { pageSize?: number; order?: RowOrder } = {},
): string =>
    `${DATASETS_PATH}/${encodeURIComponent(dataset)}/versions/${encodeURIComponent(version)}/data?${new URLSearchParams({ format: 'json', page_size: String(pageSize), order })}`;

/** Route 11: the first `pageSize` of `version`'s rows in `order`. */
export const readRows = async (
    dataset: SpecId,
    version: string,
    {
        signal,
        fetchImpl = globalFetch,
        pageSize,
        order,
    }: DatasetsRequestOptions & { pageSize?: number; order?: RowOrder } = {},
): Promise<RowPage> => {
    const response = await apisCall(
        fetchImpl,
        `${SEARCH_BASE}${rowsHref(dataset, version, { pageSize, order })}`,
        { signal },
    );

    return readJson(response, 'The rows read', isRowPage, signal);
};

/** How long route 8 may hold a preview's version request for a stored
 *  version, in seconds. */
export const PREVIEW_WAIT_SECONDS = 5;

/** The wait before a pending preview's job is read again when route 8
 *  or the job read names none, in ms. */
export const PREVIEW_RETRY_MS = 1000;

/** The longest wait a `Retry-After` can ask of a preview, in ms. */
const PREVIEW_RETRY_CAP_MS = 30_000;

/** The wait a `Retry-After` value of whole seconds names, in ms, between
 *  PREVIEW_RETRY_MS and the cap; PREVIEW_RETRY_MS where it names none, so
 *  `Retry-After: 0` cannot read a job back to back. */
export const retryWaitMs = (header: string | null): number =>
    header !== null && /^\d+$/.test(header.trim())
        ? Math.min(Math.max(Number(header) * 1000, PREVIEW_RETRY_MS), PREVIEW_RETRY_CAP_MS)
        : PREVIEW_RETRY_MS;

/** Route 8 answered 202: the version is still building under `job`, the path
 *  of its job (route 12), which is read again after `retryAfterMs`. */
export class PreviewPendingError extends Error {
    readonly job: string | null;
    readonly retryAfterMs: number;

    constructor(dataset: SpecId, job: string | null, retryAfterMs: number) {
        super(`The rows of ${dataset} are still being built. Try again shortly.`);
        this.name = 'PreviewPendingError';
        this.job = job;
        this.retryAfterMs = retryAfterMs;
    }
}

const JOB_PATH = /^\/v2\/jobs\/[^/?#]+$/;

/** The path of the job a 202 names: its `Location`, else the body's id. */
const jobPathOf = (response: Response, body: unknown): string | null => {
    const location = response.headers.get('location');

    if (location !== null && JOB_PATH.test(location)) {
        return location;
    }

    return isRecord(body) && typeof body.id === 'string' && body.id !== ''
        ? `/v2/jobs/${encodeURIComponent(body.id)}`
        : null;
};

/**
 * Route 8 for a preview: the stored version of `dataset`, when route 8 has
 * one within PREVIEW_WAIT_SECONDS. A 202 rejects with a PreviewPendingError
 * naming the build's job and the wait its `Retry-After` asks.
 */
export const requestPreviewVersion = async (
    dataset: SpecId,
    { signal, fetchImpl = globalFetch }: DatasetsRequestOptions = {},
): Promise<PreviewVersion> => {
    const response = await apisCall(
        fetchImpl,
        `${SEARCH_BASE}${DATASETS_PATH}/${encodeURIComponent(dataset)}/versions`,
        {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Prefer: `wait=${PREVIEW_WAIT_SECONDS}`,
            },
            body: '{}',
            cache: 'no-store',
            signal,
        },
    );

    if (response.status === 202) {
        const body: unknown = await response.json().catch(() => null);

        throw new PreviewPendingError(
            dataset,
            jobPathOf(response, body),
            retryWaitMs(response.headers.get('retry-after')),
        );
    }

    return readJson(response, 'The version request', isPreviewVersion, signal);
};

/** Route 10: the facts of `version`, which a job names by id alone. */
export const readPreviewVersion = async (
    dataset: SpecId,
    version: string,
    { signal, fetchImpl = globalFetch }: DatasetsRequestOptions = {},
): Promise<PreviewVersion> =>
    readJson(
        await apisCall(
            fetchImpl,
            `${SEARCH_BASE}${DATASETS_PATH}/${encodeURIComponent(dataset)}/versions/${encodeURIComponent(version)}`,
            { signal },
        ),
        'The version read',
        isPreviewVersion,
        signal,
    );

/** A job read: `succeeded` with the version it made and the dataset its
 *  result's `href` names (null when it names none), or still running, to be
 *  read again after `retryAfterMs`. */
export type PreviewJob =
    | { state: 'succeeded'; version: string; dataset: SpecId | null }
    | { state: 'running'; retryAfterMs: number };

const VERSION_HREF = /^\/v2\/datasets\/([A-Za-z0-9_]+)\/versions\/[^/?#]+$/;

const isJob = (value: unknown): value is Record<string, unknown> =>
    isRecord(value) && typeof value.status === 'string' && typeof value.done === 'boolean';

/** Route 12: one read of the job at `path`, a preview's pending version.
 *  A job is final when `done`: it made a version when it carries a `result`
 *  and failed when it carries a `problem`, whatever its status, so a status
 *  the contract adds reads the same. A failed job rejects with a
 *  DatasetsRequestError carrying its problem. */
export const readPreviewJob = async (
    path: string,
    { signal, fetchImpl = globalFetch }: DatasetsRequestOptions = {},
): Promise<PreviewJob> => {
    const response = await apisCall(fetchImpl, `${SEARCH_BASE}${path}`, {
        cache: 'no-store',
        signal,
    });
    const job = await readJson(response, 'The job read', isJob, signal);

    if (!job.done) {
        return { state: 'running', retryAfterMs: retryWaitMs(response.headers.get('retry-after')) };
    }

    if (isRecord(job.result)) {
        const { kind, version, href } = job.result;
        const named = typeof href === 'string' ? VERSION_HREF.exec(href)?.[1] : undefined;

        if (kind !== 'version' || typeof version !== 'string' || version === '') {
            throw new DatasetsRequestError(
                'The job read answered a version the page cannot read.',
                response.status,
                null,
            );
        }

        return { state: 'succeeded', version, dataset: named ?? null };
    }

    const problem = isProblem(job.problem) ? namedWithdrawal(job.problem) : null;

    throw new DatasetsRequestError(
        problem?.detail ?? 'The version could not be built.',
        problem?.status ?? 500,
        problem,
    );
};
