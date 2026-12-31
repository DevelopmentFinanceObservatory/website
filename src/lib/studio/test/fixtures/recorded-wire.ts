/**
 * The recorded wire of dfo-apis' live-refresh routes (`wire-pairs.json`, a
 * full copy of the recording dfo-apis makes from its composed test app):
 * each pair's request and response as the service sent them.
 */
import { readFileSync } from 'node:fs';

export type RecordedPair = {
    request: {
        method: string;
        path: string;
        headers: Record<string, string>;
        body?: unknown;
    };
    response: {
        status: number;
        headers: Record<string, string>;
        body?: Record<string, unknown>;
        body_starts?: string;
        body_starts_hex?: string;
    };
};

const RECORDING = JSON.parse(
    readFileSync(new URL('./wire-pairs.json', import.meta.url), 'utf8'),
) as { pairs: Record<string, RecordedPair> };

export const pairOf = (name: string): RecordedPair => {
    const found = RECORDING.pairs[name];

    if (!found) {
        throw new Error(`no recorded pair named ${name}`);
    }

    return found;
};

/** A recorded answer's JSON body, copied so a test can reshape it. Its
 *  members are read and set by path, so they are typed loosely. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- recorded JSON navigated by path
export const bodyOf = (name: string): Record<string, any> =>
    structuredClone(pairOf(name).response.body ?? {});

/** The `{spec_id, content_version}` pair of a recorded `frame` answer. */
export const frameOfAnswer = (name: string): { spec_id: string; content_version: string } =>
    bodyOf(name)['frame'];
