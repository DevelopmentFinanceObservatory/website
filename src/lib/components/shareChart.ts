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

export type SharedWidget = Exclude<Widget, TextWidget>;

const DRAWN_TYPES: Record<DrawnKind, string> = {
    line: 'line_chart',
    bar: 'bar_chart',
    table: 'table',
    key_number: 'stat_card',
};

/** Null for a drawing of another component, revision or kind, and for one that resolves none. */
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

    const title = text(asRecord(facts.series[0])?.label) ?? '';

    return drawn.kind === 'key_number' ? { ...drawn, label: title } : { ...drawn, title };
};

export const drawingUnread = (card: Pick<Component, 'kind' | 'selection' | 'chart'>): boolean =>
    card.chart === null && hasDrawing(card);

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
 * `backend.fetch` must send the site's proof (`apisFirstPartyFetch`). Null when the component is
 * missing or private.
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

export const drawnTitle = ({ title, chart }: Pick<Component, 'title' | 'chart'>): string =>
    title || (chart && widgetTitle(chart)) || '';

/** A live share of one card is stored with LIVE_CARD_TITLE, which names nothing. */
const headedByCard = (page: Component): Component => {
    const [card] = page.items;

    if (page.items.length !== 1 || (page.title && page.title !== LIVE_CARD_TITLE)) return page;

    const title = typeof card === 'object' ? drawnTitle(card) : '';

    return { ...page, title: title || null };
};

/**
 * `withdrawn` when dfo-apis says so, and null when the component is missing, private, or past its
 * keeping. Any other failed read throws.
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

export const everyCardWithdrawn = (component: Component): boolean =>
    component.items.some((item) => typeof item === 'string') &&
    component.items.every((item, place) =>
        typeof item === 'string' ? isWithdrawnItem(component, place) : item.kind === 'note',
    );
