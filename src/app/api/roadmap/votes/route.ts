import { and, count, eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';

import { roadmapView } from '@/components/organisms/Roadmap/roadmapData';
import { getUser } from '@/lib/auth/session';
import { db } from '@/lib/db';
import { problem, requestInvalidProblem, unauthorizedProblem } from '@/lib/proxy/problem';
import { servedRoadmap } from '@/lib/roadmap/source';
import { roadmapVote } from '../../../../../db/schema';

const votesUnavailable = (reason: string) => {
    console.error(
        JSON.stringify({ severity: 'ERROR', message: 'roadmap_votes_unavailable', reason }),
    );

    return null;
};

// Only entries still under consideration take votes, read from the roadmap
// the Roadmap page draws, or null when there is none to read: the served
// corpus version has no roadmap, or no corpus loads.
const votableEntries = async (): Promise<Set<string> | null> => {
    let roadmap;

    try {
        roadmap = await servedRoadmap();
    } catch (error) {
        return votesUnavailable(error instanceof Error ? error.message : String(error));
    }

    if (!roadmap) {
        return votesUnavailable('the served docs corpus version has no roadmap');
    }

    const { upcoming } = roadmapView(roadmap);

    return new Set(upcoming.filter((e) => e.stage === 'consideration').map((e) => e.id));
};

// GET /api/roadmap/votes → { counts: { [entryId]: n }, mine: entryId[] }
// Counts are public; `mine` is empty without an account.
export const GET = async () => {
    const user = await getUser();
    const rows = await db
        .select({ entryId: roadmapVote.entryId, votes: count() })
        .from(roadmapVote)
        .groupBy(roadmapVote.entryId);
    const mine = user
        ? await db
              .select({ entryId: roadmapVote.entryId })
              .from(roadmapVote)
              .where(eq(roadmapVote.userId, user.id))
        : [];

    return NextResponse.json(
        {
            counts: Object.fromEntries(rows.map((row) => [row.entryId, row.votes])),
            mine: mine.map((row) => row.entryId),
        },
        { headers: { 'Cache-Control': 'no-store' } },
    );
};

// POST /api/roadmap/votes { entryId } → { voted } — toggles the signed-in
// user's vote on one entry. Voting needs an account: one vote per person.
export const POST = async (request: Request) => {
    const user = await getUser();

    if (!user) {
        return unauthorizedProblem();
    }

    const body = (await request.json().catch(() => null)) as { entryId?: unknown } | null;
    const entryId = typeof body?.entryId === 'string' ? body.entryId : '';
    const votable = await votableEntries();

    if (!votable) {
        return problem({
            status: 503,
            code: 'transient_unavailable',
            detail: 'The roadmap is unavailable, so votes cannot be checked.',
            retryable: true,
        });
    }

    if (!votable.has(entryId)) {
        return requestInvalidProblem('The entry does not take votes.', '/entryId');
    }

    const where = and(eq(roadmapVote.userId, user.id), eq(roadmapVote.entryId, entryId));
    const removed = await db.delete(roadmapVote).where(where).returning();

    if (removed.length === 0) {
        await db.insert(roadmapVote).values({ userId: user.id, entryId }).onConflictDoNothing();
    }

    return NextResponse.json({ voted: removed.length === 0 });
};
