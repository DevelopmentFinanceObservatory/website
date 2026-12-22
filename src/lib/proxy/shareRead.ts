import type { NextRequest } from 'next/server';

import { apisFetch } from '../apisAuth.ts';
import { asRecord } from '../asRecord.ts';
import { shareForViewer } from '../chat/sharePrune.ts';
import { searchApiBase } from '../searchApi.ts';
import { SHARE_CALL_DEADLINE_MS } from '../share/readBudgets.ts';
import { setApisCaller } from './caller.ts';
import type { ForwardOptions } from './forward.ts';
import { clientResponseHeaders, pick, PRESENTATION_HEADERS } from './headers.ts';
import { problem, unreachableProblem } from './problem.ts';

/**
 * The public reads of a share under `/api/v1/presentation/shares`, held to the
 * cards its page shows (`shareForViewer`). The share's own read,
 * `/{id}`, is cut as it is relayed. A slot's card and data name neither the
 * share's kind nor its canvas, and a history names every slot, so each of
 * those first reads the share, one more call to dfo-apis.
 */

type Share = Parameters<typeof shareForViewer>[0];

const shareOf = async (answer: Response): Promise<Share> => {
    const share = asRecord(await answer.json());

    if (!share || typeof share.kind !== 'string' || !Array.isArray(share.slots)) {
        throw new Error('the answer is not a share');
    }

    return { ...share, kind: share.kind, payload: share.payload, slots: share.slots };
};

// `body` in place of the one `upstream` sent. dfo-apis' length and ETag name
// the bytes it sent.
const replaced = (upstream: Response, body: unknown): Response => {
    const headers = new Headers(upstream.headers);

    for (const name of ['content-length', 'content-encoding', 'etag']) {
        headers.delete(name);
    }

    return Response.json(body, { status: upstream.status, headers });
};

/**
 * dfo-apis' 200 with the share as a viewer receives it, and any other status
 * as dfo-apis sent it. A body that is no share throws, which `forward` answers
 * as an unreachable upstream.
 */
const rewriteShareRead = async (upstream: Response): Promise<Response> =>
    upstream.status === 200 && upstream.body
        ? replaced(upstream, shareForViewer(await shareOf(upstream)))
        : upstream;

// The slots of `share` that no card of its page draws. Every slot goes through
// the cut as if filled, so one a replacement emptied is told from one the cut
// empties.
const closedSlots = (share: Share): Set<number> =>
    new Set(
        shareForViewer({ ...share, slots: share.slots.map(({ slot }) => ({ slot, card: true })) })
            .slots.filter(({ card }) => card === null)
            .map(({ slot }) => slot),
    );

// A history page with each entry of a closed slot as dfo-apis writes one for a
// slot that shows no card.
const rewriteHistory =
    (closed: ReadonlySet<number>) =>
    async (upstream: Response): Promise<Response> => {
        if (!closed.size || upstream.status !== 200 || !upstream.body) {
            return upstream;
        }

        const page = asRecord(await upstream.json());

        if (!page || !Array.isArray(page.served)) {
            throw new Error('the answer is not a history');
        }

        const served = page.served.map((entry: Record<string, unknown>) =>
            closed.has(entry.slot as number)
                ? {
                      ...entry,
                      component_id: null,
                      revision: null,
                      frame: null,
                      rendering: null,
                      retention: null,
                      fetchable: false,
                  }
                : entry,
        );

        return replaced(upstream, { ...page, served });
    };

// The share `id`, read for the caller of `req`. An answer other than a share
// comes back as the refusal the route gives in place of its own.
const readShare = async (
    req: NextRequest,
    id: string,
    unreachable: string,
): Promise<{ share: Share; headers: Headers } | { refusal: Response }> => {
    const headers = new Headers({ accept: 'application/json' });

    pick(req.headers, ['origin'], headers);
    setApisCaller(headers, req.headers);

    try {
        const answer = await apisFetch(
            `${searchApiBase()}/api/presentation/shares/${encodeURIComponent(id)}`,
            {
                headers,
                cache: 'no-store',
                redirect: 'manual',
                signal: AbortSignal.any([req.signal, AbortSignal.timeout(SHARE_CALL_DEADLINE_MS)]),
            },
        );

        if (answer.status === 200) {
            return { share: await shareOf(answer), headers: answer.headers };
        }

        // A redirect is no refusal, and following it would skip the check.
        if (answer.status < 400) {
            throw new Error(`the share read answered ${answer.status}`);
        }

        return {
            refusal: new Response(answer.body, {
                status: answer.status,
                headers: clientResponseHeaders(
                    answer.headers,
                    new Headers({ 'Cache-Control': 'no-cache' }),
                    PRESENTATION_HEADERS.response,
                ),
            }),
        };
    } catch {
        return { refusal: unreachableProblem(unreachable, {}) };
    }
};

// What dfo-apis answers for a slot that shows no card. `source` is the share
// read's headers, which hold the CORS headers of a public read.
const emptySlot = (id: string, slot: string, source: Headers): Response => {
    const answer = problem({
        status: 404,
        code: 'not_found',
        detail: `share '${id}' shows no card in slot ${slot}`,
        retryable: false,
    });

    pick(
        source,
        PRESENTATION_HEADERS.response.filter(
            (name) => name === 'vary' || name.startsWith('access-control-'),
        ),
        answer.headers,
    );

    return answer;
};

/**
 * The checks `forward` runs for a read of the shares route at `path`, its
 * segments below `/shares`. A slot no card of the share's page draws answers
 * the 404 dfo-apis gives for an empty one, and a failed read of the share
 * answers its failure, with no read of the slot or the history. Every other
 * method and path is relayed as it came.
 */
export const shareReadChecks = (
    req: NextRequest,
    path: readonly string[],
    unreachable: string,
): Pick<ForwardOptions, 'admit' | 'rewrite'> => {
    const [id, part, slot = ''] = path.filter((segment) => segment !== '');

    if ((req.method !== 'GET' && req.method !== 'HEAD') || id === undefined) {
        return {};
    }

    if (part === undefined) {
        return { rewrite: rewriteShareRead };
    }

    if (part !== 'slots' && part !== 'history') {
        return {};
    }

    let closed: ReadonlySet<number> = new Set();

    return {
        admit: async () => {
            const read = await readShare(req, id, unreachable);

            if ('refusal' in read) {
                return read.refusal;
            }

            closed = closedSlots(read.share);

            // dfo-apis reads `02` and ` 2` as slot 2 too, so where a slot is
            // closed only a plain number passes.
            const open = !closed.size || (/^[1-9]\d*$/.test(slot) && !closed.has(Number(slot)));

            return part === 'history' || open ? null : emptySlot(id, slot, read.headers);
        },
        ...(part === 'history' && {
            rewrite: (upstream: Response) => rewriteHistory(closed)(upstream),
        }),
    };
};
