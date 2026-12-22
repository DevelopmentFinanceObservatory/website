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
    withdrawComponent,
} from './client.ts';
import {
    type CardCause,
    PAGE_LIMITS_CODE,
    PAGE_MAX_CARDS,
    type PageLimit,
    TEXT_MAX_CHARS,
    TITLE_MAX_CHARS,
} from './pageLimits.ts';
import { COMPONENT_ID, componentPagesEnabled } from './paths.ts';
import { CARDS_REFUSED_CODE, type RefusedCard, type RefusedCause } from './refusedCards.ts';

const SHARE_READ_CONCURRENCY = 3;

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
 *  names none. A title too long for a component, as one taken from a long question is, heads the
 *  page shortened and stands in full in its text. */
const pageHead = (title: string): { title?: string; text?: string } => {
    const line = oneLine(title);

    if (!line) return {};
    if (fits(line, TITLE_MAX_CHARS)) return { title: line };

    return {
        title: shortened(line, TITLE_MAX_CHARS),
        text: shortened(plainText(title).trim(), TEXT_MAX_CHARS),
    };
};

/** A text card of a page. `on` is its id on the canvas. */
type Note = { kind: 'note'; on: string; text: string; title?: string };

/** A data card of a page: its component, with the title and note its owner gave it, and whether
 *  its owner shows a chart as a table. `on` is its id on the canvas, which a share of bare
 *  components has none of. */
type Placed = {
    component: string;
    on?: string;
    title?: string;
    note?: string;
    asTable?: true;
};

export type PageDraft = { title?: string; text?: string; items: (Placed | Note)[] };

/** A share whose components, once read, make a page past its limits. */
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
        // Two cards can draw one component.
        this.cards = [...new Map(cards.map((card) => [card.id, card])).values()];
    }
}

