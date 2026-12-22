import { apisFetch } from '../apisAuth.ts';
import { asRecord } from '../asRecord.ts';
import { boundedCache } from '../boundedCache.ts';
import { shareForViewer } from '../chat/sharePrune.ts';
import { searchApiBase } from '../searchApi.ts';
import { SHARE_CALL_DEADLINE_MS } from '../share/readBudgets.ts';
import type { ForwardOptions } from './forward.ts';
import { pick, PRESENTATION_HEADERS } from './headers.ts';
import { problem } from './problem.ts';

/**
 * The public reads of a share under `/api/v1/presentation/shares`, held to the
 * cards its page draws (`shareForViewer`). The share's own read, `/{id}`, is
 * cut as it is relayed. A slot's card and data, and a history, name neither
 * the share's kind nor its canvas, so those are held to the slots a read of
 * the share finds open, which this instance keeps for `OPEN_MS`.
 */

type Share = Parameters<typeof shareForViewer>[0];

const parsed = (bytes: ArrayBuffer): unknown => JSON.parse(new TextDecoder().decode(bytes));

const isShare = (body: unknown): body is Share => {
    const share = asRecord(body);

    return typeof share?.kind === 'string' && Array.isArray(share.slots);
};

const shareOf = (bytes: ArrayBuffer): Share => {
    const share = parsed(bytes);

    if (!isShare(share)) {
        throw new Error('the answer is not a share');
    }

    return share;
};

// `upstream`'s answer with the bytes it sent, once they were read.
const asSent = ({ status, headers }: Response, bytes: ArrayBuffer): Response =>
    new Response(bytes, { status, headers });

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
 * as dfo-apis sent it. A share the cut leaves whole keeps its bytes. A body
 * that is no share throws, which `forward` answers as an unreachable upstream.
 */
const rewriteShareRead = async (upstream: Response): Promise<Response> => {
    if (upstream.status !== 200 || !upstream.body) {
        return upstream;
    }

    const bytes = await upstream.arrayBuffer();
    const share = shareOf(bytes);
    const viewed = shareForViewer(share);

    return viewed === share ? asSent(upstream, bytes) : replaced(upstream, viewed);
};

type Slots = Share['slots'];

const emptyOf = (slots: Slots): Set<number> =>
    new Set(slots.filter(({ card }) => card === null).map(({ slot }) => slot));

// The slots of `share` that its page never draws: the ones the cut empties,
// and of those empty already, as a replacement leaves one, the ones it would
// empty if they were filled.
const closedSlots = (share: Share): Set<number> => {
    const cut = emptyOf(shareForViewer(share).slots);
    const cutIfFilled = emptyOf(
        shareForViewer({ ...share, slots: share.slots.map((slot) => ({ ...slot, card: true })) })
            .slots,
    );

    return new Set(
        share.slots
            .filter(({ slot, card }) => (card === null ? cutIfFilled : cut).has(slot))
            .map(({ slot }) => slot),
    );
};

type ShareSlots = { closed: ReadonlySet<number>; headers: Headers };
type Refusal = { status: number; refusal: () => Response };

const OPEN_MS = 60_000;
// The open slots of each share by its id, `every` for a share the cut leaves
// whole. A payload never changes once stored, so an open slot stays open. A
// closed slot is not kept, so a share replaced in dfo-apis shows its new slots
// at once.
const open = boundedCache<ReadonlySet<number> | 'every'>(1_000, () => Date.now());
// One read per share at a time, which the callers that arrive during it join.
const reading = new Map<string, Promise<ShareSlots | Refusal>>();

