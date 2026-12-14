/**
 * The JSON body of an account key call (src/lib/apiKeys/account), read up to
 * MAX_ACCOUNT_BODY_BYTES. A create or set-origins body holds a label and at
 * most 20 origins, well under the cap. No Next.js imports, so `node --test`
 * can load it.
 */
import { readBoundedText } from '../proxy/boundedBody.ts';

/** The most bytes an account key call's body may hold. */
export const MAX_ACCOUNT_BODY_BYTES = 16 * 1024;

export type AccountBody = { ok: true; body: unknown } | { ok: false; reason: 'too_large' };

/** The parsed body, null when it is not JSON, or `too_large` past the cap. */
export const readAccountBody = async (request: Request): Promise<AccountBody> => {
    const text = await readBoundedText(request.body, MAX_ACCOUNT_BODY_BYTES);

    if (text === null) {
        return { ok: false, reason: 'too_large' };
    }

    try {
        return { ok: true, body: JSON.parse(text) };
    } catch {
        return { ok: true, body: null };
    }
};
