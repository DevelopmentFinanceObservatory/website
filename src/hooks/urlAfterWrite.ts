/**
 * The URL a write of `serialized` under `key` leads to, or null when the
 * param already holds that value. Compared as parsed values, since
 * `URLSearchParams` re-encodes a space as `+` and the hrefs of an unchanged
 * param would differ. A write also sets each `alongside` param, so the URL
 * it leads to names them too.
 */
export const urlAfterWrite = (
    href: string,
    key: string,
    serialized: string | null,
    alongside: Record<string, string> = {},
): URL | null => {
    const url = new URL(href);

    if ((url.searchParams.get(key) || null) === (serialized || null)) {
        return null;
    }

    if (serialized) {
        url.searchParams.set(key, serialized);
    } else {
        url.searchParams.delete(key);
    }

    for (const [name, value] of Object.entries(alongside)) {
        url.searchParams.set(name, value);
    }

    return url;
};
