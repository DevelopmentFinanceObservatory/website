/**
 * The embed code the Share dialog and a Library artifact's Embed copy: the frame, then plain text
 * that a host page keeps in its HTML for crawlers and text readers (`/embed` is noindex), then the
 * `/embed.js` host script. The script's tag names the site's origin in `data-origin`, so a host
 * that rewrites script addresses still resizes the frame.
 *
 * No React or `@/` imports, so `node --test` loads it.
 */

import type { ShareMode } from '../chat/shareMode.ts';
import { SITE_ORIGIN } from '../site.ts';

/** A link's `href` is a path on the site, starting with one `/`. `complete` is false while a card
 *  the embed draws could not be read, so a later answer can say more. */
export type EmbedFallback = {
    lines: string[];
    links: { label: string; href: string }[];
    complete: boolean;
};

export const embedPageLink = (
    mode: ShareMode,
    path: string,
    ended = false,
): EmbedFallback['links'][number] => ({
    label: mode === 'snapshot' || ended ? 'Data and sources' : 'Latest data',
    href: path,
});

export const embedPageFallback = (mode: ShareMode, path: string): EmbedFallback => ({
    lines: [],
    links: [embedPageLink(mode, path)],
    complete: false,
});

export const embedFallbackPath = (id: string): string =>
    `/api/share/${encodeURIComponent(id)}/embed-fallback`;

const ENTITIES: Record<string, string> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
};

export const escapeHtml = (text: string): string =>
    text.replace(/[&<>"']/g, (char) => ENTITIES[char] ?? char);

/**
 * Links are absolute on `SITE_ORIGIN`, as the share's citable address is, so the code names the
 * production page from whatever host it was copied from.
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

// Any origin serves to resolve a path against: a path that stays on one stays on every other.
export const PATH_BASE = 'https://site.invalid';

// The URL parser drops tabs and newlines and reads `\` as `/`, so `/\host` and `/<tab>/host` name
// another host and are refused.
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

export const asksAgain = (fallback: EmbedFallback | null): boolean => !fallback?.complete;

export const embedTextNotice = (
    shown: EmbedFallback,
    ask: { asking: boolean; settled: boolean },
): 'asking' | 'unread' | null => {
    if (shown.complete) {
        return null;
    }

    return ask.asking || !ask.settled ? 'asking' : 'unread';
};
