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
    'mcp/connect',
    'get-started/get-data',
    'build/share',
    'data/where-the-numbers-come-from',
    'skills/what-a-skill-is',
    'tools/oda-reader',
    'about/cite-and-licence',
    'api/quickstart',
    'build/embed',
    'build/api-keys',
    'api/conventions',
    'build/use-data-in-code',
    'mcp/what-you-can-ask',
    'skills/use-in-your-agent',
] as const;

export type LinkedDocsPath = (typeof LINKED_DOCS_PATHS)[number];

/** The site URL of a docs page the site may link to from outside the docs. */
export const linkedDocsHref = (path: LinkedDocsPath): string => docsHref(path);

/** Every docs page the site may link to from outside the docs, as site URLs. */
export const LINKED_DOCS_HREFS: readonly string[] = LINKED_DOCS_PATHS.map(docsHref);

/** The docs' top-level sections, each opening one of its pages. */
export const DOCS_MENU: { label: string; href: string }[] = [
    { label: 'Home', href: linkedDocsHref('') },
    { label: 'AI assistants (MCP)', href: linkedDocsHref('mcp/connect') },
    { label: 'Get started', href: linkedDocsHref('get-started/get-data') },
    { label: 'Build with the DFO', href: linkedDocsHref('build/share') },
    { label: 'Data', href: linkedDocsHref('data/where-the-numbers-come-from') },
    { label: 'Skills', href: linkedDocsHref('skills/what-a-skill-is') },
    { label: 'Python packages', href: linkedDocsHref('tools/oda-reader') },
    { label: 'About', href: linkedDocsHref('about/cite-and-licence') },
];
