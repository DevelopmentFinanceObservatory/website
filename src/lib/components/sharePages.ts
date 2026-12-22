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
import {
    type CardCause,
    PAGE_LIMITS_CODE,
    PAGE_MAX_CARDS,
    type PageLimit,
    TEXT_MAX_CHARS,
    TITLE_MAX_CHARS,
} from './pageLimits.ts';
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

type Note = { kind: 'note'; text: string; title?: string };

/** A data card of a page: its component, with the title and note its owner gave it, and whether
 *  its owner shows a chart as a table. A note names the canvas card `on` which it stands. */
type Placed = {
    component: string;
    title?: string;
    note?: { on: string; text: string };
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

const naturalView = (widget: Record<string, unknown>): string | null => {
    if (widget.kind === 'table') return 'chart-table';
    if (widget.kind !== 'chart') return null;

    return widget.chartType === 'line' ? 'chart-line' : 'chart-bar';
};

/** What a page holds of the text card `widget`, or the causes it cannot. */
const noteOf = (body: string, title: string): Note | CardCause[] => {
    const text = plainText(body);
    const heading = oneLine(title);
    const causes: CardCause[] = [
        ...(fits(heading, TITLE_MAX_CHARS) ? [] : (['title'] as const)),
        ...(fits(text, TEXT_MAX_CHARS) ? [] : (['text'] as const)),
    ];

    return causes.length ? causes : { kind: 'note', text, ...(heading ? { title: heading } : {}) };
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
              ...(title ? { title } : {}),
              ...(note.trim() ? { note: { on: id, text: note } } : {}),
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

            item = noteOf(widget.body, String(renamed ?? widget.title ?? ''));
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
    (place: number | 'page', draft: Draft): Promise<Component> =>
        createComponent(
            backend,
            draft,
            token,
            createHash('sha256')
                .update(JSON.stringify([action, place, draft]))
                .digest('base64url'),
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
    note ? [component.text, note.text].filter(Boolean).join('\n\n') : component.text;

const shareItem = async (
    create: (draft: Draft) => Promise<Component>,
    component: Component,
    placed: Placed,
    latest: boolean,
): Promise<Component> => {
    const kind = placed.asTable ? 'table' : component.kind;
    const selection = placed.asTable ? tableSelection(component.selection) : component.selection;
    const title = placed.title ?? (component.title || null);
    const text = textOf(component, placed);
    const asMade =
        kind === component.kind && title === (component.title || null) && text === component.text;

    if (latest && !component.sourceVersion && asMade) return component;

    const version = latest ? null : drawnVersion(component);
    if (!latest && component.dataset && !version) throw conflict();

    const copy = await create({
        kind,
        // A create takes a title of 1 character or more.
        ...(title ? { title } : {}),
        ...(text === null ? {} : { text }),
        ...(component.dataset
            ? { source: { dataset: component.dataset, ...(version ? { version } : {}) } }
            : {}),
        ...(selection ? { select: selection } : {}),
    });

    if (
        !copy.published ||
        copy.kind !== kind ||
        copy.title !== title ||
        copy.text !== text ||
        copy.dataset !== component.dataset ||
        copy.sourceVersion !== version ||
        !isDeepStrictEqual(copy.selection, selection)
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

    if (!draft || 'limits' in draft) {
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
        // Before the first create, so a refused share leaves no component.
        const limits = draft.items.flatMap((entry): PageLimit[] => {
            const original = 'component' in entry && byId.get(entry.component);

            return original && entry.note && !fits(textOf(original, entry) ?? '', TEXT_MAX_CHARS)
                ? [{ cause: 'note_and_text', id: entry.note.on }]
                : [];
        });

        if (limits.length) throw new PageLimitsError(limits);

        for (const [place, entry] of draft.items.entries()) {
            if ('component' in entry) {
                const original = byId.get(entry.component);
                if (!original) throw conflict();
                items.push(
                    await shareItem((copy) => create(place, copy), original, entry, body.latest),
                );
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
