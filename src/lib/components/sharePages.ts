import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

import { DEFAULT_THEME } from '../studio/theme.ts';
import { asRecord } from '../asRecord.ts';
import { SharesError, type CreateShareBody } from '../chat/apisShares.ts';
import type { CardRef } from '../chat/widgets.ts';
import {
    ComponentError,
    createComponent,
    type Component,
    mutatePage,
    readComponent,
    type ComponentBackend,
} from './client.ts';
import { COMPONENT_ID, componentPagesEnabled } from './paths.ts';

const SHARE_READ_CONCURRENCY = 3;

export const componentShareWritesEnabled = (): boolean =>
    componentPagesEnabled() && process.env.V2_COMPONENT_SHARE_WRITES_ENABLED === 'true';

export const nativeCards = (refs: readonly CardRef[]): boolean =>
    refs.length > 0 && refs.every(({ component_id: id }) => COMPONENT_ID.test(id));

export const asSharesError = (error: unknown): never => {
    if (error instanceof ComponentError) {
        throw new SharesError(error.code, {
            status: error.status,
            retryable: !error.status || error.status >= 500,
        });
    }

    throw error;
};

export const COMPONENT_PAGE_OVERRIDES = [
    'notes',
    'titles',
    'views',
    'pitches',
    'ratios',
    'shownRows',
    'pads',
] as const;

const pageTextFits = (value: string, limit: number): boolean =>
    Array.from(value).length <= limit &&
    !/[\p{C}\p{Zl}\p{Zp}]|[^\S ]/u.test(value) &&
    !/[«»≪≫⟪⟫〈〉《》]/u.test(value.normalize('NFKC'));

type Note = { kind: 'note'; text: string; title?: string };

/** A canvas whose shown widgets are all resolved to page items. */
export const componentPageDraft = ({
    title,
    kind,
    cards,
    payload,
}: CreateShareBody): { title?: string; items: (string | Note)[] } | null => {
    if (
        (kind !== 'canvas' && kind !== 'card') ||
        !nativeCards(cards) ||
        cards.length > (kind === 'card' ? 1 : 24) ||
        !pageTextFits(title, 120)
    ) {
        return null;
    }

    const content = asRecord(payload);
    const items = cards.map(({ component_id: id }) => id);
    // A create takes a title of 1 character or more, so an untitled page names none.
    const named = title ? { title } : {};
    if (payload === undefined || payload === null) return { ...named, items };
    if (
        !content ||
        !Array.isArray(content.widgets) ||
        COMPONENT_PAGE_OVERRIDES.some((key) => Object.keys(asRecord(content[key]) ?? {}).length) ||
        (content.textCards !== undefined && !Array.isArray(content.textCards)) ||
        (content.theme !== undefined && !isDeepStrictEqual(content.theme, DEFAULT_THEME))
    ) {
        return null;
    }

    const widgets = [...content.widgets, ...(content.textCards ?? [])];
    if (widgets.length > 24) return null;
    const displayed = new Map<string, string | Note>();
    let slot = 0;
    for (const raw of widgets) {
        const widget = asRecord(raw);
        if (typeof widget?.id !== 'string' || displayed.has(widget.id)) return null;

        if (widget.kind === 'text') {
            if (
                typeof widget.body !== 'string' ||
                !pageTextFits(widget.body, 1000) ||
                (widget.title !== undefined &&
                    (typeof widget.title !== 'string' || !pageTextFits(widget.title, 120)))
            )
                return null;
            displayed.set(widget.id, {
                kind: 'note',
                text: widget.body,
                ...(widget.title ? { title: widget.title } : {}),
            });
        } else {
            const id = items[slot];
            if (
                !id ||
                !['chart', 'table', 'key_number'].includes(String(widget.kind)) ||
                widget.slot !== slot
            )
                return null;
            displayed.set(widget.id, id);
            slot++;
        }
    }

    if (slot !== items.length) return null;
    const order = Array.isArray(content.order) ? content.order.flat(2) : [];
    const ids = new Set([...order, ...displayed.keys()]);
    const ordered = [...ids].flatMap((key) => {
        const value = displayed.get(key);
        return value === undefined ? [] : [value];
    });
    return { ...named, items: ordered };
};

const drawnVersion = (component: Component) => component.drawnVersion ?? component.sourceVersion;

const conflict = () => new SharesError('edit_conflict', { status: 409 });

type Draft = Parameters<typeof createComponent>[1];

/** The create call of one share: each component under its own key, made from
 *  the share's `action` key, the component's `place` in the page and its
 *  body. A retry of the action repeats every key, two equal notes stay two
 *  components, and a body that changed between tries makes a new one. */
