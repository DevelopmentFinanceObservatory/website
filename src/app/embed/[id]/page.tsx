import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { after } from 'next/server';

import { ComponentEmbed } from '@/components/organisms/ComponentShare/ComponentEmbed';
import EmbedView from '@/components/organisms/EmbedView/EmbedView';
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
import { embedDataView } from '@/lib/events/dataView';
import { refererHost } from '@/lib/events/referer';
import { shareViewEvent } from '@/lib/events/shareView';
import { track } from '@/lib/events/track';
import { citableAddressOf } from '@/lib/library/citableAddress';
import { requestCaller } from '@/lib/proxy/caller';
import {
    EMBED_FOOT_HOST,
    EMBED_FOOT_PARAM,
    EMBED_PIN_PARAM,
    embedPinsOfQuery,
} from '@/lib/studio/embedHost';
import { readEmbedView } from '@/lib/studio/slotCards';

type EmbedPageProps = {
    params: Promise<{ id: string }>;
    searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

export const generateMetadata = async ({ params }: EmbedPageProps): Promise<Metadata> => {
    const { id } = await params;
    const row = COMPONENT_ID.test(id) ? await getComponentShare(id) : await getShareForPage(id);

    // It shows inside someone else's page, so it is never a search hit.
    return {
        title: row?.title ?? 'DFO Studio',
        robots: { index: false, follow: false },
    };
};

// Nothing is stored on the device, so this needs no consent. embed.view has no address, id or user
// id, and data.view has the caller digest. `incoming` is read during render: inside after()
// headers() throws.
const recordView = (
    incoming: Headers,
    { id, kind, slots }: Pick<ShareRecord, 'id' | 'kind' | 'slots'>,
    shownSlots: number[] | Promise<number[]>,
): void => {
    const host = refererHost(incoming.get('referer'));
    const caller = requestCaller(incoming) ?? null;

    after(async () => {
        // The session is read after the response, so the render does not wait on it.
        const { props, who } = await shareViewEvent({
            shareId: id,
            props: { kind, host },
            label: 'embed.view',
            readSession: () =>
                auth.api.getSession({ headers: incoming, query: { disableRefresh: true } }),
            ownsShare: viewerOwnsShare,
        });

        await track('embed.view', props, { ...who, headers: incoming });

        // Counts the recorded frames, because `?pin=` is the caller's to choose. It has no share
        // id, which beside the caller digest would tie an owner's address to their account.
        const shown = await Promise.resolve(shownSlots).catch(() => []);
        const dataView = embedDataView({ slots, shownSlots: shown, host, caller });

        if (dataView) {
            await track('data.view', dataView, { ...who, headers: incoming });
        }
    });
};

// A card not drawn in time is filled in the browser (src/lib/studio/slotCards). `?foot=host` offers
// the live strip to the site's page framing the embed (src/lib/studio/embedHost).
//
// `?pin=` names, card by card, the frame a live card is drawn on. Beside `?foot=host`, the framing
// page shows that frame's values, so a pin the slot no longer serves shows its card as moved on,
// with a reload (`hold`). Without it, the embed stands alone and a lost pin draws the card live
// (`follow`).
const EmbedPage = async ({ params, searchParams }: EmbedPageProps) => {
    const { id } = await params;
    const query = await searchParams;
    const footHost = query?.[EMBED_FOOT_PARAM] === EMBED_FOOT_HOST;

    if (COMPONENT_ID.test(id)) {
        const component = await getComponentShare(id);

        if (!component) notFound();

        const record = componentRecordOf(component);

        recordView(
            await headers(),
            record,
            record.slots.map(({ slot }) => slot),
        );

        return (
            <ComponentEmbed
                component={component}
                citeAs={await citableAddressOf(id, component.shareCode ?? id)}
                footHost={footHost}
            />
        );
    }

    const row = await getShareForPage(id);

    if (!row) {
        // The proxy serves a component page under its code, unless its check fails.
        const page = await pageIdOfCode(await headers(), id);

        if (page)
            redirect(`/embed/${page}${footHost ? `?${EMBED_FOOT_PARAM}=${EMBED_FOOT_HOST}` : ''}`);

        notFound();
    }

    if (row.kind === 'search') {
        notFound();
    }

    const incoming = await headers();
    const pins = embedPinsOfQuery(query?.[EMBED_PIN_PARAM]);
    // A live read that misses the page runs on after the response, to fill the cache.
    const sharedView = readEmbedView(slotDepsFor(incoming), row, {
        pins,
        pinPolicy: footHost ? 'hold' : 'follow',
        waitUntil: after,
    });

    recordView(
        incoming,
        row,
        sharedView.then(({ slots }) => Object.values(slots)),
    );

    const [view, citeAs] = await Promise.all([sharedView, citableAddressOf(row.id)]);

    return <EmbedView shared={{ ...view, citeAs }} footHost={footHost} revision={row.revision} />;
};

export default EmbedPage;
