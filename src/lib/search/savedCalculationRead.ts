import 'server-only';

import { apisCall } from '../apis/call.ts';
import { apisFirstPartyFetch } from '../apisAuth.ts';
import { setApisCaller } from '../proxy/caller.ts';
import type { SavedCalculationRead } from './pinnedVersionRead.ts';

/** Fetch the exact saved reference with the site's refresh grant. */
export const savedCalculationReader =
    (base: string, incoming: Headers): SavedCalculationRead =>
    (pair, signal) => {
        const headers = new Headers({ accept: 'application/json' });
        setApisCaller(headers, incoming, 'website');
        const dataset = encodeURIComponent(pair.dataset);
        const version = encodeURIComponent(pair.version);

        return apisCall(
            apisFirstPartyFetch,
            `${base}/internal/presentation/datasets/${dataset}/versions/${version}/reference`,
            { headers, signal, cache: 'no-store', redirect: 'manual' },
        ).catch(() => null);
    };
