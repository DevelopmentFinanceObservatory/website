'use client';

import { useSyncExternalStore } from 'react';

import DatasetDownload from '@/components/organisms/DataSearch/DatasetDownload';
import { useCardDownload } from '@/components/organisms/Studio/hooks/useCardDownload';
import { track } from '@/lib/events/client';
import type { PageDownloadSource, StudioDownloadProps } from '@/lib/events/studioDownload';
import type { CardDownload } from '@/lib/share/cardDisclosure';
import { pinnedDownloadHref } from '@/lib/studio/cardDownload';

const subscribeNever = () => () => {};

/** Studio's split download button for one shared card on a page. A plain click once hydrated
 *  fetches the file in the page, so that a refusal shows under the button, and any other click is a
 *  plain link to the file. `studio.download` is recorded once the fetched file arrives, or on the
 *  click for a native download. */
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
    source: PageDownloadSource;
    bordered?: boolean;
    buttonClassName?: string;
}) => {
    const state = useCardDownload(ref, kind, shared, { source, fileBase });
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
            source,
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
