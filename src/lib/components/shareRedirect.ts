import { isDeepStrictEqual } from 'node:util';

import { apisCall } from '../apis/call.ts';
import { asRecord } from '../asRecord.ts';
import { boundedCache } from '../boundedCache.ts';
import type { ShareRecord, SharesBackend } from '../chat/apisShares.ts';
import type { FrameRef } from '../chat/widgets.ts';
import { failedOperation } from '../proxy/failedOperation.ts';
import { DEFAULT_THEME } from '../studio/theme.ts';
import { type Component, ComponentError } from './client.ts';
import { everyInThrees } from './everyInThrees.ts';
import { pageLayoutOf } from './pageBoard.ts';
import { readDrawnComponent } from './shareChart.ts';

const SHARE_PATH = /^\/(s|embed)\/([A-Za-z0-9]{8})$/;
// What a v1 share says of its cards that their components do not hold, so a
// share with any of it stays on its v1 page. `views` is the share's own choice
// for a card, and mapping the card does not carry it over.
const PAGE_ONLY_CONTENT = ['notes', 'titles', 'textCards', 'views', 'pitches', 'shownRows'];

// How a share's cards are arranged, which a component holds as its layout or not at all.
const ARRANGEMENT = ['layout', 'order', 'pads', 'ratios'];

const hasEntries = (value: unknown): boolean =>
    Array.isArray(value) ? value.length > 0 : Object.keys(asRecord(value) ?? {}).length > 0;

const legacySlots = (share: ShareRecord): ShareRecord['slots'] | null => {
    const payload = asRecord(share.payload);

    if (payload && PAGE_ONLY_CONTENT.some((field) => hasEntries(payload[field]))) {
        return null;
    }

    if (share.slots.length === 0 || share.slots.some(({ card }) => card === null)) {
        return null;
    }

    if (Array.isArray(payload?.widgets) && payload.widgets.length > 0) {
        const slots = payload.widgets.map((widget) => asRecord(widget));

        if (
            slots.length !== share.slots.length ||
            !slots.every(
                (widget, index) =>
                    widget?.kind !== 'text' && widget?.slot === (share.slots[index]?.slot ?? 0) - 1,
            )
        ) {
            return null;
        }
    }

    return share.slots;
};

// Whether `component` looks as the share was saved: in the site's own theme, and with each card
// where and as large as it was. An old page places several cards itself when the share saved no
// arrangement, and a component's page draws them as a column.
const looksAlike = (share: ShareRecord, component: Component): boolean => {
    const payload = asRecord(share.payload) ?? {};

    if (payload.theme !== undefined && !isDeepStrictEqual(payload.theme, DEFAULT_THEME)) {
        return false;
    }

    if (!ARRANGEMENT.some((field) => hasEntries(payload[field]))) return share.slots.length === 1;
    if (!component.layout || !Array.isArray(payload.widgets)) return false;

    return isDeepStrictEqual(
        pageLayoutOf(payload.widgets, payload),
        payload.widgets.map(({ id }, index) => ({ id, card: component.layout?.[index] })),
    );
};

const equivalent = (
    share: ShareRecord,
    slots: ShareRecord['slots'],
    component: Component,
): boolean =>
    component.published &&
    component.live === (share.mode === 'live') &&
    component.revision === share.revision &&
    component.title === share.title &&
    component.text === null &&
    component.items.length === slots.length &&
    looksAlike(share, component) &&
    component.items.every((item, index) => {
        // A card with no chart would show bare rows.
        if (typeof item === 'string' || item.rows.length === 0 || !item.chart) {
            return false;
        }

        return component.live || item.revision === slots[index]?.card?.revision;
    });

const versionPath = (dataset: string, version: string): string =>
    `/v2/datasets/${encodeURIComponent(dataset)}/versions/${encodeURIComponent(version)}`;

