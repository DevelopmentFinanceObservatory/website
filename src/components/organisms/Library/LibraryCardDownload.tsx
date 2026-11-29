'use client';

import { useSyncExternalStore } from 'react';

import DatasetDownload from '@/components/organisms/DataSearch/DatasetDownload';
import { useCardDownload } from '@/components/organisms/Studio/hooks/useCardDownload';
import type { LibraryChartData } from '@/lib/library/chartData';

// Whether the page has hydrated never changes once it has.
const subscribeNever = () => () => {};

/** Download data for one Library card: Studio's split button
 *  (`DatasetDownload`) over the share's data route for the slot that draws
 *  the card, pinned to the card and frame the page drew. Its Download
 *  button is a link to the card's pinned CSV (`href`), which serves a reader
 *  without JavaScript and, once hydrated, runs the download on a plain
 *  click. The chevron waits for hydration. Every file it
 *  saves takes the name that CSV's route gives it (`fileBase`), with its
 *  format's extension. `name` names
 *  the card in the button's accessible name. `bordered` and
 *  `buttonClassName` style it for a row of actions. */
export const LibraryCardDownload = ({
    download: { kind, ref, shared, fileBase },
    href,
    name,
    bordered = false,
    buttonClassName,
}: {
    download: NonNullable<LibraryChartData['download']>;
    href: string;
    name: string;
    bordered?: boolean;
    buttonClassName?: string;
}) => {
    const state = useCardDownload(ref, kind, shared, 'library', fileBase);
    const hydrated = useSyncExternalStore(
        subscribeNever,
        () => true,
        () => false,
    );

    return (
        <DatasetDownload
            state={state}
            bordered={bordered}
            buttonClassName={buttonClassName}
            href={href}
            hydrated={hydrated}
            name={name}
        />
    );
};
