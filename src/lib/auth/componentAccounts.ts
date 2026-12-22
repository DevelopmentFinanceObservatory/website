import { apisCall } from '../apis/call.ts';
import { asRecord } from '../asRecord.ts';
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
    /** The `code` of the API's problem document, when it sent one. */
    readonly code: string | undefined;

    constructor(status: number | undefined, code?: string) {
        super('The component account operation did not complete');
        this.name = 'ComponentAccountError';
        this.status = status;
        this.code = code;
    }
}

type SyncOptions = {
    fetchImpl?: Fetch;
    base?: string;
    attempts?: number;
    /** How long one attempt may take. */
    timeoutMs?: number;
};

const codeOf = async (response: Response | undefined): Promise<string | undefined> => {
    const code = asRecord(await response?.json().catch(() => null))?.code;

    return typeof code === 'string' ? code : undefined;
};

/** Both commands resume interrupted work for the same subjects. */
export const syncComponentAccount = async (
    operation: Operation,
    {
        fetchImpl = apisServiceFetch,
        base = searchApiBase(),
        attempts = 3,
        timeoutMs = operation.kind === 'delete-account' ? 30_000 : 5_000,
    }: SyncOptions = {},
): Promise<void> => {
    const body = JSON.stringify({
        user: userSubject(operation.userId),
        ...(operation.kind === 'move-guest' ? { guest: operation.guest } : {}),
    });
    const path = new URL(`/internal/components/${operation.kind}`, base);

    for (let attempt = 1; attempt <= attempts; attempt++) {
        const response = await apisCall(fetchImpl, path.href, {
            method: 'POST',
            body,
            headers: { 'content-type': 'application/json' },
            cache: 'no-store',
            signal: AbortSignal.timeout(timeoutMs),
        }).catch(() => undefined);

        const status = response?.status;

        if (
            !response?.ok &&
            (attempt === attempts || (status !== undefined && status !== 429 && status < 500))
        ) {
            throw new ComponentAccountError(status, await codeOf(response));
        }

        await response?.body?.cancel().catch(() => undefined);

        if (response?.ok) {
            return;
        }

        await new Promise((resolve) => setTimeout(resolve, 100 * attempt));
    }
};
