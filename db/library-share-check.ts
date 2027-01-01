import { setTimeout as sleep } from 'node:timers/promises';
import { asc, isNull } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { apisFirstPartyFetch } from '../src/lib/apisAuth.ts';
import { asRecord } from '../src/lib/asRecord.ts';
import {
    bodyText,
    readShareRecord,
    readSlotFile,
    type ShareRecord,
    type SharesBackend,
} from '../src/lib/chat/apisShares.ts';
import { ComponentError, readComponent } from '../src/lib/components/client.ts';
import { COMPONENT_ID } from '../src/lib/components/paths.ts';
import { VERSION_WITHDRAWN } from '../src/lib/search/withdrawn.ts';
import {
    type FailedLoad,
    failedLoad,
    isReadFailure,
    readSlotTarget,
    slotTargetOf,
} from '../src/lib/share/cardLoad.ts';
import { type PageCard, shownPageCards } from '../src/lib/studio/slotCards.ts';
import { libraryArtifact } from './schema.ts';

/** Reads each published artifact's share as a reader's page does (docs/development.md). */

/** A log-based metric matches this name. */
export const FAILURE_EVENT = 'library_share_check_failed';
export const OK_EVENT = 'library_share_check_ok';
export const SUMMARY_EVENT = 'library_share_check_summary';

/**
 * `empty_slot`: the page draws a card from a slot that has none, or names no slot.
 * `undrawable`: a slot's card resolves nothing the page can draw.
 * `frame_unavailable`: dfo-apis cannot draw a slot's frame, or withdrew its data.
 * `no_rows`: a live slot answered 200 with no rows.
 * `refused`: any other refusal, another frame or card than the slot's record pins, another mode
 * than the artifact's, or an answer the check cannot read.
 * `transient`: a 5xx, a 429, a timeout, or an answer that never came or stopped early.
 */
export type FailureClass =
    | 'share_gone'
    | 'empty_slot'
    | 'undrawable'
    | 'frame_unavailable'
    | 'no_rows'
    | 'refused'
    | 'transient';

const CLASSES: readonly FailureClass[] = [
    'share_gone',
    'empty_slot',
    'undrawable',
    'frame_unavailable',
    'no_rows',
    'refused',
    'transient',
];

export type ReadKind = 'share' | 'card' | 'data';

export type Failure = {
    read: ReadKind;
    slot: number | null;
    widget: string | null;
    class: FailureClass;
    status: number | null;
    code: string;
    retryable: boolean;
};

export type LiveArtifact = { id: string; slug: string; shareId: string; mode: string };

/**
 * `cut`: the signal aborted before every read was answered. Cut-off reads are not in the failures.
 */
export type ArtifactCheck = {
    artifact: LiveArtifact;
    share: ShareRecord | null;
    failures: Failure[];
    cut: boolean;
};

type ReadAt = Pick<Failure, 'read' | 'slot' | 'widget'>;

const NO_ANSWER = new Set(['backend_unreachable', 'backend_timeout']);

// A refusal that leaves the page nothing to draw.
const DRAWS_NOTHING = new Set(['frame_unavailable', VERSION_WITHDRAWN]);

// Retryable: no answer, a 429, a refusal marked `retryable`, a card other than the one pinned, or a
// 5xx that is not dfo-apis' problem document, such as a gateway's.
const loadFailure = (load: FailedLoad, at: ReadAt): Failure => {
    const status = load.status ?? null;
    const noAnswer = status === null && NO_ANSWER.has(load.code);
    const retryable =
        noAnswer ||
        status === 429 ||
        (load.state === 'unavailable' && load.retryable === true) ||
        (status !== null && status >= 500 && load.code === 'backend_refused');
    const failure = (kind: FailureClass): Failure => ({
        ...at,
        class: kind,
        status,
        code: load.code,
        retryable,
    });

    if (noAnswer || (status !== null && (status >= 500 || status === 429))) {
        return failure('transient');
    }

    if (DRAWS_NOTHING.has(load.code)) {
        return failure('frame_unavailable');
    }

    if (status === 404 && at.read === 'share') {
        return failure('share_gone');
    }

    return failure('refused');
};

