'use client';

import { useState, useSyncExternalStore } from 'react';

import styles from './LibraryArtifact.module.scss';

import Button from '@/components/atoms/Button/Button';
import { CardRows } from '@/components/organisms/CardDownload/CardDownload';
import Modal from '@/components/molecules/Modal/Modal';
import type { CardRef, Widget } from '@/lib/chat/widgets';
import type { SharedCardAddress } from '@/lib/studio/cardDownload';

// Whether the page has hydrated never changes once it has.
const subscribeNever = () => () => {};

/** Download data for one Library card: Studio's Download Data sheet, over
 *  the share's data route for the slot that draws the card, pinned to the
 *  card and frame the page drew. The server renders a link to the
 *  card's pinned CSV (`href`), which serves a reader without JavaScript,
 *  and hydration swaps it for the button that opens the sheet. */
export const LibraryCardDownload = ({
    kind,
    cardRef,
    shared,
    label,
    href,
}: {
    kind: Widget['kind'];
    cardRef: CardRef;
    shared: SharedCardAddress;
    label: string | null;
    href: string;
}) => {
    const [open, setOpen] = useState(false);
    const hydrated = useSyncExternalStore(
        subscribeNever,
        () => true,
        () => false,
    );

    if (!hydrated) {
        return (
            <a
                href={href}
                className={styles.download}
                aria-label={label ? `Download CSV of ${label}` : undefined}
            >
                Download CSV
            </a>
        );
    }

    return (
        <>
            <Button
                variant="inline"
                className={styles.download}
                aria-label={label ? `Download data for ${label}` : undefined}
                aria-haspopup="dialog"
                onClick={() => setOpen(true)}
            >
                Download data
            </Button>
            <Modal open={open} onOpenChange={setOpen} title="Download Data" fit>
                {open && (
                    <CardRows
                        cardRef={cardRef}
                        kind={kind}
                        info={null}
                        shared={shared}
                        source="library"
                    />
                )}
            </Modal>
        </>
    );
};
