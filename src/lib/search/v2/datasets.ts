/**
 * The Datasets reads and writes a v2 search run makes, each on the path the
 * contract names, through the site's `/v2` gateway (src/app/v2):
 *
 * - route 5, `POST /v2/datasets` with an edit (`{base, set, clear}`), stores
 *   the edited dataset and answers it, 200 when already stored, 201 when new;
 * - route 7, `GET /v2/datasets/{id}/options?role=`, a page of a role's
 *   options, `page_token` naming the next page; `role=currency` lists the
 *   currencies the dataset converts to, and `role=base_year&currency=` one
 *   currency's base years;
 * - route 8, `POST /v2/datasets/{id}/versions` with `{}`, the version a
 *   preview reads, waiting a few seconds for a stored one and never
 *   following a build's job;
 * - route 11, `GET /v2/datasets/{id}/versions/{cv}/data?format=json`, a page
 *   of a version's rows.
 *
 * A non-2xx answer rejects with a DatasetsRequestError carrying the problem
 * the API sent, when it sent one, and so does a 2xx body of the wrong shape,
 * with no problem. An abort rejects with the signal's reason.
 *
 * No DOM or Node dependency, so `node --test` imports it directly.
 */

import { SEARCH_BASE } from '../searchClient.ts';

import type { RowPage, StoredDataset } from './run.ts';
import type { ConversionPrices, Edit, OptionPage, Problem, SpecId } from './types.ts';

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

const isProblem = (value: unknown): value is Problem =>
    typeof value === 'object' &&
    value !== null &&
    typeof (value as Record<string, unknown>).code === 'string' &&
    typeof (value as Record<string, unknown>).action === 'string';

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const isStoredDataset = (value: unknown): value is StoredDataset =>
    isRecord(value) &&
    (value.id === undefined || typeof value.id === 'string') &&
    (value.sentence === undefined || typeof value.sentence === 'string');

const isYearRun = (value: unknown): value is { from: number; to: number } =>
    isRecord(value) && Number.isInteger(value.from) && Number.isInteger(value.to);

const isConversionPrices = (value: unknown): value is ConversionPrices =>
    isRecord(value) &&
    isYearRun(value.coverage) &&
    typeof value.active === 'boolean' &&
    (value.base_years === undefined || isYearRun(value.base_years)) &&
    (value.base_year === undefined || Number.isInteger(value.base_year)) &&
    (value.edit === undefined || isRecord(value.edit));

const isOptionPage = (value: unknown): value is OptionPage =>
    isRecord(value) &&
    Array.isArray(value.items) &&
    value.items.every(
        (item) =>
            isRecord(item) &&
            typeof item.id === 'string' &&
            typeof item.label === 'string' &&
            (item.add === undefined || isRecord(item.add)) &&
            (item.remove === undefined || isRecord(item.remove)) &&
            (item.active === undefined || typeof item.active === 'boolean') &&
            (item.roles === undefined || Array.isArray(item.roles)) &&
            (item.current === undefined || isConversionPrices(item.current)) &&
            (item.constant === undefined || isConversionPrices(item.constant)),
    ) &&
    (value.clear === undefined || isRecord(value.clear)) &&
    (value.next_page_token === undefined || typeof value.next_page_token === 'string');

const isRowPage = (value: unknown): value is RowPage =>
    isRecord(value) &&
    Array.isArray(value.items) &&
    value.items.every(isRecord) &&
    (value.next_page_token === undefined || typeof value.next_page_token === 'string');

/** The members of route 8's version facts a preview reads. */
export type PreviewVersion = { id: string; dataset?: SpecId };

const isPreviewVersion = (value: unknown): value is PreviewVersion =>
    isRecord(value) &&
    typeof value.id === 'string' &&
    value.id !== '' &&
    (value.dataset === undefined || typeof value.dataset === 'string');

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
        const problem = isProblem(body) ? body : null;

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

const defaultFetch: Fetch = (url, init) => fetch(url, init);