/** Anything other than a SharesError or BackendError is a fault of the check, and is thrown. */
const failureOf = (error: unknown, at: ReadAt): Failure => {
    if (!isReadFailure(error)) {
        throw error;
    }

    return loadFailure(failedLoad(error), at);
};

/** Null when the slot has rows. A snapshot may have none: it shows what it was published with. */
export const rowsFailure = (
    document: unknown,
    { slot, live }: { slot: number; live: boolean },
): Failure | null => {
    const rows = asRecord(document)?.['rows'];
    const at = { read: 'data' as const, slot, widget: null, status: 200, retryable: false };

    if (!Array.isArray(rows)) {
        return { ...at, class: 'refused', code: 'backend_invalid' };
    }

    return live && rows.length === 0 ? { ...at, class: 'no_rows', code: 'no_rows' } : null;
};

const parsed = (text: string): unknown => {
    try {
        return JSON.parse(text);
    } catch {
        return null;
    }
};

// A card the page draws passes, a note included. A snapshot slot with no frame then fails at its
// rows (`no_frame`), since a published card that shows a note in place of its data is a fault.
const readCard = async (
    backend: SharesBackend,
    share: ShareRecord,
    page: PageCard,
): Promise<Failure | null> => {
    const at: ReadAt = { read: 'card', slot: page.slot, widget: page.id };

    if (page.slot === null || page.ref === null) {
        return {
            ...at,
            class: 'empty_slot',
            status: null,
            code: page.slot === null ? 'no_slot' : 'slot_empty',
            retryable: false,
        };
    }

    const target = slotTargetOf(share, page.slot);

    if (!target) {
        return null;
    }

    const load = await readSlotTarget(backend, share.id, target, page.held);

    switch (load.state) {
        case 'drawn':
            return null;
        case 'absent':
            return load.widget
                ? null
                : {
                      ...at,
                      class: 'undrawable',
                      status: 200,
                      code: 'card_undrawable',
                      retryable: false,
                  };
        default:
            return loadFailure(load, at);
    }
};

const readRows = async (
    backend: SharesBackend,
    share: ShareRecord,
    slot: number,
): Promise<Failure | null> => {
    const at: ReadAt = { read: 'data', slot, widget: null };

    if (share.slots.find((entry) => entry.slot === slot)?.card?.frame == null) {
        return { ...at, class: 'refused', status: null, code: 'no_frame', retryable: false };
    }

    try {
        const res = await readSlotFile(backend, share.id, slot, {
            format: 'json',
            bundle: 'false',
        });

        return rowsFailure(parsed(await bodyText(res)), { slot, live: share.mode === 'live' });
    } catch (error) {
        return failureOf(error, at);
    }
};

const pageReads = (cards: PageCard[]): ReadAt[] => {
    const slots = new Set(
        cards.flatMap((page) => (page.ref && page.slot !== null ? [page.slot] : [])),
    );

    return [
        ...cards.map((page): ReadAt => ({ read: 'card', slot: page.slot, widget: page.id })),
        ...[...slots].map((slot): ReadAt => ({ read: 'data', slot, widget: null })),
    ];
};

const runRead = (
    backend: SharesBackend,
    share: ShareRecord,
    cards: PageCard[],
    at: ReadAt,
): Promise<Failure | null> => {
    if (at.read === 'data' && at.slot !== null) {
        return readRows(backend, share, at.slot);
    }

    const page = cards.find((card) => card.id === at.widget);

    return page ? readCard(backend, share, page) : Promise.resolve(null);
};

const cutOff = (backend: SharesBackend, failure: Failure): boolean =>
    backend.signal?.aborted === true && failure.status === null && failure.retryable;

// Makes no read, and fetches no token, after the backend's signal aborts.
const runReads = async (
    backend: SharesBackend,
    share: ShareRecord,
    cards: PageCard[],
    reads: ReadAt[],
): Promise<{ failures: Failure[]; cut: boolean; done: number }> => {
    const failures: Failure[] = [];

    for (const [done, at] of reads.entries()) {
        if (backend.signal?.aborted) {
            return { failures, cut: true, done };
        }

        const failure = await runRead(backend, share, cards, at);

        if (failure && cutOff(backend, failure)) {
            return { failures, cut: true, done };
        }

        if (failure) {
            failures.push(failure);
        }
    }

    return { failures, cut: false, done: reads.length };
};

