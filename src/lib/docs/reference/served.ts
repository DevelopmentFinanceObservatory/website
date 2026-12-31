import 'server-only';

import { apisSiteFetch } from '@/lib/apisAuth';
import { isDocument, publicOpenApi } from '@/lib/proxy/openapi';
import { DOCS_PLAYGROUND_PATH } from '@/lib/proxy/playground';
import { searchApiBase } from '@/lib/searchApi';

import {
    apiReferenceServed,
    buildApiReference,
    type ApiOperation,
    type ApiReference,
} from './reference';

/**
 * The API reference the docs serve, built from dfo-apis's `/v2` contract
 * (`GET /v2/openapi.json`) as the site publishes it at /openapi.json
 * (publicOpenApi), read in process from SEARCH_API_BASE as the site's own work
 * (apisSiteFetch), since one read serves every visitor. A built reference is fresh for FRESH_MS, the
 * document's own max-age; after that it still answers while a new one is
 * read, so the pages follow a dfo-apis deploy within about five minutes. A
 * read that fails keeps the last reference built, and the next read waits
 * FAILURE_TTL_MS, so a dfo-apis outage costs one read a minute per
 * instance. One read runs at a time. The reference pages, their twins and
 * llms.txt wait for a read (apiReference); the corpus pages and docs search
 * take what is held and never wait (heldApiReference).
 */

const FRESH_MS = 300_000;
const FAILURE_TTL_MS = 60_000;

/** The Retry-After, in seconds, of an answer given while no reference is held. */
export const API_REFERENCE_RETRY_AFTER_S = FAILURE_TTL_MS / 1000;
const READ_TIMEOUT_MS = 5_000;

type Held = {
    reference?: ApiReference;
    builtAt: number;
    // When the last read failed, or 0 after a success.
    failedAt: number;
    reading?: Promise<ApiReference | undefined>;
};

// Next bundles the docs pages and route handlers apart, each with its own
// copy of this module, so the reference lives on globalThis.
const HELD = Symbol.for('dfo.docs.apiReference');
const held = ((globalThis as { [HELD]?: Held })[HELD] ??= { builtAt: 0, failedAt: 0 });

const read = async (): Promise<ApiReference> => {
    const response = await apisSiteFetch(`${searchApiBase()}/v2/openapi.json`, {
        cache: 'no-store',
        signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    });

    if (response.status !== 200) {
        throw new Error(`the API answered HTTP ${response.status}`);
    }

    const document: unknown = await response.json();

    if (!isDocument(document)) {
        throw new Error('the API answered with a body that is not an OpenAPI document');
    }

    return buildApiReference(publicOpenApi(document), DOCS_PLAYGROUND_PATH);
};

/** The API reference, or undefined while none has been built. Undefined,
 *  without reading the API's document, while the reference is not served
 *  (apiReferenceServed). */
export const apiReference = (): Promise<ApiReference | undefined> => {
    if (!apiReferenceServed(process.env)) {
        return Promise.resolve(undefined);
    }

    const now = Date.now();

    if (
        (held.reference && now - held.builtAt < FRESH_MS) ||
        (held.failedAt > 0 && now - held.failedAt < FAILURE_TTL_MS)
    ) {
        return Promise.resolve(held.reference);
    }

    held.reading ??= read()
        .then((reference) => {
            held.reference = reference;
            held.builtAt = Date.now();
            held.failedAt = 0;

            return reference;
        })
        .catch((error: unknown) => {
            held.failedAt = Date.now();
            console.warn(
                JSON.stringify({
                    severity: 'WARNING',
                    message: 'docs_api_reference_read_failed',
                    error: error instanceof Error ? error.message : String(error),
                }),
            );

            return held.reference;
        })
        .finally(() => {
            held.reading = undefined;
        });

    // A stale reference answers while the new one is read.
    return held.reference ? Promise.resolve(held.reference) : held.reading;
};

/**
 * The reference for a reference page, waiting for a read when none is held.
 * Throws while none can be built: a Next page cannot answer 503, and a
 * thrown error answers 500, which a crawler retries, where notFound()'s 404
 * would tell it the page is gone.
 */
export const requiredApiReference = async (): Promise<ApiReference> => {
    const reference = await apiReference();

    if (!reference) {
        throw new Error('docs_api_reference_unavailable');
    }

    return reference;
};

/**
 * The reference held now, or undefined while none has been built. Starts a
 * read when the held one is stale or missing, and does not wait for it.
 */
export const heldApiReference = (): ApiReference | undefined => {
    if (!apiReferenceServed(process.env)) {
        return undefined;
    }

    void apiReference();

    return held.reference;
};

/** The API operations docs search covers: the held reference's, so a
 *  search never waits for dfo-apis; none while the reference is not served
 *  (apiReferenceServed) or none is built. */
export const searchedApiOperations = (): readonly ApiOperation[] =>
    heldApiReference()?.operations ?? [];

/** The held reference's sidebar group, for the lists of tab-index twins;
 *  undefined while the reference is not served or none is built. */
export const servedApiFolder = (): ApiReference['folder'] | undefined => heldApiReference()?.folder;

/**
 * The operations llms.txt and llms-full.txt list: none while the reference
 * is not served (apiReferenceServed), and null while it is and no reference
 * is built.
 */
export const servedApiOperations = async (): Promise<ApiOperation[] | null> =>
    apiReferenceServed(process.env) ? ((await apiReference())?.operations ?? null) : [];

/** The answer to a twin of the API reference while no reference is built: 503. */
export const apiReferenceUnavailable = (): Response =>
    new Response(
        `The API reference is unavailable: the site could not read the API's OpenAPI document. Try again in ${API_REFERENCE_RETRY_AFTER_S} seconds.\n`,
        {
            status: 503,
            headers: {
                'Content-Type': 'text/plain; charset=utf-8',
                'Cache-Control': 'no-store',
                'Retry-After': String(API_REFERENCE_RETRY_AFTER_S),
            },
        },
    );
