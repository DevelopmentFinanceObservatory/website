'use client';

import { Popover, PopoverContent, PopoverTrigger } from 'fumadocs-ui/components/ui/popover';
import { useRef, useState, useSyncExternalStore, type FocusEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';

const subscribeToNothing = () => () => {};

/**
 * A phrase with a note (`docs-note`, remark.ts). Before it hydrates, and
 * without JavaScript, the note follows the phrase in brackets. Once hydrated
 * the phrase is underlined with dots and the bracketed note stays after it,
 * visually hidden, so assistive technology reads it once in reading order
 * and a keyboard reaches any link in it, which shows the note while it has
 * focus. The card, which opens on hover, tap or keyboard focus on the
 * phrase, is a visual copy hidden from assistive technology. It closes on
 * Escape, on Tab, or when focus leaves both the phrase and the card.
 */
export default function DocsNote({ phrase, note }: { phrase: ReactNode; note: ReactNode }) {
    const hydrated = useSyncExternalStore(
        subscribeToNothing,
        () => true,
        () => false,
    );
    const [open, setOpen] = useState(false);
    const card = useRef<HTMLDivElement>(null);
    const trigger = useRef<HTMLElement | null>(null);
    // Set when Escape closes the card, so the focus Base UI hands back to
    // the phrase does not open it again.
    const dismissed = useRef(false);

    const copy = (
        <span className={hydrated ? 'sr-only focus-within:not-sr-only' : undefined}> ({note})</span>
    );

    if (!hydrated) {
        return (
            <span>
                {phrase}
                {copy}
            </span>
        );
    }

    // Focus moving between the phrase and its card keeps the card open.
    const closeOnLeave = (event: FocusEvent) => {
        const next = event.relatedTarget;

        if (
            !(next instanceof Node) ||
            (!card.current?.contains(next) && !trigger.current?.contains(next))
        ) {
            dismissed.current = false;
            setOpen(false);
        }
    };

    return (
        <span>
            <Popover
                open={open}
                onOpenChange={(next, details) => {
                    dismissed.current = !next && details.reason === 'escape-key';
                    setOpen(next);
                }}
            >
                <PopoverTrigger
                    ref={(node: HTMLElement | null) => {
                        trigger.current = node;
                    }}
                    openOnHover
                    delay={100}
                    closeDelay={200}
                    nativeButton={false}
                    render={<span />}
                    // The card is hidden from assistive technology, so the
                    // phrase announces no button or popup.
                    role={undefined}
                    aria-haspopup={undefined}
                    aria-expanded={undefined}
                    aria-controls={undefined}
                    className="cursor-help underline decoration-dotted decoration-1 underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-sage-dark)"
                    // Keyboard focus opens the card. A tap focuses the phrase
                    // too, and opens the card through the press alone.
                    onFocus={(event) => {
                        if (dismissed.current) {
                            dismissed.current = false;
                        } else if (event.currentTarget.matches(':focus-visible')) {
                            setOpen(true);
                        }
                    }}
                    // Tab closes the card first, which removes Base UI's focus
                    // guards, so focus moves on in page order to the note's
                    // copy and never into the card.
                    onKeyDown={(event) => {
                        if (event.key === 'Tab' && open) {
                            dismissed.current = false;
                            flushSync(() => setOpen(false));
                        }
                    }}
                    onBlur={closeOnLeave}
                >
                    {phrase}
                </PopoverTrigger>
                <PopoverContent
                    ref={card}
                    initialFocus={false}
                    aria-hidden
                    onBlur={closeOnLeave}
                    className="w-auto max-w-[min(calc(22*var(--docs-rem)),92vw)] border-(--color-grid-line-light) bg-fd-popover px-3 py-2 leading-normal"
                >
                    {note}
                </PopoverContent>
            </Popover>
            {copy}
        </span>
    );
}
