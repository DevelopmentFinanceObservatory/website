import {
    and,
    count,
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
 * Erases from the harness each conversation nobody can open: its account was deleted, or its owner
 * has had no save naming it for a day. See docs/development.md ("Conversation erasure").
 */

export const SUMMARY_EVENT = 'conversation_erase_summary';
export const FAILURE_EVENT = 'conversation_erase_failed';

// A conversation that a run at least this long ago found unsaved counts as deleted: the day between
// two runs, less their drift. A turn claims its owner row before the page's first save.
const UNSAVED_HOURS = 20;

// Lets a turn that the proxy admitted just before the owner went reach the harness.
const SETTLED_HOURS = 1;

// At most the harness's cap (`MAX_ERASED_CONVERSATIONS` in dfo-ai).
const BATCH = 25;

const REQUEST_TIMEOUT_MS = 120_000;

export type Erased = { erased: string[]; absent: string[]; busy: string[] };

export type EraseInHarness = (ids: string[], dryRun: boolean) => Promise<Erased>;

type Db = Pick<NodePgDatabase, 'select' | 'update'>;

const idsOf = (value: unknown): string[] =>
    Array.isArray(value) && value.every((id) => typeof id === 'string') ? value : [];

/** Throws on a refusal, and on an answer that does not account for each id once. */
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

const hoursAgo = (hours: number) => sql`now() - make_interval(hours => ${hours})`;

const unsaved = (db: Db): SQL =>
    sql`(${and(
        isNotNull(studioSessionOwner.userId),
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
    )})`;

// One unsaved since an earlier run loses its owner, so the proxy refuses further turns. One newly
// unsaved is only noted, and a save clears the note.
const updateQueue = async (db: Db): Promise<void> => {
    const { unsavedAt, queuedAt, userId } = studioSessionOwner;

    await db
        .update(studioSessionOwner)
        .set({ userId: null })
        .where(and(lt(unsavedAt, hoursAgo(UNSAVED_HOURS)), unsaved(db)));
    await db
        .update(studioSessionOwner)
        .set({ unsavedAt: sql`now()` })
        .where(and(isNull(unsavedAt), unsaved(db)));
    await db
        .update(studioSessionOwner)
        .set({ queuedAt: sql`now()` })
        .where(and(isNull(queuedAt), isNull(userId)));
};

export type EraseCounts = {
    due: number;
    /** With an owner but no save. An erasing run sends them once a later run finds the same. */
    unsaved: number;
    erased: number;
    absent: number;
    busy: number;
    failed: number;
};

/**
 * Without `apply` it writes nothing, and counts the unsaved conversations as due too. A
 * conversation is marked erased only when the harness has nothing under it and it had no owner at
 * an earlier run, so a turn on its way to the harness as the owner went is caught. The conversations
 * of a failed batch are sent again one by one after every batch has gone, and each run takes the
 * queue in another order, so one that keeps failing does not hold up the same others every day.
 */
export const eraseConversations = async (
    db: Db,
    erase: EraseInHarness,
    { apply, signal }: { apply: boolean; signal?: AbortSignal },
): Promise<{ counts: EraseCounts; failure: unknown }> => {
    const counts: EraseCounts = { due: 0, unsaved: 0, erased: 0, absent: 0, busy: 0, failed: 0 };
    const retries: string[] = [];
    let failure: unknown;

    const send = async (ids: string[]): Promise<void> => {
        let answer: Erased;

        try {
            answer = await erase(ids, !apply);
        } catch (error) {
            signal?.throwIfAborted();

            if (ids.length > 1) {
                retries.push(...ids);

                return;
            }

            failure ??= error;
            counts.failed += 1;

            return;
        }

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
                        lt(studioSessionOwner.queuedAt, hoursAgo(SETTLED_HOURS)),
                    ),
                );
        }
    };

    if (apply) {
        await updateQueue(db);
    }

    const [waiting] = await db
        .select({ count: count() })
        .from(studioSessionOwner)
        .where(unsaved(db));

    counts.unsaved = waiting?.count ?? 0;

    const due = (
        await db
            .select({ id: studioSessionOwner.agentSessionId })
            .from(studioSessionOwner)
            .where(
                and(
                    isNull(studioSessionOwner.erasedAt),
                    or(isNull(studioSessionOwner.userId), apply ? undefined : unsaved(db)),
                ),
            )
            .orderBy(sql`random()`)
    ).map(({ id }) => id);

    counts.due = due.length;

    for (let start = 0; start < due.length; start += BATCH) {
        await send(due.slice(start, start + BATCH));
    }

    for (const id of retries) {
        await send([id]);
    }

    return { counts, failure };
};