/** Route 5: store `edit` and answer the edited dataset. */
export const postEdit = async (
    edit: Edit,
    { signal, fetchImpl = defaultFetch }: DatasetsRequestOptions = {},
): Promise<StoredDataset> => {
    const response = await fetchImpl(`${SEARCH_BASE}${DATASETS_PATH}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(edit),
        signal,
    });

    return readJson(response, 'The edit', isStoredDataset, signal);
};

/** Route 7's address for `role`'s options of `dataset`, at `pageToken`;
 *  `currency` names the currency whose base years `role=base_year` lists. */
export const optionsHref = (
    dataset: SpecId,
    role: string,
    pageToken?: string,
    currency?: string,
): string => {
    const query = new URLSearchParams({ role });

    if (currency) {
        query.set('currency', currency);
    }

    if (pageToken) {
        query.set('page_token', pageToken);
    }

    return `${DATASETS_PATH}/${encodeURIComponent(dataset)}/options?${query}`;
};

type OptionsReadOptions = DatasetsRequestOptions & { currency?: string };

/** Route 7: one page of `role`'s options of `dataset`, of `currency`'s
 *  base years for `role=base_year`. */
export const readOptions = async (
    dataset: SpecId,
    role: string,
    pageToken: string | undefined,
    options: OptionsReadOptions = {},
): Promise<OptionPage> => (await readOptionsPage(dataset, role, pageToken, options)).page;

/** Route 7's page and whether it is `complete`: false for a page route 7
 *  answers `Cache-Control: no-store`, one cut short by a read that did not
 *  finish, which a later read may answer in full, so the page is not kept. */
export type OptionsRead = { page: OptionPage; complete: boolean };

/** Route 7's page, as readOptions reads it, and whether it is complete. */
export const readOptionsPage = async (
    dataset: SpecId,
    role: string,
    pageToken: string | undefined,
    { signal, fetchImpl = defaultFetch, currency }: OptionsReadOptions = {},
): Promise<OptionsRead> => {
    const response = await fetchImpl(
        `${SEARCH_BASE}${optionsHref(dataset, role, pageToken, currency)}`,
        { signal },
    );
    const page = await readJson(response, 'The options read', isOptionPage, signal);

    return { page, complete: !/no-store/i.test(response.headers.get('cache-control') ?? '') };
};

/** The rows a preview shows, and so the rows it reads: route 11's first
 *  page at this size. */
export const PREVIEW_ROWS = 10;

/** Route 11's address for the first PREVIEW_ROWS of `version`'s rows as
 *  JSON. */
export const rowsHref = (dataset: SpecId, version: string): string =>
    `${DATASETS_PATH}/${encodeURIComponent(dataset)}/versions/${encodeURIComponent(version)}/data?${new URLSearchParams({ format: 'json', page_size: String(PREVIEW_ROWS) })}`;

/** Route 11: the first PREVIEW_ROWS of `version`'s rows. */
export const readRows = async (
    dataset: SpecId,
    version: string,
    { signal, fetchImpl = defaultFetch }: DatasetsRequestOptions = {},
): Promise<RowPage> => {
    const response = await fetchImpl(`${SEARCH_BASE}${rowsHref(dataset, version)}`, { signal });

    return readJson(response, 'The rows read', isRowPage, signal);
};

/** How long route 8 may hold a preview's version request for a stored
 *  version, in seconds. */
export const PREVIEW_WAIT_SECONDS = 5;

/** Route 8 answered 202: the version is still building, and a preview does
 *  not follow the build's job. */
export class PreviewPendingError extends Error {
    constructor(dataset: SpecId) {
        super(`The rows of ${dataset} are still being built. Try again shortly.`);
        this.name = 'PreviewPendingError';
    }
}

/**
 * Route 8 for a preview: the stored version of `dataset`, when route 8 has
 * one within PREVIEW_WAIT_SECONDS. A 202 rejects with a PreviewPendingError
 * and leaves the build's job unread.
 */
export const requestPreviewVersion = async (
    dataset: SpecId,
    { signal, fetchImpl = defaultFetch }: DatasetsRequestOptions = {},
): Promise<PreviewVersion> => {
    const response = await fetchImpl(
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
        await response.body?.cancel().catch(() => {});
        throw new PreviewPendingError(dataset);
    }

    return readJson(response, 'The version request', isPreviewVersion, signal);
};
