'use client';

import { Popover, PopoverContent, PopoverTrigger } from 'fumadocs-ui/components/ui/popover';
import type { ReactNode } from 'react';

/**
 * A phrase with a note (`docs-note`, remark.ts): the phrase is underlined
 * with dots and shows the note in a card on hover, focus or tap.
 */
export default function DocsNote({ phrase, note }: { phrase: ReactNode; note: ReactNode }) {
    return (
        <Popover>
            <PopoverTrigger
                openOnHover
                delay={100}
                closeDelay={200}
                nativeButton={false}
                render={<span />}
                className="cursor-help underline decoration-dotted decoration-1 underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-sage-dark)"
            >
                {phrase}
            </PopoverTrigger>
            <PopoverContent className="w-auto max-w-[min(calc(22*var(--docs-rem)),92vw)] border-(--color-grid-line-light) bg-fd-popover px-3 py-2 leading-normal">
                {note}
            </PopoverContent>
        </Popover>
    );
}
