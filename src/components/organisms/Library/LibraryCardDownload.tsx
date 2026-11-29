'use client';

import { useState } from 'react';

import styles from './LibraryArtifact.module.scss';

import Button from '@/components/atoms/Button/Button';
import { CardRows } from '@/components/organisms/CardDownload/CardDownload';
import Modal from '@/components/molecules/Modal/Modal';
import type { CardRef, Widget } from '@/lib/chat/widgets';
import type { SharedCardAddress } from '@/lib/studio/cardDownload';

/** Download data for one Library card: Studio's Download Data sheet, over
 *  the share's data route for the slot that draws the card, pinned to the
 *  card and frame the page drew. A reader without JavaScript gets a
 *  link to the card's pinned CSV (`href`) in its place. */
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
            <noscript>
                {' '}
                <a href={href} className={styles.download}>
                    Download CSV
                </a>
            </noscript>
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
