export type ReaderUser = { email: string; emailVerified: boolean };

export type ReaderDecision<TUser extends ReaderUser = ReaderUser> =
    | { kind: 'admitted'; user: TUser }
    | { kind: 'signed_out' }
    | { kind: 'email_not_verified'; user: TUser }
    | { kind: 'domain_not_allowed'; user: TUser };

export const REFUSAL_MESSAGES: Readonly<
    Record<Exclude<ReaderDecision['kind'], 'admitted'>, string>
> = {
    signed_out: 'Sign in to use the Graph Explorer.',
    email_not_verified:
        'The Graph Explorer needs a verified email address, and this account’s is not verified.',
    domain_not_allowed: 'The Graph Explorer is limited to team accounts.',
};

export const emptyAllowlistWarning = (domains: ReadonlySet<string>): string | null =>
    domains.size === 0
        ? 'GRAPH_EXPLORER_EMAIL_DOMAINS is unset or empty, so the Graph Explorer admits nobody.'
        : null;

export const parseEmailDomains = (value: string | undefined): ReadonlySet<string> =>
    new Set(
        (value ?? '')
            .split(',')
            .map((domain) => domain.trim().toLowerCase())
            .filter(Boolean),
    );

const ASCII_DOMAIN = /^[A-Za-z0-9.-]+$/;

/**
 * Null when the domain has anything but ASCII letters, digits, dots and hyphens. Checked before
 * lowercasing, since `toLowerCase` maps some non-ASCII letters to ASCII ones (the Kelvin sign to
 * `k`).
 */
const emailDomain = (email: string): string | null => {
    const at = email.lastIndexOf('@');
    const domain = at === -1 ? '' : email.slice(at + 1);

    return ASCII_DOMAIN.test(domain) ? domain.toLowerCase() : null;
};

/**
 * The domain must match exactly, so a subdomain or a longer name that ends in an allowlisted one is
 * refused.
 */
export const decideReader = <TUser extends ReaderUser>(
    user: TUser | null,
    domains: ReadonlySet<string>,
): ReaderDecision<TUser> => {
    if (!user) {
        return { kind: 'signed_out' };
    }

    if (!user.emailVerified) {
        return { kind: 'email_not_verified', user };
    }

    const domain = emailDomain(user.email);

    return domain !== null && domains.has(domain)
        ? { kind: 'admitted', user }
        : { kind: 'domain_not_allowed', user };
};
