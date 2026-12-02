/**
 * Prints the site's default copy as the three Sanity documents the site
 * reads, one JSON document per line, for `sanity dataset import`:
 *
 *   node scripts/cms-seed.ts > /tmp/dfo-cms-seed.ndjson
 *   (cd cms && pnpm exec sanity dataset import /tmp/dfo-cms-seed.ndjson --dataset <dataset> --missing)
 *
 * `--missing` leaves a document that already exists untouched, so a second
 * run never overwrites an editor's work.
 */

import { DEFAULTS } from '../src/lib/cms/content.ts';

const { hero, homeSeo, nav, attribution, contactEmail, contactHeading, contactLabel } = DEFAULTS;

/** A menu link as the Studio stores it: a page, another website, or the
 *  contact email, which the link then names by kind and not by address. */
const seedLink = ({ key, label, href }: { key: string; label: string; href: string }) => ({
    _key: key,
    _type: 'navLink',
    label,
    ...(href.startsWith('mailto:')
        ? { kind: 'contact' }
        : { kind: href.startsWith('/') ? 'page' : 'url', href }),
});

const links = attribution.flatMap((span, index) =>
    span.href ? [{ _key: `link${index}`, _type: 'link', href: span.href }] : [],
);

export const documents = [
    {
        _id: 'homePage',
        _type: 'homePage',
        heroLines: hero.lines,
        heroPhoneLines: hero.phoneLines,
        heroDescription: hero.description,
        seo: homeSeo,
        heroScrollLabel: hero.scrollLabel,
        heroScrollHref: hero.scrollHref,
        heroCredit: hero.credit,
    },
    {
        _id: 'navigation',
        _type: 'navigation',
        groups: nav.groups.map(({ key, label, header, docs, links }) => ({
            _key: key,
            _type: 'navGroup',
            label,
            header,
            docs,
            links: links.map((entry) => ({
                ...seedLink(entry),
                _type: 'groupLink',
                header: entry.header,
            })),
        })),
        headerButtons: nav.buttons.map(seedLink),
        legalLinks: nav.legal.map(seedLink),
    },
    {
        _id: 'siteSettings',
        _type: 'siteSettings',
        contactEmail,
        contactHeading,
        contactLabel,
        attribution: [
            {
                _key: 'statement',
                _type: 'block',
                style: 'normal',
                markDefs: links,
                children: attribution.map((span, index) => ({
                    _key: `span${index}`,
                    _type: 'span',
                    text: span.text,
                    marks: span.href ? [`link${index}`] : [],
                })),
            },
        ],
    },
];

// Printed only when run as a script, so a test can import `documents`.
if (import.meta.main) {
    process.stdout.write(documents.map((document) => `${JSON.stringify(document)}\n`).join(''));
}
