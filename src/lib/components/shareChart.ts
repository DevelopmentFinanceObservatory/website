import { asRecord } from '../asRecord.ts';
import type { ChartWidget, KeyNumberWidget, TableWidget } from '../chat/widgets.ts';
import type { LiveFactSummary } from '../studio/liveBackend.ts';
import { factsOf } from '../studio/liveCards.ts';
import {
    describedBy,
    payloadChart,
    payloadDescription,
    payloadStat,
    payloadTable,
} from '../studio/payload.ts';
import { chartWidget, payloadInfo, statWidget, tableWidget } from '../studio/widgets.ts';
import {
    type Component,
    type ComponentBackend,
    ComponentError,
    logDrawingFailure,
    READ_TIMEOUT_MS,
    refusal,
    send,
    text,
} from './client.ts';
import { COMPONENT_ID, componentDrawingPath } from './paths.ts';

/** The Studio card a shared component draws. */
export type SharedWidget = ChartWidget | TableWidget | KeyNumberWidget;

// How each kind of data component draws: the type its drawing names, whether a drawing resolves
// one, and the Studio card made of it.
const DRAWINGS = {
    line: { type: 'line_chart', resolves: payloadChart, widget: chartWidget },
    bar: { type: 'bar_chart', resolves: payloadChart, widget: chartWidget },
    table: { type: 'table', resolves: payloadTable, widget: tableWidget },
    key_number: { type: 'stat_card', resolves: payloadStat, widget: statWidget },
} as const;

const isDrawn = (kind: unknown): kind is keyof typeof DRAWINGS =>
    typeof kind === 'string' && Object.hasOwn(DRAWINGS, kind);

/**
 * The card a component's first-party drawing draws, or null for a drawing of another component,
 * revision or kind, and for one that resolves none. dfo-apis' closed fact summary holds no
 * attribution, so the card's source is read from the drawing as Studio reads it (`factsOf`). Its
 * `info` holds the unit that heads a table's values, and what the card says its data leaves out.
 */
export const shareChartOf = (
    id: string,
    revision: number,
    kind: unknown,
    value: unknown,
): SharedWidget | null => {
    if (!isDrawn(kind)) return null;

    const { type, resolves, widget } = DRAWINGS[kind];
    const chart = asRecord(value);
    const drawing = asRecord(chart?.resolved_payload);
    const facts = asRecord(chart?.fact_summary);

    if (
        drawing?.component_id !== id ||
        drawing.revision !== revision ||
        asRecord(drawing.component)?.type !== type ||
        !resolves(drawing) ||
        !Array.isArray(facts?.series)
    ) {
        return null;
    }

    const card = {
        component_id: id,
        revision,
        payload: drawing,
        fact_summary: facts as LiveFactSummary,
    };

    try {
        const description = describedBy(payloadDescription(drawing));
        const frame = { ...card, type, fact_summary: factsOf(card, description) };
        const drawn = widget(frame);

        return drawn && { ...drawn, info: payloadInfo(frame, description) };
    } catch {
        // A fact summary outside the platform's shape.
        return null;
    }
};

type DrawnCard = Pick<
    Component,
    'id' | 'revision' | 'kind' | 'selection' | 'drawnVersion' | 'since'
>;

/** Whether dfo-apis draws a card: a data component whose selection has an `intent`. One chosen
 *  without it is rows alone. */
const hasDrawing = ({ kind, selection }: Pick<Component, 'kind' | 'selection'>): boolean =>
    isDrawn(kind) && asRecord(selection?.intent) !== undefined;

/** Whether `card`'s drawing was not read although dfo-apis makes one for it. */
export const drawingUnread = (card: Pick<Component, 'kind' | 'selection' | 'chart'>): boolean =>
    card.chart === null && hasDrawing(card);

/**
 * The card a line, bar, table or key number draws, from the first-party
 * `GET /internal/presentation/components/{id}/drawing`. `backend.fetch` must
 * carry the site's proof (`apisFirstPartyFetch`). The route honours the
 * visitor `token`, so an owner reads an unpublished card. A card with a
 * `since` is read as it is now and names no revision, which draws the version
 * it shows: `?revision=N` draws the one that revision recorded, older once the
 * card has refreshed. A card saved in a page's slot has no `since` and names
 * its revision. Null for a card with no drawing, on any refusal, and for a
 * drawing of another card, revision or version than `card` shows. A read that
 * yields no card logs its status and code.
 */
export const readComponentChart = async (
    backend: ComponentBackend,
    card: DrawnCard,
    token?: string,
): Promise<SharedWidget | null> => {
    if (!hasDrawing(card) || !COMPONENT_ID.test(card.id)) return null;

    // A slot saved with the page has no `since`. Any other drawn card has one.
    const query = card.since === null ? `?revision=${card.revision}` : '';

    try {
        const res = await send(backend, `${componentDrawingPath(card.id)}${query}`, {}, token);

        if (!res.ok) throw await refusal(res);

        const body = asRecord(await res.json().catch(() => null));

        if (body?.id !== card.id || body.revision !== card.revision) {
            throw new ComponentError('backend_invalid', res.status);
        }

        // The card refreshed between its read and this one, so its rows are of another version.
        if (text(asRecord(body.drawn_on)?.version) !== card.drawnVersion) {
            throw new ComponentError('drawn_version_changed', res.status);
        }

        const chart = shareChartOf(
            card.id,
            card.revision,
            card.kind,
            asRecord(body.payload)?.chart,
        );

        if (!chart) throw new ComponentError('backend_invalid', res.status);

        return chart;
    } catch (error) {
        logDrawingFailure(card.id, error);

        return null;
    }
};

// A page view's chart reads count against the one allowance every visitor shares.
const CHART_READ_CONCURRENCY = 3;

/** `component` and its expanded items with the card each data component draws
 *  (`readComponentChart`), read CHART_READ_CONCURRENCY at a time. A drawing not
 *  read within READ_TIMEOUT_MS of the first is null, as a failed read is, and
 *  one line logs how many were never asked for. */
export const withCharts = async (
    backend: ComponentBackend,
    component: Component,
    token?: string,
): Promise<Component> => {
    const cards = [component, ...component.items].filter(
        (card): card is Component => typeof card !== 'string' && hasDrawing(card),
    );
    const charts = new Map<Component, SharedWidget | null>();
    const deadline = AbortSignal.timeout(READ_TIMEOUT_MS);
    const bounded = {
        ...backend,
        signal: backend.signal ? AbortSignal.any([deadline, backend.signal]) : deadline,
    };

    for (
        let start = 0;
        start < cards.length && !bounded.signal.aborted;
        start += CHART_READ_CONCURRENCY
    ) {
        await Promise.all(
            cards
                .slice(start, start + CHART_READ_CONCURRENCY)
                .map(async (card) =>
                    charts.set(card, await readComponentChart(bounded, card, token)),
                ),
        );
    }

    if (charts.size < cards.length) {
        console.error('component drawings skipped at the deadline', {
            component: component.id,
            skipped: cards.length - charts.size,
        });
    }

    const drawn = (card: Component): Component => ({ ...card, chart: charts.get(card) ?? null });

    return {
        ...drawn(component),
        items: component.items.map((item) => (typeof item === 'string' ? item : drawn(item))),
    };
};
