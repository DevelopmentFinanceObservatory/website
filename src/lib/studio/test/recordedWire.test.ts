/**
 * The cards of the recording of dfo-apis (`fixtures/wire-pairs.json`) draw as
 * the browser shows them.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import type { ChartWidget } from '../../chat/widgets.ts';
import { cardDescription } from '../infoPanel.ts';
import { periodFieldsOf } from '../liveBackend.ts';
import { faceCaveatsOf, widgetFromLiveCard } from '../liveCards.ts';
import { periodRow } from '../period.ts';
import { bodyOf, frameOfAnswer } from './fixtures/recorded-wire.ts';

const DATASET_REF = { component_id: 'cmp_000000000000000000000001', revision: 1 };
const DERIVED_REF = { component_id: 'cmp_000000000000000000000002', revision: 1 };

const heldChart = (ref: { component_id: string; revision: number }): ChartWidget => ({
    kind: 'chart',
    id: ref.component_id,
    chartType: 'line',
    title: '',
    categories: [],
    series: [],
    ref,
});

const answerCard = (name: string) => {
    const body = bodyOf(name);

    return {
        component_id: body['component_id'],
        revision: body['revision'],
        payload: body['resolved_payload'],
        fact_summary: body['fact_summary'],
        ...periodFieldsOf(body),
    };
};

test('the recorded dataset card is drawn on the frame it was rendered on', () => {
    const widget = widgetFromLiveCard(heldChart(DATASET_REF), answerCard('render.dataset_card'));

    assert.ok(widget && widget.kind === 'chart');
    assert.equal(widget.title, 'Grants');
    assert.deepEqual(widget.categories, ['2022', '2023', '2024', '2025']);
    assert.deepEqual(
        widget.series.map(({ label, values }) => [label, values]),
        [
            ['Ghana', [100, 110, 120, 130]],
            ['Kenya', [200, 210, 220, 230]],
        ],
    );
    assert.deepEqual(widget.ref, DATASET_REF);
    assert.deepEqual(widget.frame, frameOfAnswer('frame_refresh.moved'));
    assert.equal(widget.source, 'OECD_DAC2A');
    assert.equal(widget.info?.sourceName, 'OECD_DAC2A');
    assert.equal(widget.info?.sourceCount, 1);
    assert.equal(widget.info?.indicatorCount, 1);
    assert.deepEqual(widget.info?.years, { start: '2022', end: '2025' });
    assert.deepEqual(widget.info && periodRow(widget.info), { label: 'Years', value: '2022–2025' });
    // A described card cites from its description.
    assert.equal(
        cardDescription(widget.info!)?.cite.text,
        bodyOf('render.dataset_card').resolved_payload.description.cite.text,
    );
    // Its warnings are provisional notes, which leave nothing out.
    assert.ok(!('leftOut' in widget.info!));
});

test('the recorded derived card states what it left out, in the platform’s words', () => {
    const rendered = bodyOf('render.derived_card_with_anchor_warning');
    const widget = widgetFromLiveCard(
        heldChart(DERIVED_REF),
        answerCard('render.derived_card_with_anchor_warning'),
    );
    const gaps = rendered['resolved_payload'].description.caveats
        .filter(({ kind }: { kind: string }) => kind === 'coverage_gap')
        .map(({ text }: { text: string }) => text);

    assert.ok(widget && widget.kind === 'chart');
    assert.equal(gaps.length, 1);
    // A described card's face states the coverage gaps its description
    // names.
    assert.deepEqual(faceCaveatsOf(widget.info), gaps);
    assert.deepEqual(widget.info && periodRow(widget.info), {
        label: 'Years',
        value: 'Latest 2 years (2024–2025)',
    });
    assert.deepEqual(widget.frame, rendered['resolved_payload'].provenance.inputs[0]);
    assert.deepEqual(widget.categories, ['2024', '2025']);
    assert.deepEqual(widget.ref, DERIVED_REF);
});
