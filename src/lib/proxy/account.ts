import { createHmac } from 'node:crypto';

/**
 * Names a signed-in user to the Studio harness by a digest, so its turn log and trace can count
 * accounts without an account id. It is the digest the event export writes as `user_hash`, so a
 * turn joins the account's exported events. A guest gets no header.
 */
export const ACCOUNT_HEADER = 'x-dfo-account';

/**
 * HMAC-SHA-256, hex, for every exported id. A change here changes the exported rows, so it bumps
 * ROW_SHAPE_VERSION in db/event-export.ts, and the account export's table (db/account-export.ts)
 * must be reloaded to match.
 */
export const exportDigest = (id: string, key: string): string =>
    createHmac('sha256', key).update(id).digest('hex');

/** An unset EXPORT_ID_HMAC_KEY gives undefined, logged once through `log`. */
export const accountFor = (
    env: Record<string, string | undefined>,
    log: (message: string) => void = console.warn,
): ((userId: string | null) => string | undefined) => {
    const key = env.EXPORT_ID_HMAC_KEY;
    let logged = false;

    return (userId) => {
        if (userId === null) {
            return undefined;
        }

        if (!key) {
            if (!logged) {
                logged = true;
                log(`EXPORT_ID_HMAC_KEY is unset; Studio calls go without ${ACCOUNT_HEADER}`);
            }

            return undefined;
        }

        return exportDigest(userId, key);
    };
};

export const setAccount = (headers: Headers, account: string | undefined): void => {
    headers.delete(ACCOUNT_HEADER);

    if (account) {
        headers.set(ACCOUNT_HEADER, account);
    }
};
