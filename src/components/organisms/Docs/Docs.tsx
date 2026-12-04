import Link from 'next/link';

import styles from './Docs.module.scss';
import DocsScroll from './DocsScroll';
import DocsTree from './DocsTree';
import { pageBody } from './renderedPages';

import PageFade from '@/components/molecules/PageFade/PageFade';
import PageHero from '@/components/molecules/PageHero/PageHero';
import {
    changelogDay,
    changelogEntries,
    changelogEntryOf,
    versionLabel,
    type ChangelogEntry,
} from '@/lib/docs/source/changelog';
import { essayDay, essayOf, essays, type Essay } from '@/lib/docs/source/essays';
import { patternOf, patterns } from '@/lib/docs/source/patterns';
import { navUrl, type DocsCorpus, type DocsSourcePage } from '@/lib/docs/source/source';

/**
 * Docs → one page of the docs corpus: the light hero, the nav tree on the
 * left, and the page in the middle. The page shows its section path, title,
 * then the rendered markdown (or, for a package documented elsewhere, a card
 * that links out). An essay shows its date and draft mark under the title,
 * and the Technical blog's index (`template: essay-index`) lists the essays
 * as links. A pattern draws as a plain page with a draft mark under the
 * title, and the patterns index (`template: pattern-index`) lists the patterns
 * as links after its body. A changelog entry shows its date and versions
 * under the title, and the changelog's index (`template: changelog`) lists
 * the entries as links. A page whose template the site does not know draws
 * as a plain page. The Markdown twin of every page sits beside it at
 * <url>.md.
 */
// What DocsScroll aims at when the reader picks another page.
const CONTENT_ID = 'docs-content';

const EssayDate = ({ essay }: { essay: Essay }) => (
    <>
        <time dateTime={essay.day}>{essayDay(essay)}</time>
        {essay.draft && <span className={styles.draft}>Draft</span>}
    </>
);

const EntryDate = ({ entry }: { entry: ChangelogEntry }) => (
    <>
        <time dateTime={entry.day}>{changelogDay(entry)}</time>
        {entry.versions.map((version) => ` · ${versionLabel(version)}`).join('')}
    </>
);

const Docs = ({ corpus, page }: { corpus: DocsCorpus; page: DocsSourcePage }) => {
    const { title, frontmatter } = page.data;
    const external = frontmatter.kind === 'external' ? frontmatter.external_url : undefined;
    const trail = corpus.trailOf(page);
    const essay = essayOf(page);
    const pattern = patternOf(corpus, page);
    const entry = changelogEntryOf(page);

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

                    {essay && (
                        <p className={styles.essayMeta}>
                            <EssayDate essay={essay} />
                        </p>
                    )}

                    {pattern?.draft && (
                        <p className={styles.essayMeta}>
                            <span className={styles.draft}>Draft</span>
                        </p>
                    )}

                    {entry && (
                        <p className={styles.essayMeta}>
                            <EntryDate entry={entry} />
                        </p>
                    )}

                    {frontmatter.template === 'changelog' && (
                        <ul className={styles.essays}>
                            {changelogEntries(corpus).map((item) => (
                                <li key={item.url}>
                                    <Link href={item.url} prefetch={false}>
                                        {item.title}
                                    </Link>
                                    <span className={styles.essayMeta}>
                                        <EntryDate entry={item} />
                                    </span>
                                </li>
                            ))}
                        </ul>
                    )}

                    {frontmatter.template === 'essay-index' && (
                        <ul className={styles.essays}>
                            {essays(corpus).map((item) => (
                                <li key={item.url}>
                                    <Link href={item.url} prefetch={false}>
                                        {item.title}
                                    </Link>
                                    <span className={styles.essayMeta}>
                                        <EssayDate essay={item} />
                                    </span>
                                </li>
                            ))}
                        </ul>
                    )}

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

                    {frontmatter.template === 'pattern-index' && (
                        <ul className={styles.essays}>
                            {patterns(corpus).map((item) => (
                                <li key={item.url}>
                                    <Link href={item.url} prefetch={false}>
                                        {item.title}
                                    </Link>
                                    {item.draft && <span className={styles.draft}>Draft</span>}
                                </li>
                            ))}
                        </ul>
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
