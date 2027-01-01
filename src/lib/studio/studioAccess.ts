/**
 * Who may call the harness about a conversation. The proxy sends every Studio call with one shared
 * token, so the harness knows no user and a conversation id is all a call names. The site keeps one
 * owner row per harness conversation (`studioSessionOwner` in db/schema.ts). Nothing changes it
 * once written but the daily erasure (db/conversation-erase.ts), which takes off the owner. A
 * signed-in turn's claim, a save naming the conversation, and the owner read itself, which claims
 * from saves, race to insert it, and the first wins.
 *
 * A conversation an account owns answers only to that account, on every route. Reading its state
 * and resuming its turn also need the caller to own it, so a guest gets neither. A conversation no
 * account owns stays open to the routes that drive a turn. What keeps it private is its id, a
 * random UUID the page mints. The refusals here reveal whether an id exists.
 */

// The methods the harness serves on each route, and so the only ones the proxy forwards.
const STUDIO_METHODS: Readonly<Record<string, readonly string[]>> = {
    turn: ['POST'],
    interrupt: ['POST'],
    cancel: ['POST'],
    composition: ['POST'],
    resume: ['POST'],
    state: ['GET'],
    places: ['GET'],
};

export const studioAllow = (route: string): string =>
    [...(STUDIO_METHODS[route] ?? []), 'OPTIONS'].join(', ');

const OWNER_ROUTES: ReadonlySet<string> = new Set(['state', 'resume']);

// The routes that drive a turn, and the places read. Each names the conversation it acts on, so a
// call without one is refused here. The places read is open on a conversation no account owns,
// since a guest can change a card.
const DRIVE_ROUTES: ReadonlySet<string> = new Set([
    'turn',
    'interrupt',
    'cancel',
    'composition',
    'places',
]);

// Only `turn` claims a conversation no account owns. The routes that go on with a turn claim one
// the caller owns, which keeps the erasure off it.
const CLAIM_ROUTE = 'turn';
const CONTINUE_ROUTES: ReadonlySet<string> = new Set(['interrupt', 'resume']);

export const MAX_STUDIO_BODY_BYTES = 1_048_576;

// The harness's cap on one seed. A seed the search page writes needs at most 8 * 200 * 12 bytes.
const MAX_SEED_BYTES = 1_048_576;

// Six seeds at their largest beside the message. Equal to the harness's cap,
// `MAX_TURN_REQUEST_BYTES` in dfo-ai's services/harness/src/harness/wire/requests.py.
export const MAX_TURN_BODY_BYTES = 6 * MAX_SEED_BYTES + 65_536;

export const maxStudioBodyBytes = (route: string): number =>
    route === CLAIM_ROUTE ? MAX_TURN_BODY_BYTES : MAX_STUDIO_BODY_BYTES;

/**
 * The id is the primary key of its owner row, whose btree index refuses a key over about 2.7 KB.
 */
export const MAX_CONVERSATION_ID_CHARS = 256;

/**
 * Control characters are refused because U+0000 makes a Postgres read throw. Stored rows can still
 * have ids this refuses: migration 0027_clear_refused_harness_ids cleared one column, and only on
 * databases that ran it. `readSavedConversation` reads such an id as none.
 */
export const isConversationId = (id: string): boolean =>
    id.length > 0 && id.length <= MAX_CONVERSATION_ID_CHARS && !/\p{Cc}/u.test(id);

/** A guest's call about a conversation an account owns (HTTP 401). */
export const SIGN_IN_REQUIRED = 'sign_in_required';

/**
 * The one form the proxy both checks and forwards, so the check and the harness agree on the
 * conversation.
 */
export type StudioCall = {
    conversationId: string | null;
    search: URLSearchParams;
    body: string | null;
};

/**
 * Rebuilds a Studio call from its query and raw body, or null when it cannot name one conversation
 * unambiguously.
 *
 * A repeated `conversation_id` parameter is refused, since the harness's query parser keeps the
 * last value where URLSearchParams keeps the first. So is `session_id`, which an older harness
 * reads as an alias, and a body loses it. The body is forwarded as re-serialised here, so one the
 * harness's JSON parser would read differently (a repeated member, `NaN`) cannot name a
 * conversation the proxy did not check.
 */
export const canonicalStudioCall = (
    method: string,
    search: URLSearchParams,
    body: string | null,
): StudioCall | null => {
    if (method === 'GET' || method === 'HEAD') {
        const ids = search.getAll('conversation_id');

        return ids.length > 1 ||
            search.has('session_id') ||
            (ids[0] !== undefined && !isConversationId(ids[0]))
            ? null
            : { conversationId: ids[0] ?? null, search: new URLSearchParams(search), body: null };
    }

    let parsed: unknown;

    try {
        parsed = JSON.parse(body ?? '');
    } catch {
        return null;
    }

    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return null;
    }

    const members: Record<string, unknown> = { ...parsed };

    delete members.session_id;

    const id = members.conversation_id;

    if (id !== undefined && (typeof id !== 'string' || !isConversationId(id))) {
        return null;
    }

    if (members.hold_removals !== undefined && typeof members.hold_removals !== 'boolean') {
        return null;
    }

    return {
        conversationId: id ?? null,
        search: new URLSearchParams(),
        body: JSON.stringify(members),
    };
};

