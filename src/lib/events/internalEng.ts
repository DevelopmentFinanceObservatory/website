// No db or server-only imports, so a test can run it under plain node.

export const parseInternalEng = (value: string | undefined): readonly string[] =>
    (value ?? '')
        .split(',')
        .map((entry) => entry.trim().toLowerCase())
        .filter(Boolean);

export type InternalEngUser = { email?: string | null; emailVerified?: boolean | null };

/**
 * Only a verified email counts, since an unverified address proves nothing about who has it. The
 * domain must match exactly, so a subdomain or a longer name ending in it does not.
 */
export const isInternalEng = (
    user: InternalEngUser | null | undefined,
    list: readonly string[],
): boolean => {
    if (!user?.email || user.emailVerified !== true) {
        return false;
    }

    const address = user.email.trim().toLowerCase();
    const domain = address.slice(address.lastIndexOf('@') + 1);

    return list.some((entry) =>
        entry.lastIndexOf('@') > 0 ? entry === address : entry.replace(/^@/, '') === domain,
    );
};

/**
 * For an event that stays anonymous: the email is cut to `@` and its domain, since an address entry
 * of the list would make the flag name one person.
 */
export const anonymousWho = (
    user: InternalEngUser | null | undefined,
): { userId: null; email: string | null; emailVerified: boolean | null } => {
    const email = user?.email?.trim().toLowerCase();
    const at = email?.lastIndexOf('@') ?? -1;

    return {
        userId: null,
        email: email && at >= 0 ? email.slice(at) : null,
        emailVerified: user?.emailVerified ?? null,
    };
};

/**
 * Set after the browser's own props, so a caller cannot claim it. Synchronous, so the event is
 * logged before the first await.
 */
export const withInternalEng = (
    incoming: Record<string, unknown>,
    user: InternalEngUser | null | undefined,
    list: readonly string[],
): Record<string, unknown> => ({ ...incoming, internal_eng: isInternalEng(user, list) });
