'use client';

import * as Dialog from '@radix-ui/react-dialog';
import classNames from 'classnames';
import { ReactNode, useRef, useState } from 'react';

import styles from './Modal.module.scss';

import Icon from '@/components/atoms/Icon/Icon';
import { PopupContainer } from '@/components/molecules/HoverPopup/popupContainer';

export type ModalProps = {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    title: string;
    actions?: ReactNode;
    // 'panel' docks to the right edge, 'center' floats mid-screen.
    placement?: 'panel' | 'center';
    // Panels size to their content instead of stretching to the page bottom.
    fit?: boolean;
    // Pinned under the scrolling body.
    footer?: ReactNode;
    // Off suits a drawer beside the content it edits, but a keyboard user then cannot Tab into the
    // dialog until they click it.
    autoFocus?: boolean;
    // A selector for what takes focus on open, in place of the close button.
    initialFocus?: string;
    // Takes focus on close when the opener has left the page, as a moved card's source line does.
    returnFocus?: () => HTMLElement | null | undefined;
    className?: string;
    children: ReactNode;
};

/** The house dialog shell, for drawers and centred dialogs alike. */
const Modal = ({
    open,
    onOpenChange,
    title,
    actions,
    placement = 'panel',
    fit = false,
    footer,
    autoFocus = false,
    initialFocus,
    returnFocus,
    className,
    children,
}: ModalProps) => {
    // These dialogs open from plain buttons, not a Dialog.Trigger, so Radix returns no focus.
    const openerRef = useRef<HTMLElement | null>(null);
    // Where a HoverPopup inside the dialog renders its popup.
    const [content, setContent] = useState<HTMLDivElement | null>(null);

    return (
        <Dialog.Root open={open} onOpenChange={onOpenChange}>
            <Dialog.Portal>
                <Dialog.Overlay className={styles.overlay} />
                <Dialog.Content
                    ref={setContent}
                    className={classNames(
                        styles.modal,
                        placement === 'panel' ? styles.panel : styles.center,
                        fit && styles.fit,
                        className,
                    )}
                    onOpenAutoFocus={(event) => {
                        // The body means the opener left the page as the dialog opened.
                        openerRef.current =
                            document.activeElement instanceof HTMLElement &&
                            document.activeElement !== document.body
                                ? document.activeElement
                                : null;

                        if (initialFocus) {
                            event.preventDefault();
                            content?.querySelector<HTMLElement>(initialFocus)?.focus();
                        } else if (!autoFocus) {
                            event.preventDefault();
                        }
                    }}
                    onCloseAutoFocus={(event) => {
                        event.preventDefault();

                        const opener = openerRef.current;

                        (opener?.isConnected ? opener : returnFocus?.())?.focus();
                    }}
                >
                    <header className={styles.head}>
                        <Dialog.Title className={styles.title}>{title}</Dialog.Title>
                        <div className={styles.headActions}>
                            {actions}
                            <Dialog.Close className={styles.close} aria-label="Close">
                                <Icon name="closer" />
                            </Dialog.Close>
                        </div>
                    </header>
                    <PopupContainer value={content}>
                        <div className={classNames(styles.body, !!footer && styles.bodyFooted)}>
                            {children}
                        </div>
                        {footer && <footer className={styles.foot}>{footer}</footer>}
                    </PopupContainer>
                </Dialog.Content>
            </Dialog.Portal>
        </Dialog.Root>
    );
};

export default Modal;
