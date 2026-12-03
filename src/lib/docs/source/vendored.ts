import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { normaliseMkdocs } from '../mkdocs.ts';

/**
 * The vendored corpus (`src/content/dfo-docs/`: `manifest.json` plus files
 * under `corpus/<source>/`, written by scripts/sync-dfo-docs.mjs) rewritten in
 * the layout of the docs corpus contract, so the docs source reads it like a
 * published version. The site serves it while `DOCS_CORPUS_DIR` is unset.
 *
 * Each page goes to its URL path with contract front matter; MkDocs blocks
 * become GitHub alerts and `:::tabs` sets (`normaliseMkdocs`), an admonition
 * title becomes a bold first line, the leading `# Title` goes, and every link
 * between corpus files becomes relative to the new file. The nav becomes a
 * `meta.json` per folder. Skill zips stay where the sync script puts them,
 * under `public/docs/skills/`, and are not copied.
 */

type Page = {
    id: string;
    path: string;
    title: string;
    kind: 'page' | 'skill' | 'external';
    description?: string;
    corpus_path?: string;
    bundle_path?: string;
    url?: string;
    source_repo?: string;
    source_path?: string;
    source_commit?: string;
    last_modified?: string;
};

type Nav = { id: string; title: string; kind: string; page_id?: string; children?: Nav[] };

type Manifest = {
    pages: Page[];
    nav: Nav[];
    generated_at: string;
    generator_commit: string;
    redirects?: { from: string; to: string }[];
};

const posix = path.posix;

const commonDir = (dirs: string[]): string => {
    const parts = dirs.map((dir) => (dir ? dir.split('/') : []));
    const first = parts[0] ?? [];
    let index = 0;

    while (index < first.length && parts.every((part) => part[index] === first[index])) {
        index += 1;
    }

    return first.slice(0, index).join('/');
};

const slugOf = (title: string) =>
    title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');

/** Writes the contract corpus for the vendored corpus at `content` into `out`
 *  (an empty or missing directory). */
