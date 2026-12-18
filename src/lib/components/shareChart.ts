import { asRecord } from '../asRecord.ts';
import type { ChartWidget } from '../chat/widgets.ts';
import { payloadChart } from '../studio/payload.ts';
import { chartWidget } from '../studio/widgets.ts';
import type { FactSummary } from '../studio/wire.ts';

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
        !Array.isArray(facts?.series) ||
        typeof asRecord(facts.attribution)?.label !== 'string'
    ) {
        return null;
    }

    return chartWidget({
        component_id: id,
        revision,
        type,
        payload: drawing,
        fact_summary: facts as FactSummary,
    });
};
