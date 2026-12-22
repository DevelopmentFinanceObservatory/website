import { apisCall } from '../apis/call.ts';
import { asRecord } from '../asRecord.ts';
import { SHARE_ID, readShare, type ShareRecord, type SharesBackend } from '../chat/apisShares.ts';
import type { FrameRef } from '../chat/widgets.ts';
import { failedOperation } from '../proxy/failedOperation.ts';
import {
    type Component,
    ComponentError,
    hasDrawing,
    readComponent,
    resolveComponentAlias,
} from './client.ts';
import { everyInThrees } from './everyInThrees.ts';
import { everyCardDraws } from './shareChart.ts';

const SHARE_PATH = /^\/(s|embed)\/([A-Za-z0-9]{8})$/;
// What a v1 share says of its cards that their components do not hold, so a
// share with any of it stays on its v1 page. `views` is the share's own choice
// for a card, and mapping the card does not carry it over.
const PAGE_ONLY_CONTENT = ['notes', 'titles', 'textCards', 'views', 'pitches', 'shownRows'];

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
    component.items.every((item, index) => {
        // A card with no intent has no drawing, so its page would show bare rows.
        if (typeof item === 'string' || item.rows.length === 0 || !hasDrawing(item)) {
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

/**
 * The component page an old share link moves to, or null when it stays. It moves only when the page
 * shows all the share does, each card's drawing included. The drawings are read last, with
 * `drawingFetch`, which must carry the site's proof (`apisFirstPartyFetch`). A decision not made in
 * three seconds keeps the link.
 */
export const legacyShareRedirect = async (
    backend: SharesBackend,
    drawingFetch: SharesBackend['fetch'],
    { pathname, search }: Pick<URL, 'pathname' | 'search'>,
    method: string,
): Promise<string | null> => {
    const match = SHARE_PATH.exec(pathname);
    const id = match?.[2];

    if (!id || !SHARE_ID.test(id) || search !== '' || (method !== 'GET' && method !== 'HEAD')) {
        return null;
    }

    const probe = {
        ...backend,
        signal: AbortSignal.any([
            AbortSignal.timeout(3_000),
            ...(backend.signal ? [backend.signal] : []),
        ]),
    };

    try {
        const alias = await resolveComponentAlias(probe, id, { throwWithdrawn: true });

        if (!alias) return null;

        const target = await readComponent(probe, alias.id, { expand: true, throwWithdrawn: true });

        if (!target) return null;

        const share = await readShare(probe, id);

        if (!share || (share.kind !== 'canvas' && share.kind !== 'card')) return null;

        const slots = legacySlots(share);

        if (!slots) return null;

        if (!equivalent(share, slots, target.component)) return null;

        const cards = target.component.items.filter((item) => typeof item !== 'string');
        const sameFrames = await everyInThrees(cards, probe.signal, (card, index, signal) =>
            equivalentFrame({ ...probe, signal }, slots[index]?.card?.frame, card),
        );

        if (!sameFrames || !(await everyCardDraws({ ...probe, fetch: drawingFetch }, cards))) {
            return null;
        }

        return `/${match?.[1]}/${alias.id}`;
    } catch (error) {
        if (error instanceof ComponentError && error.status === 410) throw error;
        if (!backend.signal?.aborted) failedOperation('share_alias_read', error);

        return null;
    }
};
