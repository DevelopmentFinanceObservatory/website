import { DocsPage } from 'fumadocs-ui/layouts/docs/page';
import Link from 'next/link';

import DocsAddress from './DocsAddress';

import {
    docsHomeLede,
    type DocsHome as DocsHomeLinks,
    type DocsHomeLink,
} from '@/lib/docs/layout/home';
import { essayDay, type Essay } from '@/lib/docs/source/essays';
import type { DocsSourcePage } from '@/lib/docs/source/source';
import { SITE_ORIGIN } from '@/lib/site';

/**
 * The docs home in the Fumadocs page frame, organised by what a reader came
 * to do: a lede from the corpus home, the jobs for people, the endpoints for
 * machines, and the MCP server's address with its setup pages. The heading,
 * jobs, Connect text and links come from the corpus home's `home` block
 * (resolveDocsHome). Under the lede, one bar carries the MCP server's
 * address and the first Connect page; the Connect text stays in the data and
 * out of the page. The heading, lede and latest essay sit in the page's text
 * column; the Connect bar, the job grid and the endpoints (`docs-wide`) run
 * to the page's width. One column below 1100 px.
 *
 * From 1100 px the jobs share one set of row tracks for the key, the title,
 * the lede and each page entry: each job is a subgrid spanning those rows,
 * and its page list a subgrid of its own, so a title or note that wraps to
 * more lines moves the same row in every column.
 */

export const KEY =
    'm-0 font-(family-name:--font-dm-mono) text-xs tracking-[0.05em] uppercase text-fd-muted-foreground';
export const ENTRY =
    '-mx-2.5 flex flex-col gap-0.5 rounded px-2.5 py-2 no-underline transition-colors duration-200 hover:bg-(--color-pointed)';
export const ENTRY_TITLE = 'text-base leading-6 font-medium text-fd-foreground';
export const ENTRY_NOTE = 'text-sm text-fd-muted-foreground';
const MORE =
    'text-base font-medium text-fd-foreground underline decoration-(--color-sage-dark) underline-offset-[0.2em]';

const JOB_TITLE = 'm-0 text-2xl leading-[1.25] font-medium tracking-[-0.01em]';
// The rows a job spans above its page list: the key, the title and the lede.
const JOB_HEAD_ROWS = 3;

const JobKey = ({ index, name }: { index: number; name: string }) => (
    <p className={KEY}>
        <span className="mr-1.5 text-fd-foreground">{String(index).padStart(2, '0')}</span>
        {name}
    </p>
);

const Entry = ({ link }: { link: DocsHomeLink }) => (
    <li>
        <Link href={link.href} prefetch={false} className={ENTRY}>
            <span className={ENTRY_TITLE}>{link.title}</span>
            {link.note && <span className={ENTRY_NOTE}>{link.note}</span>}
        </Link>
    </li>
);

