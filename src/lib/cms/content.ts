/**
 * The editable copy of the site and the checks a Sanity document passes
 * before the site shows it. The site reads eleven documents, each with one
 * reader (`readDocument`), and every publication's document, through the
 * reader of its collection (`readItem`). A reader returns the copy, or refuses
 * the whole document and names the first field that fails and why, so a
 * document shows as an editor published it or not at all. The copy file
 * (src/lib/cms/test/fixtures/copy.ndjson) holds a version of each that
 * passes.
 *
 * Pure, with no imports, so client components, the Studio (cms/schemaTypes)
 * and `node --test` can load it.
 */

/** A run of text, linked when `href` is set, and bold when `strong` is. */
export type Span = { text: string; href?: string; strong?: boolean };

export type HeroCopy = {
    /** The headline as desktop and tablet break it. */
    lines: string[];
    /** The headline as a phone breaks it. */
    phoneLines: string[];
    /** The introduction and the credit line under it, on a page whose hero
     *  shows them (HERO_PAGES). */
    description?: string;
    scrollLabel: string;
    /** Where the button leads: an anchor of the page or a page of the site. */
    scrollHref: string;
    credit?: { label: string; href: string };
};

/** A link of the menus. `href` is the path of a page of the site
 *  (SITE_PAGES), an https address, or a mailto address. `key` is the entry's Sanity `_key`. */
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

/** A numbered section of the About page: its heading, the larger line under
 *  the heading where the section has one, and its paragraphs. */
export type AboutSection = { heading: string; standfirst: string | null; body: Span[][] };

/** A figure of the About page, and the publisher and the day its source
 *  names, or null while the dataset holds none. `asOf` is YYYY-MM-DD. */
export type AboutStat = {
    value: string;
    description: string;
    source: { label: string; href: string; asOf: string } | null;
};

/** A card of the About page, for one audience: its heading as lines, and
 *  its text. */
export type AudienceCard = { heading: string[]; body: string };

/** A block of the AI policy: a heading, a paragraph, or an item of a
 *  bulleted list, which the page sets one list per run of items. */
export type PolicyBlock = { kind: 'heading' | 'paragraph' | 'bullet'; spans: Span[] };

export type AiPolicyCopy = {
    /** The page's heading. */
    title: string;
    /** The day the policy last changed, YYYY-MM-DD. */
    updated: string;
    body: PolicyBlock[];
    seo: Seo;
};

export type AboutCopy = {
    hero: HeroCopy;
    seo: Seo;
    /** The sections 01 to 05, in order. */
    sections: AboutSection[];
    /** The figures after section 03, and the cards after section 05. */
    stats: AboutStat[];
    audiences: AudienceCard[];
};

/** A publication: its title, its authors, the day it came out
 *  (YYYY-MM-DD), its summary, its cover, or null while the dataset holds
 *  none, the address of the report, and its place among the publications.
 *  `key` is its document's id. */
export type Publication = {
    key: string;
    title: string;
    authors: string[];
    date: string;
    summary: string;
    cover: SiteImage | null;
    href: string;
    order: number;
};

/** A page's heading, the sentence under it, and its title and description,
 *  as the Publications, Data, and Sources pages hold them. */
export type HeadedPageCopy = { title: string; lead: string; seo: Seo };

/** The Data page's copy, and the searches suggested under its prompt and
 *  the home page's, each run as written, behind their label. */
export type DataPageCopy = HeadedPageCopy & {
    suggestions: { label: string; queries: string[] };
    stats: { indicators: string; publishers: string };
};

/** What the Roadmap's request form says on one track: the bar's second
 *  line, the dialog's title, what it asks for, and the field's
 *  placeholder. */
export type RequestTrackCopy = { lead: string; title: string; ask: string; placeholder: string };

/** The tracks of the roadmap the request form has words for, by field.
 *  `TRACKS` in RequestBox maps the docs corpus's track ids to them. */
export type RequestTrack = 'data' | 'platform' | 'aiTools';

/** The Roadmap's heading, introduction, and metadata, and its request form:
 *  the bar's heading and button, the email field's placeholder, the send
 *  button, the thanks, and the words for each track. */
export type RoadmapCopy = HeadedPageCopy & {
    request: {
        heading: string;
        button: string;
        emailPlaceholder: string;
        send: string;
        thanks: string;
    } & Record<RequestTrack, RequestTrackCopy>;
};

/** The labels of each group of the Library's interface, by key. */
export const LIBRARY_LABELS = {
    filters: ['types', 'topics', 'sources', 'statuses'],
    columns: ['title', 'topics', 'sources', 'status'],
    sections: ['artifact', 'findings', 'sources', 'method'],
    facts: ['type', 'status', 'dataThrough', 'published', 'textUpdated', 'topics'],
} as const;

type Labels<Group extends keyof typeof LIBRARY_LABELS> = Record<
    (typeof LIBRARY_LABELS)[Group][number],
    string
