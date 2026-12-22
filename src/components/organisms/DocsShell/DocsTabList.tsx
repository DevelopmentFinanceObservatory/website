import Link from 'next/link';

import { ENTRY, ENTRY_NOTE, ENTRY_TITLE, KEY } from './DocsHome';

import type { TabListGroup } from '@/lib/docs/layout/tabs';

/**
 * The list under a tab-index page's body (`template: tab-index`): the tab's
 * sidebar tree (tabListOf), one section per group with its heading, then each
 * page's title and description as one link. Nothing when the tab lists no
 * other page.
 */
const DocsTabList = ({ groups }: { groups: TabListGroup[] }) =>
    groups.length > 0 && (
        <div className="not-prose docs-wide mt-8 flex flex-col gap-8">
            {groups.map((group) => (
                // A group holds at least one page, and a page sits in one group.
                <section
                    key={group.pages[0]?.url}
                    className="flex flex-col gap-2 border-t border-(--color-charcoal) pt-4"
                >
                    {group.name !== undefined && <h2 className={KEY}>{group.name}</h2>}
                    <ul className="m-0 grid list-none grid-cols-1 gap-x-6 p-0 min-[1100px]:grid-cols-2">
                        {group.pages.map((page) => (
                            <li key={page.url}>
                                <Link href={page.url} prefetch={false} className={ENTRY}>
                                    <span className={ENTRY_TITLE}>{page.name}</span>
                                    {page.description && (
                                        <span className={ENTRY_NOTE}>{page.description}</span>
                                    )}
                                </Link>
                            </li>
                        ))}
                    </ul>
                </section>
            ))}
        </div>
    );

export default DocsTabList;
