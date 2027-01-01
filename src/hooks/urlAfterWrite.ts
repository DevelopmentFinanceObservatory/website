/**
 * Null when the param already has that value. Compares parsed values, since `URLSearchParams`
 * re-encodes a space as `+` and the hrefs would differ.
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
