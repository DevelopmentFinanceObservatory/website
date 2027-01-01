/**
 * The Datasets reads and writes a v2 search run makes, through the site's `/v2` gateway. types.ts
 * lists the route numbers.
 * A non-2xx answer, or a 2xx body of the wrong shape, rejects with a `DatasetsRequestError`, which
 * has the problem when the API sent one. An abort rejects with the signal's reason.
 * No DOM or Node dependency, so `node --test` imports this module directly.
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

/** Null for a body of the wrong shape. An item of a kind the contract does not list keeps only its
 *  `kind`, `id` and `label`, which is all a picker shows of it. */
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

/** An older API leaves out `stat_var_label`, which reads as null: the row shows its variable's id. */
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

export type PreviewVersion = { id: string; dataset: { id: SpecId } };

const isPreviewVersion = (value: unknown): value is PreviewVersion =>
    isRecord(value) &&
    typeof value.id === 'string' &&
    value.id !== '' &&
    isRecord(value.dataset) &&
    typeof value.dataset.id === 'string' &&
    value.dataset.id !== '';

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

/** The contract's maximum, so one read covers every option of most axes and a filter sees them all. */
export const OPTIONS_PAGE_SIZE = 500;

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

/** `complete` is false for a page a read cut short (`partial: true`). A later read may answer in
 *  full, so the page is not kept. */
export type OptionsRead = { page: OptionPage; complete: boolean };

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

export const PREVIEW_ROWS = 10;

export const rowsHref = (dataset: SpecId, version: string, pageSize = PREVIEW_ROWS): string =>
    `${DATASETS_PATH}/${encodeURIComponent(dataset)}/versions/${encodeURIComponent(version)}/data?${new URLSearchParams({ format: 'json', page_size: String(pageSize) })}`;

export const readRows = async (
    dataset: SpecId,
    version: string,
    {
        signal,
        fetchImpl = globalFetch,
        pageSize,
    }: DatasetsRequestOptions & { pageSize?: number } = {},
): Promise<RowPage> => {
    const response = await apisCall(
        fetchImpl,
        `${SEARCH_BASE}${rowsHref(dataset, version, pageSize)}`,
        { signal },
    );

    return readJson(response, 'The rows read', isRowPage, signal);
};

export const PREVIEW_WAIT_SECONDS = 5;

export const PREVIEW_RETRY_MS = 1000;

const PREVIEW_RETRY_CAP_MS = 30_000;

/** Never under `PREVIEW_RETRY_MS`, so `Retry-After: 0` cannot read a job back to back. */
export const retryWaitMs = (header: string | null): number =>
    header !== null && /^\d+$/.test(header.trim())
        ? Math.min(Math.max(Number(header) * 1000, PREVIEW_RETRY_MS), PREVIEW_RETRY_CAP_MS)
        : PREVIEW_RETRY_MS;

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

const jobPathOf = (response: Response, body: unknown): string | null => {
    const location = response.headers.get('location');

    if (location !== null && JOB_PATH.test(location)) {
        return location;
    }

    return isRecord(body) && typeof body.id === 'string' && body.id !== ''
        ? `/v2/jobs/${encodeURIComponent(body.id)}`
        : null;
};

/** Rejects with a `PreviewPendingError` when no version is stored within `PREVIEW_WAIT_SECONDS`. */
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

export type PreviewJob =
    | { state: 'succeeded'; version: string; dataset: SpecId | null }
    | { state: 'running'; retryAfterMs: number };

const VERSION_HREF = /^\/v2\/datasets\/([A-Za-z0-9_]+)\/versions\/[^/?#]+$/;

const isJob = (value: unknown): value is Record<string, unknown> =>
    isRecord(value) && typeof value.status === 'string' && typeof value.done === 'boolean';

/** A job is final when `done`: it succeeded with a `result` and failed with a `problem`, whatever
 *  its status, so a status the contract adds reads the same. A failed job rejects with its problem.
 */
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
