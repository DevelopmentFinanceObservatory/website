import sax from 'sax';

/**
 * The SVG files a `figure` fence names (remark.ts), parsed, checked and
 * written out again for inlining in a page. An inlined SVG runs in the page's
 * own origin, so the file is parsed as XML and only an allowlisted tree is
 * written back: SVG drawing elements, their presentation attributes, `#id`
 * references within the file, and style text that loads and runs nothing.
 * Anything outside the allowlist refuses the file with an error naming it.
 *
 * A page holds both drawings of a figure, and may hold several figures, so
 * every id in a file and every reference to one takes a prefix unique to
 * that drawing on the page.
 */

/** The largest SVG file a page inlines. */
export const FIGURE_SVG_MAX_BYTES = 1024 * 1024;

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
const XLINK_NAMESPACE = 'http://www.w3.org/1999/xlink';

// Drawing, text, paint server, clipping and filter elements. Script,
// foreignObject, image, a, animation elements and feImage load or run
// something, so they are absent.
const ELEMENTS = new Set([
    'svg',
    'g',
    'defs',
    'title',
    'desc',
    'style',
    'symbol',
    'use',
    'path',
    'rect',
    'circle',
    'ellipse',
    'line',
    'polyline',
    'polygon',
    'text',
    'tspan',
    'textPath',
    'clipPath',
    'mask',
    'pattern',
    'marker',
    'linearGradient',
    'radialGradient',
    'stop',
    'filter',
    'feBlend',
    'feColorMatrix',
    'feComponentTransfer',
    'feComposite',
    'feDropShadow',
    'feFlood',
    'feFuncA',
    'feFuncB',
    'feFuncG',
    'feFuncR',
    'feGaussianBlur',
    'feMerge',
    'feMergeNode',
    'feMorphology',
    'feOffset',
]);

// Attributes whose value is free text, written back as it is.
const TEXT_ATTRIBUTES = new Set([
    'class',
    'role',
    'lang',
    'xml:lang',
    'xml:space',
    'aria-hidden',
    'aria-label',
]);

// Attributes whose value is a list of ids in the file.
const ID_LIST_ATTRIBUTES = new Set(['aria-labelledby', 'aria-describedby']);

// Attributes whose value is one `#id` in the file.
const HREF_ATTRIBUTES = new Set(['href', 'xlink:href']);

// Geometry and presentation attributes, whose values are checked as CSS
// values: `url(#id)` is the only reference they may hold.
const VALUE_ATTRIBUTES = new Set([
    'style',
    'transform',
    'transform-origin',
    'viewBox',
    'preserveAspectRatio',
    'version',
    'x',
    'y',
    'x1',
    'y1',
    'x2',
    'y2',
    'cx',
    'cy',
    'r',
    'rx',
    'ry',
    'fx',
    'fy',
    'fr',
    'dx',
    'dy',
    'width',
    'height',
    'd',
    'points',
    'pathLength',
    'rotate',
    'textLength',
    'lengthAdjust',
    'startOffset',
    'method',
    'spacing',
    'side',
    'offset',
    'gradientUnits',
    'gradientTransform',
    'spreadMethod',
    'patternUnits',
    'patternContentUnits',
    'patternTransform',
    'clipPathUnits',
    'maskUnits',
    'maskContentUnits',
    'markerWidth',
    'markerHeight',
    'markerUnits',
    'refX',
    'refY',
    'orient',
    'filterUnits',
    'primitiveUnits',
    'in',
    'in2',
    'result',
    'stdDeviation',
    'mode',
    'operator',
    'k1',
    'k2',
    'k3',
    'k4',
    'type',
    'values',
    'tableValues',
    'slope',
    'intercept',
    'amplitude',
    'exponent',
    'radius',
    'fill',
    'fill-opacity',
    'fill-rule',
    'stroke',
    'stroke-width',
    'stroke-linecap',
    'stroke-linejoin',
    'stroke-dasharray',
    'stroke-dashoffset',
    'stroke-miterlimit',
    'stroke-opacity',
    'opacity',
    'color',
    'display',
    'visibility',
    'overflow',
    'clip-path',
    'clip-rule',
    'mask',
    'filter',
    'marker-start',
    'marker-mid',
    'marker-end',
    'stop-color',
    'stop-opacity',
    'flood-color',
    'flood-opacity',
    'color-interpolation',
    'color-interpolation-filters',
    'font-family',
    'font-size',
    'font-style',
    'font-variant',
    'font-weight',
    'letter-spacing',
    'word-spacing',
    'text-anchor',
    'text-decoration',
    'dominant-baseline',
    'alignment-baseline',
    'baseline-shift',
    'writing-mode',
    'paint-order',
    'vector-effect',
    'shape-rendering',
    'text-rendering',
    'pointer-events',
    'mix-blend-mode',
    'isolation',
]);

