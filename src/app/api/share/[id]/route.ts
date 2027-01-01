import { NextResponse } from 'next/server';

import { getUser } from '@/lib/auth/session';
import { SHARE_ID, SharesError } from '@/lib/chat/apisShares';
import { isRetryable, sharesReadFailure } from '@/lib/chat/shareRefusal';
import { writeOwnShare } from '@/lib/chat/shareStore';
import { COMPONENT_ID } from '@/lib/components/paths';
import {
    missingProblem,
    problem,
    requestInvalidProblem,
    unauthorizedProblem,
} from '@/lib/proxy/problem';
import { getSearchShare } from '@/lib/search/storedSearchShare';

type Context = { params: Promise<{ id: string }> };

const noSuchShare = (): Response => missingProblem('There is no such share.');

// For search shares, public like the link itself. /s/<id> renders Studio shares.
export const GET = async (_request: Request, { params }: Context) => {
    const { id } = await params;
    let found: Awaited<ReturnType<typeof getSearchShare>> = null;

    try {
        found = SHARE_ID.test(id) ? await getSearchShare(id) : null;
    } catch (error) {
        if (error instanceof SharesError) {
            return sharesReadFailure(error);
        }

        throw error;
    }

    if (!found) {
        return noSuchShare();
    }

    return NextResponse.json(found, { headers: { 'Cache-Control': 'no-store' } });
};

// A missing share, another owner's and a guest's all answer 404, so the answer does not reveal
// which ids are taken.
const ownerWrite = async (
    request: Request,
    { params }: Context,
    action: 'snapshot' | 'delete',
    done: (id: string) => Response,
) => {
    const user = await getUser();

    if (!user) {
        return unauthorizedProblem();
    }

    const { id } = await params;

    try {
        const result = await writeOwnShare(request.headers, {
            shareId: id,
            userId: user.id,
            action,
        });

        if (result === 'unsupported_kind') {
            return problem({
                status: 400,
                code: 'unsupported_kind',
                detail: 'Only a canvas or card share can be switched to a snapshot.',
                retryable: false,
            });
        }

        return result === 'done' ? done(id) : noSuchShare();
    } catch (error) {
        if (!(error instanceof SharesError)) {
            throw error;
        }

        if (
            action === 'snapshot' &&
            COMPONENT_ID.test(id) &&
            error.status === 400 &&
            error.code === 'request_invalid'
        ) {
            return problem({
                status: 400,
                code: 'snapshot_unavailable',
                detail: 'The link stays live because some cards could not be saved in the snapshot.',
                retryable: false,
            });
        }

        console.error('share: dfo-apis refused an owner write', {
            action,
            code: error.code,
            status: error.status,
        });

        const retryable = isRetryable(error);

        return problem({
            status: 502,
            code: retryable ? 'transient_unavailable' : 'share_refused',
            detail: retryable
                ? 'The share could not be changed right now. Try again in a minute.'
                : 'The share could not be changed.',
            retryable,
        });
    }
};

// Switches a live share to snapshot: each slot keeps the data it serves at the switch. A snapshot
// cannot be switched back. Other kinds answer 400 `unsupported_kind`.
export const PATCH = async (request: Request, context: Context) => {
    const body = (await request.json().catch(() => null)) as { mode?: unknown } | null;

    if (body?.mode !== 'snapshot') {
        return requestInvalidProblem('A share can only be switched to `snapshot`.', '/mode');
    }

    return ownerWrite(request, context, 'snapshot', (id) =>
        NextResponse.json({ id, mode: 'snapshot' }),
    );
};

export const DELETE = async (request: Request, context: Context) =>
    ownerWrite(request, context, 'delete', () => new NextResponse(null, { status: 204 }));