// The share is read as the call that waits on it goes out, with its caller, and
// runs on when that caller leaves, since others may have joined.
const readSlots = async (id: string, sent: Headers): Promise<ShareSlots | Refusal> => {
    const headers = new Headers(sent);

    headers.set('accept', 'application/json');
    headers.delete('if-none-match');

    const answer = await apisFetch(
        `${searchApiBase()}/api/presentation/shares/${encodeURIComponent(id)}`,
        {
            headers,
            cache: 'no-store',
            redirect: 'manual',
            signal: AbortSignal.timeout(SHARE_CALL_DEADLINE_MS),
        },
    );

    // A redirect is no refusal, and following it would skip the check.
    if (answer.status !== 200 && answer.status < 400) {
        throw new Error(`the share read answered ${answer.status}`);
    }

    const bytes = await answer.arrayBuffer();

    if (answer.status !== 200) {
        return { status: answer.status, refusal: () => asSent(answer, bytes) };
    }

    const share = shareOf(bytes);
    const closed = closedSlots(share);
    const found = share.slots.map(({ slot }) => slot).filter((slot) => !closed.has(slot));

    open.set(id, shareForViewer(share) === share ? 'every' : new Set(found), Date.now() + OPEN_MS);

    return { closed, headers: answer.headers };
};

const joinedSlots = async (id: string, sent: Headers): Promise<ShareSlots | Refusal> => {
    const running = reading.get(id);

    if (running) {
        const share = await running;

        // A spent allowance is the first caller's own.
        return 'refusal' in share && share.status === 429 ? readSlots(id, sent) : share;
    }

    const read = readSlots(id, sent).finally(() => reading.delete(id));

    reading.set(id, read);

    return read;
};

const isOpen = (id: string, slot: unknown): boolean => {
    const slots = open.get(id);

    return slots === 'every' || (slots?.has(slot as number) ?? false);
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

const guardSlot =
    (id: string, slot: string) =>
    async (sent: Headers): Promise<Response | null> => {
        // dfo-apis reads `02` and ` 2` as slot 2 too, so where a slot is closed
        // only a plain number passes.
        const number = /^[1-9]\d*$/.test(slot) ? Number(slot) : null;

        if (isOpen(id, number)) {
            return null;
        }

        const share = await joinedSlots(id, sent);

        if ('refusal' in share) {
            return share.refusal();
        }

        return !share.closed.size || (number !== null && !share.closed.has(number))
            ? null
            : emptySlot(id, slot, share.headers);
    };

// A history page with each entry of a closed slot as dfo-apis writes one for a
// slot that shows no card. A page of open slots keeps its bytes.
const rewriteHistory =
    (id: string) =>
    async (upstream: Response, sent: Headers): Promise<Response> => {
        if (upstream.status !== 200 || !upstream.body) {
            return upstream;
        }

        const bytes = await upstream.arrayBuffer();
        const page = asRecord(parsed(bytes));

        if (!page || !Array.isArray(page.served)) {
            throw new Error('the answer is not a history');
        }

        const served = page.served as Record<string, unknown>[];

        if (served.every(({ slot }) => isOpen(id, slot))) {
            return asSent(upstream, bytes);
        }

        const share = await joinedSlots(id, sent);

        if ('refusal' in share) {
            return share.refusal();
        }

        const isClosed = ({ slot }: Record<string, unknown>) => share.closed.has(slot as number);

        if (!served.some(isClosed)) {
            return asSent(upstream, bytes);
        }

        return replaced(upstream, {
            ...page,
            served: served.map((entry) =>
                isClosed(entry)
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
            ),
        });
    };

/**
 * What `forward` runs for a `method` call of the shares route at `path`, its
 * segments below `/shares`. A slot no card of the share's page draws answers
 * the 404 dfo-apis gives for an empty one, with no read of the slot, and a
 * failed read of the share answers its failure. Every other method and path is
 * relayed as it came.
 */
export const shareReadChecks = (
    method: string,
    path: readonly string[],
): Pick<ForwardOptions, 'guard' | 'rewrite'> => {
    const [id, part, slot = ''] = path.filter((segment) => segment !== '');

    if ((method !== 'GET' && method !== 'HEAD') || id === undefined) {
        return {};
    }

    switch (part) {
        case undefined:
            return { rewrite: rewriteShareRead };
        case 'slots':
            return { guard: guardSlot(id, slot) };
        case 'history':
            return { rewrite: rewriteHistory(id) };
        default:
            return {};
    }
};
