'use client';

import { useState } from 'react';

import styles from './LibraryArtifact.module.scss';

import { CardRows } from '@/components/organisms/CardDownload/CardDownload';
import Modal from '@/components/molecules/Modal/Modal';
import type { CardRef, Widget } from '@/lib/chat/widgets';
import type { SharedCardAddress } from '@/lib/studio/cardDownload';

/** Download data for one Library card: Studio's Download Data sheet, over
 *  the share's data route for the slot that draws the card, pinned to the
 *  card and frame the page drew. The control is a link to the card's CSV
 *  (`href`), which a plain click opens as the sheet, so a reader without
 *  JavaScript, or a modified click, gets the file. */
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
            <a
                href={href}
                className={styles.download}
                aria-label={label ? `Download data for ${label}` : undefined}
                onClick={(event) => {
                    if (
                        event.button !== 0 ||
                        event.metaKey ||
                        event.ctrlKey ||
                        event.shiftKey ||
                        event.altKey
                    ) {
                        return;
                    }

                    event.preventDefault();
                    setOpen(true);
                }}
            >
                Download data
            </a>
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