const DATA_ATTRIBUTE = /^data-[a-z0-9-]+$/;

const ID = /^[A-Za-z_][\w-]*$/;

// CSS functions a value or a rule may call. `url()` is allowed with a
// `#id` alone; every other function that loads something is absent.
const CSS_FUNCTIONS = new Set([
    'url',
    'var',
    'calc',
    'min',
    'max',
    'clamp',
    'rgb',
    'rgba',
    'hsl',
    'hsla',
    'hwb',
    'lab',
    'lch',
    'oklab',
    'oklch',
    'color',
    'color-mix',
    'light-dark',
    'cubic-bezier',
    'steps',
    'linear',
    'translate',
    'translatex',
    'translatey',
    'scale',
    'scalex',
    'scaley',
    'rotate',
    'skew',
    'skewx',
    'skewy',
    'matrix',
    'not',
    'is',
    'where',
    'nth-child',
    'nth-last-child',
    'nth-of-type',
    'nth-last-of-type',
    'blur',
    'brightness',
    'contrast',
    'drop-shadow',
    'grayscale',
    'hue-rotate',
    'invert',
    'saturate',
    'sepia',
]);

// At-rules a `<style>` element may hold.
const AT_RULES = new Map<string, 'rules' | 'keyframes'>([
    ['media', 'rules'],
    ['supports', 'rules'],
    ['keyframes', 'keyframes'],
]);

