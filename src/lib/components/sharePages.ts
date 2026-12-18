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

/** A canvas whose shown widgets are all resolved to page items. */
export const componentPageDraft = ({
    title,
    kind,
    cards,
    payload,
}: CreateShareBody): { title: string; items: string[]; text?: string } | null => {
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
    if (payload === undefined || payload === null) return { title, items };
    if (
        !content ||
        !Array.isArray(content.widgets) ||
        COMPONENT_PAGE_OVERRIDES.some((key) => Object.keys(asRecord(content[key]) ?? {}).length) ||
        (Array.isArray(content.textCards) && content.textCards.length > 0) ||
        (content.theme !== undefined && !isDeepStrictEqual(content.theme, DEFAULT_THEME))
    ) {
        return null;
    }

    const displayed: string[] = [];
    let text: string | undefined;
    for (const raw of content.widgets) {
        const widget = asRecord(raw);
        if (typeof widget?.id !== 'string') return null;

        if (widget.kind === 'text') {
            // Page text is one plain block above its items.
            if (
                text !== undefined ||
                displayed.length ||
                widget.title ||
                typeof widget.body !== 'string' ||
                !pageTextFits(widget.body, 1000)
            )
                return null;
            text = widget.body;
        } else {
            if (
                !['chart', 'table', 'key_number'].includes(String(widget.kind)) ||
                widget.slot !== displayed.length
            ) {
                return null;
            }
            displayed.push(widget.id);
        }
    }

    if (displayed.length !== items.length) return null;
    const order = Array.isArray(content.order) ? content.order.flat(2) : [];
    const ordered = order.filter((id) => typeof id === 'string' && displayed.includes(id));
    if (ordered.length && !ordered.every((id, index) => id === displayed[index])) return null;

    return { title, items, ...(text === undefined ? {} : { text }) };
};

const drawnVersion = (component: Component) => component.drawnVersion ?? component.sourceVersion;

const conflict = () => new SharesError('edit_conflict', { status: 409 });

const shareItem = async (
    backend: ComponentBackend,
    component: Component,
    token: string,
    latest: boolean,
): Promise<Component> => {
    if (latest && !component.sourceVersion) return component;

    const version = latest ? null : drawnVersion(component);
    if (!latest && component.dataset && !version) throw conflict();

    const copy = await createComponent(
        backend,
        {
            kind: component.kind,
            ...(component.title === null ? {} : { title: component.title }),
            ...(component.text === null ? {} : { text: component.text }),
            ...(component.dataset
                ? { source: { dataset: component.dataset, ...(version ? { version } : {}) } }
                : {}),
            ...(component.selection ? { select: component.selection } : {}),
        },
        token,
    );

    if (
        !copy.published ||
        copy.kind !== component.kind ||
        copy.title !== component.title ||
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
    page.kind === 'page' &&
    page.items.length === expected.length &&
    page.items.every((item, index) => {
        const saved = expected[index];

        return (
            typeof item !== 'string' &&
            item.published &&
            item.id === saved?.id &&
            (latest ||
                (item.revision === saved.revision &&
                    item.since === null &&
                    drawnVersion(item) === drawnVersion(saved)))
        );
    });

export const createComponentShare = async (
    backend: ComponentBackend,
    body: CreateShareBody,
    token: string,
    listed = false,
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

    try {
        const originals = await Promise.all(
            body.cards.map(async (ref) => {
                const found = await readComponent(bounded, ref.component_id, { token });

                if (
                    !found?.component.published ||
                    found.component.kind === 'page' ||
                    found.component.revision !== ref.revision
                ) {
                    throw conflict();
                }

                return found.component;
            }),
        );
        const items: Component[] = [];

        for (const original of originals) {
            items.push(await shareItem(bounded, original, token, body.latest));
        }

        const page = await createComponent(
            bounded,
            { ...draft, kind: 'page', published: false, items: items.map(({ id }) => id) },
            token,
        );

        if (!body.latest && !page.published && page.revision === 1) {
            const fixed = await mutatePage(bounded, page.id, token, 'snapshot', {
                revision: page.revision,
            });

            if (!fixed) throw conflict();
        }

        const saved = await readComponent(bounded, page.id, { expand: true, token });

        if (
            !saved ||
            saved.component.title !== draft.title ||
            saved.component.text !== (draft.text ?? null) ||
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