const checkComponentPage = async (
    backend: SharesBackend,
    artifact: LiveArtifact,
): Promise<ArtifactCheck> => {
    const failures: Failure[] = [];
    const at = { read: 'share' as const, slot: null, widget: null };

    try {
        const found = await readComponent(backend, artifact.shareId, { expand: true });

        if (!found?.component.published || found.component.kind !== 'page') {
            failures.push(loadFailure({ state: 'refused', status: 404, code: 'not_found' }, at));
        } else {
            const { items, live, problems } = found.component;

            // An empty page reads false whatever its mode.
            if (live !== (artifact.mode === 'live') && items.length > 0) {
                failures.push(
                    loadFailure({ state: 'refused', status: 200, code: 'mode_mismatch' }, at),
                );
            }

            for (const [index, item] of items.entries()) {
                const slot = index + 1;
                const read = {
                    read: 'card' as const,
                    slot,
                    widget: null,
                    status: 200,
                    retryable: false,
                };

                if (typeof item === 'string') {
                    const { code, retryable } = problems[index] ?? {
                        code: 'backend_invalid',
                        retryable: false,
                    };

                    failures.push({
                        ...read,
                        class: retryable ? 'transient' : 'empty_slot',
                        code,
                        retryable,
                    });
                } else if (item.kind !== 'note' && item.kind !== 'source') {
                    const rows = rowsFailure({ rows: item.rows }, { slot, live: true });

                    if (rows) failures.push(rows);
                }
            }

            if (items.length === 0) {
                failures.push({
                    ...at,
                    class: 'empty_slot',
                    status: 200,
                    code: 'empty_page',
                    retryable: false,
                });
            }
        }
    } catch (error) {
        if (!(error instanceof ComponentError)) throw error;

        if (backend.signal?.aborted) return { artifact, share: null, failures, cut: true };

        failures.push(
            loadFailure(
                {
                    state: 'unavailable',
                    code: error.code,
                    status: error.status,
                    retryable:
                        error.status === undefined || error.status >= 500 || error.status === 429,
                },
                at,
            ),
        );
    }

    return { artifact, share: null, failures, cut: false };
};

/**
 * Given `previous`, only its retryable reads are made again. An unreadable share or payload ends
 * this artifact's check alone.
 */
export const checkArtifact = async (
    backend: SharesBackend,
    artifact: LiveArtifact,
    previous?: ArtifactCheck,
): Promise<ArtifactCheck> => {
    if (COMPONENT_ID.test(artifact.shareId)) {
        return checkComponentPage(backend, artifact);
    }

    if (previous?.share) {
        const { share } = previous;
        const again = previous.failures.filter((failure) => failure.retryable);
        const kept = previous.failures.filter((failure) => !failure.retryable);
        const read = await runReads(backend, share, shownPageCards(share), again);

        // A read whose second attempt was cut off keeps its first.
        return {
            artifact,
            share,
            failures: [...kept, ...read.failures, ...again.slice(read.done)],
            cut: read.cut,
        };
    }

    let share: ShareRecord;

    try {
        share = await readShareRecord(backend, artifact.shareId);
    } catch (error) {
        const failure = failureOf(error, { read: 'share', slot: null, widget: null });

        return cutOff(backend, failure)
            ? { artifact, share: null, failures: previous?.failures ?? [], cut: true }
            : { artifact, share: null, failures: [failure], cut: false };
    }

    // A switch made directly through dfo-apis can leave the share's mode apart from the artifact's.
    const modeFailures: Failure[] =
        share.mode === artifact.mode
            ? []
            : [
                  {
                      read: 'share',
                      slot: null,
                      widget: null,
                      class: 'refused',
                      status: 200,
                      code: 'mode_mismatch',
                      retryable: false,
                  },
              ];
    let cards: PageCard[];

    try {
        cards = shownPageCards(share);
    } catch {
        return {
            artifact,
            share,
            failures: [
                ...modeFailures,
                {
                    read: 'share',
                    slot: null,
                    widget: null,
                    class: 'refused',
                    status: 200,
                    code: 'payload_invalid',
                    retryable: false,
                },
            ],
            cut: false,
        };
    }

    const { failures, cut } = await runReads(backend, share, cards, pageReads(cards));

    return { artifact, share, failures: [...modeFailures, ...failures], cut };
};

