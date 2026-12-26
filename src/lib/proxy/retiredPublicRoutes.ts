import type { NextRequest } from 'next/server';

import { DELETE, GET, OPTIONS, PATCH, POST, PUT } from '../../app/api/v1/[[...path]]/route.ts';

type Route = (
    request: NextRequest,
    context?: { params: Promise<{ path: string[] }> },
) => Promise<Response>;

const retired: Record<'GET' | 'OPTIONS' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', Route> = {
    GET,
    OPTIONS,
    POST,
    PUT,
    PATCH,
    DELETE,
};

export const datasetMint = { GET, POST, OPTIONS };

// The retired build keeps the public refusal and redirects, with no upstream mirror.
export {
    retired as datasetDocuments,
    retired as graph,
    retired as components,
    retired as shares,
    retired as search,
};
