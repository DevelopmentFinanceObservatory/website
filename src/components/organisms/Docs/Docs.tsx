import Link from 'next/link';
import type { ReactElement } from 'react';

import styles from './Docs.module.scss';
import DocsScroll from './DocsScroll';
import DocsTree from './DocsTree';
import { renderMarkdown } from './Markdown';

import PageFade from '@/components/molecules/PageFade/PageFade';
import PageHero from '@/components/molecules/PageHero/PageHero';
import { navUrl, type DocsCorpus, type DocsSourcePage } from '@/lib/docs/source/source';

/**
 * Docs → one page of the docs corpus: the light hero, the nav tree on the
 * left, and the page in the middle. The page shows its section path, title,
 * then the rendered markdown (or, for a package documented elsewhere, a card
 * that links out). The Markdown twin of every page sits beside it at <url>.md.
 */
// What DocsScroll aims at when the reader picks another page.
const CONTENT_ID = 'docs-content';

// Each page's rendered Markdown, kept per corpus version and page path. The
// map goes with its corpus when docsCorpus() moves to a new version.
const rendered = new WeakMap<DocsCorpus, Map<string, ReactElement>>();

const pageBody = (corpus: DocsCorpus, page: DocsSourcePage): ReactElement => {
    let byPath = rendered.get(corpus);

    if (!byPath) {
        byPath = new Map();
        rendered.set(corpus, byPath);
    }

    let body = byPath.get(page.path);

    if (!body) {
        body = renderMarkdown(page.path, page.data.content);
        byPath.set(page.path, body);
    }

    return body;
};

const Docs = ({ corpus, page }: { corpus: DocsCorpus; page: DocsSourcePage }) => {
    const { title, frontmatter } = page.data;
    const external = frontmatter.kind === 'external' ? frontmatter.external_url : undefined;
    const trail = corpus.trailOf(page);

    return (
        <section className={styles.section}>
            <PageHero tone="light" boxMinHeight={140}>
                <h1 className={styles.title}>Documentation</h1>
            </PageHero>

            <DocsScroll target={CONTENT_ID} />

            <div className={styles.body}>
                <DocsTree nodes={corpus.source.getPageTree().children} current={navUrl(page)} />

                <article id={CONTENT_ID} className={styles.content}>
                    {trail.length > 0 && (
                        <nav aria-label="Breadcrumb">
                            <ol className={styles.crumbs}>
                                {trail.map((crumb) => (
                                    <li key={crumb.title}>
                                        {crumb.href ? (
                                            <Link href={crumb.href} prefetch={false}>
                                                {crumb.title}
                                            </Link>
                                        ) : (
                                            crumb.title
                                        )}
                                    </li>
                                ))}
                            </ol>
                        </nav>
                    )}
                    <h1 className={styles.sectionTitle}>{title}</h1>

                    {external ? (
                        <a
                            href={external}
                            className={styles.external}
                            target="_blank"
                            rel="noreferrer"
                        >
                            <span className={styles.externalText}>
                                {title} publishes its own documentation.
                            </span>
                            <span className={styles.externalLink}>Open the {title} docs ↗</span>
                        </a>
                    ) : (
                        pageBody(corpus, page)
                    )}

                    <p className={styles.raw}>
                        <a href={`${page.url}.md`}>View as markdown</a>
                    </p>
                </article>
            </div>

            <PageFade />
        </section>
    );
};

export default Docs;