export const readLiveArtifacts = (db: Pick<NodePgDatabase, 'select'>): Promise<LiveArtifact[]> =>
    db
        .select({
            id: libraryArtifact.id,
            slug: libraryArtifact.slug,
            shareId: libraryArtifact.shareId,
            mode: libraryArtifact.mode,
        })
        .from(libraryArtifact)
        .where(isNull(libraryArtifact.withdrawnAt))
        .orderBy(asc(libraryArtifact.publishedAt), asc(libraryArtifact.id));

// Each artifact makes its reads in turn, so at most this many reads are in flight.
const CONCURRENCY = 4;

/** Three minutes under the Job's 3600 s task timeout, so the report is out before the kill. */
export const RUN_DEADLINE_MS = 57 * 60_000;

export const RETRY_DELAY_MS = 30_000;

const NULL_BODY = new Set([101, 103, 204, 205, 304]);

export const meteredBackend = (
    backend: SharesBackend,
): { backend: SharesBackend; stats: { requests: number; bytes: number } } => {
    const stats = { requests: 0, bytes: 0 };
    const metered =
        (fetchImpl: typeof fetch): typeof fetch =>
        async (input, init) => {
            stats.requests += 1;

            // eslint-disable-next-line dfo/apis-call -- a fetch of its own, which its readers call through apisCall
            const res = await fetchImpl(input, init);

            if (!res.body || NULL_BODY.has(res.status)) {
                return res;
            }

            const counted = res.body.pipeThrough(
                new TransformStream<Uint8Array, Uint8Array>({
                    transform(chunk, controller) {
                        stats.bytes += chunk.byteLength;
                        controller.enqueue(chunk);
                    },
                }),
            );

            return new Response(counted, {
                status: res.status,
                statusText: res.statusText,
                headers: res.headers,
            });
        };

    return {
        backend: {
            ...backend,
            fetch: metered(backend.fetch),
            firstPartyFetch: metered(backend.firstPartyFetch ?? apisFirstPartyFetch),
        },
        stats,
    };
};

// Starts none once `stop` aborts, and resolves with the items it did not start.
const eachOf = async <T>(
    items: T[],
    work: (item: T) => Promise<void>,
    stop: AbortSignal,
): Promise<T[]> => {
    let next = 0;
    const worker = async () => {
        while (next < items.length && !stop.aborted) {
            await work(items[next++]);
        }
    };

    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, worker));

    return items.slice(next);
};

const hasRetryable = ({ failures }: ArtifactCheck): boolean =>
    failures.some((failure) => failure.retryable);

/**
 * Each retryable read is made again once, after `retryDelayMs`. The lines leave out the share id.
 * An artifact not concluded by `deadline` is `unfinished`. Returns 0 when every artifact reads,
 * else 1.
 */
