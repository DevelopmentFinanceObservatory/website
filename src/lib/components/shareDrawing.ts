import { readComponent, type Component, type ComponentBackend, ComponentError } from './client.ts';
import { COMPONENT_ID } from './paths.ts';

const positive = (value: string | null): number | undefined =>
    value && /^[1-9][0-9]{0,9}$/.test(value) ? Number(value) : undefined;

/** The item `page` draws in `slot`, or null for a slot that shows none. Throws the fault of an item
 *  that may be drawn on another try. */
const drawnIn = (page: Component, slot: number): Component | null => {
    const item = page.items[slot - 1];

    if (typeof item !== 'string') return item ?? null;

    const problem = page.problems[slot - 1];

    if (problem?.retryable) throw new ComponentError(problem.code, undefined, true);

    return null;
};

/** The drawing a link names, and the page it is on. */
type SharedDrawing = { page: Component; card: Component };

/**
 * The drawing a slot-only link names: the one slot `slot` of the published
 * page `id` shows. A live slot gives its current drawing and a frozen slot the
 * drawing saved in it, so a link published while the page was live keeps
 * answering after the owner freezes the page. Null for a note, an unavailable
 * item and a slot the page does not have.
 */
export const readSlotDrawing = async (
    backend: ComponentBackend,
    id: string,
    query: URLSearchParams,
): Promise<SharedDrawing | null> => {
    const slot = positive(query.get('slot'));
    if (!COMPONENT_ID.test(id) || query.size !== 1 || slot === undefined || slot > 24) {
        return null;
    }

    const read = await readComponent(backend, id, { expand: true, throwWithdrawn: true });
    const page = read?.component;
    if (!page?.published || page.kind !== 'page') return null;

    const card = drawnIn(page, slot);

    return card && card.published && card.kind !== 'note' ? { page, card } : null;
};

export const readSharedDrawing = async (
    backend: ComponentBackend,
    id: string,
    query: URLSearchParams,
): Promise<SharedDrawing | null> => {
    const revision = positive(query.get('page_revision'));
    const item = query.get('component_id');
    const itemRevision = positive(query.get('revision'));
    const version = query.get('content_version');
    const slot = positive(query.get('slot'));

    if (
        !COMPONENT_ID.test(id) ||
        !revision ||
        !item ||
        !COMPONENT_ID.test(item) ||
        !itemRevision ||
        !version ||
        !/^(?:cv|ocv)_[a-z0-9]{1,128}$/.test(version) ||
        (query.has('slot') && (slot === undefined || slot > 24)) ||
        query.size !== (slot === undefined ? 4 : 5)
    ) {
        return null;
    }

    const read = await readComponent(backend, id, { revision, expand: slot !== undefined });
    const page = read?.component;

    if (!page?.published || page.revision !== revision) return null;
    if ((page.kind === 'page') !== (slot !== undefined)) return null;

    const card = slot === undefined ? page : drawnIn(page, slot);

    if (
        !card ||
        !card.published ||
        card.id !== item ||
        card.revision !== itemRevision ||
        (card.drawnVersion ?? card.sourceVersion) !== version
    ) {
        return null;
    }

    return { page, card };
};

export const readSharedBundle = async (
    backend: ComponentBackend,
    id: string,
    query: URLSearchParams,
): Promise<{ dataset: string; version: string } | null> => {
    const card = (await readSharedDrawing(backend, id, query))?.card;
    const link = /^\/v2\/datasets\/(spec_[a-z0-9]+)\/versions\/(cv_[a-z0-9]+)\/data\?format=csv$/;
    const match = link.exec(card?.versionDataHref ?? '');

    return match?.[1] && match[2] === (card?.drawnVersion ?? card?.sourceVersion)
        ? { dataset: match[1], version: match[2] }
        : null;
};
