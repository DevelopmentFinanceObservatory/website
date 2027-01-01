'use client';

import * as Popover from '@radix-ui/react-popover';
import {
    type KeyboardEvent,
    type PointerEvent,
    type ReactNode,
    useContext,
    useEffect,
    useRef,
    useState,
} from 'react';

import { PopupContainer } from './popupContainer';

// Long enough for the mouse to cross the gap between the trigger and the popup.
const CLOSE_DELAY_MS = 200;

type HoverPopupProps = {
    trigger: ReactNode;
    // The popup's accessible name, such as the term it defines.
    label: string;
    triggerClassName?: string;
    contentClassName?: string;
    children: ReactNode;
};

/**
 * A mouse opens it on hover, and it stays open over the trigger or the popup, so its text can be
 * selected. A click, tap or key on the trigger pins it until the next one, Escape or a press
 * outside.
 *
 * Pinning moves focus into the popup, which sits outside the tab order, so arrow and Page keys
 * scroll it and Tab moves on from the trigger. Closing returns focus to the trigger only when focus
 * was inside. The caller styles both, including a :focus-visible style for the popup. Inside the
 * house Modal it renders into the dialog's content, where the scroll lock lets it scroll.
 */
const HoverPopup = ({
    trigger,
    label,
    triggerClassName,
    contentClassName,
    children,
}: HoverPopupProps) => {
    const [open, setOpen] = useState(false);
    // Whether a click, tap or key opened it, so the mouse leaving does not close it.
    const pinned = useRef(false);
    const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const triggerRef = useRef<HTMLButtonElement>(null);
    const content = useRef<HTMLDivElement>(null);
    const container = useContext(PopupContainer);
    // Whether focus was inside the popup when it closed, so closing gives it back to the trigger.
    const returnFocus = useRef(false);

    const cancelClose = () => {
        clearTimeout(closeTimer.current);
        closeTimer.current = undefined;
    };

    const show = ({ pin }: { pin: boolean }) => {
        cancelClose();
        pinned.current ||= pin;
        setOpen(true);
    };

    const hide = () => {
        cancelClose();
        returnFocus.current = content.current?.contains(document.activeElement) ?? false;
        pinned.current = false;
        setOpen(false);
    };

    useEffect(() => cancelClose, []);

    // Focus goes back to the trigger before the browser acts on Tab, so the page's tab order takes
    // over. Capture runs this before Radix's focus scope, which would keep focus in the popup.
    const onTab = (event: KeyboardEvent<HTMLDivElement>) => {
        if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey) {
            return;
        }

        triggerRef.current?.focus({ preventScroll: true });
        hide();
    };

    const onMouseLeave = (event: PointerEvent<HTMLElement>) => {
        if (event.pointerType === 'mouse' && !pinned.current) {
            cancelClose();
            closeTimer.current = setTimeout(hide, CLOSE_DELAY_MS);
        }
    };

    return (
        <Popover.Root open={open} onOpenChange={(next) => (next ? show({ pin: true }) : hide())}>
            <Popover.Trigger
                ref={triggerRef}
                type="button"
                className={triggerClassName}
                onPointerEnter={(event) => {
                    if (event.pointerType === 'mouse') {
                        show({ pin: false });
                    }
                }}
                onPointerLeave={onMouseLeave}
                onClick={(event) => {
                    // Pins a hover-opened popup. Radix skips its toggle for a prevented click.
                    if (open && !pinned.current) {
                        event.preventDefault();
                        show({ pin: true });
                        content.current?.focus({ preventScroll: true });
                    }
                }}
            >
                {trigger}
            </Popover.Trigger>
            <Popover.Portal container={container}>
                <Popover.Content
                    ref={content}
                    tabIndex={-1}
                    className={contentClassName}
                    aria-label={label}
                    side="bottom"
                    align="start"
                    sideOffset={6}
                    collisionPadding={16}
                    onOpenAutoFocus={(event) => {
                        if (!pinned.current) {
                            event.preventDefault();
                        }
                    }}
                    onCloseAutoFocus={(event) => {
                        if (!returnFocus.current) {
                            event.preventDefault();
                        }
                    }}
                    onKeyDownCapture={onTab}
                    onPointerEnter={cancelClose}
                    onPointerLeave={onMouseLeave}
                >
                    {children}
                </Popover.Content>
            </Popover.Portal>
        </Popover.Root>
    );
};

export default HoverPopup;
