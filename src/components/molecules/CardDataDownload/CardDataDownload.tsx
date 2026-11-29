'use client';

import { useSyncExternalStore } from 'react';

import DatasetDownload from '@/components/organisms/DataSearch/DatasetDownload';
import { useStudioVariant } from '@/components/organisms/Studio/hooks/studioContext';
import { useCardDownload } from '@/components/organisms/Studio/hooks/useCardDownload';
import { track } from '@/lib/events/client';
import type { StudioDownloadProps } from '@/lib/events/studioDownload';
import type { CardDownload } from '@/lib/share/cardDisclosure';
import { pinnedDownloadHref } from '@/lib/studio/cardDownload';

// Whether the page has hydrated never changes once it has.
const subscribeNever = () => () => {};

/** Download data for one shared card on a page: Studio's split button
 *  (`DatasetDownload`) over the card and frame the page drew. Its Download
 *  button is a link to the file of the format chosen (`pinnedDownloadHref`):
 *  the card's pinned CSV at `href` until the reader picks another format or
 *  the bundle, the link a reader without JavaScript follows. A
 *  modifier-click, a middle-click and "Save link as" fetch that file
 *  natively and record `studio.download` on the click. A plain click once
 *  hydrated, and the options dialog's Download button, fetch the file of
 *  the choice in the page from the share's data route on the same pin
 *  (`useCardDownload`), show a refusal under the button, and record
 *  `studio.download` once the file arrives. With `fileBase`, each file
 *  saves under the CSV's name with its format's extension. Each record
 *  carries `source`, naming the page: `library` for a Library artifact,
 *  `card` for a share. The chevron waits for hydration. `name` names the
 *  card in the button's accessible name. `bordered` and `buttonClassName`
 *  style it for a row of actions. */
export const CardDataDownload = ({
    download: { kind, ref, shared, fileBase },
    href,
    name,
    source,
    bordered = false,
    buttonClassName,
}: {
    download: CardDownload;
    href: string;
    name: string;
    source: 'card' | 'library';
    bordered?: boolean;
    buttonClassName?: string;
}) => {
    const state = useCardDownload(ref, kind, shared, { source, fileBase });
    const variant = useStudioVariant();
    const hydrated = useSyncExternalStore(
        subscribeNever,
        () => true,
        () => false,
    );
    const options = { format: state.format, bundle: state.bundle };

    const recordFollow = () => {
        const props = { ...options, kind, cardId: ref.component_id, shared: true };

        track(
            'studio.download',
            (source === 'library'
                ? { ...props, source }
                : { ...props, source, variant }) satisfies StudioDownloadProps,
        );
    };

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
