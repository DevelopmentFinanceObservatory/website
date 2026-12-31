import {
    and,
    asc,
    gt,
    inArray,
    isNotNull,
    isNull,
    lt,
    notExists,
    or,
    type SQL,
    sql,
} from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { asRecord } from '../src/lib/asRecord.ts';

import { conversation, studioSessionOwner } from './schema.ts';

/**
 * The erasure of deleted conversations from the harness, which keeps its own
 * copy of each one (db/erase-conversations.ts runs it daily). A harness
 * conversation is due once nobody can open it: its account was deleted, or its
 * owner has no saved conversation naming it. docs/development.md
 * ("Conversation erasure") describes the run.
 */

/** The event name of the run's last line, its counts. */
export const SUMMARY_EVENT = 'conversation_erase_summary';
/** The event name of the line a run that stopped early logs. */
export const FAILURE_EVENT = 'conversation_erase_failed';

/** How long a harness conversation may go unsaved before it counts as
 *  deleted. A turn claims its owner row before the page's first save. */
export const UNSAVED_HOURS = 24;

// The most ids the harness's erase route takes (`MAX_ERASED_CONVERSATIONS`).
const BATCH = 100;

const REQUEST_TIMEOUT_MS = 120_000;

export type Erased = { erased: string[]; absent: string[]; busy: string[] };

/** Asks the harness to erase `ids`, or with `dryRun` what it would erase. */
export type EraseInHarness = (ids: string[], dryRun: boolean) => Promise<Erased>;

type Db = Pick<NodePgDatabase, 'select' | 'update'>;

const idsOf = (value: unknown): string[] =>
    Array.isArray(value) && value.every((id) => typeof id === 'string') ? value : [];

/** The harness's erase route (`POST /api/studio/erase` in dfo-ai). It throws on
 *  a refusal, and on an answer that does not account for each id once. */
export const eraseInHarness =
    ({
        base,
        token,
        signal,
        fetch: send = fetch,
    }: {
        base: string;
        token: string;
        signal: AbortSignal;
        fetch?: typeof fetch;
    }): EraseInHarness =>
    async (ids, dryRun) => {
        const response = await send(`${base}/api/studio/erase`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
            body: JSON.stringify({
                kind: 'conversations.erase',
                schema_version: 1,
                conversation_ids: ids,
                dry_run: dryRun,
            }),
            redirect: 'error',
            signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
        });

        if (!response.ok) {
            await response.body?.cancel();

            throw new Error(`the harness answered ${response.status} to an erase`);
        }

        const body = asRecord(await response.json());
        const answer = {
            erased: idsOf(body?.['erased']),
            absent: idsOf(body?.['absent']),
            busy: idsOf(body?.['busy']),
        };
        const named = [...answer.erased, ...answer.absent, ...answer.busy].sort();

        if (body?.['dry_run'] !== dryRun || named.join('\n') !== [...ids].sort().join('\n')) {
            throw new Error('the harness answered an erase without accounting for each id once');
        }

        return answer;
    };

// Owned, and in no saved conversation of its owner's for UNSAVED_HOURS.
const unsaved = (db: Db): SQL | undefined =>
    and(
        isNotNull(studioSessionOwner.userId),
        lt(studioSessionOwner.createdAt, sql`now() - make_interval(hours => ${UNSAVED_HOURS})`),
        notExists(
            db
                .select({ one: sql`1` })
                .from(conversation)
                .where(
                    and(
                        sql`${conversation.agentSessionId} = ${studioSessionOwner.agentSessionId}`,
                        sql`${conversation.userId} = ${studioSessionOwner.userId}`,
                    ),
                ),
        ),
    );

export type EraseCounts = {
    /** The conversations sent: those with no owner, and the unsaved ones. */
    due: number;
    /** Of them, the ones an account owned until this run. */
    unsaved: number;
    erased: number;
    absent: number;
    busy: number;
};

/**
 * One run. With `apply`, it first takes the owner off each unsaved
 * conversation, so the proxy refuses any further turn of it, then sends every
 * conversation without an owner that is not yet marked erased. The mark goes on
 * when the harness holds nothing under the id, so a conversation erased today
 * is marked by the next run, and a turn that was on its way to the harness
 * during the erase is caught by it. Without `apply` it writes nothing in either
 * database and counts the same conversations.
 */
export const eraseConversations = async (
    db: Db,
    erase: EraseInHarness,
    { apply }: { apply: boolean },
): Promise<EraseCounts> => {
    const counts: EraseCounts = { due: 0, unsaved: 0, erased: 0, absent: 0, busy: 0 };

    if (apply) {
        const released = await db
            .update(studioSessionOwner)
            .set({ userId: null })
            .where(unsaved(db))
            .returning({ id: studioSessionOwner.agentSessionId });

        counts.unsaved = released.length;
    }

    let after = '';

    for (;;) {
        const due = await db
            .select({ id: studioSessionOwner.agentSessionId, userId: studioSessionOwner.userId })
            .from(studioSessionOwner)
            .where(
                and(
                    isNull(studioSessionOwner.erasedAt),
                    gt(studioSessionOwner.agentSessionId, after),
                    or(isNull(studioSessionOwner.userId), apply ? undefined : unsaved(db)),
                ),
            )
            .orderBy(asc(studioSessionOwner.agentSessionId))
            .limit(BATCH);
        const last = due.at(-1);

        if (!last) {
            return counts;
        }

        after = last.id;

        const answer = await erase(
            due.map(({ id }) => id),
            !apply,
        );

        counts.due += due.length;
        counts.unsaved += due.filter(({ userId }) => userId !== null).length;
        counts.erased += answer.erased.length;
        counts.absent += answer.absent.length;
        counts.busy += answer.busy.length;

        if (apply && answer.absent.length > 0) {
            await db
                .update(studioSessionOwner)
                .set({ erasedAt: sql`now()` })
                .where(
                    and(
                        inArray(studioSessionOwner.agentSessionId, answer.absent),
                        isNull(studioSessionOwner.userId),
                    ),
                );
        }
    }
};