const equivalentFrame = async (
    backend: SharesBackend,
    frame: FrameRef | null | undefined,
    item: Component,
): Promise<boolean> => {
    const version = item.drawnVersion ?? item.sourceVersion;

    if (
        !frame ||
        !/^(?:spec|ops)_[A-Za-z0-9_-]+$/.test(frame.spec_id) ||
        !/^(?:cv|ocv)_[A-Za-z0-9_-]+$/.test(frame.content_version) ||
        !item.dataset ||
        !version
    ) {
        return false;
    }

    const old = versionPath(frame.spec_id, frame.content_version);
    const canonical = versionPath(item.dataset, version);

    if (old === canonical) return true;

    const response = await apisCall(backend.fetch, new URL(old, backend.base), {
        cache: 'no-store',
        redirect: 'manual',
        signal: backend.signal,
    });

    await response.body?.cancel();

    return response.status === 308 && response.headers.get('location') === canonical;
};

/** Whether `page`, made from `share`, was edited since. Its revisions carry on from the share's. */
export const editedSince = (share: ShareRecord, page: Component): boolean =>
    share.revision !== null && page.revision > share.revision;

// What component page `target` is addressed by when it shows all that `share` does, each card's
// drawing included, and null when it does not. A page that has the share's id as its code and a later
// revision was edited after it was made from the share, and its one short address shows the edit.
const pageReplacesShare = async (
    backend: SharesBackend,
    drawingFetch: SharesBackend['fetch'],
    share: ShareRecord,
    target: string,
): Promise<string | null> => {
    if (share.kind !== 'canvas' && share.kind !== 'card') return null;

    const page = await readDrawnComponent({ ...backend, fetch: drawingFetch }, target);

    if (!page) return null;
    if (page.shareCode === share.id && editedSince(share, page)) return share.id;

    const slots = legacySlots(share);

    if (!slots || !equivalent(share, slots, page)) return null;

    const cards = page.items.filter((item) => typeof item !== 'string');

    const same = await everyInThrees(cards, backend.signal, (card, index, signal) =>
        equivalentFrame({ ...backend, signal }, slots[index]?.card?.frame, card),
    );

    return same ? (page.shareCode ?? page.id) : null;
};

const REMEMBERED_MS = 60_000;
// Where each link moves, or null when it stays, by the link and the component it names. A decision takes up to one read
// for each card beside those of the share and its page, and they count against the one allowance
// every visitor shares.
const decisions = boundedCache<string | null>(500, () => Date.now());

/**
 * The component page an old share link moves to, or null when it stays. It moves only when the page
 * shows all the share does, each card's drawing included, or was edited since. The path is
 * `pathname` itself when the page has the share's id as its code. The page is read with `drawingFetch`,
 * which must carry the site's proof (`apisFirstPartyFetch`). A decision not made within the deadline
 * keeps the link. A decision, that one included, holds for REMEMBERED_MS. The link's component is
 * asked for on every visit, so a withdrawn one throws its 410 at once.
 */
export const legacyShareRedirect = async (
    backend: SharesBackend,
    drawingFetch: SharesBackend['fetch'],
    pathname: string,
    share: ShareRecord,
    target: string,
    deadline: AbortSignal,
): Promise<string | null> => {
    const match = SHARE_PATH.exec(pathname);
    if (!match) return null;

    const probe = {
        ...backend,
        signal: backend.signal ? AbortSignal.any([deadline, backend.signal]) : deadline,
    };
    let remember: (address: string | null) => void = () => {};

    try {
        const key = `${share.id} ${target}`;
        let address = decisions.get(key);

        if (address === undefined) {
            remember = (decided) => {
                // A visitor who left cut the reads short, which decides nothing.
                if (!backend.signal?.aborted) {
                    decisions.set(key, decided, Date.now() + REMEMBERED_MS);
                }
            };
            address = await pageReplacesShare(probe, drawingFetch, share, target);
            remember(address);
        }

        return address ? `/${match[1]}/${address}` : null;
    } catch (error) {
        if (error instanceof ComponentError && error.status === 410) throw error;
        if (deadline.aborted) remember(null);
        if (!backend.signal?.aborted) failedOperation('share_alias_read', error);

        return null;
    }
};
