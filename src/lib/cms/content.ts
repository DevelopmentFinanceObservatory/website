/**
 * The editable copy of the site and the checks a Sanity document passes
 * before the site shows it. The site reads three documents, each with one
 * reader (`readDocument`), and every funder's document, each through the
 * reader of its collection (`readItem`). A reader returns the copy, or refuses
 * the whole document and names the first field that fails and why, so a
 * document shows as an editor published it or not at all. The copy file
 * (src/lib/cms/test/fixtures/copy.ndjson) holds a version of each that
 * passes.
 *
 * Pure, with no imports, so client components, the Studio (cms/schemaTypes)
 * and `node --test` can load it.
 */

/** A run of text, linked when `href` is set. */
export type Span = { text: string; href?: string };

export type HeroCopy = {
    /** The headline as desktop and tablet break it. */
    lines: string[];
    /** The headline as a phone breaks it. */
    phoneLines: string[];
    description: string;
    scrollLabel: string;
    /** Where the button leads: an anchor of the page or a path of the site. */
    scrollHref: string;
    credit: { label: string; href: string };
};

/** A link of the menus. `href` is a path of the site, an https address, or a
 *  mailto address. `key` is the entry's Sanity `_key`. */
export type NavLink = { key: string; label: string; href: string };

/**
 * A group of the navigation: a column of the footer and, when `header` is
 * set, a menu of the header. A link shows in that menu when its own `header`
 * is set. A `docs` group has no links of its own and lists the docs areas
 * and the action row of src/lib/docs/nav.
 */
export type NavGroup = {
    key: string;
    label: string;
    header: boolean;
    docs: boolean;
    links: (NavLink & { header: boolean })[];
};

export type Navigation = {
    groups: NavGroup[];
    /** The header's buttons, one or two, in their order. */
    buttons: NavLink[];
    /** The links of the footer's bottom row. */
    legal: NavLink[];
};

/** A page's title and description for search engines and previews. */
export type Seo = { title: string; description: string };

/** A funder: its name, which is also its logo's alternative text, its
 *  logo, and the address its logo leads to. `key` is its document's id. */
export type Partner = { key: string; name: string; logo: SiteImage; href: string; order: number };

export type SiteCopy = {
    /** The home page, by module. */
    home: { hero: HeroCopy; seo: Seo };
    /** The title of a page that sets none of its own, and the description
     *  of one that sets none, or null while the settings hold none. */
    seo: Seo | null;
    nav: Navigation;
    /** The footer's funder statement. */
    attribution: Span[];
    contactEmail: string;
    /** The footer's call to write in, and the label of its button. */
    contactHeading: string;
    contactLabel: string;
    /** The image a link to a page without its own shows, or null for the
     *  card the site draws (src/app/opengraph-image.tsx). */
    shareImage: SiteImage | null;
    /** The funders, in their order. */
    partners: Partner[];
};

/** The ids of the documents the site reads, which are also their types. */
export const DOCUMENT_IDS = ['homePage', 'navigation', 'siteSettings'] as const;

export type DocumentId = (typeof DOCUMENT_IDS)[number];

/** The types the site reads every published document of, each a
 *  collection an editor adds to and deletes from. */
export const COLLECTION_TYPES = ['partner'] as const;

export type CollectionType = (typeof COLLECTION_TYPES)[number];

/** A collection's item as its reader returns it. */
export type Items = { partner: Partner };

/** Each document's copy as its reader returns it, and each collection's
 *  items in no order. */
export type Copies = {
    homePage: SiteCopy['home'];
    navigation: Navigation;
    siteSettings: Pick<
        SiteCopy,
        'attribution' | 'contactEmail' | 'contactHeading' | 'contactLabel' | 'seo' | 'shareImage'
    >;
} & { [Type in CollectionType]: Items[Type][] };

/** Why a field fails: it is absent or blank, of another type or shape, past
 *  its length, holds more items than its place has room for, holds an
 *  address, a combination, or a kind of file the site does not show, or is
 *  an image smaller than its box. */
export type RefusalReason =
    'missing' | 'malformed' | 'too-long' | 'too-many' | 'not-allowed' | 'too-small';

/** The first field of a document that fails, as a path into the document
 *  such as `hero.lines[1]` or `groups[0].links[2].href`. */
