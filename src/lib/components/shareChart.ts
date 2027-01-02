import { asRecord } from '../asRecord.ts';
import { LIVE_CARD_TITLE } from '../chat/sharePayload.ts';
import type { TextWidget, Widget } from '../chat/widgets.ts';
import type { LiveFactSummary } from '../studio/liveBackend.ts';
import { widgetFromLiveCard } from '../studio/liveCards.ts';
import { describedPayload } from '../studio/payload.ts';
import { widgetTitle } from '../studio/widgetTitle.ts';
import {
    type Component,
    type ComponentBackend,
    ComponentError,
    componentOf,
    type DrawnKind,
    hasDrawing,
    isDrawn,
    isWithdrawal,
    isWithdrawnItem,
    logDrawingFailure,
    passingFaults,
    readBody,
    readComponent,
    send,
    text,
} from './client.ts';
import { componentDrawingPath } from './paths.ts';

/** The Studio card a shared component draws. */
export type SharedWidget = Exclude<Widget, TextWidget>;

// The type the drawing of each kind of data component names.
const DRAWN_TYPES: Record<DrawnKind, string> = {
    line: 'line_chart',
    bar: 'bar_chart',
    table: 'table',
    key_number: 'stat_card',
};

/**
 * The card `component` draws, as Studio draws a live card (`widgetFromLiveCard`), from `value`, its
 * body as the first-party drawing serves it. Null for a drawing of another component, revision or
 * kind, and for one that resolves none. The card states the warnings of its version.
 */
const chartOf = (
    { id, revision, kind, warnings }: Component,
    value: unknown,
): SharedWidget | null => {
    const body = asRecord(value);
    const payload = asRecord(body?.payload);
    const chart = asRecord(payload?.chart);
    const drawing = asRecord(chart?.resolved_payload);
    const facts = asRecord(chart?.fact_summary);

    if (
        !isDrawn(kind) ||
        drawing?.component_id !== id ||
        drawing.revision !== revision ||
        asRecord(drawing.component)?.type !== DRAWN_TYPES[kind] ||
        !Array.isArray(facts?.series)
    ) {
        return null;
    }

    // The drawing says what the card is, so the one it fills can be of any kind.
    const drawn = widgetFromLiveCard(
        { kind: 'table', id, title: '', columns: [], rows: [] },
        {
            component_id: id,
            revision,
            payload: describedPayload(drawing, body?.description, payload?.rows),
            fact_summary: facts as LiveFactSummary,
            warnings,
        },
    );

    if (!drawn || drawn.kind === 'text') return null;
    if (widgetTitle(drawn)) return drawn;

    // A drawing with no title takes its first series' name, as a card Studio creates does.
    const title = text(asRecord(facts.series[0])?.label) ?? '';

    return drawn.kind === 'key_number' ? { ...drawn, label: title } : { ...drawn, title };
};

/** Whether `card` shows no drawing although dfo-apis makes one for it. */
export const drawingUnread = (card: Pick<Component, 'kind' | 'selection' | 'chart'>): boolean =>
    card.chart === null && hasDrawing(card);

/** `component`, read from `value`, with the card it draws and those its items draw. */
const withCharts = (component: Component, value: unknown): Component => {
    const items = asRecord(value)?.items;
    const drawn = {
        ...component,
        chart: hasDrawing(component) ? chartOf(component, value) : null,
        items: component.items.map((item, at) =>
            typeof item === 'string' || !Array.isArray(items) ? item : withCharts(item, items[at]),
        ),
    };

    if (drawingUnread(drawn)) {
        logDrawingFailure(component.id, new ComponentError('backend_invalid'));
    }

    return drawn;
};

/**
 * Component `id` with its chart and those of its items, from one read of the first-party
 * `GET /internal/presentation/components/{id}/drawing`. `backend.fetch` must carry the site's proof
 * (`apisFirstPartyFetch`). Null when it is missing or private. Any other refusal throws.
 */
export const readDrawnComponent = async (
    backend: ComponentBackend,
    id: string,
): Promise<Component | null> => {
    const res = await send(backend, `${componentDrawingPath(id)}?expand=items`);

    if (res.status === 404) {
        await res.body?.cancel();

        return null;
    }

    const component = await readBody(res, id, (value) => {
        const read = componentOf(value);

        return read && withCharts(read, value);
    });

    for (const { place, code } of passingFaults(component)) {
        logDrawingFailure(component.items[place] as string, new ComponentError(code));
    }

    return component;
};

/** The title a component draws, its own or its drawing's. */
export const drawnTitle = ({ title, chart }: Pick<Component, 'title' | 'chart'>): string =>
    title || (chart && widgetTitle(chart)) || '';

/** `page` headed by the title its one card draws, where it has none of its own. A live share of one
 *  card is stored with LIVE_CARD_TITLE, which names nothing. */
const headedByCard = (page: Component): Component => {
    const [card] = page.items;

    if (page.items.length !== 1 || (page.title && page.title !== LIVE_CARD_TITLE)) return page;

    const title = typeof card === 'object' ? drawnTitle(card) : '';

    return { ...page, title: title || null };
};

/**
 * Published component `id` with its charts, `withdrawn` when dfo-apis says it or its data was
 * taken back (`isWithdrawal`), or null when it is missing, private, or past its keeping. Any other
 * failed read throws. A page of one card is headed by it (`headedByCard`). `drawings` is `backend`
 * with the site's proof (`readDrawnComponent`).
 */
export const readSharedComponent = async (
    backend: ComponentBackend,
    drawings: ComponentBackend,
    id: string,
): Promise<Component | 'withdrawn' | null> => {
    try {
        const component = await readDrawnComponent(drawings, id);

        return component && headedByCard(component);
    } catch (error) {
        if (isWithdrawal(error)) return 'withdrawn';
        if (!(error instanceof ComponentError)) throw error;
        if (error.status === 410) return null;

        // A card too large to send with its chart can still be read as rows.
        if (error.code === 'select_limit_exceeded') {
            const read = await readComponent(backend, id);

            return read && headedByCard(read.component);
        }

        throw error;
    }
};

/** Whether `component` is a page and every data card it shows was withdrawn. Notes do not count. */
export const everyCardWithdrawn = (component: Component): boolean =>
    component.items.some((item) => typeof item === 'string') &&
    component.items.every((item, place) =>
        typeof item === 'string' ? isWithdrawnItem(component, place) : item.kind === 'note',
    );
