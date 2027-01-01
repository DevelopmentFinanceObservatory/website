import type { NextRequest } from 'next/server';

import { asRecord } from '../asRecord.ts';
import { citedFile } from './citedFiles.ts';
import { legacyRoute } from './legacyRoutes.ts';
import { retiredRoute } from './retiredRoutes.ts';

type Notice = { deprecated: number; sunset: number | null };
type NoticeRequest = { method: string; nextUrl: { pathname: string } };

const time = (value: unknown): number | null => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(value)) {
        return null;
    }

    const date = Date.parse(value);

    return Number.isFinite(date) && new Date(date).toISOString().replace('.000Z', 'Z') === value
        ? date
        : null;
};

const noticeFor = (group: string): Notice | null => {
    const setting = process.env.V1_ROUTE_NOTICES;

    if (!setting) return null;

    try {
        const row = asRecord(asRecord(JSON.parse(setting))?.[group]);
        const deprecated = time(row?.deprecated_at);
        const sunset = time(row?.sunset_at);

        if (
            deprecated === null ||
            (row?.sunset_at !== undefined && (sunset === null || sunset < deprecated))
        ) {
            return null;
        }

        return { deprecated, sunset };
    } catch {
        return null;
    }
};

export function withLegacyNotice(req: NoticeRequest, answer: Response): Response {
    if (!process.env.V1_ROUTE_NOTICES) return answer;

    const match = legacyRoute(req.method, req.nextUrl.pathname);
    const notice = match ? noticeFor(match.row.group) : null;

    if (!notice) return answer;

    const headers = new Headers(answer.headers);

    headers.set('Deprecation', `@${notice.deprecated / 1000}`);
    if (notice.sunset !== null) {
        headers.set('Sunset', new Date(notice.sunset).toUTCString());
    }

    if (headers.has('Access-Control-Allow-Origin')) {
        const exposed = headers.get('Access-Control-Expose-Headers') ?? '';
        const names = new Set(
            exposed
                .toLowerCase()
                .split(',')
                .map((part) => part.trim()),
        );

        if (!names.has('deprecation'))
            headers.append('Access-Control-Expose-Headers', 'Deprecation');
        if (notice.sunset !== null && !names.has('sunset')) {
            headers.append('Access-Control-Expose-Headers', 'Sunset');
        }
    }

    return new Response(answer.body, {
        status: answer.status,
        statusText: answer.statusText,
        headers,
    });
}

/** Answer a retired address, with the file it named where one is stored, or run `handle`, and add
 *  the configured legacy notices. */
export function legacyApi<Args extends unknown[]>(
    handle: (req: NextRequest, ...rest: Args) => Response | Promise<Response>,
): (req: NextRequest, ...rest: Args) => Promise<Response> {
    return async (req, ...rest) =>
        withLegacyNotice(
            req,
            (await citedFile(req)) ?? retiredRoute(req) ?? (await handle(req, ...rest)),
        );
}
