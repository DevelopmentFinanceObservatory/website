/**
 * The embed code the Share dialog and a Library artifact's Embed copy: the
 * share's `/embed/<id>` frame, then plain lines of text after `</iframe>`
 * that a host page keeps in its own HTML, so a crawler or text reader of
 * that page reads what the frame shows (`/embed` is noindex), then the
 * `/embed.js` host script, which resizes the frame to the height the embed
 * posts (src/lib/studio/embedScript.ts) on a host page that runs it. The
 * script's tag names the site's origin in `data-origin`, which the script
 * reads before its own address, so a host that rewrites script addresses
 * still resizes the frame. Both take their lines from
 * `GET /api/share/<id>/embed-fallback` (src/lib/studio/embedFallback.ts).
 *
 * Pure, with no React or `@/` imports, so `node --test` loads it.
 */

import type { ShareMode } from '../chat/shareMode.ts';
import { SITE_ORIGIN } from '../site.ts';

/** The text after the frame: each line a paragraph, then one paragraph of
 *  links. A link's `href` is a path on the site, starting with one `/`.
 *  `complete` is false while a card the embed draws could not be read, so a
 *  later answer can hold more. */
export type EmbedFallback = {
    lines: string[];
    links: { label: string; href: string }[];
    complete: boolean;
};

/** The link to the page a share is cited by, at `path`: "Data and sources"
 *  for a snapshot and for a live share that has `ended`, "Latest data" for any
 *  other live share. */
export const embedPageLink = (
    mode: ShareMode,
    path: string,
    ended = false,
): EmbedFallback['links'][number] => ({
    label: mode === 'snapshot' || ended ? 'Data and sources' : 'Latest data',
    href: path,
});

/** The text after the frame while the cards it states are unread: the link
 *  to the page at `path` alone, not complete. The Share dialog shows it
 *  until the route answers and when the route fails, and a Library page
 *  when it could not read its share, so the code always links to its page. */
export const embedPageFallback = (mode: ShareMode, path: string): EmbedFallback => ({
    lines: [],
    links: [embedPageLink(mode, path)],
    complete: false,
});

/** The route that answers the text after share `id`'s embed frame. */
export const embedFallbackPath = (id: string): string =>
    `/api/share/${encodeURIComponent(id)}/embed-fallback`;

const ENTITIES: Record<string, string> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
};

/** `text` safe in HTML text and in a double-quoted attribute. */
export const escapeHtml = (text: string): string =>
    text.replace(/[&<>"']/g, (char) => ENTITIES[char] ?? char);

/**
 * The code for share `id`, framed from `origin` and titled `title`, with
 * `fallback`'s lines and links after the frame when given, and the host
 * script from `origin` last. Every value is escaped once, and each link is
 * made absolute on `SITE_ORIGIN`, as the share's citable address is, so the
 * code names the production page from whatever host served the page it was
 * copied from. The frame is full width and `height` CSS pixels tall,
 * rounded. The embed fills
 * whatever height it is given, so `height` is the one the content needs:
 * 640 by default, as Studio's Share dialog gives. The Library gives the
 * height the frame takes on another page (embedCodeHeight in
 * lib/studio/embedHeight).
 */
export const embedSnippet = ({
    origin,
    id,
    title,
    fallback,
    height = 640,
}: {
    origin: string;
    id: string;
    title: string;
    fallback?: EmbedFallback | null;
    height?: number;
}): string => {
    const src = `${origin}/embed/${encodeURIComponent(id)}`;
    const frame = `<iframe src="${escapeHtml(src)}" width="100%" height="${Math.round(height)}" style="border:0" title="${escapeHtml(title)}"></iframe>`;
    const script = `<script async src="${escapeHtml(`${origin}/embed.js`)}" data-origin="${escapeHtml(origin)}"></script>`;
    const lines = (fallback?.lines ?? []).map((line) => `<p>${escapeHtml(line)}</p>`);
    const links = (fallback?.links ?? []).map(
        ({ label, href }) =>
            `<a href="${escapeHtml(new URL(href, SITE_ORIGIN).href)}">${escapeHtml(label)}</a>`,
    );

    return [
        frame,
        ...lines,
        ...(links.length ? [`<p>${links.join(' &middot; ')}</p>`] : []),
        script,
    ].join('\n');
};

const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';

// Any origin serves to resolve a path against: a path that stays on one
// stays on every other.
export const PATH_BASE = 'https://site.invalid';

// A path on the site: it starts with `/` and resolves on the origin it is
// read against. The URL parser drops tabs and newlines and reads `\` as
// `/`, so `/\host` and `/<tab>/host` name another host and are refused.
const isSitePath = (value: unknown): value is string => {
    if (!isText(value) || !value.startsWith('/')) {
        return false;
    }

    try {
        return new URL(value, PATH_BASE).origin === PATH_BASE;
    } catch {
        return false;
    }
};

/** The fallback in `body`, a parsed answer of the fallback route, or null
 *  when it is not one or a link's `href` is not a path on the site. */
export const embedFallbackOf = (body: unknown): EmbedFallback | null => {
    if (typeof body !== 'object' || body === null) {
        return null;
    }

    const { lines, links, complete } = body as Record<string, unknown>;

    if (
        !Array.isArray(lines) ||
        !Array.isArray(links) ||
        !lines.every(isText) ||
        typeof complete !== 'boolean'
    ) {
        return null;
    }

    const named = links.flatMap((link: unknown) => {
        if (typeof link !== 'object' || link === null) {
            return [];
        }

        const { label, href } = link as Record<string, unknown>;

        return isText(label) && isSitePath(href) ? [{ label, href }] : [];
    });

    return named.length === links.length ? { lines, links: named, complete } : null;
};

/** Whether the dialog asks the fallback route again after `fallback`, its
 *  last answer: after a failed ask (null) and an answer that is not
 *  `complete`. */
export const asksAgain = (fallback: EmbedFallback | null): boolean => !fallback?.complete;

/** What a panel showing text `shown` says of it: nothing for `complete`
 *  text; `asking` while an ask of the route is in flight or none has ended
 *  yet, which covers the first render before the ask starts; `unread` once
 *  an ask has ended, failed or answered short, and none is in flight. */
export const embedTextNotice = (
    shown: EmbedFallback,
    ask: { asking: boolean; settled: boolean },
): 'asking' | 'unread' | null => {
    if (shown.complete) {
        return null;
    }

    return ask.asking || !ask.settled ? 'asking' : 'unread';
};
