'use client';

import { usePathname } from 'fumadocs-core/framework';
import Link from 'fumadocs-core/link';
import { useFooterItems } from 'fumadocs-ui/utils/use-footer-items';

/**
 * The previous and next pages at the foot of a docs page, in the sidebar's
 * reading order within the current tab: a "Previous" or "Next" label over the
 * page's title. Descriptions stay out, since a skill's runs to a paragraph.
 * Nothing when the page is outside the order.
 */

const CARD =
    'flex flex-col gap-1 rounded border border-(--color-net-mid) px-4 py-3 no-underline transition-colors duration-200 hover:bg-(--color-pointed) @max-lg:col-span-full';
const LABEL =
    'font-(family-name:--font-dm-mono) text-xs tracking-[0.05em] uppercase text-fd-muted-foreground';
const TITLE = 'text-base leading-6 font-medium text-fd-foreground';

const DocsPageFooter = () => {
    const items = useFooterItems();
    const pathname = usePathname().replace(/\/+$/, '');
    const position = items.findIndex((item) => item.url === pathname);

    if (position === -1) {
        return null;
    }

    const previous = items[position - 1];
    const next = items[position + 1];

    return (
        <nav aria-label="Previous and next pages" className="@container grid grid-cols-2 gap-4">
            {previous && (
                <Link href={previous.url} className={CARD}>
                    <span className={LABEL}>Previous</span>
                    <span className={TITLE}>{previous.name}</span>
                </Link>
            )}
            {next && (
                <Link href={next.url} className={`${CARD} text-end @lg:col-start-2`}>
                    <span className={LABEL}>Next</span>
                    <span className={TITLE}>{next.name}</span>
                </Link>
            )}
        </nav>
    );
};

export default DocsPageFooter;
