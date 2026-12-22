import { asRecord } from '../asRecord.ts';
import type { ChartWidget } from '../chat/widgets.ts';
import type { LiveFactSummary } from '../studio/liveBackend.ts';
import { factsOf } from '../studio/liveCards.ts';
import { describedBy, payloadChart, payloadDescription } from '../studio/payload.ts';
import { chartWidget } from '../studio/widgets.ts';

/**
 * The chart card a component's first-party drawing draws, or null for a drawing of another
 * component, revision or kind, and for one with no chart. dfo-apis' closed fact summary holds no
 * attribution, so the card's source is read from the drawing as Studio reads it (`factsOf`).
 */
export const shareChartOf = (
    id: string,
    revision: number,
    kind: unknown,
    value: unknown,
): ChartWidget | null => {
    if (kind !== 'line' && kind !== 'bar') return null;

    const chart = asRecord(value);
    const drawing = asRecord(chart?.resolved_payload);
    const facts = asRecord(chart?.fact_summary);
    const type = kind === 'line' ? 'line_chart' : 'bar_chart';

    if (
        drawing?.component_id !== id ||
        drawing.revision !== revision ||
        asRecord(drawing.component)?.type !== type ||
        !payloadChart(drawing) ||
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
        return chartWidget({
            component_id: id,
            revision,
            type,
            payload: drawing,
            fact_summary: factsOf(card, describedBy(payloadDescription(drawing))),
        });
    } catch {
        // A fact summary outside the platform's shape.
        return null;
    }
};