const REFUSED_CSS: [RegExp, string][] = [
    [/\\/, 'a CSS escape'],
    [/@import/i, '@import'],
    [/javascript:/i, 'a javascript: URL'],
    [/expression\s*\(/i, 'a CSS expression()'],
    [/behavior/i, 'a CSS behavior'],
    [/-moz-binding/i, 'a CSS -moz-binding'],
];

const URL_REFERENCE = /^url\(\s*(["']?)#([A-Za-z_][\w-]*)\1\s*\)/i;

const escapeText = (text: string): string =>
    text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const escapeAttribute = (text: string): string => escapeText(text).replace(/"/g, '&quot;');

class SvgRefusal extends Error {}

const refuse = (what: string): never => {
    throw new SvgRefusal(what);
};

type Context = { prefix: string; references: Set<string> };

/** CSS text with its comments removed and each `url(#id)` given the
 *  drawing's prefix. Refuses any function outside CSS_FUNCTIONS, a `url()`
 *  that is not a `#id`, and the patterns in REFUSED_CSS. */
const checkCss = (css: string, context: Context): string => {
    if (/\/\*(?![\s\S]*?\*\/)/.test(css)) {
        refuse('an unclosed CSS comment');
    }

    const text = css.replace(/\/\*[\s\S]*?\*\//g, '');

    for (const [pattern, what] of REFUSED_CSS) {
        if (pattern.test(text)) {
            refuse(what);
        }
    }

    for (const call of text.matchAll(/([-\w]+)\(/g)) {
        const name = call[1]!.toLowerCase();

        if (!CSS_FUNCTIONS.has(name)) {
            refuse(`the CSS function ${name}()`);
        }

        if (name === 'url' && !URL_REFERENCE.test(text.slice(call.index))) {
            refuse('a url() that is not a #id in the file');
        }
    }

    // Every url() is a #id by now, so each one is rewritten.
    return text.replace(
        new RegExp(URL_REFERENCE.source.slice(1), 'gi'),
        (_all: string, _quote: string, id: string) => {
            context.references.add(id);

            return `url(#${context.prefix}${id})`;
        },
    );
};

/** A `<style>` element's text: checkCss, then every `#id` in a selector
 *  given the drawing's prefix. Only style rules and @media, @supports and
 *  @keyframes blocks are allowed. */
const checkStylesheet = (css: string, context: Context): string => {
    const text = checkCss(css, context);
    const stack: ('rules' | 'keyframes' | 'declarations')[] = [];
    let out = '';
    let prelude = '';

    for (let index = 0; index < text.length; index += 1) {
        const char = text[index]!;
        const level = stack.at(-1) ?? 'rules';

        if (char === '"' || char === "'") {
            const end = text.indexOf(char, index + 1);

            if (end === -1) {
                refuse('an unclosed CSS string');
            }

            const string = text.slice(index, end + 1);

            if (level === 'declarations') {
                out += string;
            } else {
                prelude += string;
            }

            index = end;
            continue;
        }

        if (level === 'declarations') {
            if (char === '{') {
                refuse('a nested CSS rule');
            }

            if (char === '}') {
                stack.pop();
            }

            out += char;
            continue;
        }

        if (char === ';') {
            refuse('a CSS statement outside a rule');
        }

        if (char === '}') {
            if (prelude.trim() || !stack.length) {
                refuse('an unbalanced CSS block');
            }

            out += `${prelude}}`;
            prelude = '';
            stack.pop();
            continue;
        }

        if (char !== '{') {
            prelude += char;
            continue;
        }

        const atRule = /^\s*@([-\w]+)/.exec(prelude)?.[1]?.toLowerCase();

        if (atRule !== undefined) {
            const kind = level === 'rules' ? AT_RULES.get(atRule) : undefined;

            if (!kind) {
                refuse(`the CSS at-rule @${atRule}`);
            }

            stack.push(kind!);
            out += `${prelude}{`;
        } else {
            stack.push('declarations');
            out +=
                level === 'rules'
                    ? `${prelude.replace(/#([A-Za-z_][\w-]*)/g, `#${context.prefix}$1`)}{`
                    : `${prelude}{`;
        }

        prelude = '';
    }

    if (stack.length || prelude.trim()) {
        refuse('an unbalanced CSS block');
    }

    return out;
};

type SvgElement = { name: string; attributes: Record<string, string> };

/** The attributes of `element` as written back, checked and prefixed.
 *  The root's own name attributes give way to `className`, `role="img"`
 *  and `alt`. */
const writeAttributes = (
    element: SvgElement,
    root: { className: string; alt: string } | null,
    context: Context,
    ids: Set<string>,
): string => {
    const written: string[] = root
        ? [
              `class="${escapeAttribute(root.className)}"`,
              'role="img"',
              `aria-label="${escapeAttribute(root.alt)}"`,
          ]
        : [];

    for (const [name, value] of Object.entries(element.attributes)) {
        if (name === 'xmlns' || name.startsWith('xmlns:')) {
            const expected =
                name === 'xmlns'
                    ? SVG_NAMESPACE
                    : name === 'xmlns:xlink'
                      ? XLINK_NAMESPACE
                      : undefined;

            if (value !== expected) {
                refuse(`the namespace ${name}="${value}"`);
            }

            continue;
        }

        if (
            root &&
            ['class', 'role', 'aria-label', 'aria-labelledby', 'aria-describedby'].includes(name)
        ) {
            continue;
        }

        if (name === 'id') {
            if (!ID.test(value)) {
                refuse(`the id "${value}"`);
            }

            if (ids.has(value)) {
                refuse(`the id "${value}" twice`);
            }

            ids.add(value);
            written.push(`id="${context.prefix}${value}"`);
        } else if (TEXT_ATTRIBUTES.has(name) || DATA_ATTRIBUTE.test(name)) {
            written.push(`${name}="${escapeAttribute(value)}"`);
        } else if (ID_LIST_ATTRIBUTES.has(name)) {
            const list = value.trim().split(/\s+/);

            for (const id of list) {
                if (!ID.test(id)) {
                    refuse(`the ${name} "${value}"`);
                }

                context.references.add(id);
            }

            written.push(`${name}="${list.map((id) => `${context.prefix}${id}`).join(' ')}"`);
        } else if (HREF_ATTRIBUTES.has(name)) {
            const id = /^#([A-Za-z_][\w-]*)$/.exec(value.trim())?.[1];

            if (!id) {
                refuse(`the ${name} "${value}", which is not a #id in the file`);
            }

            context.references.add(id!);
            written.push(`${name}="#${context.prefix}${id}"`);
        } else if (VALUE_ATTRIBUTES.has(name)) {
            written.push(`${name}="${escapeAttribute(checkCss(value, context))}"`);
        } else {
            refuse(`the attribute ${name} on <${element.name}>`);
        }
    }

    return written.length ? ` ${written.join(' ')}` : '';
};

/**
 * `svg`, the text of the figure file `name`, as markup ready to sit in a
 * page: the root `<svg>` given `className`, `role="img"` and `alt` as its
 * `aria-label`, every id and reference prefixed with `idPrefix`, and only
 * allowlisted elements, attributes and style text written back. The XML
 * prolog, doctype and comments are dropped. Throws an error naming `name`
 * when the file is not well-formed XML, has a root other than one `<svg>`,
 * or holds anything outside the allowlist.
 */
export const sanitiseSvg = ({
    name,
    svg,
    idPrefix,
    className,
    alt,
}: {
    name: string;
    svg: string;
    idPrefix: string;
    className: string;
    alt: string;
}): string => {
    // Only XML's own entities; @types/sax predates the option.
    const options: sax.SAXOptions & { strictEntities: boolean } = { strictEntities: true };
    const parser = sax.parser(true, options);
    const context: Context = { prefix: idPrefix, references: new Set() };
    const ids = new Set<string>();
    const open: string[] = [];
    let out = '';
    let roots = 0;
    let styleText: string | null = null;

    const text = (value: string) => {
        if (styleText !== null) {
            styleText += value;
        } else if (open.length) {
            out += escapeText(value);
        } else if (value.trim()) {
            refuse('text outside the root element');
        }
    };

    parser.onerror = (error) => {
        throw new SvgRefusal(`XML that does not parse (${error.message.split('\n')[0]})`);
    };
    parser.ondoctype = (doctype) => {
        if (doctype.includes('[')) {
            refuse('a doctype with declarations');
        }
    };
    parser.onprocessinginstruction = ({ name: target }) => {
        if (target !== 'xml' || roots) {
            refuse(`the processing instruction <?${target}?>`);
        }
    };
    parser.onopentag = (tag) => {
        const element = tag as SvgElement;

        if (!open.length) {
            roots += 1;

            if (roots > 1) {
                refuse('a second root element');
            }

            if (element.name !== 'svg') {
                refuse(`the root element <${element.name}>, which is not <svg>`);
            }
        }

        if (!ELEMENTS.has(element.name)) {
            refuse(`the element <${element.name}>`);
        }

        if (styleText !== null) {
            refuse('an element inside <style>');
        }

        out += `<${element.name}${writeAttributes(
            element,
            open.length ? null : { className, alt },
            context,
            ids,
        )}>`;
        open.push(element.name);

        if (element.name === 'style') {
            styleText = '';
        }
    };
    parser.ontext = text;
    parser.oncdata = text;
    parser.onclosetag = (tag) => {
        if (tag === 'style' && styleText !== null) {
            out += escapeText(checkStylesheet(styleText, context));
            styleText = null;
        }

        open.pop();
        out += `</${tag}>`;
    };

    try {
        parser.write(svg).close();

        if (!roots) {
            refuse('no root element');
        }

        for (const reference of context.references) {
            if (!ids.has(reference)) {
                refuse(`a reference to #${reference}, which the file does not define`);
            }
        }
    } catch (error) {
        if (error instanceof SvgRefusal) {
            throw new Error(`the figure file ${name} holds ${error.message}`, { cause: error });
        }

        throw error;
    }

    return out;
};