export type StudioCallRefusal = 'too_large' | 'malformed' | 'method_not_allowed' | 'options';

export type StudioCallRead =
    { refusal: StudioCallRefusal; call: null } | { refusal: null; call: StudioCall };

export const readStudioCall = async ({
    route,
    method,
    search,
    readBody,
}: {
    route: string;
    method: string;
    search: URLSearchParams;
    readBody: (maxBytes: number) => Promise<string | null>;
}): Promise<StudioCallRead> => {
    if (method === 'OPTIONS') {
        return { refusal: 'options', call: null };
    }

    if (!STUDIO_METHODS[route]?.includes(method)) {
        return { refusal: 'method_not_allowed', call: null };
    }

    let body: string | null = null;

    if (method !== 'GET' && method !== 'HEAD') {
        body = await readBody(maxStudioBodyBytes(route));

        if (body === null) {
            return { refusal: 'too_large', call: null };
        }
    }

    const call = canonicalStudioCall(method, search, body);

    return call === null ? { refusal: 'malformed', call: null } : { refusal: null, call };
};

export type StudioOwnerRefusal = typeof SIGN_IN_REQUIRED | 'not_found' | 'gone' | 'unavailable';

/**
 * A null owner is one the erasure took off or an account since deleted: the conversation answers to
 * nobody.
 */
export const studioOwnerRefusal = (
    route: string,
    userId: string | null,
    owners: readonly (string | null)[],
): StudioOwnerRefusal | null => {
    if (owners.includes(null)) {
        return 'gone';
    }

    if (owners.length > 0) {
        if (userId === null) {
            return SIGN_IN_REQUIRED;
        }

        return owners.every((owner) => owner === userId) ? null : 'not_found';
    }

    return OWNER_ROUTES.has(route) ? 'not_found' : null;
};

export const OWNERSHIP_TIMEOUT_MS = 5_000;
export const OWNERSHIP_RETRY_SECONDS = 5;

const withinTimeout = async <T>(work: Promise<T>, timeoutMs: number): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined;

    try {
        return await Promise.race([
            work,
            new Promise<never>((_, reject) => {
                timer = setTimeout(
                    () => reject(new Error(`no answer within ${timeoutMs} ms`)),
                    timeoutMs,
                );
            }),
        ]);
    } finally {
        clearTimeout(timer);
    }
};

/**
 * The proxy's admission of one Studio call about `conversationId`: the refusal to answer with, or
 * null to forward the call.
 *
 * The order matters. The owner is read first, so a caller the owner refuses spends nothing. A
 * `turn` then spends its prompt, and only after that does it claim its conversation. Of two
 * accounts racing on a new conversation, one owns it and the other is refused `not_found`, and the
 * proxy gives that turn's prompt back.
 *
 * A read that fails, or does not answer within `timeoutMs`, refuses the call as `unavailable`,
 * since forwarding it unchecked would open an owned conversation to anyone. `claimOwner` answers
 * the owner whether or not the caller won.
 */
export const checkStudioOwner = async <R>({
    route,
    conversationId,
    readUserId,
    ownersOf,
    claimOwner,
    spend,
    refuse,
    timeoutMs = OWNERSHIP_TIMEOUT_MS,
}: {
    route: string;
    conversationId: string | null;
    readUserId: () => Promise<string | null>;
    ownersOf: (conversationId: string) => Promise<(string | null)[]>;
    claimOwner: (conversationId: string, userId: string) => Promise<(string | null)[]>;
    spend?: () => Promise<R | null>;
    refuse: (refusal: StudioOwnerRefusal) => R;
    timeoutMs?: number;
}): Promise<R | null> => {
    if (conversationId === null) {
        return OWNER_ROUTES.has(route) || DRIVE_ROUTES.has(route) ? refuse('not_found') : null;
    }

    let userId: string | null;
    let owners: (string | null)[];

    try {
        [userId, owners] = await withinTimeout(
            Promise.all([readUserId(), ownersOf(conversationId)]),
            timeoutMs,
        );
    } catch (error) {
        console.error('studio: the conversation owner was not read', error);

        return refuse('unavailable');
    }

    const ownerRefusal = studioOwnerRefusal(route, userId, owners);

    if (ownerRefusal) {
        return refuse(ownerRefusal);
    }

    const spendRefusal = (await spend?.()) ?? null;

    if (spendRefusal !== null) {
        return spendRefusal;
    }

    const claims = route === CLAIM_ROUTE || (CONTINUE_ROUTES.has(route) && owners.length > 0);

    if (!claims || userId === null) {
        return null;
    }

    try {
        owners = await withinTimeout(claimOwner(conversationId, userId), timeoutMs);
    } catch (error) {
        console.error('studio: the conversation owner was not claimed', error);

        return refuse('unavailable');
    }

    const claimRefusal = studioOwnerRefusal(route, userId, owners);

    return claimRefusal ? refuse(claimRefusal) : null;
};