const naturalView = (widget: Record<string, unknown>): string | null => {
    if (widget.kind === 'table') return 'chart-table';
    if (widget.kind !== 'chart') return null;

    return widget.chartType === 'line' ? 'chart-line' : 'chart-bar';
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

/** What a page holds of the data card `id`, `widget` drawing `component`, or the causes it cannot.
 *  `own` reads the card's entry in one of the canvas's override maps. */
const placedOf = (
    component: string,
    id: string,
    widget: Record<string, unknown>,
    own: (key: (typeof COMPONENT_PAGE_OVERRIDES)[number]) => unknown,
): Placed | CardCause[] => {
    const title = oneLine(String(own('titles') ?? ''));
    const note = plainText(String(own('notes') ?? ''));
    const natural = naturalView(widget);
    const view = natural === null ? null : (own('views') ?? natural);
    const asTable = view === 'chart-table' && natural !== view;
    const causes: CardCause[] = [
        ...(fits(title, TITLE_MAX_CHARS) ? [] : (['title'] as const)),
        ...(fits(note, TEXT_MAX_CHARS) ? [] : (['note'] as const)),
        ...(view === natural || asTable ? [] : (['view'] as const)),
        ...((['pitches', 'ratios', 'shownRows', 'pads'] as const).some((key) => own(key))
            ? (['size'] as const)
            : []),
    ];

    return causes.length
        ? causes
        : {
              component,
              on: id,
              ...(title ? { title } : {}),
              ...(note.trim() ? { note } : {}),
              ...(asTable ? { asTable } : {}),
          };
};

/**
 * The page a canvas or card share makes, its shown widgets resolved to page items in canvas order.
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
                  items: cards.map(({ component_id: component }) => ({ component })),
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

            item = placedOf(card.component_id, id, widget, (key) => asRecord(content[key])?.[id]);
            slot++;
        }

        if (Array.isArray(item)) limits.push(...item.map((cause) => ({ cause, id })));
        else displayed.set(id, item);
    }

    if (slot !== cards.length) return null;
    if (limits.length) return { limits };

    const order = Array.isArray(content.order) ? content.order.flat(2) : [];
    const ordered = [...new Set([...order, ...displayed.keys()])].flatMap(
        (key) => displayed.get(key) ?? [],
    );

    return { ...pageHead(title), items: ordered };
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
    (place: number | 'page', draft: Draft, onMade: (id: string) => void): Promise<Component> =>
        createComponent(
            backend,
            draft,
            token,
            createHash('sha256')
                .update(JSON.stringify([action, place, draft]))
                .digest('base64url'),
            onMade,
        );

/** A chart's selection as a table takes it: a table has no value axis to scale or bound. */
const tableSelection = (selection: Component['selection']): Component['selection'] => {
    const intent = asRecord(selection?.intent);

    if (!intent) return selection;

    return {
        ...selection,
        intent: Object.fromEntries(
            Object.entries(intent).filter(([key]) => key !== 'scale' && key !== 'range'),
        ),
    };
};

/** The text of `component` with its owner's note after it. */
const textOf = (component: Component, { note }: Placed): string | null =>
    note ? [component.text, note].filter(Boolean).join('\n\n') : component.text;

/** The copy a page needs of `component` to show it as `placed` does, or null when it can hold
 *  the component itself. A fixed copy names the version the component draws. */
const copyOf = (component: Component, placed: Placed, latest: boolean): Draft | null => {
    const kind = placed.asTable ? 'table' : component.kind;
    const selection = placed.asTable ? tableSelection(component.selection) : component.selection;
    const title = placed.title ?? (component.title || null);
    const text = textOf(component, placed);
    const asMade =
        kind === component.kind && title === (component.title || null) && text === component.text;

    if (latest && !component.sourceVersion && asMade) return null;

    const version = latest ? null : drawnVersion(component);

    return {
        kind,
        // A create takes a title of 1 character or more.
        ...(title ? { title } : {}),
        ...(text === null ? {} : { text }),
        ...(component.dataset
            ? { source: { dataset: component.dataset, ...(version ? { version } : {}) } }
            : {}),
        ...(selection ? { select: selection } : {}),
    };
};

/** What a component cannot hold of `copy`, a card's own words or its owner's. A component mapped
 *  from v1 can hold a longer title and text than a create takes. */
const copyLimits = (copy: Draft, { on: id, note }: Placed): PageLimit[] => {
    if (id === undefined) return [];

    return [
        ...(fits(copy.title ?? '', TITLE_MAX_CHARS) ? [] : [{ cause: 'title' as const, id }]),
        ...(fits(copy.text ?? '', TEXT_MAX_CHARS)
            ? []
            : [{ cause: note ? ('note_and_text' as const) : ('own_text' as const), id }]),
    ];
};

/** Whether `made` is the component `asked` for. */
const isAsAsked = (made: Component, asked: Draft): boolean =>
    made.published &&
    made.kind === asked.kind &&
    made.title === (asked.title ?? null) &&
    made.text === (asked.text ?? null) &&
    made.dataset === (asked.source?.dataset ?? null) &&
    made.sourceVersion === (asked.source?.version ?? null) &&
    isDeepStrictEqual(made.selection, asked.select ?? null);

/** The codes that refuse one card. Any other refuses the caller, whichever card is asked for. */
const CARD_CAUSES: Readonly<Record<string, RefusedCause>> = {
    select_limit_exceeded: 'rows',
    binding_invalid: 'refused',
    dataset_unknown: 'unavailable',
    version_expired: 'unavailable',
    version_withdrawn: 'unavailable',
    version_replaced: 'unavailable',
    request_invalid: 'refused',
};

/** Why `error` refuses the card a call was for, or undefined when it does not. */
const cardCause = (error: unknown): RefusedCause | undefined =>
    error instanceof ComponentError && !error.retryable ? CARD_CAUSES[error.code] : undefined;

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

const boundedBy = (backend: ComponentBackend, ms = 10_000): ComponentBackend => ({
    ...backend,
    signal: AbortSignal.any([AbortSignal.timeout(ms), ...(backend.signal ? [backend.signal] : [])]),
});

/** `items` through `run`, SHARE_READ_CONCURRENCY at a time, in order. */
const inGroups = async <Item, Result>(
    items: readonly Item[],
    run: (item: Item) => Promise<Result>,
): Promise<Result[]> => {
    const results: Result[] = [];

    for (let start = 0; start < items.length; start += SHARE_READ_CONCURRENCY) {
        results.push(
            ...(await Promise.all(items.slice(start, start + SHARE_READ_CONCURRENCY).map(run))),
        );
    }

    return results;
};

/** `error`, or for a reply the site cannot read, such as one cut off by the deadline, an error a
 *  retry can outlive. */
const resumable = (error: unknown): unknown =>
    error instanceof ComponentError && error.code === 'backend_invalid'
        ? new ComponentError(error.code, error.status, true)
        : error;

/** A card to read: its component, and its id on the canvas when it has one. */
type CardToRead = { ref: CardRef; id?: string };

/** A card whose values a share stores. A malformed ref can name no revision. */
type StoredCard = { ref: { component_id: string; revision?: number }; id: string };

/**
 * The components `cards` draw, each published. The ones dfo-apis refuses are thrown together as a
 * `CardsRefusedError`, with, for a page (`stored` false), the ones it holds at another revision
 * than the card names, since a page shows the current one. For cards a share stores, the revision
 * the card names is read. A read that gets no answer, or one the site cannot read, throws an error
 * a retry can outlive.
 */
const readOriginals = async (
    backend: ComponentBackend,
    cards: readonly (CardToRead | StoredCard)[],
    { token, stored = false }: { token?: string; stored?: boolean },
): Promise<Component[]> => {
    const reads = await inGroups(
        cards,
        async ({ ref, id }): Promise<Component | { refused: RefusedCause; id?: string }> => {
            const read = await readComponent(backend, ref.component_id, {
                token,
                revision: stored ? ref.revision : undefined,
            }).catch((error: unknown) => {
                const cause = cardCause(error);

                if (cause) return { cause };

                throw resumable(error);
            });

            if (read && 'cause' in read) return { refused: read.cause, id };
            if (!read?.component.published || read.component.kind === 'page') {
                return { refused: 'unavailable', id };
            }

            return stored || read.component.revision === ref.revision
                ? read.component
                : { refused: 'changed', id };
        },
    );
    const refused = reads.flatMap((read) => ('refused' in read ? [read] : []));

    if (refused.length) {
        const named = refused.flatMap(({ refused: cause, id }) =>
            id === undefined ? [] : [{ cause, id }],
        );

        throw named.length ? new CardsRefusedError(named) : conflict();
    }

    return reads.flatMap((read) => ('refused' in read ? [] : [read]));
};

/** The cards of v2 components whose values the share payload `payload` holds, on the canvas or off
 *  it. A card a slot draws keeps neither its values nor its ref (`slotCanvas`). */
export const storedNativeCards = (payload: unknown): StoredCard[] => {
    const widgets = asRecord(payload)?.widgets;

    return (Array.isArray(widgets) ? widgets : []).flatMap((raw): StoredCard[] => {
        const widget = asRecord(raw);
        const { component_id: component, revision } = asRecord(widget?.ref) ?? {};

        return typeof component === 'string' && COMPONENT_ID.test(component)
            ? [
                  {
                      id: String(widget?.id),
                      ref: {
                          component_id: component,
                          ...(typeof revision === 'number' && { revision }),
                      },
                  },
              ]
            : [];
    });
};

// A chat can hold many more cards than a page.
const STORED_READS_MS = 30_000;

/** Reads the components of `cards`, whose values a share is to store, and throws unless dfo-apis
 *  serves each one (`readOriginals`). */
export const checkStoredCards = async (
    backend: ComponentBackend,
    cards: readonly StoredCard[],
    token?: string,
): Promise<void> => {
    await readOriginals(boundedBy(backend, STORED_READS_MS), cards, { token, stored: true }).catch(
        asSharesError,
    );
};

/** Withdraws the components `ids`, which one call for a refused share made. It withdraws none when the share's
 *  page `pageId` is published, as another submit under the same key may have done. One that cannot
 *  be withdrawn is logged. */
const withdrawCopies = async (
    backend: ComponentBackend,
    ids: readonly string[],
    token: string,
    pageId?: string,
): Promise<void> => {
    // The share's own deadline may have passed.
    const bounded = boundedBy({ ...backend, signal: undefined });
    const kept = (component: string) => (error: unknown) => {
        console.error('share: a copy of a refused share was not withdrawn', {
            component,
            code: error instanceof ComponentError ? error.code : String(error),
        });
    };

    if (pageId) {
        try {
            const page = await readComponent(bounded, pageId, { token });

            if (page?.component.published) return;
        } catch (error) {
            kept(pageId)(error);

            return;
        }
    }

    await inGroups(ids, (id) => withdrawComponent(bounded, id, token).catch(kept(id)));
};

/** Whether trying the share again under its key can finish it, so that its copies are kept. */
const canResume = (error: unknown): boolean =>
    error instanceof ComponentError && error.retryable && error.code !== 'allowance_exhausted';

/**
 * Makes the component page a share shows, with its notes and copies.
 * `action` names the submit that asked for it: a retry that repeats it gets
 * the same page, and a share submitted anew, which has another, gets a page
 * of its own (`creatorOf`).
 *
 * A share refused part-way withdraws what this call made. A copy that an
 * earlier call under the same `action` made stays, since a page may show it.
 * A share that a retry can finish keeps its copies, and the retry's creates
 * answer the same components.
 */
export const createComponentShare = async (
    backend: ComponentBackend,
    body: CreateShareBody,
    token: string,
    { action, listed = false }: { action: string; listed?: boolean },
): Promise<{ id: string }> => {
    const draft = componentPageDraft(body);

    if (!draft || 'limits' in draft) {
        throw new SharesError('unsupported_kind', { status: 400 });
    }

    const bounded = boundedBy(backend);
    const create = creatorOf(bounded, token, action);
    const made: string[] = [];
    let pageId: string | undefined;
    const onMade = (id: string) => void made.push(id);

    try {
        const cardOf = new Map(
            draft.items.flatMap((entry) =>
                'component' in entry ? [[entry.component, entry.on]] : [],
            ),
        );
        const originals = await readOriginals(
            bounded,
            body.cards.map((ref) => ({ ref, id: cardOf.get(ref.component_id) })),
            { token },
        );
        const byId = new Map(originals.map((component) => [component.id, component]));
        // Each item of the page in order: a component it holds as it is, or one to create.
        const planned = draft.items.map(
            (entry): { held: Component } | { asked: Draft; on?: string } => {
                if (!('component' in entry)) {
                    const { on, ...note } = entry;

                    return { asked: note, on };
                }

                const original = byId.get(entry.component);

                if (!original) throw conflict();

                const asked = copyOf(original, entry, body.latest);

                if (asked && !body.latest && original.dataset && !asked.source?.version) {
                    throw conflict();
                }

                return asked ? { asked, on: entry.on } : { held: original };
            },
        );
        // Before the first create, so a refused share leaves no component.
        const limits = draft.items.flatMap((entry, place): PageLimit[] => {
            const plan = planned[place]!;

            return 'component' in entry && 'asked' in plan ? copyLimits(plan.asked, entry) : [];
        });

        if (limits.length) throw new PageLimitsError(limits);

        const items: Component[] = [];

        for (const [place, plan] of planned.entries()) {
            if ('held' in plan) {
                items.push(plan.held);
                continue;
            }

            const item = await create(place, plan.asked, onMade).catch((error: unknown) => {
                const cause = cardCause(error);

                throw cause && plan.on !== undefined
                    ? new CardsRefusedError([{ cause, id: plan.on }])
                    : error;
            });

            if (!isAsAsked(item, plan.asked)) throw conflict();

            items.push(item);
        }

        const page = await create(
            'page',
            {
                ...draft,
                kind: 'page',
                published: false,
                items: items.map(({ id }) => id),
            },
            onMade,
        );

        pageId = page.id;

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
    } catch (caught) {
        const error = resumable(caught);

        if (made.length && !canResume(error)) await withdrawCopies(backend, made, token, pageId);

        return asSharesError(error);
    }
};
