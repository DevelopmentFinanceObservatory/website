const GMAIL_DOMAINS = new Set(['gmail.com', 'googlemail.com']);

/**
 * The `+tag` variants of an address, and for Gmail the dotted ones, reach one inbox, so they share
 * its limits.
 */
export const inboxOf = (email: string): string => {
    const normalised = email.trim().toLowerCase();
    const at = normalised.lastIndexOf('@');
    const domain = normalised.slice(at + 1);
    const local = normalised.slice(0, at).split('+')[0]!;

    return GMAIL_DOMAINS.has(domain)
        ? `${local.replaceAll('.', '')}@gmail.com`
        : `${local}@${domain}`;
};
