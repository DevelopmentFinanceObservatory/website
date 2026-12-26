import type { NextRequest } from 'next/server';

import { DELETE, GET, OPTIONS, PATCH, POST, PUT } from '../../app/api/v1/[[...path]]/route.ts';
import { GET as GET_PRESENTATION } from '../../app/api/presentation/[...path]/route.ts';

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
export const originalCardRows: {
    GET: (
        request: NextRequest,
        context: { params: Promise<{ id: string; revision: string }> },
    ) => Promise<Response>;
} = { GET: GET_PRESENTATION };

// These mirrors use the catch-all for public refusals and redirects after removal.
export {
    retired as datasetDocuments,
    retired as components,
    retired as graph,
    retired as shares,
    retired as search,
};
