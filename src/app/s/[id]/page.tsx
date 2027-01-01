import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { after } from 'next/server';

import { ComponentShare } from '@/components/organisms/ComponentShare/ComponentShare';
import { ShareData } from '@/components/organisms/ShareData/ShareData';
import Studio from '@/components/organisms/Studio/Studio';
import { auth } from '@/lib/auth/auth';
import { componentRecordOf } from '@/lib/components/client';
import { COMPONENT_ID } from '@/lib/components/paths';
import {
    getComponentShare,
    getShareForPage,
    pageIdOfCode,
    type ShareRecord,
    slotDepsFor,
    viewerOwnsShare,
} from '@/lib/chat/shareStore';
import { refererHost } from '@/lib/events/referer';
import { shareViewEvent } from '@/lib/events/shareView';
import { track } from '@/lib/events/track';
import { citableAddressOf } from '@/lib/library/citableAddress';
import { disclosureOfView } from '@/lib/studio/shareData';
import { readRecordView } from '@/lib/studio/slotCards';

type SharePageProps = { params: Promise<{ id: string }> };

export const generateMetadata = async ({ params }: SharePageProps): Promise<Metadata> => {
    const { id } = await params;
    const row = COMPONENT_ID.test(id) ? await getComponentShare(id) : await getShareForPage(id);

    // A share link is unlisted: anyone with it can read it, nobody should find it in a search.
    return {
        title: row?.title ? `${row.title} — DFO Studio` : 'DFO Studio',
        robots: { index: false, follow: false },
    };
};

// No identifier and nothing stored on the device, so this needs no consent. `incoming` is read
// during render: inside after() headers() throws.
const recordOpen = (
    incoming: Headers,
    { id, kind, mode }: Pick<ShareRecord, 'id' | 'kind' | 'mode'>,
): void => {
    const host = refererHost(incoming.get('referer'));

    after(async () => {
        // The session is read after the response, so the render does not wait on it.
        const { props, who } = await shareViewEvent({
            shareId: id,
            props: { kind, mode, host },
            label: 'share.open',
            readSession: () =>
                auth.api.getSession({ headers: incoming, query: { disableRefresh: true } }),
            ownsShare: viewerOwnsShare,
        });

        await track('share.open', props, { ...who, headers: incoming });
    });
};

// A card not drawn in time is filled in the browser (src/lib/studio/slotCards). The data section is
// awaited outside any Suspense boundary, so its HTML arrives in place in the document instead of
// streamed into a hidden element.
const SharePage = async ({ params }: SharePageProps) => {
    const { id } = await params;
    if (COMPONENT_ID.test(id)) {
        const component = await getComponentShare(id);

        if (!component) notFound();

        const { kind, mode } = componentRecordOf(component);

        recordOpen(await headers(), { id, kind, mode });

        return <ComponentShare component={component} />;
    }

    const row = await getShareForPage(id);

    if (!row) {
        // The proxy serves a component page under its code, unless its check fails.
        const page = await pageIdOfCode(await headers(), id);

        if (page) redirect(`/s/${page}`);

        notFound();
    }

    const incoming = await headers();

    // Scheduled before the redirect below, which throws.
    recordOpen(incoming, row);

    // The search page loads the share's references and replays (or reads back) the data.
    if (row.kind === 'search') {
        redirect(`/data?share=${row.id}`);
    }

    const deps = slotDepsFor(incoming);
    // A live read that misses the page runs on after the response, to fill the cache.
    const [view, citeAs] = await Promise.all([
        readRecordView(deps, row, { readLive: true, waitUntil: after }),
        citableAddressOf(row.id),
    ]);
    const cards = disclosureOfView(row, view);

    return (
        <>
            <Studio shared={{ ...view, citeAs }} />
            <ShareData kind={row.kind} cards={cards} />
        </>
    );
};

export default SharePage;