export const writeVendoredCorpus = (content: string, out: string): void => {
    const manifest = JSON.parse(
        readFileSync(path.join(content, 'manifest.json'), 'utf8'),
    ) as Manifest;
    const byId = new Map(manifest.pages.map((page) => [page.id, page]));
    const byPath = new Map(manifest.pages.map((page) => [page.path, page]));
    const byCorpus = new Map(
        manifest.pages.flatMap((page) => (page.corpus_path ? [[page.corpus_path, page]] : [])),
    );
    const byBundle = new Map(
        manifest.pages.flatMap((page) => (page.bundle_path ? [[page.bundle_path, page]] : [])),
    );

    const pageOf = (id: string): Page => {
        const page = byId.get(id);

        if (!page) {
            throw new Error(`The docs nav names no page ${id}`);
        }

        return page;
    };

    const hasChildren = (page: Page) =>
        page.path === '' || manifest.pages.some((other) => other.path.startsWith(`${page.path}/`));

    const fileOf = (page: Page): string =>
        page.path === ''
            ? 'index.md'
            : hasChildren(page)
              ? `${page.path}/index.md`
              : `${page.path}.md`;

    const bundleFile = (page: Page) =>
        `skills/${posix.basename(page.bundle_path ?? '', '.zip')}.zip`;

    const relativeTo = (from: Page, file: string) =>
        posix.relative(posix.dirname(fileOf(from)), file);

    // One link as written in `page`'s source, made relative to its new file.
    const rewriteTarget = (page: Page, target: string): string => {
        if (
            /^[a-z][a-z\d+.-]*:/i.test(target) ||
            target.startsWith('#') ||
            target.startsWith('//')
        ) {
            return target;
        }

        const [pathPart = '', anchor = ''] = target.split(/(?=#)/);

        if (target.startsWith('/docs')) {
            const hit = byPath.get(pathPart.replace(/^\/docs\/?/, '').replace(/\/$/, ''));

            return hit ? relativeTo(page, fileOf(hit)) + anchor : target;
        }

        if (target.startsWith('/') || !page.corpus_path) {
            return target;
        }

        const resolved = posix.normalize(posix.join(posix.dirname(page.corpus_path), pathPart));
        const hit = byCorpus.get(resolved);

        if (hit) {
            return relativeTo(page, fileOf(hit)) + anchor;
        }

        const bundle = byBundle.get(resolved);

        return bundle ? relativeTo(page, bundleFile(bundle)) : target;
    };

    const rewriteLinks = (page: Page, body: string): string => {
        let fenced = false;

        return body
            .split('\n')
            .map((line) => {
                if (/^\s*(```|~~~)/.test(line)) {
                    fenced = !fenced;

                    return line.replace(/^(\s*```)py\s*$/, '$1python');
                }

                if (fenced) {
                    return line;
                }

                return line
                    .replace(
                        /\]\(([^)\s]+)((?:\s+"[^"]*")?)\)/g,
                        (_, target: string, title: string) =>
                            `](${rewriteTarget(page, target)}${title})`,
                    )
                    .replace(
                        /^(\s*\[[^\]]+\]:\s+)(\S+)/,
                        (_, head: string, target: string) => head + rewriteTarget(page, target),
                    );
            })
            .join('\n');
    };

    const frontmatter = (page: Page): string => {
        const fields: [string, string | undefined][] = [
            ['id', page.id],
            ['title', page.title],
            ['description', page.description],
            ['kind', page.kind === 'page' ? undefined : page.kind],
            ['external_url', page.url],
            ['source_repo', page.source_repo],
            ['source_path', page.source_path],
            ['source_commit', page.source_commit],
            ['last_modified', page.last_modified],
        ];

        return [
            '---',
            ...fields.flatMap(([key, value]) =>
                value === undefined ? [] : [`${key}: ${JSON.stringify(value)}`],
            ),
            '---',
            '',
        ].join('\n');
    };

    const bodyOf = (page: Page): string => {
        if (page.kind === 'external' || !page.corpus_path) {
            return `${page.title} publishes its own documentation at <${page.url}>.\n`;
        }

        const source = normaliseMkdocs(
            readFileSync(path.join(content, page.corpus_path), 'utf8').replace(
                /^---\n[\s\S]*?\n---\n/,
                '',
            ),
        )
            .replace(/^(\s*)> \[!(\w+)\][ \t]+(\S[^\n]*)$/gm, '$1> [!$2]\n$1> **$3**')
            .replace(/^\s*# [^\n]*\n+/, '');

        return `${rewriteLinks(page, source).trimEnd()}\n`;
    };

    const write = (file: string, text: string) => {
        const full = path.join(out, file);

        mkdirSync(path.dirname(full), { recursive: true });
        writeFileSync(full, text, { flag: 'wx' });
    };

    for (const page of manifest.pages) {
        write(fileOf(page), `${frontmatter(page)}\n${bodyOf(page)}`);
    }

    // A nav group with an index page is that page's folder. One without takes
    // the common folder of its direct pages, or a `(slug)` folder inside it
    // when another group has claimed it.
    const folderOf = new Map<Nav, string>();
    const claimed = new Set<string>(['']);

    const descendants = (node: Nav): Page[] => [
        ...(node.kind === 'group'
            ? node.page_id
                ? [pageOf(node.page_id)]
                : []
            : [pageOf(node.id)]),
        ...(node.children ?? []).flatMap(descendants),
    ];

    const assign = (node: Nav, parentDir: string) => {
        if (node.kind !== 'group') {
            return;
        }

        let dir: string;

        if (node.page_id) {
            dir = pageOf(node.page_id).path;
        } else {
            const dirOf = (page: Page) => {
                const dirname = posix.dirname(fileOf(page).replace(/\/index\.md$/, '.md'));

                return dirname === '.' ? '' : dirname;
            };
            const direct = (node.children ?? [])
                .filter((child) => child.kind !== 'group')
                .map((child) => pageOf(child.id));
            const candidate = commonDir((direct.length ? direct : descendants(node)).map(dirOf));

            dir = claimed.has(candidate)
                ? posix.join(candidate || parentDir, `(${slugOf(node.title)})`)
                : candidate;
        }

        claimed.add(dir);
        folderOf.set(node, dir);

        for (const child of node.children ?? []) {
            assign(child, dir);
        }
    };

    for (const node of manifest.nav) {
        assign(node, '');
    }

    type Folder = { title?: string; pages: string[] };
    const folders = new Map<string, Folder>();

    const targetOf = (node: Nav): string =>
        node.kind === 'group'
            ? (folderOf.get(node) ?? '')
            : fileOf(pageOf(node.id)).replace(/(\/index)?\.md$/, '');

    const entriesFor = (dir: string, children: Nav[]): string[] => {
        const entries: string[] = [];

        for (const child of children) {
            if (child.kind === 'external') {
                entries.push(`external:[${child.title}](${pageOf(child.id).url})`);
                continue;
            }

            const relative = posix.relative(dir, targetOf(child));
            const sub = posix.dirname(relative);

            // A page in a folder no group claims (a skill's references/) is
            // listed through that folder's entries.
            if (
                child.kind !== 'group' &&
                sub !== '.' &&
                !sub.startsWith('..') &&
                !claimed.has(posix.join(dir, sub))
            ) {
                const entry = `...${sub}`;
                const subDir = posix.join(dir, sub);
                const folder = folders.get(subDir) ?? { pages: [] };

                if (!entries.includes(entry)) {
                    entries.push(entry);
                }

                folder.pages.push(posix.basename(relative));
                folders.set(subDir, folder);
                continue;
            }

            entries.push(relative);
        }

        return entries;
    };

    const visit = (node: Nav) => {
        if (node.kind !== 'group') {
            return;
        }

        const dir = folderOf.get(node) ?? '';

        folders.set(dir, { title: node.title, pages: entriesFor(dir, node.children ?? []) });

        for (const child of node.children ?? []) {
            visit(child);
        }
    };

    for (const node of manifest.nav) {
        visit(node);
    }

    folders.set('', {
        title: 'DFO Docs',
        pages: entriesFor('', manifest.nav).map((entry) => (entry === '' ? 'index' : entry)),
    });

    for (const [dir, folder] of folders) {
        write(
            posix.join(dir, 'meta.json'),
            `${JSON.stringify({ ...(folder.title ? { title: folder.title } : {}), pages: folder.pages }, null, 4)}\n`,
        );
    }

    write(
        'corpus.json',
        `${JSON.stringify(
            {
                contract_version: 1,
                version: `${manifest.generated_at.replace(/[-:]/g, '').replace(/\.\d+/, '')}-${manifest.generator_commit.slice(0, 7)}`,
                generated_at: manifest.generated_at,
                generator_commit: manifest.generator_commit,
                redirects: manifest.redirects ?? [],
            },
            null,
            4,
        )}\n`,
    );
};
