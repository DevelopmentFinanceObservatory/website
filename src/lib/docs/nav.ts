import { docsHref } from './href.ts';

/**
 * The docs pages the site links to from outside the docs. The docs repository's
 * `required-pages.yaml` lists the same paths and its build refuses a corpus that lacks one, so add
 * a path there before linking to it here.
 *
 * The list is static, so the root layout never reads the corpus and a corpus outage costs only
 * /docs. Client components import it, so it imports only href.ts.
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

export const linkedDocsHref = (path: LinkedDocsPath): string => docsHref(path);

export const LINKED_DOCS_HREFS: readonly string[] = LINKED_DOCS_PATHS.map(docsHref);

export const DOCS_MENU: { label: string; href: string }[] = [
    { label: 'Get started', href: linkedDocsHref('') },
    { label: 'Data', href: linkedDocsHref('data') },
    { label: 'Build', href: linkedDocsHref('build') },
    { label: 'Reference', href: linkedDocsHref('reference') },
    { label: 'Technical blog', href: linkedDocsHref('tech-blog') },
];

export const DOCS_MENU_ACTION = {
    label: 'Connect',
    href: linkedDocsHref('start/connect-an-assistant'),
};
