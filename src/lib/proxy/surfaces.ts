/**
 * Next.js hands a route its segments decoded, so `%2E%2E` arrives as `..` and `%2F` as `/`, and
 * `fetch` would resolve either against the surface's prefix. Check this before the upstream URL is
 * built.
 */
export const isForwardablePath = (segments: readonly string[]): boolean =>
    segments.every((segment) => segment !== '.' && segment !== '..' && !/[/\\]/.test(segment));

/**
 * Undefined when isForwardablePath refuses the segments. Each is encoded again, since Next.js
 * decodes once: `%252e%252e` arrives as `%2e%2e`, which `fetch` would read as `..`, and `%3F` or
 * `%23` would start a query or fragment.
 */
export const forwardablePath = (segments: readonly string[]): string | undefined =>
    isForwardablePath(segments)
        ? segments.map((segment) => `/${encodeURIComponent(segment)}`).join('')
        : undefined;
