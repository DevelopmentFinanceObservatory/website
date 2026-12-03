'use client';

import { useSearchContext } from 'fumadocs-ui/contexts/search';
import { useDocsLayout } from 'fumadocs-ui/layouts/docs';

import Icon from '@/components/atoms/Icon/Icon';
import { HeaderSlot } from '@/components/organisms/Header/HeaderSlot';

const BUTTON =
    'inline-flex size-9 cursor-pointer items-center justify-center border-0 rounded-[0.25rem] bg-(--color-yellow-800) text-(--color-gray-2800) transition-colors hover:bg-(--color-sage) data-open:bg-(--color-sage)';

/**
 * Fumadocs' header slot. Below 768 px the Docs layout draws a bar of its
 * own (title, search, contents); this slot draws nothing in the page and
 * puts the search and contents buttons into the site header instead
 * (HeaderSlot), so a phone shows one bar.
 */
export const DocsHeaderButtons = () => {
    const { slots } = useDocsLayout();
    const { open, setOpen } = slots.sidebar.useSidebar();
    const { setOpenSearch } = useSearchContext();

    return (
        <HeaderSlot>
            <span className="me-1 inline-flex gap-1 md:hidden">
                <button
                    type="button"
                    className={BUTTON}
                    aria-label="Search the docs"
                    onClick={() => setOpenSearch(true)}
                >
                    <span data-docs-icon="header" aria-hidden="true">
                        <Icon name="search" />
                    </span>
                </button>
                <button
                    type="button"
                    className={BUTTON}
                    aria-label={open ? 'Close the docs contents' : 'Docs contents'}
                    aria-expanded={open}
                    data-open={open || undefined}
                    onClick={() => setOpen(!open)}
                >
                    <span data-docs-icon="header" aria-hidden="true">
                        <Icon name="session-panel" />
                    </span>
                </button>
            </span>
        </HeaderSlot>
    );
};

/** Fumadocs' sidebar title slot, left empty: the site header says Docs and
 *  the area tab says which part. */
export const DocsNoTitle = () => null;
