import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { after } from 'next/server';

import { ComponentShare } from '@/components/organisms/ComponentShare/ComponentShare';
import { ShareData } from '@/components/organisms/ShareData/ShareData';
import Studio from '@/components/organisms/Studio/Studio';
import { auth } from '@/lib/auth/auth';
import { ComponentError, componentRecordOf } from '@/lib/components/client';
import { COMPONENT_ID } from '@/lib/components/paths';
import {
    getComponentShare,
    getPublicShareComponent,
    getShareForPage,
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
    const native = COMPONENT_ID.test(id) ? await publicComponent(id) : null;
    const row = COMPONENT_ID.test(id) ? native : await getShareForPage(id);
    const title = native?.answer?.query ?? row?.title;

    return {
        title: title ? `${title} — ${native?.answer ? 'DFO Data' : 'DFO Studio'}` : 'DFO Studio',
        robots: { index: false, follow: false },
    };
};

const publicComponent = (id: string) =>
    getPublicShareComponent(id).catch((error: unknown) => {
        if (error instanceof ComponentError && error.status === 410) return null;
        throw error;
    });

// Counted here, server-side, with no identifier and nothing stored on the
// device, so it needs no consent. The event holds who viewed the share
// (`viewer`: owner, other, signed_out or unknown) and `internal_eng`, read from the domain of the session's
// verified email, and leaves off the user id (src/lib/events/shareView).
// `incoming` is read during render: inside after() headers() throws.
const recordOpen = (
    incoming: Headers,
    { id, kind, mode }: Pick<ShareRecord, 'id' | 'kind' | 'mode'>,
): void => {
    const host = refererHost(incoming.get('referer'));

    after(async () => {
        // The session is read here, after the response, so the render does not wait on it.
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

// A public share: the Studio, read-only, on the share dfo-apis holds. No
// account needed to look. Its data cards are drawn here from their slots,
// a snapshot's on the frames its record pins and a live share's on current
// data through the loader's cache, and a card not drawn in time is filled
// in the browser (src/lib/studio/slotCards). Below the Studio, the data
// section shows each drawn card's values as server HTML
// (src/lib/studio/shareData), from the same view the Studio gets, so one
// load per card draws both. It is awaited with the Studio, outside any
// Suspense boundary, so its HTML arrives in place in the document instead
// of streamed into a hidden element.
const SharePage = async ({ params }: SharePageProps) => {
    const { id } = await params;
    if (COMPONENT_ID.test(id)) {
        const record = await publicComponent(id);

        if (!record) notFound();

        if (record.answer) {
            recordOpen(await headers(), { id, kind: 'search', mode: record.answer.mode });
            redirect(`/data?share=${id}`);
        }

        const component = await getComponentShare(id);

        if (!component) notFound();

        const { kind, mode } = componentRecordOf(component);

        recordOpen(await headers(), { id, kind, mode });

        return <ComponentShare component={component} />;
    }

    const row = await getShareForPage(id);

    if (!row) {
        notFound();
    }

    const incoming = await headers();

    // Scheduled before the redirect below, which throws.
    recordOpen(incoming, row);

    // A search result opens on the search page itself, which loads the
    // share's references and replays (or reads back) the data.
    if (row.kind === 'search') {
        redirect(`/data?share=${row.id}`);
    }

    const deps = slotDepsFor(incoming);
    // A live card read that misses the page runs on after the response to
    // fill the cache the next view reads.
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
