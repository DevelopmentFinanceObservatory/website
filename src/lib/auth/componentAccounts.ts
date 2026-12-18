import { apisServiceFetch, type Fetch } from '../apisAuth.ts';
import { searchApiBase } from '../searchApi.ts';
import { userSubject } from '../tokens/subject.ts';

type Operation =
    | { kind: 'delete-account'; userId: string }
    | { kind: 'move-guest'; userId: string; guest: string };

export const componentAccountsEnabled = (): boolean =>
    process.env.V2_COMPONENT_ACCOUNTS_ENABLED === 'true';

export class ComponentAccountError extends Error {
    readonly status: number | undefined;

    constructor(status: number | undefined) {
        super('The component account operation did not complete');
        this.name = 'ComponentAccountError';
        this.status = status;
    }
}

/** Both commands resume interrupted work for the same subjects. */
export const syncComponentAccount = async (
    operation: Operation,
    fetchImpl: Fetch = apisServiceFetch,
    base = searchApiBase(),
): Promise<void> => {
    const body = JSON.stringify({
        user: userSubject(operation.userId),
        ...(operation.kind === 'move-guest' ? { guest: operation.guest } : {}),
    });
    const path = new URL(`/internal/components/${operation.kind}`, base);
    const timeout = operation.kind === 'delete-account' ? 30_000 : 5_000;

    for (let attempt = 1; attempt <= 3; attempt++) {
        const response = await fetchImpl(path.href, {
            method: 'POST',
            body,
            headers: { 'content-type': 'application/json' },
            cache: 'no-store',
            signal: AbortSignal.timeout(timeout),
        }).catch(() => undefined);

        await response?.body?.cancel().catch(() => undefined);

        if (response?.ok) {
            return;
        }

        const status = response?.status;

        if (attempt === 3 || (status !== undefined && status !== 429 && status < 500)) {
            throw new ComponentAccountError(status);
        }

        await new Promise((resolve) => setTimeout(resolve, 100 * attempt));
    }
};

export const PENDING_GUEST_MOVE_COOKIE = 'dfo_guest_move';
const GUEST_SUBJECT = /^guest_[a-z2-7]{26}$/;

type PendingMove = { user: string; guest: string; expires: number };

/** Read the verified Better Auth cookie only for the session it belongs to. */
export const pendingGuestMove = (
    signed: string | false | null,
    user: string,
    now = Date.now(),
): PendingMove | undefined => {
    if (!signed) {
        return undefined;
    }

    try {
        const [owner, guest, expires]: unknown[] = JSON.parse(signed);

        return owner === user &&
            typeof guest === 'string' &&
            GUEST_SUBJECT.test(guest) &&
            typeof expires === 'number' &&
            Number.isSafeInteger(expires) &&
            expires > now
            ? { user, guest, expires }
            : undefined;
    } catch {
        return undefined;
    }
};