>;

/** The Library's heading, introduction, and metadata, the list's search
 *  field, filters, column headings, and empty states, and an artifact
 *  page's section headings, fact labels, and status lines, the snapshot's
 *  with `{date}` where its publication day goes. */
export type LibraryCopy = HeadedPageCopy & {
    searchPlaceholder: string;
    filtersLabel: string;
    filters: Labels<'filters'>;
    columns: Labels<'columns'>;
    empty: { none: string; noMatch: string };
    sections: Labels<'sections'>;
    facts: Labels<'facts'>;
    status: { live: string; pinned: string };
};

/** The Studio landing's eyebrow, heading, and introduction, the pool of
 *  example prompts it draws from, and what a guest reads once the free
 *  prompts are spent, with `{count}` where the number goes. */
export type StudioCopy = {
    /** The browser tab's title on /studio and a conversation's page. */
    tabTitle: string;
    eyebrow: string;
    title: string;
    lead: string;
    prompts: string[];
    guestLimit: string;
};

export type SiteCopy = {
    /** The home page, by module. */
    home: { hero: HeroCopy; seo: Seo };
    about: AboutCopy;
    aiPolicy: AiPolicyCopy;
    publicationsPage: HeadedPageCopy;
    studio: StudioCopy;
    dataPage: DataPageCopy;
    sourcesPage: HeadedPageCopy;
    roadmapPage: RoadmapCopy;
    library: LibraryCopy;
    /** The publications, in their order. */
    publications: Publication[];
    /** The title of a page that sets none of its own, and the description
     *  of one that sets none. */
    seo: Seo;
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
};

/** The ids of the documents the site reads, which are also their types. */
export const DOCUMENT_IDS = [
    'homePage',
    'aboutPage',
    'aiPolicyPage',
    'publicationsPage',
    'studioPage',
    'dataPage',
    'sourcesPage',
    'roadmapPage',
    'libraryPage',
    'navigation',
    'siteSettings',
] as const;

export type DocumentId = (typeof DOCUMENT_IDS)[number];

/** The types the site reads every published document of, each a
 *  collection an editor adds to and deletes from. */
export const COLLECTION_TYPES = ['publication'] as const;

export type CollectionType = (typeof COLLECTION_TYPES)[number];

/** The fewest items of each collection that must pass for a build. The
 *  Publications page shows nothing but its heading without one. */
export const COLLECTION_MINIMUM: { [Type in CollectionType]: number } = {
    publication: 1,
};

/** A collection's item as its reader returns it. */
export type Items = { publication: Publication };

/** Each document's copy as its reader returns it, and each collection's
 *  items in no order. */
