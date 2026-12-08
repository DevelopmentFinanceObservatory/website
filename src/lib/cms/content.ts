/**
 * The editable copy of the site and the shape Sanity's answer is narrowed to.
 * DEFAULTS is the copy the site ships with. `parseSiteCopy` reads the answer
 * of SITE_COPY_QUERY field by field, and a field that is missing, empty, or
 * out of bounds keeps its default, so a half-filled document changes only
 * the fields it holds.
 *
 * Pure, with no imports, so client components and `node --test` can load it.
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
 * is set. A `docs` group has no links of its own and lists the sections of
 * the documentation, which come from the docs corpus.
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
    nav: Navigation;
    /** The footer's funder statement. */
    attribution: Span[];
    contactEmail: string;
    /** The footer's call to write in, and the label of its button. */
    contactHeading: string;
    contactLabel: string;
};

export const DEFAULTS: SiteCopy = {
    home: {
        hero: {
            lines: ['Development Finance', 'Data. Simplified.'],
            phoneLines: ['Development', 'Finance Data.', 'Simplified.'],
            description:
                'The DFO integrates data on aid, debt, climate and health finance, domestic budgets, and remittances into a single open platform, where every number is traceable to its source.',
            scrollLabel: 'Get Started',
            scrollHref: '#content',
            credit: { label: 'Built on Data Commons by Google', href: 'https://datacommons.org' },
        },
        seo: {
            title: 'DFO — Development Finance Observatory',
            description:
                'The Development Finance Observatory integrates aid, debt, climate and health finance, domestic budgets, and remittances into a single open platform, where every number is traceable to its source.',
        },
    },
    nav: {
        groups: [
            {
                key: 'data',
                label: 'Data',
                header: true,
                docs: false,
                links: [
                    { key: 'sources', label: 'Sources', href: '/data/sources', header: true },
                    { key: 'roadmap', label: 'Roadmap', href: '/data/roadmap', header: true },
                    { key: 'get-data', label: 'Get Data', href: '/data', header: true },
                    { key: 'library', label: 'Library', href: '/library', header: false },
                    { key: 'studio', label: 'Studio', href: '/studio', header: false },
                ],
            },
            { key: 'docs', label: 'Docs', header: true, docs: true, links: [] },
            {
                key: 'about',
                label: 'About',
                header: false,
                docs: false,
                links: [
                    { key: 'about-dfo', label: 'About DFO', href: '/about', header: false },
                    {
                        key: 'publications',
                        label: 'Publications',
                        href: '/about/publications',
                        header: false,
                    },
                    {
                        key: 'contact',
                        label: 'Contact us',
                        href: 'mailto:data@one.org',
                        header: false,
                    },
                ],
            },
        ],
        buttons: [
            { key: 'get-data', label: 'Get Data', href: '/data' },
            { key: 'open-studio', label: 'Open Studio', href: '/studio' },
        ],
        legal: [
            {
                key: 'privacy',
                label: 'Privacy Policy',
                href: 'https://www.one.org/info/privacy-policy/',
            },
            { key: 'ai-policy', label: 'AI Policy', href: '/ai-policy' },
        ],
    },
    attribution: [
        {
            text: 'The Development Finance Observatory is an initiative by ONE Data. It was built with support from ',
        },
        { text: 'The Rockefeller Foundation', href: 'https://www.rockefellerfoundation.org/' },
        { text: ' via its public charity, RF Catalytic Capital, and ' },
        { text: 'Google.org', href: 'https://www.google.org/' },
        { text: ', and with technical support from ' },
        { text: 'Google Data Commons', href: 'https://datacommons.org' },
        { text: '.' },
    ],
    contactEmail: 'data@one.org',
    contactHeading:
        'If you work in government, research, journalism, or as an institutional partner, this is being built for you. And we’d love to hear from you.',
    contactLabel: 'Contact us',
};

/**
 * The bounds of each field. The Studio imports them for its validation
 * (cms/schemaTypes), and `parseSiteCopy` enforces them again.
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

/** One read for every page: the three singletons by their fixed ids. */
export const SITE_COPY_QUERY = `{
  "home": *[_id == "homePage"][0]{ hero, seo },
  "navigation": *[_id == "navigation"][0]{ groups, headerButtons, legalLinks },
  "settings": *[_id == "siteSettings"][0]{
    attribution, contactEmail, contactHeading, contactLabel
  }
}`;

