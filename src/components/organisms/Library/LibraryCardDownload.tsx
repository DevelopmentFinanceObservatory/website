'use client';

import { useState } from 'react';

import styles from './LibraryArtifact.module.scss';

import Button from '@/components/atoms/Button/Button';
import CardDownload from '@/components/organisms/CardDownload/CardDownload';
import Modal from '@/components/molecules/Modal/Modal';
import type { Widget } from '@/lib/chat/widgets';
import type { SharedCardAddress } from '@/lib/studio/cardDownload';

/** Download data for one Library card: Studio's Download Data sheet, over
 *  the share's data route for the slot that draws the card. */
export const LibraryCardDownload = ({
    widget,
    shared,
    label,
}: {
    widget: Widget;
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
                {open && <CardDownload widget={widget} shared={shared} />}
            </Modal>
        </>
    );
};