const DocsHome = ({
    home,
    page,
    essay,
}: {
    home: DocsHomeLinks;
    page: DocsSourcePage;
    /** The newest essay that is not a draft (latestEssay), shown last. */
    essay: Essay | undefined;
}) => {
    const lede = docsHomeLede(page.path, page.data.content);
    // A group whose pages all dropped out of the corpus shows nothing.
    const jobs = home.jobs.filter((job) => job.links.length > 0);
    // Every job spans as many entry rows as the longest list, so all of them
    // end on the same row.
    const jobPages = Math.max(0, ...jobs.map((job) => job.links.length));
    // The bar has room for one setup page; the first is the reader's next step.
    const [connectLink] = home.connect.links;

    return (
        <DocsPage
            full
            toc={[]}
            tableOfContent={{ enabled: false }}
            tableOfContentPopover={{ enabled: false }}
            breadcrumb={{ enabled: false }}
            footer={{ enabled: false }}
        >
            <header className="flex flex-col gap-3 pb-6">
                <h1 className="m-0">{home.heading}</h1>
                {lede.length > 0 && (
                    <p className="m-0 text-fd-muted-foreground">
                        {lede.map((part, index) =>
                            part.href ? (
                                <Link
                                    key={index}
                                    href={part.href}
                                    prefetch={false}
                                    className="text-fd-foreground underline decoration-(--color-sage-dark) underline-offset-[0.2em]"
                                >
                                    {part.text}
                                </Link>
                            ) : (
                                part.text
                            ),
                        )}
                    </p>
                )}
            </header>

            {/* One bar under the lede: the title, the server address with its
                Copy button, and the first setup page. */}
            <section aria-labelledby="docs-connect" className="docs-home-connect">
                <h2 id="docs-connect" className="docs-home-connect-title">
                    {connectLink ? (
                        <Link href={connectLink.href} prefetch={false}>
                            {home.connect.title}
                        </Link>
                    ) : (
                        home.connect.title
                    )}
                </h2>
                <DocsAddress address={`${SITE_ORIGIN}/mcp`} label="Server address" />
            </section>

            {jobs.length > 0 && (
                <div
                    className="docs-wide grid grid-cols-1 gap-8 min-[1100px]:grid-cols-3 min-[1100px]:gap-y-0"
                    style={
                        {
                            '--docs-job-rows': JOB_HEAD_ROWS + jobPages,
                            '--docs-job-pages': jobPages,
                        } as React.CSSProperties
                    }
                >
                    {jobs.map((job, index) => (
                        <section
                            key={job.name}
                            aria-labelledby={`docs-job-${index + 1}`}
                            className="flex flex-col gap-2 border-t border-(--color-charcoal) pt-4 min-[1100px]:row-span-(--docs-job-rows) min-[1100px]:grid min-[1100px]:grid-rows-subgrid"
                        >
                            <JobKey index={index + 1} name={job.name} />
                            <h2 id={`docs-job-${index + 1}`} className={JOB_TITLE}>
                                {job.title}
                            </h2>
                            <p className="m-0 mb-2 text-base leading-[1.625] text-fd-muted-foreground">
                                {job.lede}
                            </p>
                            <ul className="m-0 list-none p-0 min-[1100px]:row-span-(--docs-job-pages) min-[1100px]:grid min-[1100px]:grid-rows-subgrid min-[1100px]:gap-y-0">
                                {job.links.map((link) => (
                                    <Entry key={link.href} link={link} />
                                ))}
                            </ul>
                        </section>
                    ))}
                </div>
            )}

            {home.machines.length > 0 && (
                <section
                    aria-labelledby="docs-machines"
                    className="docs-wide mt-12 grid grid-cols-1 gap-8 border-t border-(--color-charcoal) pt-4 min-[1100px]:grid-cols-[minmax(0,1fr)_minmax(0,3fr)]"
                >
                    <div className="flex flex-col gap-2">
                        <JobKey index={jobs.length + 1} name="For machines" />
                        <h2 id="docs-machines" className={JOB_TITLE}>
                            Endpoints for agents and code
                        </h2>
                    </div>
                    <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(calc(13*var(--docs-rem)),1fr))] gap-x-6 gap-y-1 p-0">
                        {home.machines.map((entry) => {
                            const body = (
                                <>
                                    <span className={ENTRY_TITLE}>{entry.title}</span>
                                    <code className="font-(family-name:--font-dm-mono) text-sm text-(--color-mint-dark)">
                                        {entry.address}
                                    </code>
                                    <span className={ENTRY_NOTE}>{entry.note}</span>
                                </>
                            );

                            return (
                                <li key={entry.title}>
                                    {entry.href.startsWith('/docs/') ? (
                                        <Link href={entry.href} prefetch={false} className={ENTRY}>
                                            {body}
                                        </Link>
                                    ) : (
                                        // A file the site serves (llms.txt, a twin, the
                                        // OpenAPI document), which a client navigation
                                        // cannot render.
                                        <a href={entry.href} className={ENTRY}>
                                            {body}
                                        </a>
                                    )}
                                </li>
                            );
                        })}
                    </ul>
                </section>
            )}

            {essay && (
                <section
                    aria-labelledby="docs-essay"
                    className="mt-12 flex flex-col gap-2 border-t border-(--color-charcoal) pt-4"
                >
                    <p className={KEY}>Latest essay</p>
                    <h2 id="docs-essay" className={JOB_TITLE}>
                        <Link href={essay.url} prefetch={false} className={MORE}>
                            {essay.title}
                        </Link>
                    </h2>
                    {essay.description && (
                        <p className="m-0 text-base text-fd-muted-foreground">
                            {essay.description}
                        </p>
                    )}
                    <p className={KEY}>
                        <time dateTime={essay.day}>{essayDay(essay)}</time> · {essay.minutes} min
                        read · {essay.author}
                    </p>
                </section>
            )}
        </DocsPage>
    );
};

export default DocsHome;
