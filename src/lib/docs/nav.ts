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
    'use/connect-an-assistant',
    'use/find-a-figure',
    'use/studio',
    'data/where-the-numbers-come-from',
    'use/skills',
    'use/skills-in-your-agent',
    'tools/oda-reader',
    'data/cite',
    'build/quickstart',
    'build/embed',
    'build/keys-and-limits',
    'api/conventions',
    'build/use-data-in-code',
] as const;

export type LinkedDocsPath = (typeof LINKED_DOCS_PATHS)[number];

/** The site URL of a docs page the site may link to from outside the docs. */
export const linkedDocsHref = (path: LinkedDocsPath): string => docsHref(path);

/** Every docs page the site may link to from outside the docs, as site URLs. */
export const LINKED_DOCS_HREFS: readonly string[] = LINKED_DOCS_PATHS.map(docsHref);

/** The docs' top-level sections, each opening one of its pages. */
export const DOCS_MENU: { label: string; href: string }[] = [
    { label: 'Home', href: linkedDocsHref('') },
    { label: 'Connect an assistant', href: linkedDocsHref('use/connect-an-assistant') },
    { label: 'Use the DFO', href: linkedDocsHref('use/find-a-figure') },
    { label: 'Data', href: linkedDocsHref('data/where-the-numbers-come-from') },
    { label: 'Build with the DFO', href: linkedDocsHref('build/quickstart') },
    { label: 'Skills', href: linkedDocsHref('use/skills') },
    { label: 'Python packages', href: linkedDocsHref('tools/oda-reader') },
    { label: 'Cite the DFO', href: linkedDocsHref('data/cite') },
];
