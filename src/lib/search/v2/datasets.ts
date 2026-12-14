/**
 * The Datasets reads and writes a v2 search run makes, each on the path the
 * contract names, through the site's `/v2` gateway (src/app/v2):
 *
 * - route 5, `POST /v2/datasets` with an edit (`{base, set, clear}`), stores
 *   the edited dataset and answers it, 200 when already stored, 201 when new;
 * - route 7, `GET /v2/datasets/{id}/options?role=`, a page of a role's
 *   options, `page_token` naming the next page;
 * - route 11, `GET /v2/datasets/{id}/versions/{cv}/data?format=json`, a page
 *   of a version's rows.
 *
 * A non-2xx answer rejects with a DatasetsRequestError carrying the problem
 * the API sent, when it sent one.
 *
 * No DOM or Node dependency, so `node --test` imports it directly.
 */

import { SEARCH_BASE } from '../searchClient.ts';

import type { RowPage, StoredDataset } from './run.ts';
import type { Edit, OptionPage, Problem, SpecId } from './types.ts';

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

const readJson = async (response: Response, what: string): Promise<unknown> => {
    const body: unknown = await response.json().catch(() => null);

    if (!response.ok) {
        const problem = isProblem(body) ? body : null;

        throw new DatasetsRequestError(
            problem?.detail ?? problem?.title ?? `${what} answered ${response.status}.`,
            response.status,
            problem,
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

    return (await readJson(response, 'The edit')) as StoredDataset;
};

/** Route 7's address for `role`'s options of `dataset`, at `pageToken`. */
export const optionsHref = (dataset: SpecId, role: string, pageToken?: string): string => {
    const query = new URLSearchParams({ role });

    if (pageToken) {
        query.set('page_token', pageToken);
    }

    return `${DATASETS_PATH}/${encodeURIComponent(dataset)}/options?${query}`;
};

/** Route 7: one page of `role`'s options of `dataset`. */
export const readOptions = async (
    dataset: SpecId,
    role: string,
    pageToken: string | undefined,
    { signal, fetchImpl = defaultFetch }: DatasetsRequestOptions = {},
): Promise<OptionPage> => {
    const response = await fetchImpl(`${SEARCH_BASE}${optionsHref(dataset, role, pageToken)}`, {
        signal,
    });

    return (await readJson(response, 'The options read')) as OptionPage;
};

/** The most rows route 11 returns in one page. */
export const ROWS_PAGE_SIZE = 500;

/** Route 11's address for the first page of `version`'s rows as JSON. */
export const rowsHref = (dataset: SpecId, version: string): string =>
    `${DATASETS_PATH}/${encodeURIComponent(dataset)}/versions/${encodeURIComponent(version)}/data?${new URLSearchParams({ format: 'json', page_size: String(ROWS_PAGE_SIZE) })}`;

/** Route 11: the first page of `version`'s rows. */
export const readRows = async (
    dataset: SpecId,
    version: string,
    { signal, fetchImpl = defaultFetch }: DatasetsRequestOptions = {},
): Promise<RowPage> => {
    const response = await fetchImpl(`${SEARCH_BASE}${rowsHref(dataset, version)}`, { signal });

    return (await readJson(response, 'The rows read')) as RowPage;
};
