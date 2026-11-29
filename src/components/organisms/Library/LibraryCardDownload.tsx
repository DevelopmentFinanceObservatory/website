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
 *  card and frame the page drew. */
export const LibraryCardDownload = ({
    kind,
    cardRef,
    shared,
    label,
}: {
    kind: Widget['kind'];
    cardRef: CardRef;
    shared: SharedCardAddress;
    label: string | null;
}) => {
    const [open, setOpen] = useState(false);

    return (
        <>
            <Button
                variant="inline"
                className={styles.download}
                aria-label={label ? `Download data for ${label}` : undefined}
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
