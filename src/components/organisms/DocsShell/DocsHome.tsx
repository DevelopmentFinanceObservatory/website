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
 * to do: a lede from the corpus home, three jobs for people, the endpoints
 * for machines, and the MCP server's address with its setup pages. The links
 * and their notes come from the corpus (resolveDocsHome). One column below
 * 1100 px.
 */

const KEY =
    'm-0 font-(family-name:--font-dm-mono) text-xs tracking-[0.06em] uppercase text-fd-muted-foreground';
const ENTRY =
    '-mx-2.5 flex flex-col gap-0.5 rounded px-2.5 py-2 no-underline transition-colors duration-200 hover:bg-(--color-pointed)';
const ENTRY_TITLE = 'text-[0.9375rem] font-medium text-fd-foreground';
const ENTRY_NOTE = 'text-[0.8125rem] leading-[1.4] text-fd-muted-foreground';
const MORE =
    'text-[0.9375rem] font-medium text-fd-foreground underline decoration-(--color-sage-dark) underline-offset-[0.2em]';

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
                <p className={KEY}>DFO docs</p>
                <h1 className="m-0">What do you want to do?</h1>
                {lede.length > 0 && (
                    <p className="m-0 max-w-[40rem] text-lg leading-normal text-fd-muted-foreground">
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

            {jobs.length > 0 && (
                <div className="grid grid-cols-1 gap-8 min-[1100px]:grid-cols-3">
                    {jobs.map((job, index) => (
                        <section
                            key={job.name}
                            aria-labelledby={`docs-job-${index + 1}`}
                            className="flex flex-col gap-2 border-t border-(--color-charcoal) pt-4"
                        >
                            <JobKey index={index + 1} name={job.name} />
                            <h2
                                id={`docs-job-${index + 1}`}
                                className="m-0 text-xl leading-tight font-medium"
                            >
                                {job.title}
                            </h2>
                            <p className="m-0 mb-2 text-[0.9375rem] leading-[1.45] text-fd-muted-foreground">
                                {job.lede}
                            </p>
                            <ul className="m-0 list-none p-0">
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
                    className="mt-12 grid grid-cols-1 gap-8 border-t border-(--color-charcoal) pt-4 min-[1100px]:grid-cols-[minmax(0,1fr)_minmax(0,3fr)]"
                >
                    <div className="flex flex-col gap-2">
                        <JobKey index={jobs.length + 1} name="For machines" />
                        <h2 id="docs-machines" className="m-0 text-xl leading-tight font-medium">
                            Endpoints for agents and code
                        </h2>
                    </div>
                    <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] gap-x-6 gap-y-1 p-0">
                        {home.machines.map((entry) => {
                            const body = (
                                <>
                                    <span className={ENTRY_TITLE}>{entry.title}</span>
                                    <code className="font-(family-name:--font-dm-mono) text-[0.8125rem] text-(--color-mint-dark)">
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

            {/* Text and setup links over the address: the page column caps the
                panel near 1,100 px, too narrow for the three in one row. */}
            <section
                aria-labelledby="docs-connect"
                className="docs-home-connect mt-12 grid grid-cols-1 items-center gap-4 rounded-md border border-(--color-net-mid) p-4 min-[1100px]:grid-cols-[minmax(0,1fr)_auto] min-[1100px]:gap-6 min-[1100px]:[&>.docs-address]:order-last min-[1100px]:[&>.docs-address]:col-span-2 min-[1100px]:px-6 min-[1100px]:py-5"
            >
                <div>
                    <h2 id="docs-connect" className="m-0 text-xl leading-tight font-medium">
                        Connect your assistant
                    </h2>
                    <p className="mt-1.5 mb-0 text-[0.9375rem] text-fd-muted-foreground">
                        Add the DFO to your assistant with one address. The MCP server needs no
                        account or token.
                    </p>
                </div>
                <DocsAddress address={`${SITE_ORIGIN}/mcp`} label="Server address" />
                {home.setup.length > 0 && (
                    <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
                        {home.setup.map((link) => (
                            <li key={link.href}>
                                <Link href={link.href} prefetch={false} className={MORE}>
                                    {link.title}
                                </Link>
                            </li>
                        ))}
                    </ul>
                )}
            </section>

            {essay && (
                <section
                    aria-labelledby="docs-essay"
                    className="mt-12 flex flex-col gap-2 border-t border-(--color-charcoal) pt-4"
                >
                    <p className={KEY}>Latest essay</p>
                    <h2 id="docs-essay" className="m-0 text-xl leading-tight font-medium">
                        <Link href={essay.url} prefetch={false} className={MORE}>
                            {essay.title}
                        </Link>
                    </h2>
                    {essay.description && (
                        <p className="m-0 max-w-[40rem] text-[0.9375rem] leading-[1.45] text-fd-muted-foreground">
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
