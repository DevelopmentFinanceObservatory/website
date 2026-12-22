import { readFileSync } from 'node:fs';

/** What dfo-apis draws of line card `id` on `version`, the `payload.chart` of its first-party
 *  drawing. Its one value is 212.4 in 2020. */
export const lineDrawing = (
    id: string,
    { revision, version }: { revision: number; version: string },
) => {
    const drawing = JSON.parse(
        readFileSync(
            new URL(
                '../studio/test/fixtures/descriptions/envelope-line-chart-described.json',
                import.meta.url,
            ),
            'utf8',
        ),
    );

    return {
        catalog_version: 'v1',
        stored_intent: {},
        resolved_payload: {
            ...drawing,
            // The saved card's description lives on the legacy read alone.
            description: undefined,
            component_id: id,
            revision,
            provenance: {
                inputs: [
                    { spec_id: 'spec_00000000000000000000000000000061', content_version: version },
                ],
                execution_ref: null,
                sources: [
                    {
                        id: 'src_wdi',
                        name: 'World Development Indicators',
                        url: 'https://datatopics.worldbank.org/world-development-indicators/',
                        licence: 'CC BY 4.0',
                        retrieved: '2026-12-22',
                        ref: 'dc/base/WorldDevelopmentIndicators',
                    },
                ],
                warnings: [],
            },
        },
        // dfo-apis' closed fact summary, which has no attribution.
        fact_summary: {
            changed: [],
            series: [
                {
                    id: 's_1',
                    label: 'Kenya',
                    coordinates: { stat_var: 'dcid:Count_Person', unit: null },
                    point_count: 1,
                    first_value: '212',
                    last_value: '212',
                },
            ],
            series_cut: 0,
            window: { start: '2020', end: '2020' },
            unit: null,
            change: null,
            source_refs: null,
            order: null,
            defaults: [],
        },
        period_mode: null,
        period_start: null,
        period_end: null,
        period_grain: null,
        latest_periods: null,
    };
};
