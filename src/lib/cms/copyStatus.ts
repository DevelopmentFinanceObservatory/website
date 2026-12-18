import type { CmsCopy, CmsCopyStatus } from './copy.ts';

/**
 * GET /api/cms/copy reports the copy this instance serves, for an uptime
 * check (src/app/api/cms/copy/route.ts). `status` runs the read that is due first
 * (`cmsCopyStatus` in loader.ts), so a probe brings the copy up to date, or
 * logs a refused document again, inside its own request, and a probe inside
 * the read interval reads nothing from Sanity. The answer is the copy's
 * status (`CmsCopyStatus` in copy.ts), with 200 unless the last read failed
 * or refused a document, and 503 then. It is never cached, and the route logs
 * nothing of its own.
 */

/** The copy's status after the read that is due or running. */
export const copyStatus = async (copy: CmsCopy): Promise<CmsCopyStatus> => {
    await copy.refresh();

    return copy.status();
};

export const isGoodCopy = (status: CmsCopyStatus): boolean =>
    status.last_read !== 'failed' && status.refused.length === 0;

export const createCmsCopyHandler =
    (status: () => Promise<CmsCopyStatus>) => async (): Promise<Response> => {
        const answer = await status();

        return Response.json(answer, {
            status: isGoodCopy(answer) ? 200 : 503,
            headers: { 'Cache-Control': 'no-store' },
        });
    };
