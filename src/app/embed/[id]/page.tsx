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

    // Embedded, so it rides someone else's page — never its own search hit.
    return {
        title: row?.title ?? 'DFO Studio',
        robots: { index: false, follow: false },
    };
};

// Counted here, server-side, with nothing stored on the device, so it
// needs no consent. embed.view holds no address or id. data.view stores
// the caller digest (a keyed digest of the client address) in the events
// table, and the export keeps it, so the two rows of one render sit
// together in the export. embed.view holds who viewed the share
// (`viewer`: owner, other, signed_out or unknown) and `internal_eng`, read
// from the domain of the session's verified email, and leaves off the user
// id (src/lib/events/shareView). `shownSlots` are the slots of the data cards
// the embed shows. `incoming` is read during render: inside after() headers()
// throws.
const recordView = (
    incoming: Headers,
    { id, kind, slots }: Pick<ShareRecord, 'id' | 'kind' | 'slots'>,
    shownSlots: number[] | Promise<number[]>,
): void => {
    const host = refererHost(incoming.get('referer'));
    const caller = requestCaller(incoming) ?? null;

    after(async () => {
        // The session is read here, after the response, so the render does not wait on it.
        const { props, who } = await shareViewEvent({
            shareId: id,
            props: { kind, host },
            label: 'embed.view',
            readSession: () =>
                auth.api.getSession({ headers: incoming, query: { disableRefresh: true } }),
            ownsShare: viewerOwnsShare,
        });

        await track('embed.view', props, { ...who, headers: incoming });

        // One data.view per embed served, of the frames dfo-apis last recorded
        // for the share, so the count rests on the site's own render and on
        // nothing a browser reports. The record names them because `?pin=` is
        // the caller's to choose: a Library preview pinned to an earlier
        // frame within the page's cache window is counted on the slot's
        // recorded frame. It uses the same anonymous `who` and
        // carries no share id, which beside the caller digest would tie an
        // owner's address to their account.
        const shown = await Promise.resolve(shownSlots).catch(() => []);
        const dataView = embedDataView({ slots, shownSlots: shown, host, caller });

        if (dataView) {
            await track('data.view', dataView, { ...who, headers: incoming });
        }
    });
};

// The iframe view of a share: just the read-only sheet, or the one card,
// edge to edge. A search share has no sheet to embed. Its data cards are
// drawn here from their slots through the card cache, as on /s/<id>, and a
// card not drawn in time is filled in the browser (src/lib/studio/slotCards).
// `?foot=host` offers the live strip to the site's own page framing the
// embed, which takes it over with a handshake (src/lib/studio/embedHost).
// `?pin=` names, card by card, the frame a live card is drawn on: the
// Library's artifact page names the frame its data table and download
// serve, and the server reads a pinned card on that frame when the share's
// record holds the pin's card, component and revision. A value that is not
// a whole pin is ignored. Beside `?foot=host`, the page framing the embed
// shows that frame's values, so a pin the slot no longer serves shows its
// card as moved on, with a reload (`hold`). Without it, the embed stands
// alone and a lost pin draws the card live (`follow`). A component is drawn in the same view, and
// takes no pin.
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
        // The proxy serves a component page under its code, and leaves the request here when its
        // check fails.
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
    // A live card read that misses the page runs on after the response to
    // fill the cache the next view reads.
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
