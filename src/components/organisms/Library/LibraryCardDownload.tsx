'use client';

import { useSyncExternalStore } from 'react';

import DatasetDownload from '@/components/organisms/DataSearch/DatasetDownload';
import { useCardDownload } from '@/components/organisms/Studio/hooks/useCardDownload';
import { track } from '@/lib/events/client';
import type { StudioDownloadProps } from '@/lib/events/studioDownload';
import type { LibraryChartData } from '@/lib/library/chartData';
import { pinnedDownloadHref } from '@/lib/studio/cardDownload';

// Whether the page has hydrated never changes once it has.
const subscribeNever = () => () => {};

/** Download data for one Library card: Studio's split button
 *  (`DatasetDownload`) over the card and frame the page drew. Its Download
 *  button is a link to the file of the format chosen (`pinnedDownloadHref`):
 *  the card's pinned CSV at `href` until the reader picks another format or
 *  the bundle, the link a reader without JavaScript follows. A
 *  modifier-click, a middle-click and "Save link as" fetch that file
 *  natively and record `studio.download` on the click. A plain click once
 *  hydrated, and the options dialog's Download button, fetch the file of
 *  the choice in the page from the share's data route on the same pin
 *  (`useCardDownload`), show a refusal under the button, and
 *  record `studio.download` once the file arrives. Every file saves under
 *  the CSV's name (`fileBase`) with its format's extension. The chevron
 *  waits for hydration. `name` names the card in the button's accessible
 *  name. `bordered` and `buttonClassName` style it for a row of actions. */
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
    const state = useCardDownload(ref, kind, shared, { fileBase });
    const hydrated = useSyncExternalStore(
        subscribeNever,
        () => true,
        () => false,
    );
    const options = { format: state.format, bundle: state.bundle };

    const recordFollow = () =>
        track('studio.download', {
            ...options,
            kind,
            cardId: ref.component_id,
            shared: true,
            source: 'library',
        } satisfies StudioDownloadProps);

    return (
        <DatasetDownload
            state={state}
            bordered={bordered}
            buttonClassName={buttonClassName}
            href={pinnedDownloadHref({ csvHref: href, shared, fileBase }, options)}
            onFollow={recordFollow}
            hydrated={hydrated}
            name={name}
        />
    );
};