const EMAIL = /^[^\s@<>"?#%&:,;]+@[^\s@<>"?#%&:,;]+\.[^\s@<>"?#%&:,;]+$/;

const record = (value: unknown): Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {};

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

/** The headline's lines, or null unless there are 1 to `maxLines` of them and
 *  each is 1 to `maxLength` characters. */
const lines = (value: unknown, maxLines: number, maxLength: number): string[] | null => {
    if (!Array.isArray(value) || value.length === 0 || value.length > maxLines) {
        return null;
    }

    const read = value.map((line) => text(line, maxLength));

    return read.every((line) => line !== null) ? read : null;
};

/** Where the hero's button may lead: an anchor of the page or a path of the
 *  site other than the Library. The button draws a downward arrow, which
 *  does not fit a link that opens another website in a new tab. */
export const target = (value: unknown): string | null => {
    const read = anchor(value) ?? path(value);

    return read && !isLibraryHref(read) ? read : null;
};

/** A hero module as a page document holds it, over `fallback`, the page's
 *  built-in hero. The credit is read as a pair of label and address. */
const hero = (raw: unknown, fallback: HeroCopy): HeroCopy => {
    const fields = record(raw);
    const credit = record(fields.credit);
    const creditLabel = text(credit.label, LIMITS.label);
    const creditHref = outward(credit.href);
    const wide = lines(fields.lines, LIMITS.heroLines, LIMITS.heroLine);

    return {
        lines: wide ?? fallback.lines,
        // A headline without its own phone breaking is drawn as the wide
        // one. The default phone lines belong to the default headline, and
        // a phone breaking is read only beside a headline that was read.
        phoneLines:
            (wide && lines(fields.phoneLines, LIMITS.heroPhoneLines, LIMITS.heroPhoneLine)) ??
            wide ??
            fallback.phoneLines,
        description: text(fields.description, LIMITS.description) ?? fallback.description,
        scrollLabel: text(fields.scrollLabel, LIMITS.label) ?? fallback.scrollLabel,
        scrollHref: target(fields.scrollHref) ?? fallback.scrollHref,
        credit:
            creditLabel && creditHref ? { label: creditLabel, href: creditHref } : fallback.credit,
    };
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

/** Sanity keys every array item. An item written without a key is keyed by
 *  its place, under a prefix no Sanity key carries. */
const keyOf = (item: Record<string, unknown>, index: number): string =>
    typeof item._key === 'string' ? item._key : `at:${index}`;

/** Where a link sits. A group's link may lead to the Library, and a header
 *  button's label is short. */
type LinkPlace = { maxLabel: number; library: boolean };

const IN_GROUP: LinkPlace = { maxLabel: LIMITS.navLabel, library: true };

/**
 * A menu link, or null when it lacks a label or an address. A link of kind
 * `contact` writes to the site's contact address, so the address has one
 * home.
 */
const navLink = (
    raw: unknown,
    index: number,
    contactEmail: string,
    place: LinkPlace,
): NavLink | null => {
    const item = record(raw);
    const label = text(item.label, place.maxLabel);
    const href =
        item.kind === 'contact' ? `mailto:${contactEmail}` : (path(item.href) ?? link(item.href));

    return label && href && (place.library || !isLibraryHref(href))
        ? { key: keyOf(item, index), label, href }
        : null;
};

const navLinks = (raw: unknown, max: number, contactEmail: string, place: LinkPlace): NavLink[] =>
    (Array.isArray(raw) ? raw : [])
        .flatMap((item, index) => navLink(item, index, contactEmail, place) ?? [])
        .slice(0, max);

/** The default navigation with its contact link on the site's contact
 *  address. */
const defaultGroups = (contactEmail: string): NavGroup[] =>
    DEFAULTS.nav.groups.map((group) => ({
        ...group,
        links: group.links.map((entry) =>
            entry.href === `mailto:${DEFAULTS.contactEmail}`
                ? { ...entry, href: `mailto:${contactEmail}` }
                : entry,
        ),
    }));

/**
 * The navigation's groups. A group needs a label and, unless it lists the
 * docs sections, one link. The header takes the first LIMITS.headerGroups
 * groups marked for it that hold a link it shows. With no group left, the
 * defaults stand.
 */
const navGroups = (raw: unknown, contactEmail: string): NavGroup[] => {
    let headerRoom: number = LIMITS.headerGroups;

    const groups = (Array.isArray(raw) ? raw : [])
        .map(record)
        .flatMap((group, index): NavGroup[] => {
            const label = text(group.label, LIMITS.headerLabel);
            const docs = group.docs === true;
            const rawLinks = Array.isArray(group.links) ? group.links : [];
            const links = docs
                ? []
                : rawLinks
                      .flatMap((item, at) => {
                          const read = navLink(item, at, contactEmail, IN_GROUP);

                          return read ? [{ ...read, header: record(item).header === true }] : [];
                      })
                      .slice(0, LIMITS.navLinks);

            return label && (docs || links.length > 0)
                ? [{ key: keyOf(group, index), label, header: group.header === true, docs, links }]
                : [];
        })
        .slice(0, LIMITS.navGroups)
        .map((group) => {
            // A group with no link the header shows takes no place there,
            // since the header leaves it out (navItemsOf in Header.tsx).
            const shown =
                group.docs ||
                group.links.some((entry) => entry.header && !isLibraryHref(entry.href));
            const header = group.header && shown && headerRoom > 0;

            headerRoom -= header ? 1 : 0;

            return { ...group, header };
        });

    return groups.length > 0 ? groups : defaultGroups(contactEmail);
};

const nav = (raw: unknown, contactEmail: string): Navigation => {
    const navigation = record(raw);
    const buttons = navLinks(navigation.headerButtons, LIMITS.headerButtons, contactEmail, {
        maxLabel: LIMITS.headerLabel,
        library: false,
    });
    const legal = navLinks(navigation.legalLinks, LIMITS.legalLinks, contactEmail, {
        maxLabel: LIMITS.navLabel,
        library: false,
    });

    return {
        groups: navGroups(navigation.groups, contactEmail),
        buttons: buttons.length > 0 ? buttons : DEFAULTS.nav.buttons,
        legal: legal.length > 0 ? legal : DEFAULTS.nav.legal,
    };
};

/** An SEO module as a page document holds it, over the page's built-in one. */
const seo = (raw: unknown, fallback: Seo): Seo => {
    const fields = record(raw);

    return {
        title: text(fields.title, LIMITS.seoTitle) ?? fallback.title,
        description: text(fields.description, LIMITS.seoDescription) ?? fallback.description,
    };
};

/** The characters an editor typed into the funder statement: its blocks'
 *  spans, without the space the site sets between two blocks. The Studio
 *  counts with the same function. */
export const attributionLength = (blocks: unknown): number =>
    (Array.isArray(blocks) ? blocks : [])
        .map(record)
        .reduce(
            (sum, block) =>
                sum +
                (Array.isArray(block.children) ? block.children : [])
                    .map(record)
                    .reduce(
                        (inner, child) =>
                            inner + (typeof child.text === 'string' ? child.text.length : 0),
                        0,
                    ),
            0,
        );

/**
 * The funder statement as runs of text: every block's spans in order, a span
 * linked when one of its marks names a link whose address parses. Blocks are
 * joined by a space, since the footer sets the statement as one paragraph.
 */
const attribution = (raw: unknown): Span[] | null => {
    if (!Array.isArray(raw)) {
        return null;
    }

    const spans: Span[] = [];

    for (const block of raw.map(record)) {
        const hrefs = new Map<unknown, string>();

        for (const def of Array.isArray(block.markDefs) ? block.markDefs.map(record) : []) {
            const href = def._type === 'link' ? outward(def.href) : null;

            if (href) {
                hrefs.set(def._key, href);
            }
        }

        if (spans.length > 0) {
            spans.push({ text: ' ' });
        }

        for (const child of Array.isArray(block.children) ? block.children.map(record) : []) {
            if (typeof child.text !== 'string' || child.text === '') {
                continue;
            }

            const marks = Array.isArray(child.marks) ? child.marks : [];
            const href = marks.map((mark) => hrefs.get(mark)).find(Boolean);

            spans.push(href ? { text: child.text, href } : { text: child.text });
        }
    }

    const blank = spans.every((span) => span.text.trim() === '');

    return blank || attributionLength(raw) > LIMITS.attribution ? null : spans;
};

/** A plain address with one `@` and a dotted host, or null. The characters
 *  that start a query, a fragment, an escape or a scheme are refused, since
 *  the address is set after `mailto:` as written. */
export const email = (value: unknown): string | null => {
    const read = text(value, LIMITS.email);

    return read && EMAIL.test(read) ? read : null;
};

/** The site's copy from the answer of SITE_COPY_QUERY. Any value that is not
 *  the expected shape, `null` included, reads as the defaults. */
export const parseSiteCopy = (raw: unknown): SiteCopy => {
    const answer = record(raw);
    const home = record(answer.home);
    const settings = record(answer.settings);
    const contactEmail = email(settings.contactEmail) ?? DEFAULTS.contactEmail;

    return {
        home: {
            hero: hero(home.hero, DEFAULTS.home.hero),
            seo: seo(home.seo, DEFAULTS.home.seo),
        },
        nav: nav(answer.navigation, contactEmail),
        attribution: attribution(settings.attribution) ?? DEFAULTS.attribution,
        contactEmail,
        contactHeading:
            text(settings.contactHeading, LIMITS.contactHeading) ?? DEFAULTS.contactHeading,
        contactLabel: text(settings.contactLabel, LIMITS.navLabel) ?? DEFAULTS.contactLabel,
    };
};
