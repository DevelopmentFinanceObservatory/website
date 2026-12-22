/**
 * A slot card read at the size cap of a chart: 24 series of 500 monthly
 * points, 12,000 values, built from the recorded read (`slotRead`) with only
 * its series swapped, so it keeps dfo-apis' shape.
 */
import { DATASET_FRAME, slotRead } from '../../../studio/test/fixtures/component-read.ts';

export const LARGE_SERIES = 24;
export const LARGE_POINTS = 500;

// Month `index` from January 1980, as `YYYY-MM`.
const monthOf = (index: number): string =>
    `${1980 + Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;

/** The slot read of `componentId` at `revision`, drawn on `frame`, holding
 *  `LARGE_SERIES` series of `LARGE_POINTS` points each. */
export const largeSlotRead = (componentId: string, revision = 2, frame = DATASET_FRAME) => {
    const body = slotRead(componentId, revision, DATASET_FRAME, frame);
    const component = body['resolved_payload'].component;
    const [template] = component.series;
    const [summary] = body['fact_summary'].series;
    const series = Array.from({ length: LARGE_SERIES }, (_, at) => ({
        ...template,
        id: `s_${String(at).padStart(16, '0')}`,
        label: `Democratic Republic of Recipient ${at + 1}`,
        points: Array.from({ length: LARGE_POINTS }, (_, index) => ({
            period: monthOf(index),
            value: Math.round(((at + 1) * 12_345.678 + index * 37.012_3) * 1_000) / 1_000,
        })),
    }));

    component.series = series;
    component.x_axis = { window: { start: monthOf(0), end: monthOf(LARGE_POINTS - 1) } };
    body['fact_summary'].series = series.map(({ id, label, points }) => ({
        ...summary,
        id,
        label,
        point_count: points.length,
        first_value: String(points[0]?.value),
        last_value: String(points.at(-1)?.value),
    }));
    body['fact_summary'].window = { start: monthOf(0), end: monthOf(LARGE_POINTS - 1) };

    return body;
};
