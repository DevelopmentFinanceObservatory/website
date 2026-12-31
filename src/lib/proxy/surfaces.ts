/**
 * Whether a catch-all route's path segments stay below its surface once
 * forwarded. Next.js hands a route its segments decoded, so `%2E%2E` arrives
 * as `..` and `%2F` as `/`, and `fetch` would resolve either against the
 * surface's prefix. A segment that is `.` or `..`, or holds `/` or `\`, is
 * refused before the upstream URL is built.
 */
export const isForwardablePath = (segments: readonly string[]): boolean =>
    segments.every((segment) => segment !== '.' && segment !== '..' && !/[/\\]/.test(segment));

/**
 * The path a route's decoded segments take below its surface upstream, each
 * segment encoded again, or undefined when isForwardablePath refuses them.
 * Next.js decodes a segment once, so `%252e%252e` arrives as `%2e%2e`, which
 * `fetch` would read as `..` if spliced in raw, and `%3F` or `%23` arrives as
 * `?` or `#`, which would start a query or fragment.
 */
export const forwardablePath = (segments: readonly string[]): string | undefined =>
    isForwardablePath(segments)
        ? segments.map((segment) => `/${encodeURIComponent(segment)}`).join('')
        : undefined;
