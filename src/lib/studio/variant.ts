// No path-alias or server-only imports, so src/proxy.ts, db/event-export.ts and node --test import
// it directly.

export const STUDIO_VARIANTS = ['classic', 'prompt'] as const;

export type StudioVariant = (typeof STUDIO_VARIANTS)[number];

export const VARIANT_PARAM = 'studio';

export const VARIANT_COOKIE = 'studio_variant';

/** Anything but `classic` is `prompt`, so a visitor with no cookie gets the prompt layout. */
export const variantOf = (value: string | undefined): StudioVariant =>
    value === 'classic' ? 'classic' : 'prompt';

/** Off for any value but these, since every prompt request sends `hold_removals`, which a harness
 *  without it refuses. */
export const promptEnabled = (value: string | undefined): boolean =>
    ['true', '1', 'on', 'yes'].includes(value?.trim().toLowerCase() ?? '');

/** `classic` whatever the cookie says while the switch is off. */
export const pageVariant = (cookie: string | undefined, enabled: boolean): StudioVariant =>
    enabled ? variantOf(cookie) : 'classic';

/** A session cookie (no `maxAge`), scoped to the Studio pages. */
export type VariantCookie = {
    name: typeof VARIANT_COOKIE;
    value: StudioVariant;
    path: '/studio';
    sameSite: 'lax';
    secure: boolean;
};

export type VariantRedirect = { location: string; cookie: VariantCookie | null };

// The pages that render the Studio and read the cookie. A share always shows the classic layout.
const STUDIO_PAGE = /^\/studio(?:\/[^/]+)?$/;

/**
 * Drops the `studio` parameter, so the address bar and every copied link stay free of it. Any value
 * but `prompt` or `classic` leaves the cookie alone.
 */
export const variantRedirect = (
    pathname: string,
    search: string,
    { secure }: { secure: boolean },
): VariantRedirect | null => {
    if (!STUDIO_PAGE.test(pathname)) {
        return null;
    }

    const params = new URLSearchParams(search);

    if (!params.has(VARIANT_PARAM)) {
        return null;
    }

    const named = params.getAll(VARIANT_PARAM).at(-1);

    params.delete(VARIANT_PARAM);

    const rest = params.toString();
    const picked = STUDIO_VARIANTS.find((variant) => variant === named);

    return {
        location: rest ? `${pathname}?${rest}` : pathname,
        cookie: picked
            ? { name: VARIANT_COOKIE, value: picked, path: '/studio', sameSite: 'lax', secure }
            : null,
    };
};