const creatorOf =
    (backend: ComponentBackend, token: string, action: string) =>
    (place: number | 'page', draft: Draft): Promise<Component> =>
        createComponent(
            backend,
            draft,
            token,
            createHash('sha256')
                .update(JSON.stringify([action, place, draft]))
                .digest('base64url'),
        );

const shareItem = async (
    create: (draft: Draft) => Promise<Component>,
    component: Component,
    latest: boolean,
): Promise<Component> => {
    if (latest && !component.sourceVersion) return component;

    const version = latest ? null : drawnVersion(component);
    if (!latest && component.dataset && !version) throw conflict();

    const copy = await create({
        kind: component.kind,
        // A create takes a title of 1 character or more.
        ...(component.title ? { title: component.title } : {}),
        ...(component.text === null ? {} : { text: component.text }),
        ...(component.dataset
            ? { source: { dataset: component.dataset, ...(version ? { version } : {}) } }
            : {}),
        ...(component.selection ? { select: component.selection } : {}),
    });

    if (
        !copy.published ||
        copy.kind !== component.kind ||
        copy.title !== (component.title || null) ||
        copy.text !== component.text ||
        copy.dataset !== component.dataset ||
        copy.sourceVersion !== version ||
        !isDeepStrictEqual(copy.selection, component.selection)
    ) {
        throw conflict();
    }

    return copy;
};

const matchesPage = (page: Component, expected: readonly Component[], latest: boolean): boolean =>
    page.live === latest &&
    page.items.length === expected.length &&
    page.items.every((item, index) => {
        const saved = expected[index];

        return (
            typeof item !== 'string' &&
            item.published &&
            item.id === saved?.id &&
            (latest ||
                (item.revision === saved.revision && drawnVersion(item) === drawnVersion(saved)))
        );
    });

/**
 * Makes the component page a share shows, with its notes and copies.
 * `action` names the submit that asked for it: a retry that repeats it gets
 * the same page, and a share submitted anew, which has another, gets a page
 * of its own (`creatorOf`).
 */
export const createComponentShare = async (
    backend: ComponentBackend,
    body: CreateShareBody,
    token: string,
    { action, listed = false }: { action: string; listed?: boolean },
): Promise<{ id: string }> => {
    const draft = componentPageDraft(body);

    if (!draft) {
        throw new SharesError('unsupported_kind', { status: 400 });
    }

    const bounded = {
        ...backend,
        signal: AbortSignal.any([
            AbortSignal.timeout(10_000),
            ...(backend.signal ? [backend.signal] : []),
        ]),
    };

    const create = creatorOf(bounded, token, action);

    try {
        const originals: Component[] = [];
        for (let start = 0; start < body.cards.length; start += SHARE_READ_CONCURRENCY) {
            const group = body.cards.slice(start, start + SHARE_READ_CONCURRENCY);
            const found = await Promise.all(
                group.map(async (ref) => {
                    const read = await readComponent(bounded, ref.component_id, { token });

                    if (
                        !read?.component.published ||
                        read.component.kind === 'page' ||
                        read.component.revision !== ref.revision
                    ) {
                        throw conflict();
                    }

                    return read.component;
                }),
            );
            originals.push(...found);
        }
        const items: Component[] = [];

        const byId = new Map(originals.map((component) => [component.id, component]));
        for (const [place, entry] of draft.items.entries()) {
            if (typeof entry === 'string') {
                const original = byId.get(entry);
                if (!original) throw conflict();
                items.push(await shareItem((copy) => create(place, copy), original, body.latest));
            } else {
                const note = await create(place, entry);
                if (
                    !note.published ||
                    note.kind !== 'note' ||
                    note.text !== entry.text ||
                    note.title !== (entry.title ?? null)
                )
                    throw conflict();
                items.push(note);
            }
        }

        const page = await create('page', {
            ...draft,
            kind: 'page',
            published: false,
            items: items.map(({ id }) => id),
        });

        if (!body.latest && !page.published && page.revision === 1) {
            const fixed = await mutatePage(bounded, page.id, token, 'snapshot', {
                revision: page.revision,
            });

            if (!fixed) throw conflict();
        }

        const saved = await readComponent(bounded, page.id, { expand: true, token });

        if (
            !saved ||
            saved.component.title !== (draft.title ?? null) ||
            saved.component.text !== null ||
            !matchesPage(saved.component, items, body.latest)
        ) {
            throw conflict();
        }

        if (
            !saved.component.published &&
            !(await mutatePage(bounded, page.id, token, 'publish', {
                revision: saved.component.revision,
                listed,
            }))
        ) {
            throw conflict();
        }

        return { id: page.id };
    } catch (error) {
        return asSharesError(error);
    }
};