export const checkLibraryShares = async ({
    artifacts,
    backend,
    log,
    deadline = AbortSignal.timeout(RUN_DEADLINE_MS),
    retryDelayMs = RETRY_DELAY_MS,
    wait = (ms, signal) => sleep(ms, undefined, { signal }).catch(() => {}),
    now = Date.now,
}: {
    artifacts: LiveArtifact[];
    backend: SharesBackend;
    log: (line: string) => void;
    deadline?: AbortSignal;
    retryDelayMs?: number;
    wait?: (ms: number, signal: AbortSignal) => Promise<unknown>;
    now?: () => number;
}): Promise<0 | 1> => {
    const started = now();
    const metered = meteredBackend(backend);
    const reads: SharesBackend = { ...metered.backend, signal: deadline };
    const byClass = Object.fromEntries(
        [...CLASSES, 'unfinished' as const].map((kind) => [kind, 0]),
    ) as Record<FailureClass | 'unfinished', number>;
    let failed = 0;
    let unfinished = 0;
    const named = (artifact: LiveArtifact) => ({ artifact: artifact.id, slug: artifact.slug });
    const logFailures = (artifact: LiveArtifact, failures: Failure[]) => {
        for (const { class: kind, ...failure } of failures) {
            byClass[kind] += 1;
            log(
                JSON.stringify({
                    severity: 'ERROR',
                    event: FAILURE_EVENT,
                    message: `${FAILURE_EVENT}: ${artifact.slug} ${kind}`,
                    ...named(artifact),
                    result: 'failed',
                    class: kind,
                    ...failure,
                }),
            );
        }
    };
    const finish = ({ artifact, failures }: ArtifactCheck) => {
        if (failures.length === 0) {
            log(
                JSON.stringify({
                    severity: 'INFO',
                    event: OK_EVENT,
                    message: `${OK_EVENT}: ${artifact.slug}`,
                    ...named(artifact),
                    result: 'ok',
                }),
            );

            return;
        }

        failed += 1;
        logFailures(artifact, failures);
    };
    const leave = ({ artifact, failures }: Pick<ArtifactCheck, 'artifact' | 'failures'>) => {
        failed += 1;
        unfinished += 1;
        logFailures(artifact, failures);
        byClass.unfinished += 1;
        log(
            JSON.stringify({
                severity: 'ERROR',
                event: FAILURE_EVENT,
                message: `${FAILURE_EVENT}: ${artifact.slug} unfinished`,
                ...named(artifact),
                result: 'unfinished',
                read: null,
                slot: null,
                widget: null,
                class: 'unfinished',
                status: null,
                code: 'run_deadline',
                retryable: false,
            }),
        );
    };
    const again: ArtifactCheck[] = [];

    const unstarted = await eachOf(
        artifacts,
        async (artifact) => {
            const result = await checkArtifact(reads, artifact);

            if (result.cut) {
                leave(result);
            } else if (!hasRetryable(result)) {
                finish(result);
            } else {
                again.push(result);
            }
        },
        deadline,
    );

    let retried = 0;

    if (again.length > 0 && !deadline.aborted) {
        await wait(retryDelayMs, deadline);
    }

    const notRetried = await eachOf(
        again,
        async (previous) => {
            retried += previous.failures.filter((failure) => failure.retryable).length;

            const result = await checkArtifact(reads, previous.artifact, previous);

            if (result.cut) {
                leave(result);
            } else {
                finish(result);
            }
        },
        deadline,
    );

    for (const previous of notRetried) {
        leave(previous);
    }

    for (const artifact of unstarted) {
        leave({ artifact, failures: [] });
    }

    log(
        JSON.stringify({
            severity: failed > 0 ? 'ERROR' : 'INFO',
            event: SUMMARY_EVENT,
            message: `${SUMMARY_EVENT}: ${artifacts.length - failed} of ${artifacts.length} artifacts read`,
            artifacts: artifacts.length,
            ok: artifacts.length - failed,
            failed,
            unfinished,
            retried,
            failures: byClass,
            requests: metered.stats.requests,
            bytes: metered.stats.bytes,
            durationMs: now() - started,
        }),
    );

    return failed === 0 ? 0 : 1;
};

/** For a step that takes no signal. Rejects with code `run_deadline`. */
export const beforeDeadline = <T>(work: Promise<T>, deadline: AbortSignal): Promise<T> =>
    new Promise<T>((resolve, reject) => {
        const stop = () =>
            reject(
                Object.assign(new Error('the run reached its deadline before its reads began'), {
                    code: 'run_deadline',
                }),
            );

        if (deadline.aborted) {
            stop();
        }

        deadline.addEventListener('abort', stop, { once: true });
        void work.then(resolve, reject).finally(() => deadline.removeEventListener('abort', stop));
    });

/** Logs a run that cannot start as class `check_failed`, so the same alert fires. */
export const guardCheck = async (
    check: () => Promise<0 | 1>,
    log: (line: string) => void,
): Promise<0 | 1> => {
    try {
        return await check();
    } catch (error) {
        const code = asRecord(error)?.['code'];

        log(
            JSON.stringify({
                severity: 'ERROR',
                event: FAILURE_EVENT,
                message: `${FAILURE_EVENT}: the check could not run`,
                class: 'check_failed',
                code:
                    typeof code === 'string'
                        ? code
                        : error instanceof Error
                          ? error.name
                          : 'unknown',
                detail: error instanceof Error ? error.message : String(error),
            }),
        );

        return 1;
    }
};
