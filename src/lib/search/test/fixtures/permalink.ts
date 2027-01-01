import { deflateRawSync } from 'node:zlib';

import type { PermalinkState } from '../../permalink.ts';

export const encodeSearchState = (input: unknown): string =>
    `d.${deflateRawSync(JSON.stringify(input)).toString('base64url')}`;

export const encodePermalinkState = (state: PermalinkState): string => encodeSearchState(state);
