/**
 * Built from a pair of the recording (`wire-pairs.json`) with only the ids and frame a test names
 * swapped in, so it keeps the service's shape.
 */
import { bodyOf, frameOfAnswer } from './recorded-wire.ts';

export const APIS = 'https://apis.example';

type Frame = { spec_id: string; content_version: string };

// The frames of the recording: a dataset card read at its stored frame, and
// the one the dataset moved to.
export const DATASET_FRAME: Frame = bodyOf('component_read.at_revision')['stored_intent'].frame_ref;
export const MOVED_FRAME: Frame = frameOfAnswer('frame_refresh.moved');

const isDerived = (frame: Frame | null): boolean => frame?.spec_id.startsWith('ops_') ?? false;

/** The recorded read of a dataset card, or of a derived card for an `ops_` frame. */
export const componentRead = (componentId: string, revision: number, frame: Frame | null) => {
    const body = bodyOf(
        isDerived(frame) ? 'render.derived_card_with_anchor_warning' : 'component_read.at_revision',
    );

    body['component_id'] = componentId;
    body['revision'] = revision;
    body['resolved_payload'].component_id = componentId;
    body['resolved_payload'].revision = revision;
    body['resolved_payload'].provenance.refreshed_from = null;

    if (frame) {
        body['stored_intent'].frame_ref = frame;
        body['resolved_payload'].provenance.inputs = [frame];
    } else {
        delete body['stored_intent'].frame_ref;
        body['resolved_payload'].provenance.inputs = [];
    }

    return body;
};

export const legacyRead = (...read: Parameters<typeof componentRead>) => {
    const body = componentRead(...read);
    const { type, title, frame_ref } = body['stored_intent'];
    const drawing = body['resolved_payload'];

    for (const key of ['composition_id', 'composition_revision', 'retention']) delete body[key];
    for (const key of ['schema_version', 'catalog_version']) delete drawing[key];
    drawing.provenance = { inputs: drawing.provenance.inputs };
    body['stored_intent'] = { type, ...(title && { title }), ...(frame_ref && { frame_ref }) };

    return body;
};

/** `drawnOn` is the top-level `frame` the share's history lists. */
export const slotRead = (
    componentId: string,
    revision: number,
    frame: Frame | null,
    drawnOn: Frame | null = frame,
) =>
    Object.assign(componentRead(componentId, revision, frame), {
        frame: drawnOn,
        freshness: 'current',
    });
