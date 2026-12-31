import {
    and,
    asc,
    count,
    gt,
    inArray,
    isNotNull,
    isNull,
    lt,
    not,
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
 * owner has had no saved conversation naming it for a day. docs/development.md
 * ("Conversation erasure") describes the run.
 */

/** The event name of the run's last line, its counts. */
export const SUMMARY_EVENT = 'conversation_erase_summary';
/** The event name of the line a run that stopped early logs. */
export const FAILURE_EVENT = 'conversation_erase_failed';

// How long before a run an earlier one must have found a conversation unsaved
// for it to count as deleted: the day between two runs, less their drift. A
// turn claims its owner row before the page's first save.
const UNSAVED_HOURS = 20;

// How long a conversation must have had no owner before `absent` settles it.
// The proxy admits no turn after the owner goes, and one admitted just before
// reaches the harness well within this.
const SETTLED_HOURS = 1;

// At most the harness's own cap (`MAX_ERASED_CONVERSATIONS`).
const BATCH = 25;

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

const hoursAgo = (hours: number) => sql`now() - make_interval(hours => ${hours})`;

// Owned, and named by no saved conversation of its owner's.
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

// Bring the queue up to date: a conversation saved again leaves it, one unsaved
// since an earlier run loses its owner, so the proxy refuses any further turn
// of it, and one newly unsaved or without an owner joins it.
const updateQueue = async (db: Db): Promise<void> => {
    const { queuedAt, userId } = studioSessionOwner;

    await db
        .update(studioSessionOwner)
        .set({ queuedAt: null })
        .where(and(isNotNull(queuedAt), isNotNull(userId), not(unsaved(db))));
    await db
        .update(studioSessionOwner)
        .set({ userId: null, queuedAt: sql`now()` })
        .where(and(lt(queuedAt, hoursAgo(UNSAVED_HOURS)), unsaved(db)));
    await db
        .update(studioSessionOwner)
        .set({ queuedAt: sql`now()` })
        .where(and(isNull(queuedAt), or(isNull(userId), unsaved(db))));
};

export type EraseCounts = {
    /** The conversations sent to the harness. */
    due: number;
    /** Those with an owner who has no save of them. An erasing run sends them
     *  once a later run finds them unsaved too. */
    unsaved: number;
    erased: number;
    absent: number;
    busy: number;
    failed: number;
};

/**
 * One run. With `apply` it updates the queue (updateQueue), then has the
 * harness erase every conversation without an owner that is not marked erased.
 * The mark goes on when the harness holds nothing under an id that had no owner
 * at an earlier run, so a turn on its way to the harness as the owner went is
 * caught. Without `apply` it writes nothing in either database, and counts the
 * unsaved conversations as due too. A batch that fails is sent again one
 * conversation at a time, so one the harness cannot erase holds up no other.
 */
export const eraseConversations = async (
    db: Db,
    erase: EraseInHarness,
    { apply, signal }: { apply: boolean; signal?: AbortSignal },
): Promise<{ counts: EraseCounts; failure: unknown }> => {
    const counts: EraseCounts = { due: 0, unsaved: 0, erased: 0, absent: 0, busy: 0, failed: 0 };
    let failure: unknown;

    const send = async (ids: string[]): Promise<void> => {
        let answer: Erased;

        try {
            answer = await erase(ids, !apply);
        } catch (error) {
            signal?.throwIfAborted();

            if (ids.length > 1) {
                for (const id of ids) {
                    await send([id]);
                }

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

    let after = '';

    for (;;) {
        const due = await db
            .select({ id: studioSessionOwner.agentSessionId })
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
            return { counts, failure };
        }

        after = last.id;
        counts.due += due.length;
        await send(due.map(({ id }) => id));
    }
};
