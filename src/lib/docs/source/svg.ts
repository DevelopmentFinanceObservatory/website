/**
 * The SVG files a `figure` fence names (remark.ts), checked and prepared for
 * inlining in a page by DocsFigure. An inlined SVG runs in the page's own
 * origin, so one that can run script is refused.
 */

/** The largest SVG file a page inlines. */
export const FIGURE_SVG_MAX_BYTES = 1024 * 1024;

// Numeric character references decode before the browser parses an attribute
// value, so `&#106;avascript:` is checked as `javascript:`.
const decodeReferences = (text: string): string =>
    text
        .replace(/&#x([\da-f]+);?/gi, (_all, hex: string) =>
            String.fromCodePoint(Math.min(parseInt(hex, 16), 0x10ffff)),
        )
        .replace(/&#(\d+);?/g, (_all, decimal: string) =>
            String.fromCodePoint(Math.min(Number(decimal), 0x10ffff)),
        );

const REFUSED: [RegExp, string][] = [
    [/<\s*script\b/i, 'a <script> element'],
    [/<\s*foreignObject\b/i, 'a <foreignObject> element'],
    [/[\s"'/]on[a-z]+\s*=/i, 'an on* attribute'],
    [/javascript\s*:/i, 'a javascript: URL'],
];

/** Throws an error naming `name` when `svg` holds a `<script>` or
 *  `<foreignObject>` element, an `on*` attribute or a `javascript:` URL. */
export const refuseUnsafeSvg = (name: string, svg: string): void => {
    const text = decodeReferences(svg);

    for (const [pattern, what] of REFUSED) {
        if (pattern.test(text)) {
            throw new Error(`the figure file ${name} holds ${what}, which a page does not inline`);
        }
    }
};

const escapeAttribute = (text: string): string =>
    text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** `svg` ready to sit in a page: the XML prolog and doctype dropped, the root
 *  given `className`, `role="img"` and `alt` as its `aria-label` (in place of
 *  any `aria-labelledby`, whose ids two inlined files would share). Throws an
 *  error naming `name` when the file has no root element. */
export const prepareSvg = (name: string, svg: string, className: string, alt: string): string => {
    const body = svg.replace(/^\s*(?:<\?xml[^>]*\?>|<!DOCTYPE[^>]*>|<!--[\s\S]*?-->|\s)*/i, '');
    const root = /^<svg\b([^>]*)>/i.exec(body);

    if (!root) {
        throw new Error(`the figure file ${name} does not start with an <svg> element`);
    }

    const attributes = root[1]!.replace(
        /\s(?:class|role|aria-label|aria-labelledby)\s*=\s*(?:"[^"]*"|'[^']*')/gi,
        '',
    );

    return `<svg class="${className}" role="img" aria-label="${escapeAttribute(alt)}"${attributes}>${body.slice(root[0].length)}`;
};
