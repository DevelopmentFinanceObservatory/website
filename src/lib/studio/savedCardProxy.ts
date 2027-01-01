import 'server-only';

import type { NextRequest } from 'next/server';

import { legacyDrawingDataPath, savedRevision } from '../components/paths';
import { forward, type ForwardOptions } from '../proxy/forward';
import { requestInvalidProblem } from '../proxy/problem';
import { searchApiBase } from '../searchApi';

import { bundleOf } from './slotCards';

export const forwardSavedCard = async (
    req: NextRequest,
    options: Pick<
        ForwardOptions,
        'target' | 'unreachable' | 'rewrite' | 'sessionUser' | 'visitorToken'
    >,
): Promise<Response> => {
    const reply = await forward(req, { ...options, surface: 'api', firstParty: true });
    reply.headers.set('cache-control', 'private, no-store');

    return reply;
};

/** The file of a saved card's revision, in the format and bundle the query names. */
export const savedCardFile = async (
    req: NextRequest,
    id: string,
    revision: string,
): Promise<Response> => {
    const query = req.nextUrl.searchParams;
    const parsedRevision = savedRevision(revision);
    const format = query.get('format') ?? 'csv';
    const bundle = bundleOf(query);

    if (
        parsedRevision === undefined ||
        !['csv', 'xlsx', 'parquet'].includes(format) ||
        bundle === undefined ||
        query.size !== Number(query.has('format')) + Number(query.has('bundle'))
    ) {
        return requestInvalidProblem('A saved card download needs a revision, format and bundle.');
    }

    const file = new URLSearchParams({
        revision: String(parsedRevision),
        format,
        bundle: String(bundle),
    });

    return forwardSavedCard(req, {
        target: new URL(`${legacyDrawingDataPath(id)}?${file}`, searchApiBase()).href,
        unreachable: 'The saved card data is unreachable.',
    });
};