export type Copies = {
    homePage: SiteCopy['home'];
    aboutPage: AboutCopy;
    aiPolicyPage: AiPolicyCopy;
    publicationsPage: HeadedPageCopy;
    studioPage: StudioCopy;
    dataPage: DataPageCopy;
    sourcesPage: HeadedPageCopy;
    roadmapPage: RoadmapCopy;
    libraryPage: LibraryCopy;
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
    'missing' | 'malformed' | 'too-long' | 'too-many' | 'not-allowed' | 'too-small' | 'wrong-shape';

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
 * and a third row or a longer introduction is cut off at the top. A hero
 * without an introduction holds three rows (HERO_PAGES). How many letters a
 * row holds depends on the letters, so a line is measured as well
 * (`headlineMisfit`), and `heroLine` and `heroPhoneLine` bound the count.
 */
export const LIMITS = {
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
    /** An image's alternative text. */
    alt: 150,
    /** The About page's sections, figures, and audience cards, one for each
     *  place its layout has. */
    aboutSections: 5,
    aboutStats: 3,
    aboutAudiences: 3,
    /** A section's heading, the line under it, and the characters of its
     *  paragraphs together. The column grows with its text. */
    sectionHeading: 100,
    standfirst: 300,
    sectionBody: 1500,
    /** A figure's box holds two rows of eight characters. */
    statValue: 16,
    /** The text of a figure or of a card, whose box grows with it. */
    panelText: 400,
    /** A figure's source, as the publisher's name. */
    source: 100,
    /** A card's heading, as lines that each fit the card's width or wrap. */
    cardLines: 3,
    cardLine: 40,
    /** A page's heading in the light hero or beside the Data page's
     *  figures, which wraps a longer one. */
    pageTitle: 60,
    /** The characters of the AI policy's text together. */
    policyBody: 10000,
    /** The sentence under a page's heading in the dark hero or beside the
     *  Data page's figures. */
    pageLead: 200,
    /** The line above the Studio landing's heading. */
    eyebrow: 40,
    /** The example prompts the Studio landing shows at once, drawn from a
     *  pool of at least as many, and the most the pool holds. */
    promptsShown: 3,
    prompts: 20,
    prompt: 100,
    /** The searches suggested under the data prompt, and the label before
     *  them. */
    suggestions: 10,
    suggestion: 60,
    suggestionsLabel: 16,
    /** The Studio landing's introduction under its heading. */
    studioLead: 300,
    /** What a guest reads past the free prompts. */
    guestLimit: 200,
    /** A label of the Library's interface: a filter, a column, a section, a
     *  fact. */
    uiLabel: 24,
    /** A field's placeholder. */
    placeholder: 60,
    /** What the Roadmap's request form asks for, above its field. */
    requestAsk: 300,
    /** A line of the Library's interface: an empty list, an artifact's
     *  status. */
    uiLine: 120,
    publicationTitle: 160,
    authors: 8,
    author: 60,
    summary: 800,
    href: 2048,
} as const;

/** One read for every page: the published documents the site reads, whole. */
export const SITE_COPY_QUERY = `*[_id in ${JSON.stringify(DOCUMENT_IDS)} || _type in ${JSON.stringify(COLLECTION_TYPES)}]`;

// The API version is a date Sanity keeps answering as it did on that day.
export const API_VERSION = 'v2025-02-19';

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
 *  long, or is another type. The length is counted trimmed, since the page
 *  draws the string trimmed, where the Studio's `max()` counts the spaces
 *  around it too. */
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

/**
 * The width of a row of the hero's headline, in ems of its type, a little
 * under the narrowest measured on the site from 1024 to 1920 pixels wide,
 * from 660 to 1023, and from 320 to 659. A desktop panel holds only its
 * rows, so each line of `lines` fits a desktop row. A tablet's panel grows
 * with the headline, which breaks a line between its words, so each word
 * fits a tablet's row. A phone shows `phoneLines` one to a row, or breaks
 * `lines` as a tablet does. The tablet's and the phone's rows are a share of
 * the window, so a browser that draws a scrollbar beside the page narrows
 * them, by a quarter of an em at 660 pixels with a 15-pixel scrollbar, and
 * the bounds allow for one of 17 pixels.
 */
export const HERO_ROW = { desktop: 10, tablet: 7.15, phone: 7.4 };

// Outfit ExtraBold's advance of each character from space to tilde, U+0020
// to U+007E, in thousandths of an em, as Chrome measures it, and of the
// punctuation an editor's keyboard adds.
const OUTFIT_ADVANCES = [
    185, 297, 471, 673, 613, 698, 701, 254, 315, 315, 489, 571, 287, 463, 304, 376, 671, 390, 576,
    569, 613, 568, 579, 530, 569, 579, 300, 286, 571, 571, 571, 496, 766, 742, 650, 692, 761, 627,
    602, 791, 739, 305, 550, 721, 567, 866, 748, 812, 640, 819, 663, 596, 649, 708, 722, 1012, 724,
    694, 617, 352, 376, 352, 474, 517, 338, 603, 603, 501, 603, 554, 452, 588, 583, 275, 288, 563,
    276, 879, 583, 582, 603, 603, 453, 471, 410, 550, 550, 800, 550, 541, 495, 349, 308, 349, 571,
];
const OUTFIT_PUNCTUATION: Record<string, number> = {
    '‘': 266,
    '’': 266,
    '“': 502,
    '”': 502,
    '–': 576,
    '—': 870,
    '…': 874,
};
// W, the widest letter the table holds.
const OUTFIT_WIDEST = 1012;

const advance = (character: string): number => {
    const code = character.normalize('NFD').codePointAt(0) ?? 0;

    return code >= 0x20 && code <= 0x7e
        ? (OUTFIT_ADVANCES[code - 0x20] ?? OUTFIT_WIDEST)
        : (OUTFIT_PUNCTUATION[character] ?? OUTFIT_WIDEST);
};

/** How wide `text` sets in the hero's headline, in ems. Each character's
 *  advance counts, narrowed by the headline's letter spacing of -0.04em.
 *  Kerning only narrows a line, so it is left out. A letter with an accent
 *  counts as the letter without it, and a character the table lacks as W. */
export const headlineWidth = (text: string): number =>
    [...text].reduce((sum, character) => sum + advance(character) - 40, 0) / 1000;

/** The screen whose row a line of the hero's headline does not fit, or
 *  null when it fits. A line of `lines` (`wide`) is measured against a
 *  desktop's row and its words against a tablet's, and a line of
 *  `phoneLines` against a phone's. A word runs to a space the browser
 *  breaks a line at, so a no-break space joins two words into one. */
export const headlineMisfit = (line: string, wide: boolean): keyof typeof HERO_ROW | null => {
    if (!wide) {
        return headlineWidth(line) > HERO_ROW.phone ? 'phone' : null;
    }

    if (headlineWidth(line) > HERO_ROW.desktop) {
        return 'desktop';
    }

    return line
        .split(/[^\S\u00a0\u2007\u202f]+/)
        .some((word) => headlineWidth(word) > HERO_ROW.tablet)
        ? 'tablet'
        : null;
};

/** How a page draws the hero module: the anchors its button may lead to,
 *  the rows of headline its panel holds on desktop, and whether it shows an
 *  introduction and a credit line. */
export type HeroRule = { anchors: readonly string[]; lines: number; introduction: boolean };

/** The hero of each page that has one, by document type. Each anchor is the
 *  id of a section of that page: `CreateCanvas` holds `content`, and `About`
 *  holds `about-body`. */
export const HERO_PAGES = {
    homePage: { anchors: ['#content'], lines: 2, introduction: true },
    aboutPage: { anchors: ['#about-body'], lines: 3, introduction: false },
} as const satisfies Record<string, HeroRule>;

/** The hero rule of a document of `type`, or null for a type HERO_PAGES
 *  does not list. */
export const heroRuleOf = (type: string): HeroRule | null =>
    Object.hasOwn(HERO_PAGES, type) ? HERO_PAGES[type as keyof typeof HERO_PAGES] : null;

/** Where a hero's button may lead: one of its page's anchors, since a button
 *  to an anchor the page does not hold does nothing, or a page of the site
 *  other than the Library. The button draws a downward arrow, which does
 *  not fit a link that opens another website in a new tab. */
export const target = (value: unknown, anchors: readonly string[]): string | null => {
    const written = typeof value === 'string' ? value.trim() : '';

    if (written.startsWith('#')) {
        return anchors.includes(written) ? written : null;
    }

    const page = sitePage(written);

    return page && !isLibraryHref(page) ? page : null;
};

/** The pages of the site an editor's link may lead to, in the order the
 *  Studio lists them. A page for one item, such as a source or an artifact,
 *  is reached from its list, and a path the site serves no page at leads to
 *  the 404 page. Each path names a route under src/app. */
export const SITE_PAGES = [
    { path: '/', title: 'Home' },
    { path: '/about', title: 'About' },
    { path: '/about/publications', title: 'Publications' },
    { path: '/ai-policy', title: 'AI policy' },
    { path: '/data', title: 'Data' },
    { path: '/data/sources', title: 'Sources' },
    { path: '/data/roadmap', title: 'Roadmap' },
    { path: '/library', title: 'Library' },
    { path: '/studio', title: 'Studio' },
    { path: '/docs', title: 'Docs' },
] as const;

/** The path of a page of SITE_PAGES as written, or null. */
export const sitePage = (value: unknown): string | null => {
    const written = typeof value === 'string' ? value.trim() : '';

    return SITE_PAGES.some((page) => page.path === written) ? written : null;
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

// Next redirects a path with a trailing slash to the path without it, so
// both name one page.
const pageOf = (pathname: string): string => pathname.replace(/(?<=.)\/+$/, '');

/**
 * The page of this site an address leads to, without its query, fragment,
 * or trailing slash: the path of a path, the decoded path of an https
 * address on the site's own host, and null for any other address.
 */
export const sitePathOf = (href: string): string | null => {
    if (href.startsWith('/')) {
        return pageOf(href.split(/[?#]/)[0] ?? '');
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
        return pageOf(decodeURIComponent(pathname));
    } catch {
        return pageOf(pathname);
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

/** The characters an editor typed into Portable Text blocks: their spans,
 *  without the space the site sets between two blocks of the funder
 *  statement. The Studio counts with the same function. */
export const textLength = (blocks: unknown): number =>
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

/** A publication's cover, filling its box of 280 by 400 at three times the
 *  page's scale. */
export const PUBLICATION_COVER: ImageRule = {
    width: 840,
    height: 1200,
    formats: [...RASTER_FORMATS, 'svg'],
    alt: false,
    fit: 'cover',
};

/** The image a link to the site shows where the page has none of its own,
 *  at the size the link previews of Slack, LinkedIn, and X draw, with the
 *  alternative text they pass on. Link previews draw no SVG. */
export const SHARE_IMAGE: ImageRule = {
    width: 1200,
    height: 630,
    formats: RASTER_FORMATS,
    alt: true,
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

/** A list of `min` to `max` strings of up to `length` characters, each
 *  once, since a page keys them by their text. */
const strings = (
    value: unknown,
    field: string,
    min: number,
    max: number,
    length: number,
): string[] => {
    const read = list(value, field, min, max).map((item, index) =>
        string(item, `${field}[${index}]`, length),
    );
    const repeat = read.findIndex((item, index) => read.indexOf(item) !== index);

    return repeat === -1 ? read : refuse(`${field}[${repeat}]`, 'not-allowed');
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

/** The token the guest limit message holds where the number of free prompts
 *  goes, which the Studio writes in from its own count. */
export const COUNT_TOKEN = '{count}';

/** The token a snapshot's status line holds where its publication day
 *  goes. */
export const DATE_TOKEN = '{date}';

/** Whether a message holds a brace that is not one `token`. */
export const tokenFault = (message: string, token: string): 'malformed' | null =>
    /[{}]/.test(message.replace(token, '')) ? 'malformed' : null;

/** Why a guest limit message fails: a digit, since the number of free
 *  prompts has one home in the code (`not-allowed`), or a brace that is not
 *  one `{count}` (`malformed`). Null for a message the Studio shows. */
export const countFault = (message: string): 'not-allowed' | 'malformed' | null =>
    /\p{N}/u.test(message) ? 'not-allowed' : tokenFault(message, COUNT_TOKEN);

/** Sanity keys every array item. An item written without a key is keyed by
 *  its place, under a prefix no Sanity key carries. */
const keyOf = (item: Record<string, unknown>, index: number): string =>
    typeof item._key === 'string' ? item._key : `at:${index}`;

const lines = (value: unknown, field: string, maxLines: number, maxLength: number): string[] =>
    list(value, field, 1, maxLines).map((line, index) =>
        string(line, `${field}[${index}]`, maxLength),
    );

/** A date field, as Sanity writes it (YYYY-MM-DD), of a day that exists. */
const day = (value: unknown, field: string): string => {
    if (typeof value !== 'string') {
        return refuse(field, absent(value) ? 'missing' : 'malformed');
    }

    const date = new Date(`${value}T00:00:00Z`);

    return /^\d{4}-\d{2}-\d{2}$/.test(value) &&
        !Number.isNaN(date.getTime()) &&
        date.toISOString().startsWith(value)
        ? value
        : refuse(field, 'malformed');
};

/**
 * A Portable Text block's runs of text, a run linked when one of its marks
 * names a link annotation. With `rich`, a run marked `strong` is bold, and an
 * inline `contactEmail` object is a run of the contact email, which
 * siteCopyOf writes in. Any other mark or inline object, and an empty run,
 * is left out.
 */
const spansOf = (block: Record<string, unknown>, at: string, rich: boolean): Span[] => {
    const defs = Array.isArray(block.markDefs) ? block.markDefs : [];
    const hrefs = new Map<unknown, string>();

    defs.forEach((def, place) => {
        if (isRecord(def) && def._type === 'link') {
            hrefs.set(def._key, address(def.href, `${at}.markDefs[${place}].href`, outward));
        }
    });

    return (Array.isArray(block.children) ? block.children : []).flatMap((child): Span[] => {
        if (rich && isRecord(child) && child._type === 'contactEmail') {
            return [{ text: '', href: CONTACT_HREF }];
        }

        if (!isRecord(child) || typeof child.text !== 'string' || child.text === '') {
            return [];
        }

        const marks = Array.isArray(child.marks) ? child.marks : [];
        const href = marks.map((mark) => hrefs.get(mark)).find(Boolean);

        return [
            {
                text: child.text,
                ...(href ? { href } : {}),
                ...(rich && marks.includes('strong') ? { strong: true } : {}),
            },
        ];
    });
};

/** Whether runs show anything: a letter or a mark, or the contact email. */
const shows = (spans: Span[]): boolean =>
    spans.some((span) => span.text.trim() !== '' || span.href === CONTACT_HREF);

/**
 * Portable Text blocks as paragraphs of runs of text (spansOf), without a
 * paragraph that shows nothing. Refused when none shows anything, or when
 * the blocks hold more than `max` characters (textLength). The Studio takes
 * the Normal style alone in these fields, with links and no lists or bold,
 * and a block written with more through Sanity's API is read as plain text,
 * since its words read the same without the formatting.
 */
const paragraphs = (raw: unknown, field: string, max: number): Span[][] => {
    const shown = list(raw, field, 1, Number.POSITIVE_INFINITY)
        .map((value, index) =>
            spansOf(fields(value, `${field}[${index}]`), `${field}[${index}]`, false),
        )
        .filter(shows);

    if (shown.length === 0) {
        refuse(field, 'missing');
    }

    return textLength(raw) > max ? refuse(field, 'too-long') : shown;
};

/**
 * The field of an AI policy block that sets a list the page does not draw: a
 * list item of another kind or in a heading style (`listItem`), or one set in
 * from another (`level`). Null for a block the page draws. The Studio's
 * editor sets a block's style and list apart, so it can hold both.
 */
export const policyListFault = (block: Record<string, unknown>): 'listItem' | 'level' | null => {
    if (absent(block.listItem)) {
        return null;
    }

    if (block.listItem !== 'bullet' || (block.style ?? 'normal') !== 'normal') {
        return 'listItem';
    }

    return absent(block.level) || block.level === 1 ? null : 'level';
};

/**
 * The AI policy's Portable Text: headings (`h2`), paragraphs, and bulleted
 * items, with bold runs, links, and the contact email (spansOf). A block of
 * another type or style, or with a list the page does not draw
 * (policyListFault), is refused, and one that shows
 * nothing is left out.
 */
const policyBody = (raw: unknown, field: string): PolicyBlock[] => {
    const blocks = list(raw, field, 1, Number.POSITIVE_INFINITY).flatMap(
        (value, index): PolicyBlock[] => {
            const at = `${field}[${index}]`;
            const block = fields(value, at);
            const style = block.style ?? 'normal';

            if (block._type !== 'block' || (style !== 'normal' && style !== 'h2')) {
                refuse(at, 'not-allowed');
            }

            const fault = policyListFault(block);

            if (fault) {
                refuse(`${at}.${fault}`, 'not-allowed');
            }

            const spans = spansOf(block, at, true);
            const kind =
                block.listItem === 'bullet' ? 'bullet' : style === 'h2' ? 'heading' : 'paragraph';

            return shows(spans) ? [{ kind, spans }] : [];
        },
    );

    if (blocks.length === 0) {
        refuse(field, 'missing');
    }

    return textLength(raw) > LIMITS.policyBody ? refuse(field, 'too-long') : blocks;
};

/** The hero module of a page document, read by its page's rule. */
const hero = (raw: unknown, field: string, rule: HeroRule): HeroCopy => {
    const hero = fields(raw, field);
    // Each line on its row, as headlineMisfit measures it.
    const fitted = (read: string[], at: string, wide: boolean): string[] =>
        read.map((line, index) =>
            headlineMisfit(line, wide) ? refuse(`${at}[${index}]`, 'too-long') : line,
        );
    const wide = fitted(
        lines(hero.lines, `${field}.lines`, rule.lines, LIMITS.heroLine),
        `${field}.lines`,
        true,
    );
    const phone = hero.phoneLines;
    // Read in the order the Studio lists the fields, so the refusal names
    // the first one that fails.
    const phoneLines =
        absent(phone) || (Array.isArray(phone) && phone.length === 0)
            ? // A headline without its own phone breaking is drawn as the wide one.
              wide
            : fitted(
                  lines(phone, `${field}.phoneLines`, LIMITS.heroPhoneLines, LIMITS.heroPhoneLine),
                  `${field}.phoneLines`,
                  false,
              );
    // A hero that shows no introduction leaves the field and the credit
    // line unread, so a value left from another page does not refuse it.
    const description = rule.introduction
        ? string(hero.description, `${field}.description`, LIMITS.description)
        : null;
    const scrollLabel = string(hero.scrollLabel, `${field}.scrollLabel`, LIMITS.label);
    const scrollHref = address(hero.scrollHref, `${field}.scrollHref`, (value) =>
        target(value, rule.anchors),
    );
    const copy = { lines: wide, phoneLines, scrollLabel, scrollHref };

    if (description === null) {
        return copy;
    }

    const credit = fields(hero.credit, `${field}.credit`);

    return {
        ...copy,
        description,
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

/** A page that holds a heading, the sentence under it, and an `seo`
 *  module. */
const headedPage = (document: Record<string, unknown>): HeadedPageCopy => ({
    title: string(document.title, 'title', LIMITS.pageTitle),
    lead: string(document.lead, 'lead', LIMITS.pageLead),
    seo: seo(document.seo, 'seo'),
});

/** A group of labels, one string field of up to `max` characters per key. */
const labels = <Key extends string>(
    raw: unknown,
    field: string,
    keys: readonly Key[],
    max: number,
): Record<Key, string> => {
    const group = fields(raw, field);

    return Object.fromEntries(
        keys.map((key) => [key, string(group[key], `${field}.${key}`, max)]),
    ) as Record<Key, string>;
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
    // to any size. One that fills its box needs the box's shape, within 2%.
    if (asset.format === 'svg') {
        if (
            rule.fit === 'cover' &&
            Math.abs((asset.width * rule.height) / (asset.height * rule.width) - 1) > 0.02
        ) {
            refuse(`${field}.asset`, 'wrong-shape');
        }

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
                ? address(item.href, `${field}.href`, sitePage)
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
 * is a link marked for it that does not lead to the Library. A group that
 * lists the docs leaves its links unread, where the Studio checks them
 * hidden, since the site sets that group's links and draws none of its own.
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

/** The funder statement as runs of text, its paragraphs joined by a space,
 *  since the footer sets the statement as one paragraph. */
const attribution = (raw: unknown): Span[] =>
    paragraphs(raw, 'attribution', LIMITS.attribution).flatMap((spans, index) =>
        index === 0 ? spans : [{ text: ' ' }, ...spans],
    );

/** The items of an array field that holds exactly `count`, each read by
 *  `read` under its place. */
const exactly = <T>(
    value: unknown,
    field: string,
    count: number,
    read: (item: unknown, field: string) => T,
): T[] => list(value, field, count, count).map((item, index) => read(item, `${field}[${index}]`));

const aboutSection = (raw: unknown, field: string): AboutSection => {
    const section = fields(raw, field);

    return {
        heading: string(section.heading, `${field}.heading`, LIMITS.sectionHeading),
        standfirst: blank(section.standfirst)
            ? null
            : string(section.standfirst, `${field}.standfirst`, LIMITS.standfirst),
        body: paragraphs(section.body, `${field}.body`, LIMITS.sectionBody),
    };
};

const aboutStat = (raw: unknown, field: string): AboutStat => {
    const stat = fields(raw, field);
    const value = string(stat.value, `${field}.value`, LIMITS.statValue);
    const description = string(stat.description, `${field}.description`, LIMITS.panelText);

    // Optional until both datasets hold it, so a figure without a source
    // passes.
    if (absent(stat.source)) {
        return { value, description, source: null };
    }

    const source = fields(stat.source, `${field}.source`);

    return {
        value,
        description,
        source: {
            label: string(source.label, `${field}.source.label`, LIMITS.source),
            href: address(source.href, `${field}.source.href`, outward),
            asOf: day(source.asOf, `${field}.source.asOf`),
        },
    };
};

const audienceCard = (raw: unknown, field: string): AudienceCard => {
    const card = fields(raw, field);

    return {
        heading: lines(card.heading, `${field}.heading`, LIMITS.cardLines, LIMITS.cardLine),
        body: string(card.body, `${field}.body`, LIMITS.panelText),
    };
};

const READERS: { [Id in DocumentId]: (document: Record<string, unknown>) => Copies[Id] } = {
    homePage: (document) => ({
        hero: hero(document.hero, 'hero', HERO_PAGES.homePage),
        seo: seo(document.seo, 'seo'),
    }),
    // In the order the Studio lists the fields, so the refusal names the
    // first one that fails.
    aboutPage: (document) => ({
        hero: hero(document.hero, 'hero', HERO_PAGES.aboutPage),
        sections: exactly(document.sections, 'sections', LIMITS.aboutSections, aboutSection),
        stats: exactly(document.stats, 'stats', LIMITS.aboutStats, aboutStat),
        audiences: exactly(document.audiences, 'audiences', LIMITS.aboutAudiences, audienceCard),
        seo: seo(document.seo, 'seo'),
    }),
    studioPage: (document) => {
        const tabTitle = string(document.tabTitle, 'tabTitle', LIMITS.seoTitle);
        const eyebrow = string(document.eyebrow, 'eyebrow', LIMITS.eyebrow);
        const title = string(document.title, 'title', LIMITS.pageTitle);
        const lead = string(document.lead, 'lead', LIMITS.studioLead);
        const prompts = strings(
            document.prompts,
            'prompts',
            LIMITS.promptsShown,
            LIMITS.prompts,
            LIMITS.prompt,
        );
        const guestLimit = string(document.guestLimit, 'guestLimit', LIMITS.guestLimit);
        const fault = countFault(guestLimit);

        return fault
            ? refuse('guestLimit', fault)
            : { tabTitle, eyebrow, title, lead, prompts, guestLimit };
    },
    publicationsPage: headedPage,
    dataPage: (document) => {
        const page = headedPage(document);
        // Read in the order the Studio lists the fields, so the refusal
        // names the first one that fails.
        const offered = fields(document.suggestions, 'suggestions');
        const suggestions = {
            label: string(offered.label, 'suggestions.label', LIMITS.suggestionsLabel),
            // The Studio may unset a list whose last item is removed.
            queries: absent(offered.queries)
                ? []
                : strings(
                      offered.queries,
                      'suggestions.queries',
                      0,
                      LIMITS.suggestions,
                      LIMITS.suggestion,
                  ),
        };
        const stats = fields(document.stats, 'stats');

        return {
            ...page,
            suggestions,
            stats: {
                indicators: string(stats.indicators, 'stats.indicators', LIMITS.uiLabel),
                publishers: string(stats.publishers, 'stats.publishers', LIMITS.uiLabel),
            },
        };
    },
    sourcesPage: headedPage,
    roadmapPage: (document) => {
        const page = headedPage(document);
        const request = fields(document.request, 'request');
        const track = (key: RequestTrack): RequestTrackCopy => {
            const words = fields(request[key], `request.${key}`);

            return {
                lead: string(words.lead, `request.${key}.lead`, LIMITS.pageLead),
                title: string(words.title, `request.${key}.title`, LIMITS.pageTitle),
                ask: string(words.ask, `request.${key}.ask`, LIMITS.requestAsk),
                placeholder: string(
                    words.placeholder,
                    `request.${key}.placeholder`,
                    LIMITS.placeholder,
                ),
            };
        };

        return {
            ...page,
            request: {
                heading: string(request.heading, 'request.heading', LIMITS.label),
                button: string(request.button, 'request.button', LIMITS.label),
                emailPlaceholder: string(
                    request.emailPlaceholder,
                    'request.emailPlaceholder',
                    LIMITS.placeholder,
                ),
                send: string(request.send, 'request.send', LIMITS.label),
                thanks: string(request.thanks, 'request.thanks', LIMITS.pageLead),
                data: track('data'),
                platform: track('platform'),
                aiTools: track('aiTools'),
            },
        };
    },
    libraryPage: (document) => {
        const copy: Omit<LibraryCopy, 'status'> = {
            ...headedPage(document),
            searchPlaceholder: string(
                document.searchPlaceholder,
                'searchPlaceholder',
                LIMITS.placeholder,
            ),
            filtersLabel: string(document.filtersLabel, 'filtersLabel', LIMITS.uiLabel),
            filters: labels(document.filters, 'filters', LIBRARY_LABELS.filters, LIMITS.uiLabel),
            columns: labels(document.columns, 'columns', LIBRARY_LABELS.columns, LIMITS.uiLabel),
            empty: labels(document.empty, 'empty', ['none', 'noMatch'], LIMITS.uiLine),
            sections: labels(
                document.sections,
                'sections',
                LIBRARY_LABELS.sections,
                LIMITS.uiLabel,
            ),
            facts: labels(document.facts, 'facts', LIBRARY_LABELS.facts, LIMITS.uiLabel),
        };
        const status = labels(document.status, 'status', ['live', 'pinned'], LIMITS.uiLine);

        // The site writes the day into the snapshot's line alone.
        if (tokenFault(status.live, '')) {
            refuse('status.live', 'malformed');
        }

        return tokenFault(status.pinned, DATE_TOKEN)
            ? refuse('status.pinned', 'malformed')
            : { ...copy, status };
    },
    aiPolicyPage: (document) => ({
        title: string(document.title, 'title', LIMITS.pageTitle),
        updated: day(document.updated, 'updated'),
        body: policyBody(document.body, 'body'),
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
        seo: seo(document.seo, 'seo'),
        // Optional, so a link preview falls back to the card the site draws.
        shareImage: absent(document.shareImage)
            ? null
            : image(document.shareImage, 'shareImage', SHARE_IMAGE),
    }),
};

const idOf = (document: Record<string, unknown>): string =>
    typeof document._id === 'string' ? document._id : refuse('_id', 'missing');

/** An item's place among its collection, lowest first. */
const orderOf = (document: Record<string, unknown>): number =>
    typeof document.order === 'number' && Number.isFinite(document.order)
        ? document.order
        : refuse('order', absent(document.order) ? 'missing' : 'malformed');

const ITEM_READERS: {
    [Type in CollectionType]: (document: Record<string, unknown>) => Items[Type];
} = {
    publication: (document) => ({
        key: idOf(document),
        title: string(document.title, 'title', LIMITS.publicationTitle),
        authors: list(document.authors, 'authors', 1, LIMITS.authors).map((author, index) =>
            string(author, `authors[${index}]`, LIMITS.author),
        ),
        date: day(document.date, 'date'),
        summary: string(document.summary, 'summary', LIMITS.summary),
        // Optional until both datasets hold the covers, which the copy file
        // cannot carry.
        cover: absent(document.cover) ? null : image(document.cover, 'cover', PUBLICATION_COVER),
        href: address(document.href, 'href', outward),
        order: orderOf(document),
    }),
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

/** The site's copy from the eleven documents' copies and the collections, with
 *  every contact link and the AI policy's contact runs on the contact email
 *  of the settings, and the publications in their order, then by title. */
export const siteCopyOf = ({
    homePage,
    aboutPage,
    aiPolicyPage,
    publicationsPage,
    studioPage,
    dataPage,
    sourcesPage,
    roadmapPage,
    libraryPage,
    navigation,
    siteSettings,
    publication,
}: Copies): SiteCopy => {
    const contact = <Entry extends NavLink>(entry: Entry): Entry =>
        entry.href === CONTACT_HREF
            ? { ...entry, href: `mailto:${siteSettings.contactEmail}` }
            : entry;

    return {
        home: homePage,
        about: aboutPage,
        aiPolicy: {
            ...aiPolicyPage,
            body: aiPolicyPage.body.map((block) => ({
                ...block,
                spans: block.spans.map((span) =>
                    span.href === CONTACT_HREF
                        ? {
                              ...span,
                              text: siteSettings.contactEmail,
                              href: `mailto:${siteSettings.contactEmail}`,
                          }
                        : span,
                ),
            })),
        },
        nav: {
            groups: navigation.groups.map((group) => ({
                ...group,
                links: group.links.map(contact),
            })),
            buttons: navigation.buttons.map(contact),
            legal: navigation.legal.map(contact),
        },
        ...siteSettings,
        publicationsPage,
        studio: studioPage,
        dataPage,
        sourcesPage,
        roadmapPage,
        library: libraryPage,
        publications: [...publication].sort(
            (a, b) => a.order - b.order || a.title.localeCompare(b.title),
        ),
    };
};
