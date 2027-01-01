import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

import { DEFAULT_THEME } from '../studio/theme.ts';
import { asRecord } from '../asRecord.ts';
import { SharesError, type CreateShareBody } from '../chat/apisShares.ts';
import { LIVE_CARD_TITLE } from '../chat/sharePayload.ts';
import type { CardRef, Widget } from '../chat/widgets.ts';
import {
    ComponentError,
    type ComponentView,
    createPage,
    type ItemFault,
    type NewPage,
    type PageItem,
    type ComponentBackend,
} from './client.ts';
import {
    type CardCause,
    PAGE_LIMITS_CODE,
    PAGE_MAX_CARDS,
    type PageLimit,
    TEXT_MAX_CHARS,
    TITLE_MAX_CHARS,
} from './pageLimits.ts';
import { pageLayoutOf } from './pageBoard.ts';
import type { LayoutCard } from './pageLayout.ts';
import { COMPONENT_ID } from './paths.ts';
import { CARDS_REFUSED_CODE, type RefusedCard, type RefusedCause } from './refusedCards.ts';

const SHARE_TIMEOUT_MS = 10_000;

export const nativeCards = (refs: readonly CardRef[]): boolean =>
    refs.length > 0 && refs.every(({ component_id: id }) => COMPONENT_ID.test(id));

