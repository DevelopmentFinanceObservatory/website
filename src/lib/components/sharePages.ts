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
import { COMPONENT_ID, componentPagesEnabled } from './paths.ts';
import { CARDS_REFUSED_CODE, type RefusedCard, type RefusedCause } from './refusedCards.ts';

const SHARE_TIMEOUT_MS = 10_000;

export const componentShareWritesEnabled = (): boolean =>
    componentPagesEnabled() && process.env.V2_COMPONENT_SHARE_WRITES_ENABLED === 'true';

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

/** A title as a component takes it: one line, with no control character. */
const oneLine = (value: string): string =>
    value.replace(/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]+/gu, ' ').trim();

/** A text as a component takes it: tabs and line breaks are its only control characters. */
const plainText = (value: string): string =>
    value.replace(CONTROLS, (char) => ('\t\r\n'.includes(char) ? char : ' '));

/** `value` cut at a word to `limit` characters, the last of them an ellipsis. */
const shortened = (value: string, limit: number): string => {
    if (fits(value, limit)) return value;

    const head = Array.from(value)
        .slice(0, limit - 1)
        .join('');

    return `${head.replace(/\s+\S*$/u, '')}…`;
};

/** A page's own title and text. A create takes a title of 1 character or more, so an untitled page
 *  names none, and neither does a live share of one card, which its card heads. A title too long
 *  for a component, as one taken from a long question is, heads the page shortened and stands in
 *  full in its text. */
const pageHead = (title: string): { title?: string; text?: string } => {
    const line = oneLine(title);

    if (!line || line === LIVE_CARD_TITLE) return {};
    if (fits(line, TITLE_MAX_CHARS)) return { title: line };

    return {
        title: shortened(line, TITLE_MAX_CHARS),
        text: shortened(plainText(title).trim(), TEXT_MAX_CHARS),
    };
};

/** A text card of a page. `on` is its id on the canvas. */
type Note = { kind: 'note'; on: string; text: string; title?: string };

/** A data card of a page: component `from` at the `revision` the canvas shows, with the title and
 *  note its owner gave it, and the view its owner sees of a chart. `on` is its id on the canvas,
 *  which a share of bare components has none of. */
type Placed = {
    from: string;
    revision: number;
    on?: string;
    title?: string;
    note?: string;
    view?: ComponentView;
};

/** `layout` has an entry for each of `items`, in their order. */
export type PageDraft = {
    title?: string;
    text?: string;
    items: (Placed | Note)[];
    layout?: LayoutCard[];
};

/** A share whose notes are over a page's limits beside the text of their cards. */
export class PageLimitsError extends SharesError {
    readonly limits: PageLimit[];

    constructor(limits: PageLimit[]) {
        super(PAGE_LIMITS_CODE, { status: 400, retryable: false });
        this.limits = limits;
    }
}

/** A share dfo-apis refuses for the `cards` it names. */
export class CardsRefusedError extends SharesError {
    readonly cards: RefusedCard[];

    constructor(cards: RefusedCard[]) {
        super(CARDS_REFUSED_CODE, { status: 422, retryable: false });
        // One card can have several faults of one cause.
        this.cards = [...new Map(cards.map((card) => [`${card.cause} ${card.id}`, card])).values()];
    }
}

// The component view each canvas view of a chart is.
const CHART_VIEWS = new Map<unknown, ComponentView>([
    ['chart-line', 'line'],
    ['chart-bar', 'bar'],
    ['chart-table', 'table'],
]);

/** The view of the data card `widget` its owner sees when `picked` is the canvas's choice for it.
 *  Undefined for a card with one view, and null for one a component cannot hold: a component made
 *  as a table shows as no chart. */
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

/** What a page holds of the text card `widget`, or the causes it cannot. */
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

/** What a page holds of the data card `id`, `widget` drawing the component `ref` names, or the
 *  causes it cannot. `own` reads the card's entry in one of the canvas's override maps. */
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

/**
 * The page a canvas or card share makes, its shown widgets resolved to page items in canvas order.
 * A payload that holds the canvas's `layout` gives the page one (`pageLayoutOf`).
 * `limits` lists what the author sees that a page cannot hold. Null is a share a page cannot be
 * made of: another kind, or a payload whose cards and slots do not match.
 */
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

/** Why a card is refused, by the cause or the code of its problem. */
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

/** `error`, or for a reply the site cannot read, such as one cut off by the deadline, an error a
 *  retry can outlive. */
const resumable = (error: unknown): unknown =>
    error instanceof ComponentError && error.code === 'backend_invalid'
        ? new ComponentError(error.code, error.status, true)
        : error;

/** Why the card of `fault` is refused. A note is refused for its length beside its card's own text,
 *  which the canvas does not hold. */
const causeOf = ({ code, cause, member }: ItemFault): RefusedCause =>
    code === 'request_invalid' && member === 'note'
        ? 'note_and_text'
        : (REFUSED_CAUSES[cause ?? code] ?? REFUSED_CAUSES[code] ?? 'refused');

/** `error`, or when dfo-apis refuses the create of a page for some of `items`, the refusal of their
 *  cards, each by its own problem. Notes too long alone are a limit of the page, which a stored
 *  snapshot does not have. An item whose own fault may pass is left out, since nothing about its card
 *  needs a change. */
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

/** A share as made: its id, and what its address shows in place of the id when that is another. */
export type MadeShare = { id: string; shareCode?: string };

/** The item a page is created with for `entry`, saved as it is unless the share follows the `latest`
 *  data. Studio makes each chart on one version of its dataset, so a data card follows the data only
 *  as a `live` item. A note has none to follow. */
const pageItemOf = (entry: Placed | Note, latest: boolean): PageItem => {
    const item: PageItem & { on?: string } = {
        ...entry,
        ...(!latest && { saved: true as const }),
        ...(latest && 'from' in entry && { live: true as const }),
    };

    delete item.on;

    return item;
};

/**
 * Makes the component page a share shows, in one create that stores all of it or nothing.
 * `action` names the submit that asked for it: a retry that repeats it gets the same page, and a share
 * submitted anew, which has another, gets a page of its own.
 */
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
        // The API binds a key to one body, so a card's text changed between tries gives another key.
        const key = createHash('sha256')
            .update(JSON.stringify([action, page]))
            .digest('base64url');
        const { id, shareCode } = await createPage(bounded, page, token, key);

        return { id, ...(shareCode && { shareCode }) };
    } catch (error) {
        return asSharesError(itemRefusal(resumable(error), draft.items));
    }
};
