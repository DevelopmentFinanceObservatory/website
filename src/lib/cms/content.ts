/**
 * The editable copy of the site and the checks a Sanity document passes
 * before the site shows it. The site reads three documents, and each has one
 * reader (`readDocument`). A reader returns the document's copy, or refuses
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
};

/** The ids of the documents the site reads, which are also their types. */
export const DOCUMENT_IDS = ['homePage', 'navigation', 'siteSettings'] as const;

export type DocumentId = (typeof DOCUMENT_IDS)[number];

/** Each document's copy as its reader returns it. */
export type Copies = {
    homePage: SiteCopy['home'];
    navigation: Navigation;
    siteSettings: Pick<
        SiteCopy,
        'attribution' | 'contactEmail' | 'contactHeading' | 'contactLabel' | 'seo'
    >;
};

/** Why a field fails: it is absent or blank, of another type or shape, past
 *  its length, holds more items than its place has room for, or holds an
 *  address or a combination the site does not show. */
export type RefusalReason = 'missing' | 'malformed' | 'too-long' | 'too-many' | 'not-allowed';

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
    href: 2048,
} as const;

/** One read for every page: the published documents the site reads, whole. */
export const SITE_COPY_QUERY = `*[_id in ${JSON.stringify(DOCUMENT_IDS)}]`;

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

/** Where the hero's button may lead: an anchor of the page or a path of the
 *  site other than the Library. The button draws a downward arrow, which
 *  does not fit a link that opens another website in a new tab. */
export const target = (value: unknown): string | null => {
    const read = anchor(value) ?? path(value);

    return read && !isLibraryHref(read) ? read : null;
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

/** An anchor of the page as written, such as `#content`, or null. */
export const anchor = (value: unknown): string | null => {
    const written = typeof value === 'string' ? value.trim() : '';

    return /^#[A-Za-z][\w-]{0,63}$/.test(written) ? written : null;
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

/** The hero module of a page document. */
const hero = (raw: unknown, field: string): HeroCopy => {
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
    const scrollHref = address(hero.scrollHref, `${field}.scrollHref`, target);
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
    homePage: (document) => ({ hero: hero(document.hero, 'hero'), seo: seo(document.seo, 'seo') }),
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
    }),
};

/** A document's copy, or the refusal of the whole document. */
export const readDocument = <Id extends DocumentId>(id: Id, raw: unknown): Read<Copies[Id]> => {
    try {
        return { ok: true, copy: READERS[id](fields(raw, 'document')) };
    } catch (error) {
        if (error instanceof Refused) {
            return { ok: false, refusal: error.refusal };
        }

        throw error;
    }
};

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

/** The site's copy from the three documents' copies, with every contact link
 *  on the contact email of the settings. */
export const siteCopyOf = ({ homePage, navigation, siteSettings }: Copies): SiteCopy => {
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
    };
};
