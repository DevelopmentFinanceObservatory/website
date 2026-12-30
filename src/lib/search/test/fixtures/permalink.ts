/** The `?s=` text of stored edited links, deflated and base64url'd as the
 *  search page wrote them. */

import { deflateRawSync } from 'node:zlib';

import type { PermalinkState } from '../../permalink.ts';

export const encodeSearchState = (input: unknown): string =>
    `d.${deflateRawSync(JSON.stringify(input)).toString('base64url')}`;

export const encodePermalinkState = (state: PermalinkState): string => encodeSearchState(state);