export type Refusal = { field: string; reason: RefusalReason };

export type Read<T> = { ok: true; copy: T } | { ok: false; refusal: Refusal };

/**
 * The bounds of each field. The Studio imports them for its validation
 * (cms/schemaTypes), and the readers enforce them again.
 *
 * The hero's panel has a fixed height on desktop, measured at 1440 by 900 and
 * 1280 by 720: two rows of headline fit above an introduction of five lines,
 * and a third row or a longer introduction is cut off at the top. A line of
 * `heroLine` average letters stays on one row there, and a line of wide ones
 * can wrap. On a tablet and a phone the panel grows with its text, so the
 * phone's own lines have looser bounds.
 */
export const LIMITS = {
    heroLines: 2,
    heroLine: 20,
    heroPhoneLines: 4,
    heroPhoneLine: 16,
    description: 240,
    /** The hero's button and credit. */
    label: 40,
    /** A link of a menu or of the footer. A row of the header's dropdown
     *  holds this many letters on one line. */
    navLabel: 18,
    /** A group's label and a header button's. The header sets them on one
     *  row beside its logo, which leaves this much room on a tablet. */
    headerLabel: 14,
    /** The footer lays its groups out as columns, and the header holds two
     *  menus beside its logo. */
    navGroups: 4,
    headerGroups: 2,
    navLinks: 8,
    headerButtons: 2,
    legalLinks: 4,
    contactHeading: 180,
    seoTitle: 70,
    seoDescription: 300,
    attribution: 600,
    email: 120,
    /** An image's alternative text, and a funder's name. */
    alt: 150,
    /** The funders the footer shows. Its left column has a fixed height on
     *  desktop, and two wide logos fill a row. */
    partners: 6,
    href: 2048,
} as const;

/** One read for every page: the published documents the site reads, whole. */
export const SITE_COPY_QUERY = `*[_id in ${JSON.stringify(DOCUMENT_IDS)} || _type in ${JSON.stringify(COLLECTION_TYPES)}]`;

// The API version is a date Sanity keeps answering as it did on that day.
const API_VERSION = 'v2025-02-19';

/** The query's address on the live API, for the published documents. The
 *  API CDN is left out because it can answer with a document as it was
 *  before its last publish. */
export const queryUrl = (
    { projectId, dataset }: { projectId: string; dataset: string },
    query: string,
): string =>
    `https://${projectId}.api.sanity.io/${API_VERSION}/data/query/${dataset}?${new URLSearchParams({
        query,
        perspective: 'published',
    })}`;

