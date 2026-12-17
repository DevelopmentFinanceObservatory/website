import { asRecord } from '../asRecord.ts';
import { SharesError, type CreateShareBody } from '../chat/apisShares.ts';
import type { CardRef } from '../chat/widgets.ts';
import {
    ComponentError,
    createPage,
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

/** A canvas whose shown widgets are all resolved to page items. */
export const componentPageDraft = ({
    title,
    latest,
    kind,
    cards,
    payload,
}: CreateShareBody): { title: string; items: string[]; text?: string } | null => {
    if ((kind !== 'canvas' && kind !== 'card') || !nativeCards(cards)) {
        return null;
    }

    const widgets = asRecord(payload)?.widgets;
    const notes: string[] = [];

    if (Array.isArray(widgets)) {
        for (const widget of widgets) {
            const item = asRecord(widget);

            if (item?.kind === 'text' && typeof item.body === 'string') {
                notes.push(
                    [typeof item.title === 'string' ? item.title : '', item.body]
                        .filter(Boolean)
                        .join('\n'),
                );
            }
        }
    }

    return {
        title: Array.from(title.trim()).slice(0, 300).join(''),
        items: cards.map(({ component_id: id }) => id),
        ...(notes.length ? { text: notes.join('\n\n') } : {}),
    };
};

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
        const items = await Promise.all(
            body.cards.map(async (ref) => {
                const found = await readComponent(bounded, ref.component_id, { token });

                if (
                    !found?.component.published ||
                    found.component.kind === 'page' ||
                    found.component.revision !== ref.revision
                ) {
                    throw new SharesError('edit_conflict', { status: 409 });
                }

                return found.component;
            }),
        );
        const page = await createPage(
            backend,
            { ...draft, published: body.latest, ...(listed ? { listed } : {}) },
            token,
        );

        if (body.latest || page.published) {
            return page;
        }

        // Make the holding page visible only after a single fix has taken.
        const fixed = await mutatePage(backend, page.id, token, 'snapshot');
        const read = fixed ? await readComponent(backend, page.id, { expand: true, token }) : null;
        const frozen = read?.component.items;

        if (
            !frozen ||
            frozen.length !== items.length ||
            !frozen.every((item, index) => {
                const expected = items[index];

                return (
                    typeof item !== 'string' &&
                    item.id === expected?.id &&
                    item.since === null &&
                    (item.drawnVersion ?? item.sourceVersion) ===
                        (expected.drawnVersion ?? expected.sourceVersion)
                );
            })
        ) {
            throw new SharesError('edit_conflict', { status: 409 });
        }

        if (!(await mutatePage(backend, page.id, token, 'publish'))) {
            throw new SharesError('not_found', { status: 404 });
        }

        return page;
    } catch (error) {
        return asSharesError(error);
    }
};