export const asSharesError = (error: unknown): never => {
    if (error instanceof ComponentError) {
        throw new SharesError(error.code, {
            status: error.status,
            retryable: error.retryable,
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

const CONTROLS = /[\p{Cc}\p{Cs}]/gu;

const fits = (value: string, limit: number): boolean => Array.from(value).length <= limit;

const oneLine = (value: string): string =>
    value.replace(/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]+/gu, ' ').trim();

/** Tabs and line breaks are the only control characters a component's text takes. */
const plainText = (value: string): string =>
    value.replace(CONTROLS, (char) => ('\t\r\n'.includes(char) ? char : ' '));

const shortened = (value: string, limit: number): string => {
    if (fits(value, limit)) return value;

    const head = Array.from(value)
        .slice(0, limit - 1)
        .join('');

    return `${head.replace(/\s+\S*$/u, '')}…`;
};

/** An untitled page names no title, since a create takes one of 1 character or more, and neither
 *  does a live share of one card, which its card heads. A title too long for a component is
 *  shortened and stands in full in the text. */
const pageHead = (title: string): { title?: string; text?: string } => {
    const line = oneLine(title);

    if (!line || line === LIVE_CARD_TITLE) return {};
    if (fits(line, TITLE_MAX_CHARS)) return { title: line };

    return {
        title: shortened(line, TITLE_MAX_CHARS),
        text: shortened(plainText(title).trim(), TEXT_MAX_CHARS),
    };
};

type Note = { kind: 'note'; on: string; text: string; title?: string };

type Placed = {
    from: string;
    revision: number;
    on?: string;
    title?: string;
    note?: string;
    view?: ComponentView;
};

export type PageDraft = {
    title?: string;
    text?: string;
    items: (Placed | Note)[];
    layout?: LayoutCard[];
};

export class PageLimitsError extends SharesError {
    readonly limits: PageLimit[];

    constructor(limits: PageLimit[]) {
        super(PAGE_LIMITS_CODE, { status: 400, retryable: false });
        this.limits = limits;
    }
}

export class CardsRefusedError extends SharesError {
    readonly cards: RefusedCard[];

    constructor(cards: RefusedCard[]) {
        super(CARDS_REFUSED_CODE, { status: 422, retryable: false });
        this.cards = [...new Map(cards.map((card) => [`${card.cause} ${card.id}`, card])).values()];
    }
}

const CHART_VIEWS = new Map<unknown, ComponentView>([
    ['chart-line', 'line'],
    ['chart-bar', 'bar'],
    ['chart-table', 'table'],
]);

/** Undefined for a card with one view, and null for one a component cannot hold. */
const viewOf = (
    widget: Record<string, unknown>,
    picked: unknown,
): ComponentView | null | undefined => {
    if (widget.kind === 'table') {
        return (picked ?? 'chart-table') === 'chart-table' ? undefined : null;
    }
    if (widget.kind !== 'chart') return undefined;

    return (
        CHART_VIEWS.get(picked ?? (widget.chartType === 'line' ? 'chart-line' : 'chart-bar')) ??
        null
    );
};

const noteOf = (on: string, body: string, title: string): Note | CardCause[] => {
    const text = plainText(body);
    const heading = oneLine(title);
    const causes: CardCause[] = [
        ...(fits(heading, TITLE_MAX_CHARS) ? [] : (['title'] as const)),
        ...(fits(text, TEXT_MAX_CHARS) ? [] : (['text'] as const)),
    ];

    return causes.length
        ? causes
        : { kind: 'note', on, text, ...(heading ? { title: heading } : {}) };
};

const placedOf = (
    { component_id: from, revision }: CardRef,
    id: string,
    widget: Record<string, unknown>,
    own: (key: (typeof COMPONENT_PAGE_OVERRIDES)[number]) => unknown,
): Placed | CardCause[] => {
    const title = oneLine(String(own('titles') ?? ''));
    const note = plainText(String(own('notes') ?? ''));
    const view = viewOf(widget, own('views'));
    const causes: CardCause[] = [
        ...(fits(title, TITLE_MAX_CHARS) ? [] : (['title'] as const)),
        ...(fits(note, TEXT_MAX_CHARS) ? [] : (['note'] as const)),
        ...(view === null ? (['view'] as const) : []),
    ];

    return causes.length
        ? causes
        : {
              from,
              revision,
              on: id,
              ...(title ? { title } : {}),
              ...(note.trim() ? { note } : {}),
              ...(view ? { view } : {}),
          };
};

/** `limits` lists what a page cannot hold. Null is a share no page can be made of. */
export const componentPageDraft = ({
    title,
    kind,
    cards,
    payload,
}: CreateShareBody): PageDraft | { limits: PageLimit[] } | null => {
    if (
        (kind !== 'canvas' && kind !== 'card') ||
        !nativeCards(cards) ||
        (kind === 'card' && cards.length > 1)
    ) {
        return null;
    }

    if (payload === undefined || payload === null) {
        return cards.length > PAGE_MAX_CARDS
            ? { limits: [{ cause: 'count' }] }
            : {
                  ...pageHead(title),
                  items: cards.map(({ component_id: from, revision }) => ({ from, revision })),
              };
    }

    const content = asRecord(payload);

    if (
        !content ||
        !Array.isArray(content.widgets) ||
        (content.textCards !== undefined && !Array.isArray(content.textCards))
    ) {
        return null;
    }

    const widgets = [...content.widgets, ...(content.textCards ?? [])];
    const limits: PageLimit[] = [
        ...(widgets.length > PAGE_MAX_CARDS ? [{ cause: 'count' as const }] : []),
        ...(content.theme !== undefined && !isDeepStrictEqual(content.theme, DEFAULT_THEME)
            ? [{ cause: 'theme' as const }]
            : []),
    ];
    const displayed = new Map<string, Placed | Note>();
    const seen = new Set<string>();
    let slot = 0;

    for (const raw of widgets) {
        const widget = asRecord(raw);
        const id = widget?.id;

        if (!widget || typeof id !== 'string' || seen.has(id)) return null;

        seen.add(id);
        let item: Placed | Note | CardCause[];

        if (widget.kind === 'text') {
            if (
                typeof widget.body !== 'string' ||
                (widget.title !== undefined && typeof widget.title !== 'string')
            ) {
                return null;
            }

            const renamed = asRecord(content.titles)?.[id];

            item = noteOf(id, widget.body, String(renamed ?? widget.title ?? ''));
        } else {
            const card = cards[slot];

            if (
                !card ||
                !['chart', 'table', 'key_number'].includes(String(widget.kind)) ||
                widget.slot !== slot
            ) {
                return null;
            }

            item = placedOf(card, id, widget, (key) => asRecord(content[key])?.[id]);
            slot++;
        }

        if (Array.isArray(item)) limits.push(...item.map((cause) => ({ cause, id })));
        else displayed.set(id, item);
    }

    if (slot !== cards.length) return null;
    if (limits.length) return { limits };

    if (asRecord(content.layout)) {
        const laid = pageLayoutOf(
            widgets.map(({ id, kind }: Pick<Widget, 'id' | 'kind'>) => ({ id, kind })),
            content,
        );

        return {
            ...pageHead(title),
            items: laid.flatMap(({ id }) => displayed.get(id) ?? []),
            layout: laid.map(({ card }) => card),
        };
    }

    const order = Array.isArray(content.order) ? content.order.flat(2) : [];
    const ordered = [...new Set([...order, ...displayed.keys()])].flatMap(
        (key) => displayed.get(key) ?? [],
    );

    return { ...pageHead(title), items: ordered };
};

const REFUSED_CAUSES: Readonly<Record<string, RefusedCause>> = {
    item_changed: 'changed',
    item_unpublished: 'unpublished',
    item_undrawn: 'unavailable',
    select_limit_exceeded: 'rows',
    binding_invalid: 'refused',
    not_found: 'unavailable',
    dataset_unknown: 'unavailable',
    version_unknown: 'unavailable',
    version_expired: 'unavailable',
    version_withdrawn: 'unavailable',
    version_replaced: 'unavailable',
    request_invalid: 'refused',
};

/** A reply cut off by the deadline becomes an error a retry can outlive. */
const resumable = (error: unknown): unknown =>
    error instanceof ComponentError && error.code === 'backend_invalid'
        ? new ComponentError(error.code, error.status, true)
        : error;

const causeOf = ({ code, cause, member }: ItemFault): RefusedCause =>
    code === 'request_invalid' && member === 'note'
        ? 'note_and_text'
        : (REFUSED_CAUSES[cause ?? code] ?? REFUSED_CAUSES[code] ?? 'refused');

/** Notes too long alone are a limit of the page, which a stored snapshot does not have. An item
 *  whose own fault may pass is left out. */
const itemRefusal = (error: unknown, items: PageDraft['items']): unknown => {
    if (!(error instanceof ComponentError) || error.retryable) return error;

    const faults = error.items.filter(({ retryable }) => !retryable);

    if (!faults.length) return error;

    const cards = faults.flatMap((fault) => {
        const id = items[fault.place]?.on;

        return id === undefined ? [] : [{ cause: causeOf(fault), id }];
    });

    if (!cards.length) return new SharesError('edit_conflict', { status: 409 });

    const notes = cards.flatMap(({ cause, id }) =>
        cause === 'note_and_text' ? [{ cause, id }] : [],
    );

    return notes.length === cards.length
        ? new PageLimitsError(notes)
        : new CardsRefusedError(cards);
};

export type MadeShare = { id: string; shareCode?: string };

/** Studio makes each chart on one version of its dataset, so a data card follows the data only
 *  as a `live` item. */
const pageItemOf = (entry: Placed | Note, latest: boolean): PageItem => {
    const item: PageItem & { on?: string } = {
        ...entry,
        ...(!latest && { saved: true as const }),
        ...(latest && 'from' in entry && { live: true as const }),
    };

    delete item.on;

    return item;
};

/** A retry that repeats `action` gets the same page, and a new submit gets a page of its own. */
export const createComponentShare = async (
    backend: ComponentBackend,
    body: CreateShareBody,
    token: string,
    { action, listed = false }: { action: string; listed?: boolean },
): Promise<MadeShare> => {
    const draft = componentPageDraft(body);

    if (!draft || 'limits' in draft) {
        throw new SharesError('unsupported_kind', { status: 400 });
    }

    const bounded = {
        ...backend,
        signal: AbortSignal.any([
            AbortSignal.timeout(SHARE_TIMEOUT_MS),
            ...(backend.signal ? [backend.signal] : []),
        ]),
    };

    try {
        const page: NewPage = {
            ...draft,
            items: draft.items.map((item) => pageItemOf(item, body.latest)),
            ...(listed && { listed }),
        };
        // The API binds a key to one body, so a card's text changed between tries needs another
        // key.
        const key = createHash('sha256')
            .update(JSON.stringify([action, page]))
            .digest('base64url');
        const { id, shareCode } = await createPage(bounded, page, token, key);

        return { id, ...(shareCode && { shareCode }) };
    } catch (error) {
        return asSharesError(itemRefusal(resumable(error), draft.items));
    }
};