const EMAIL = /^[^\s@<>"?#%&:,;]+@[^\s@<>"?#%&:,;]+\.[^\s@<>"?#%&:,;]+$/;

/** The trimmed string, or null when it holds no letter or digit, is too
 *  long, or is another type. */
export const text = (value: unknown, max: number): string | null => {
    if (typeof value !== 'string') {
        return null;
    }

    const trimmed = value.trim();

    return /[\p{L}\p{N}]/u.test(trimmed) && trimmed.length <= max ? trimmed : null;
};

/**
 * The address as written when it is an absolute https address with a host
 * and no credentials, or null. `https:example.org` parses as a URL, and a
 * browser resolves it against the page, so the two slashes are required.
 */
export const link = (value: unknown): string | null => {
    const address = typeof value === 'string' ? value.trim() : '';

    if (address.length > LIMITS.href || !/^https:\/\//i.test(address) || !URL.canParse(address)) {
        return null;
    }

    const { username, password } = new URL(address);

    return username === '' && password === '' ? address : null;
};

/** An https address that does not lead to the Library, for a link that
 *  shows whether the Library is open or not (isLibraryHref). */
export const outward = (value: unknown): string | null => {
    const address = link(value);

    return address && !isLibraryHref(address) ? address : null;
};

/** The anchors a page's hero button may lead to, by document type, each
 *  the id of a section of that page. `CreateCanvas` holds `content`, the
 *  first section of the home page. */
export const HERO_ANCHORS = {
    homePage: ['#content'],
} as const satisfies Record<string, readonly string[]>;

/** The anchors the hero button of a document of `type` may lead to, none
 *  for a type HERO_ANCHORS does not list. */
export const heroAnchorsOf = (type: string): readonly string[] =>
    Object.hasOwn(HERO_ANCHORS, type) ? HERO_ANCHORS[type as keyof typeof HERO_ANCHORS] : [];

/** Where a hero's button may lead: one of its page's anchors, since a button
 *  to an anchor the page does not hold does nothing, or a path of the site
 *  without a fragment, other than the Library. The button draws a downward
 *  arrow, which does not fit a link that opens another website in a new
 *  tab. */
export const target = (value: unknown, anchors: readonly string[]): string | null => {
    const written = typeof value === 'string' ? value.trim() : '';

    if (written.startsWith('#')) {
        return anchors.includes(written) ? written : null;
    }

    const read = path(written);

    return read && !read.includes('#') && !isLibraryHref(read) ? read : null;
};

/** A path of the site as written, or null: one leading slash, then no
 *  space, quote, angle bracket or backslash. `//host` is another site. A
 *  browser resolves a `.` or `..` segment before it asks, and the server
 *  decodes `%6c` to `l` before it matches a route, so a path that holds
 *  either names another page, and the checks on a path would miss it. */
export const path = (value: unknown): string | null => {
    const written = typeof value === 'string' ? value.trim() : '';

    if (written.length > LIMITS.href || !/^\/(?!\/)[^\s<>"\\]*$/.test(written)) {
        return null;
    }

    const pathname = written.split(/[?#]/)[0] ?? '';

    return !pathname.includes('%') && new URL(written, 'https://site.invalid').pathname === pathname
        ? written
        : null;
};

/** A plain address with one `@` and a dotted host, or null. The characters
 *  that start a query, a fragment, an escape or a scheme are refused, since
 *  the address is set after `mailto:` as written. */
export const email = (value: unknown): string | null => {
    const read = text(value, LIMITS.email);

    return read && EMAIL.test(read) ? read : null;
};

// The site's own host, which SITE_ORIGIN in src/lib/site.ts also names.
// content.ts has no imports, so it holds its own copy.
const SITE_HOST = 'developmentfinance.org';

/**
 * The page of this site an address leads to, without its query or fragment:
 * the path of a path, the decoded path of an https address on the site's own
 * host, and null for any other address.
 */
export const sitePathOf = (href: string): string | null => {
    if (href.startsWith('/')) {
        return href.split(/[?#]/)[0] ?? '';
    }

    if (!URL.canParse(href)) {
        return null;
    }

    const { protocol, hostname, pathname } = new URL(href);
    // `developmentfinance.org.` names the same host.
    const host = hostname.replace(/\.$/, '');

    if (protocol !== 'https:' || (host !== SITE_HOST && host !== `www.${SITE_HOST}`)) {
        return null;
    }

    // The server decodes `%6c` to `l` before it matches a route.
    try {
        return decodeURIComponent(pathname);
    } catch {
        return pathname;
    }
};

/**
 * Whether an address leads to the Library, whatever its query or fragment,
 * written as a path or as a full address on the site's host. The Library
 * shows only while LIBRARY_ENABLED is on, which the footer asks the server,
 * so a link to it belongs in a group and nowhere else.
 */
export const isLibraryHref = (href: string): boolean => {
    const pathname = sitePathOf(href);

    return pathname === '/library' || (pathname?.startsWith('/library/') ?? false);
};

/** The characters an editor typed into the funder statement: its blocks'
 *  spans, without the space the site sets between two blocks. The Studio
 *  counts with the same function. */
export const attributionLength = (blocks: unknown): number =>
    (Array.isArray(blocks) ? blocks : [])
        .map((block) => (isRecord(block) ? block : {}))
        .reduce(
            (sum, block) =>
                sum +
                (Array.isArray(block.children) ? block.children : []).reduce(
                    (inner: number, child: unknown) =>
                        inner +
                        (isRecord(child) && typeof child.text === 'string' ? child.text.length : 0),
                    0,
                ),
            0,
        );

/**
 * What an image field takes: the box the site draws it in, in pixels at the
 * largest size the site draws it, the formats it takes as Sanity names them,
 * whether it carries alternative text, and how the image meets the box. A
 * `cover` image fills the box and is cut to its ratio, as a photograph is.
 * A `contain` image shows whole, as large as fits in the box, as a logo
 * does. The image of a field without alternative text only decorates.
 */
export type ImageRule = {
    width: number;
    height: number;
    formats: readonly string[];
    alt: boolean;
    fit: 'cover' | 'contain';
};

/** An image as a page draws it: its address on this site, its size, and
 *  its alternative text, empty for an image that only decorates. A `cover`
 *  image has the box's size and a `contain` image its own, scaled to fit the
 *  box. A raster image arrives cut and scaled, and an SVG as uploaded, for
 *  the page to fit into that size. */
export type SiteImage = { src: string; width: number; height: number; alt: string };

/** The path the site serves Sanity's images from (src/app/cms-images), so a
 *  page makes no request to Sanity's CDN. */
export const IMAGE_PATH = '/cms-images';

/** The raster formats an image field may take, as Sanity names them. A
 *  field may take `svg` as well. */
export const RASTER_FORMATS: readonly string[] = ['jpg', 'png', 'webp'];

/** A funder's logo, drawn whole on the footer's dark ground in a format
 *  that keeps transparency, in a box of 160 by 40 at three times the
 *  footer's scale. */
export const PARTNER_LOGO: ImageRule = {
    width: 480,
    height: 120,
    formats: ['png', 'webp', 'svg'],
    alt: false,
    fit: 'contain',
};

/** The image a link to the site shows where the page has none of its own,
 *  at the size the link previews of Slack, LinkedIn, and X draw. Link
 *  previews draw no SVG. */
export const SHARE_IMAGE: ImageRule = {
    width: 1200,
    height: 630,
    formats: RASTER_FORMATS,
    alt: false,
    fit: 'cover',
};

/** An uploaded image: its file on Sanity's CDN, its size, and its format. */
export type Asset = { file: string; width: number; height: number; format: string };

// Sanity names an image's file by its hash, its size, and its format.
const ASSET_FILE = /^([A-Za-z0-9]+)-([1-9]\d{0,4})x([1-9]\d{0,4})\.([a-z0-9]+)$/;

const assetOfFile = (file: string): Asset | null => {
    const match = ASSET_FILE.exec(file);

    return match
        ? { file, width: Number(match[2]), height: Number(match[3]), format: match[4] ?? '' }
        : null;
};

/** An uploaded image by its asset's id, such as `image-<hash>-1200x800-jpg`,
 *  which holds its size and format, or null. */
export const assetOf = (ref: unknown): Asset | null => {
    const match = typeof ref === 'string' ? /^image-(.+)-([a-z0-9]+)$/.exec(ref) : null;

    return match ? assetOfFile(`${match[1]}.${match[2]}`) : null;
};

/** A part of an image, in pixels from its top left corner. */
type Rect = { x: number; y: number; width: number; height: number };

/** The query that asks Sanity's CDN for `rect` of an image, `width` pixels
 *  wide. */
const rectQuery = ({ x, y, width, height }: Rect, scaled: number): string =>
    `?rect=${x},${y},${width},${height}&w=${scaled}`;

/**
 * The address on Sanity's CDN that a file under IMAGE_PATH and its query
 * stand for, or null for a query the readers would not write. A raster image
 * asks for a part inside it, no wider than that part, and an SVG for the file
 * as uploaded. Next hands a route the query encoded again, each comma as
 * `%2C`, and that query must be the one the readers write.
 */
export const cdnImageUrl = (
    file: string,
    search: string,
    { projectId, dataset }: { projectId: string; dataset: string },
): string | null => {
    const asset = assetOfFile(file);
    const address = `https://cdn.sanity.io/images/${projectId}/${dataset}/${file}`;

    if (asset?.format === 'svg') {
        return search === '' ? address : null;
    }

    const query = search.replaceAll('%2C', ',');
    const match = /^\?rect=(\d+),(\d+),(\d+),(\d+)&w=(\d+)$/.exec(query);

    if (!asset || !RASTER_FORMATS.includes(asset.format) || !match) {
        return null;
    }

    const [x = 0, y = 0, width = 0, height = 0, scaled = 0] = match.slice(1).map(Number);
    const inside =
        width >= 1 &&
        height >= 1 &&
        x + width <= asset.width &&
        y + height <= asset.height &&
        scaled >= 1 &&
        scaled <= width;

    // A number with a leading zero is another spelling of the same query.
    return inside && query === rectQuery({ x, y, width, height }, scaled)
        ? `${address}${query}`
        : null;
};

// What a reader throws to refuse its document. readDocument catches it.
class Refused extends Error {
    readonly refusal: Refusal;

    constructor(refusal: Refusal) {
        super(`${refusal.field}: ${refusal.reason}`);
        this.refusal = refusal;
    }
}

const refuse = (field: string, reason: RefusalReason): never => {
    throw new Refused({ field, reason });
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const absent = (value: unknown): boolean => value === undefined || value === null;

/** Absent, or a string of spaces. */
const blank = (value: unknown): boolean =>
    absent(value) || (typeof value === 'string' && value.trim() === '');

/** An object field. */
const fields = (value: unknown, field: string): Record<string, unknown> =>
    isRecord(value) ? value : refuse(field, absent(value) ? 'missing' : 'malformed');

/** A string field of 1 to `max` characters with a letter or a digit. */
const string = (value: unknown, field: string, max: number): string => {
    if (typeof value !== 'string') {
        return refuse(field, absent(value) ? 'missing' : 'malformed');
    }

    return text(value, max) ?? refuse(field, value.trim().length > max ? 'too-long' : 'missing');
};

/** An array field of `min` to `max` items. */
const list = (value: unknown, field: string, min: number, max: number): unknown[] => {
    if (!Array.isArray(value)) {
        return refuse(field, absent(value) ? 'missing' : 'malformed');
    }

    return value.length < min
        ? refuse(field, 'missing')
        : value.length > max
          ? refuse(field, 'too-many')
          : value;
};

/** An address field that `check` allows. */
const address = (
    value: unknown,
    field: string,
    check: (value: unknown) => string | null,
): string => {
    if (blank(value) || typeof value !== 'string') {
        return refuse(field, blank(value) ? 'missing' : 'malformed');
    }

    return check(value) ?? refuse(field, 'not-allowed');
};

/** Sanity keys every array item. An item written without a key is keyed by
 *  its place, under a prefix no Sanity key carries. */
const keyOf = (item: Record<string, unknown>, index: number): string =>
    typeof item._key === 'string' ? item._key : `at:${index}`;

const lines = (value: unknown, field: string, maxLines: number, maxLength: number): string[] =>
    list(value, field, 1, maxLines).map((line, index) =>
        string(line, `${field}[${index}]`, maxLength),
    );

/** The hero module of a page document, whose button may lead to `anchors`. */
const hero = (raw: unknown, field: string, anchors: readonly string[]): HeroCopy => {
    const hero = fields(raw, field);
    const wide = lines(hero.lines, `${field}.lines`, LIMITS.heroLines, LIMITS.heroLine);
    const phone = hero.phoneLines;
    // Read in the order the Studio lists the fields, so the refusal names
    // the first one that fails.
    const phoneLines =
        absent(phone) || (Array.isArray(phone) && phone.length === 0)
            ? // A headline without its own phone breaking is drawn as the wide one.
              wide
            : lines(phone, `${field}.phoneLines`, LIMITS.heroPhoneLines, LIMITS.heroPhoneLine);
    const description = string(hero.description, `${field}.description`, LIMITS.description);
    const scrollLabel = string(hero.scrollLabel, `${field}.scrollLabel`, LIMITS.label);
    const scrollHref = address(hero.scrollHref, `${field}.scrollHref`, (value) =>
        target(value, anchors),
    );
    const credit = fields(hero.credit, `${field}.credit`);

    return {
        lines: wide,
        phoneLines,
        description,
        scrollLabel,
        scrollHref,
        credit: {
            label: string(credit.label, `${field}.credit.label`, LIMITS.label),
            href: address(credit.href, `${field}.credit.href`, outward),
        },
    };
};

/** The SEO module of a page document. */
const seo = (raw: unknown, field: string): Seo => {
    const seo = fields(raw, field);

    return {
        title: string(seo.title, `${field}.title`, LIMITS.seoTitle),
        description: string(seo.description, `${field}.description`, LIMITS.seoDescription),
    };
};

const fraction = (value: unknown, field: string): number =>
    typeof value === 'number' && value >= 0 && value <= 1 ? value : refuse(field, 'malformed');

/**
 * An image field: an upload of a format `rule` takes, its crop and hotspot,
 * and its alternative text. A `cover` image is cut from the crop at the
 * box's ratio, as large as the crop allows, and centred on the hotspot as
 * far as the crop allows, or on the crop without one. A `contain` image is
 * the whole crop, scaled to fit the box. A crop that would have to be
 * enlarged is refused, so the site never shows an image enlarged.
 */
const image = (raw: unknown, field: string, rule: ImageRule): SiteImage => {
    const value = fields(raw, field);
    const asset =
        assetOf(isRecord(value.asset) ? value.asset._ref : undefined) ??
        refuse(`${field}.asset`, absent(value.asset) ? 'missing' : 'malformed');

    if (!rule.formats.includes(asset.format)) {
        refuse(`${field}.asset`, 'not-allowed');
    }

    const alt = (): string => (rule.alt ? string(value.alt, `${field}.alt`, LIMITS.alt) : '');
    // How much an image `width` by `height` is scaled to fit the box.
    const fit = (width: number, height: number): number =>
        Math.min(rule.width / width, rule.height / height);
    const fitted = (width: number, height: number) => ({
        width: Math.max(1, Math.round(width * fit(width, height))),
        height: Math.max(1, Math.round(height * fit(width, height))),
    });
    const box = { width: rule.width, height: rule.height };

    // Sanity serves an SVG as uploaded, whatever the query, and it scales
    // to any size.
    if (asset.format === 'svg') {
        return {
            src: `${IMAGE_PATH}/${asset.file}`,
            ...(rule.fit === 'cover' ? box : fitted(asset.width, asset.height)),
            alt: alt(),
        };
    }

    const crop: Record<string, unknown> = absent(value.crop)
        ? {}
        : fields(value.crop, `${field}.crop`);
    const side = (name: string): number =>
        absent(crop[name]) ? 0 : fraction(crop[name], `${field}.crop`);
    const left = Math.round(side('left') * asset.width);
    const top = Math.round(side('top') * asset.height);
    const cropWidth = asset.width - left - Math.round(side('right') * asset.width);
    const cropHeight = asset.height - top - Math.round(side('bottom') * asset.height);

    if (cropWidth < 1 || cropHeight < 1) {
        refuse(`${field}.crop`, 'malformed');
    }

    if (rule.fit === 'contain') {
        if (fit(cropWidth, cropHeight) > 1) {
            const whole = fit(asset.width, asset.height) <= 1;

            refuse(whole ? `${field}.crop` : `${field}.asset`, 'too-small');
        }

        const size = fitted(cropWidth, cropHeight);
        const rect = { x: left, y: top, width: cropWidth, height: cropHeight };

        return {
            src: `${IMAGE_PATH}/${asset.file}${rectQuery(rect, size.width)}`,
            ...size,
            alt: alt(),
        };
    }

    const hotspot = absent(value.hotspot) ? null : fields(value.hotspot, `${field}.hotspot`);
    const centreX = hotspot
        ? fraction(hotspot.x, `${field}.hotspot`) * asset.width
        : left + cropWidth / 2;
    const centreY = hotspot
        ? fraction(hotspot.y, `${field}.hotspot`) * asset.height
        : top + cropHeight / 2;

    if (cropWidth < rule.width || cropHeight < rule.height) {
        const whole = asset.width >= rule.width && asset.height >= rule.height;

        refuse(whole ? `${field}.crop` : `${field}.asset`, 'too-small');
    }

    const ratio = rule.width / rule.height;
    const width = Math.min(cropWidth, Math.round(cropHeight * ratio));
    const height = Math.min(cropHeight, Math.round(cropWidth / ratio));
    const clamp = (at: number, from: number, to: number) => Math.min(Math.max(at, from), to);
    const rect = {
        x: clamp(Math.round(centreX - width / 2), left, left + cropWidth - width),
        y: clamp(Math.round(centreY - height / 2), top, top + cropHeight - height),
        width,
        height,
    };

    return {
        src: `${IMAGE_PATH}/${asset.file}${rectQuery(rect, rule.width)}`,
        ...box,
        alt: alt(),
    };
};

/** The address a link of kind `contact` carries until siteCopyOf sets the
 *  contact email of the settings after it. The navigation and the settings
 *  are separate documents, read and refused on their own. */
const CONTACT_HREF = 'mailto:';

/** A menu link: a page of the site, another website, or the contact email.
 *  A link outside a group cannot lead to the Library. */
const navLink = (
    raw: unknown,
    field: string,
    index: number,
    maxLabel: number,
    inGroup: boolean,
): NavLink => {
    const item = fields(raw, field);
    const label = string(item.label, `${field}.label`, maxLabel);
    const href =
        item.kind === 'contact'
            ? CONTACT_HREF
            : item.kind === 'url'
              ? address(item.href, `${field}.href`, link)
              : item.kind === 'page'
                ? address(item.href, `${field}.href`, path)
                : refuse(`${field}.kind`, absent(item.kind) ? 'missing' : 'malformed');

    if (!inGroup && isLibraryHref(href)) {
        refuse(`${field}.href`, 'not-allowed');
    }

    return { key: keyOf(item, index), label, href };
};

const navLinks = (raw: unknown, field: string, max: number, maxLabel: number): NavLink[] =>
    list(raw, field, 1, max).map((item, index) =>
        navLink(item, `${field}[${index}]`, index, maxLabel, false),
    );

/**
 * A group of the navigation. A group needs a label and, unless it lists the
 * docs, one link. A group in the header needs a link the header shows, which
 * is a link marked for it that does not lead to the Library.
 */
const navGroup = (raw: unknown, field: string, index: number): NavGroup => {
    const group = fields(raw, field);
    const label = string(group.label, `${field}.label`, LIMITS.headerLabel);
    const header = group.header === true;
    const docs = group.docs === true;
    const links = docs
        ? []
        : list(group.links, `${field}.links`, 1, LIMITS.navLinks).map((item, at) => ({
              ...navLink(item, `${field}.links[${at}]`, at, LIMITS.navLabel, true),
              header: isRecord(item) && item.header === true,
          }));

    if (header && !docs && !links.some((entry) => entry.header && !isLibraryHref(entry.href))) {
        refuse(`${field}.links`, 'missing');
    }

    return { key: keyOf(group, index), label, header, docs, links };
};

const navigation = (document: Record<string, unknown>): Navigation => {
    const groups = list(document.groups, 'groups', 1, LIMITS.navGroups).map((group, index) =>
        navGroup(group, `groups[${index}]`, index),
    );

    if (groups.filter((group) => group.header).length > LIMITS.headerGroups) {
        refuse('groups', 'too-many');
    }

    return {
        groups,
        buttons: navLinks(
            document.headerButtons,
            'headerButtons',
            LIMITS.headerButtons,
            LIMITS.headerLabel,
        ),
        legal: navLinks(document.legalLinks, 'legalLinks', LIMITS.legalLinks, LIMITS.navLabel),
    };
};

/**
 * The funder statement as runs of text: every block's spans in order, a span
 * linked when one of its marks names a link annotation. Blocks are joined by
 * a space, since the footer sets the statement as one paragraph. A mark that
 * names no link, such as a decorator, is left out.
 */
const attribution = (raw: unknown): Span[] => {
    const blocks = list(raw, 'attribution', 1, Number.POSITIVE_INFINITY);
    const spans: Span[] = [];

    blocks.forEach((value, index) => {
        const field = `attribution[${index}]`;
        const block = fields(value, field);
        const defs = Array.isArray(block.markDefs) ? block.markDefs : [];
        const hrefs = new Map<unknown, string>();

        defs.forEach((def, at) => {
            if (isRecord(def) && def._type === 'link') {
                hrefs.set(def._key, address(def.href, `${field}.markDefs[${at}].href`, outward));
            }
        });

        if (spans.length > 0) {
            spans.push({ text: ' ' });
        }

        for (const child of Array.isArray(block.children) ? block.children : []) {
            if (!isRecord(child) || typeof child.text !== 'string' || child.text === '') {
                continue;
            }

            const marks = Array.isArray(child.marks) ? child.marks : [];
            const href = marks.map((mark) => hrefs.get(mark)).find(Boolean);

            spans.push(href ? { text: child.text, href } : { text: child.text });
        }
    });

    if (spans.every((span) => span.text.trim() === '')) {
        refuse('attribution', 'missing');
    }

    return attributionLength(raw) > LIMITS.attribution ? refuse('attribution', 'too-long') : spans;
};

const READERS: { [Id in DocumentId]: (document: Record<string, unknown>) => Copies[Id] } = {
    homePage: (document) => ({
        hero: hero(document.hero, 'hero', HERO_ANCHORS.homePage),
        seo: seo(document.seo, 'seo'),
    }),
    navigation,
    siteSettings: (document) => ({
        attribution: attribution(document.attribution),
        contactEmail:
            email(document.contactEmail) ??
            refuse('contactEmail', blank(document.contactEmail) ? 'missing' : 'malformed'),
        contactHeading: string(document.contactHeading, 'contactHeading', LIMITS.contactHeading),
        contactLabel: string(document.contactLabel, 'contactLabel', LIMITS.navLabel),
        // Optional until both datasets hold it, so a settings document
        // published before the field existed still passes.
        seo: absent(document.seo) ? null : seo(document.seo, 'seo'),
        // Optional, so a link preview falls back to the card the site draws.
        shareImage: absent(document.shareImage)
            ? null
            : image(document.shareImage, 'shareImage', SHARE_IMAGE),
    }),
};

const ITEM_READERS: {
    [Type in CollectionType]: (document: Record<string, unknown>) => Items[Type];
} = {
    partner: (document) => {
        const key = typeof document._id === 'string' ? document._id : refuse('_id', 'missing');
        const name = string(document.name, 'name', LIMITS.alt);

        return {
            key,
            name,
            logo: { ...image(document.logo, 'logo', PARTNER_LOGO), alt: name },
            href: address(document.href, 'href', outward),
            order:
                typeof document.order === 'number' && Number.isFinite(document.order)
                    ? document.order
                    : refuse('order', absent(document.order) ? 'missing' : 'malformed'),
        };
    },
};

const attempt = <T>(read: () => T): Read<T> => {
    try {
        return { ok: true, copy: read() };
    } catch (error) {
        if (error instanceof Refused) {
            return { ok: false, refusal: error.refusal };
        }

        throw error;
    }
};

/** A document's copy, or the refusal of the whole document. */
export const readDocument = <Id extends DocumentId>(id: Id, raw: unknown): Read<Copies[Id]> =>
    attempt(() => READERS[id](fields(raw, 'document')));

/** A collection's item, or the refusal of its whole document. */
export const readItem = <Type extends CollectionType>(
    type: Type,
    raw: unknown,
): Read<Items[Type]> => attempt(() => ITEM_READERS[type](fields(raw, 'document')));

/** An image field's value as its reader reads it, for the Studio's
 *  validation. A refusal names the part that fails under `image`, such as
 *  `image.crop`. */
export const readImage = (raw: unknown, rule: ImageRule): Read<SiteImage> =>
    attempt(() => image(raw, 'image', rule));

/** The documents of a copy file, one JSON document per line, as `sanity
 *  dataset import` reads them. */
export const documentsOf = (ndjson: string): unknown[] =>
    ndjson
        .split('\n')
        .filter((line) => line.trim() !== '')
        .map((line) => JSON.parse(line) as unknown);

/** The document with `id` among `documents`, or undefined. */
export const documentOf = (documents: unknown[], id: DocumentId): unknown =>
    documents.find((document) => isRecord(document) && document._id === id);

/** The documents of collection `type` among `documents`, each with its id. */
export const itemsOf = (
    documents: unknown[],
    type: CollectionType,
): (Record<string, unknown> & { _id: string })[] =>
    documents.filter(
        (document): document is Record<string, unknown> & { _id: string } =>
            isRecord(document) && document._type === type && typeof document._id === 'string',
    );

/** The site's copy from the three documents' copies and the funders, with
 *  every contact link on the contact email of the settings, and the first
 *  funders the footer has room for, in their order, then by name. */
export const siteCopyOf = ({ homePage, navigation, siteSettings, partner }: Copies): SiteCopy => {
    const contact = <Entry extends NavLink>(entry: Entry): Entry =>
        entry.href === CONTACT_HREF
            ? { ...entry, href: `mailto:${siteSettings.contactEmail}` }
            : entry;

    return {
        home: homePage,
        nav: {
            groups: navigation.groups.map((group) => ({
                ...group,
                links: group.links.map(contact),
            })),
            buttons: navigation.buttons.map(contact),
            legal: navigation.legal.map(contact),
        },
        ...siteSettings,
        partners: [...partner]
            .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))
            .slice(0, LIMITS.partners),
    };
};
