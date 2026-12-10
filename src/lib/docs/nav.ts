import { docsHref } from './href.ts';

/**
 * The docs pages the site links to from outside the docs: the header's Docs
 * dropdown, the footer's Docs column, the Build tools boxes, the API keys
 * panel and the /llms.txt preface. These are the paths dfo-docs lists in
 * `required-pages.yaml`, and its build refuses a corpus that lacks one, so
 * these links cannot break. Add a path there before linking to it here.
 *
 * The list is static, so the root layout never reads the corpus and a corpus
 * outage costs only /docs. It imports nothing beyond href.ts, so client
 * components can use it.
 */
const LINKED_DOCS_PATHS = [
    '',
    'start/connect-an-assistant',
    'start/skills',
    'start/add-skills',
    'start/use-the-website',
    'start/quickstart',
    'data',
    'data/how-the-dfo-answers',
    'data/when-it-cannot-answer',
    'data/where-the-numbers-come-from',
    'data/cite',
    'build',
    'build/embed',
    'build/keys-and-limits',
    'build/use-a-download-in-code',
    'api/conventions',
    'tools/oda-reader',
    'reference',
    'reference/mcp',
    'tech-blog',
] as const;

export type LinkedDocsPath = (typeof LINKED_DOCS_PATHS)[number];

/** The site URL of a docs page the site may link to from outside the docs. */
export const linkedDocsHref = (path: LinkedDocsPath): string => docsHref(path);

/** Every docs page the site may link to from outside the docs, as site URLs. */
export const LINKED_DOCS_HREFS: readonly string[] = LINKED_DOCS_PATHS.map(docsHref);

/** The docs' areas, each opening the page its tab links to on the docs pages. */
export const DOCS_MENU: { label: string; href: string }[] = [
    { label: 'Get started', href: linkedDocsHref('') },
    { label: 'Data', href: linkedDocsHref('data') },
    { label: 'Build', href: linkedDocsHref('build') },
    { label: 'Reference', href: linkedDocsHref('reference') },
    { label: 'Technical blog', href: linkedDocsHref('tech-blog') },
];

/** The action row under the Docs menu: the first task most readers come for. */
export const DOCS_MENU_ACTION = {
    label: 'Connect',
    href: linkedDocsHref('start/connect-an-assistant'),
};

/** The docs areas, then the action row: a CMS group marked as documentation. */
export const DOCS_LINKS: { label: string; href: string }[] = [...DOCS_MENU, DOCS_MENU_ACTION];
