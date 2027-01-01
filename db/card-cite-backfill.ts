import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { apisCall } from '../src/lib/apis/call.ts';
import { readShareRecord, SharesError, type SharesBackend } from '../src/lib/chat/apisShares.ts';
import { ComponentError, readComponent } from '../src/lib/components/client.ts';
import { COMPONENT_ID } from '../src/lib/components/paths.ts';
import { SHARE_CALL_DEADLINE_MS } from '../src/lib/share/readBudgets.ts';
import { shownDataCardIds } from '../src/lib/studio/slotCards.ts';
import { type LibraryCardCite, libraryArtifact } from './schema.ts';

/**
 * Gives each stored citation of a published Library artifact the id of the card it cites. Older
 * rows have them in the order of the data cards their share's page shows (`shownDataCardIds`), so
 * they are matched by place.
 *
 * A withdrawn row is never read, since a write to it fires the erase trigger (migrations 0033 and
 * 0035). dfo-apis answers 404 `not_found` both for a missing share and for an unknown path, so a
 * wrong base URL would make every share read as gone. The run therefore reads the root of `/v2`
 * first, and stops unless it answers as dfo-apis does.
 */

export const ARTIFACT_EVENT = 'library_card_cites_backfill';
export const SUMMARY_EVENT = 'library_card_cites_backfill_summary';
export const REFUSED_EVENT = 'library_card_cites_backfill_refused';

export const CONTROL_PATH = '/v2';

const controlFailure = async (backend: SharesBackend): Promise<object | null> => {
    const headers = new Headers({ accept: 'application/json' });

    backend.nameCaller(headers);

    try {
        const res = await apisCall(backend.fetch, `${backend.base}${CONTROL_PATH}`, {
            headers,
            signal: AbortSignal.timeout(SHARE_CALL_DEADLINE_MS),
        });
        const body: unknown = await res.json().catch(() => null);
        const fields = (typeof body === 'object' && body !== null ? body : {}) as Record<
            string,
            unknown
        >;

        if (res.ok && typeof fields.stability === 'string' && Array.isArray(fields.formats)) {
            return null;
        }

        return {
            status: res.status,
            code: typeof fields['code'] === 'string' ? fields['code'] : null,
        };
    } catch (error) {
        return { error: error instanceof Error ? error.name : 'unknown' };
    }
};

export type CiteRow = {
    id: string;
    slug: string;
    shareId: string;
    cardCites: LibraryCardCite[];
};

/**
 * `keyed`: every citation names its card already.
 * `mixed`: some citations name a card and some do not.
 * `share_gone`: dfo-apis answers `not_found` for the share's id.
 * `duplicate_ids`: the share's page shows one card id more than once, so a place does not name one
 * card.
 * `changed`: the citations changed, or the artifact was withdrawn, after they were read.
 */
export type CiteOutcome =
    | 'written'
    | 'would_write'
    | 'keyed'
    | 'empty'
    | 'mixed'
    | 'share_gone'
    | 'unreadable'
    | 'count_mismatch'
    | 'duplicate_ids'
    | 'changed';

const OUTCOMES: readonly CiteOutcome[] = [
    'written',
    'would_write',
    'keyed',
    'empty',
    'mixed',
    'share_gone',
    'unreadable',
    'count_mismatch',
    'duplicate_ids',
    'changed',
];

// Outcomes an operator can act on, which fail the run.
const FAULTS = new Set<CiteOutcome>(['unreadable', 'count_mismatch', 'duplicate_ids', 'changed']);

// Outcomes that leave a row's citations unnamed for good, which only warn.
const PERMANENT = new Set<CiteOutcome>(['mixed', 'share_gone']);

export const readCiteRows = (db: Pick<NodePgDatabase, 'select'>): Promise<CiteRow[]> =>
    db
        .select({
            id: libraryArtifact.id,
            slug: libraryArtifact.slug,
            shareId: libraryArtifact.shareId,
            cardCites: libraryArtifact.cardCites,
        })
        .from(libraryArtifact)
        .where(isNull(libraryArtifact.withdrawnAt))
        .orderBy(asc(libraryArtifact.publishedAt), asc(libraryArtifact.id));

/** Applies only while the row is published and has the citations read. True when it wrote. */
export const writeCiteCards = async (
    db: Pick<NodePgDatabase, 'update'>,
    row: CiteRow,
    cardCites: LibraryCardCite[],
): Promise<boolean> => {
    const written = await db
        .update(libraryArtifact)
        .set({ cardCites })
        .where(
            and(
                eq(libraryArtifact.id, row.id),
                isNull(libraryArtifact.withdrawnAt),
                sql`${libraryArtifact.cardCites} = ${JSON.stringify(row.cardCites)}::jsonb`,
            ),
        )
        .returning({ id: libraryArtifact.id });

    return written.length === 1;
};

type Planned =
    | { outcome: Exclude<CiteOutcome, 'written' | 'would_write' | 'changed'>; detail?: object }
    | { outcome: 'ready'; cardCites: LibraryCardCite[] };

const plan = async (backend: SharesBackend, row: CiteRow): Promise<Planned> => {
    const named = row.cardCites.filter(({ card }) => card !== undefined).length;

    if (row.cardCites.length === 0) {
        return { outcome: 'empty' };
    }

    if (named === row.cardCites.length) {
        return { outcome: 'keyed' };
    }

    if (named > 0) {
        return { outcome: 'mixed', detail: { cites: row.cardCites.length, named } };
    }

    let ids: string[];

    try {
        if (COMPONENT_ID.test(row.shareId)) {
            const found = await readComponent(backend, row.shareId, { expand: true });

            if (!found?.component.published || found.component.kind !== 'page') {
                return { outcome: 'share_gone' };
            }

            const { items, problems } = found.component;
            const unread = items.findIndex((item) => typeof item === 'string');

            if (unread !== -1) {
                return {
                    outcome: 'unreadable',
                    detail: { code: problems[unread]?.code ?? 'backend_invalid' },
                };
            }

            ids = items.flatMap((item) =>
                typeof item === 'string' || item.kind === 'note' ? [] : [item.id],
            );
        } else {
            ids = shownDataCardIds(await readShareRecord(backend, row.shareId));
        }
    } catch (error) {
        // The control read passed, so dfo-apis' `not_found` names a missing share. A proxy's 404
        // has another code and is retried.
        if (error instanceof SharesError && error.status === 404 && error.code === 'not_found') {
            return { outcome: 'share_gone' };
        }

        return {
            outcome: 'unreadable',
            detail: {
                code:
                    error instanceof SharesError || error instanceof ComponentError
                        ? error.code
                        : error instanceof Error
                          ? error.name
                          : 'unknown',
            },
        };
    }

    if (ids.length !== row.cardCites.length) {
        return {
            outcome: 'count_mismatch',
            detail: { cites: row.cardCites.length, cards: ids.length },
        };
    }

    if (new Set(ids).size !== ids.length) {
        return { outcome: 'duplicate_ids', detail: { cards: ids.length } };
    }

    return {
        outcome: 'ready',
        cardCites: row.cardCites.map((cite, place) => ({ ...cite, card: ids[place] })),
    };
};

/** 1 when a fault left a row unnamed or the control read failed, else 0. */
export const backfillCardCites = async ({
    db,
    rows,
    backend,
    write,
    log,
}: {
    db: Pick<NodePgDatabase, 'update'>;
    rows: CiteRow[];
    backend: SharesBackend;
    write: boolean;
    log: (line: string) => void;
}): Promise<0 | 1> => {
    const refused = await controlFailure(backend);

    if (refused) {
        log(
            JSON.stringify({
                severity: 'ERROR',
                event: REFUSED_EVENT,
                message: `${REFUSED_EVENT}: ${backend.base}${CONTROL_PATH} did not answer as dfo-apis, so no share was read; check SEARCH_API_BASE`,
                artifacts: rows.length,
                ...refused,
            }),
        );

        return 1;
    }

    const counts = Object.fromEntries(OUTCOMES.map((outcome) => [outcome, 0])) as Record<
        CiteOutcome,
        number
    >;

    for (const row of rows) {
        const planned = await plan(backend, row);
        let outcome: CiteOutcome;
        let detail: object = {};

        if (planned.outcome !== 'ready') {
            outcome = planned.outcome;
            detail = planned.detail ?? {};
        } else if (!write) {
            outcome = 'would_write';
        } else {
            outcome = (await writeCiteCards(db, row, planned.cardCites)) ? 'written' : 'changed';
        }

        counts[outcome] += 1;
        log(
            JSON.stringify({
                severity: FAULTS.has(outcome) || PERMANENT.has(outcome) ? 'WARNING' : 'INFO',
                event: ARTIFACT_EVENT,
                message: `${ARTIFACT_EVENT}: ${row.slug} ${outcome}`,
                artifact: row.id,
                slug: row.slug,
                outcome,
                ...detail,
            }),
        );
    }

    const total = (kinds: ReadonlySet<CiteOutcome>) =>
        OUTCOMES.filter((outcome) => kinds.has(outcome)).reduce(
            (sum, outcome) => sum + counts[outcome],
            0,
        );
    const faults = total(FAULTS);

    log(
        JSON.stringify({
            severity: faults > 0 ? 'WARNING' : 'INFO',
            event: SUMMARY_EVENT,
            message: `${SUMMARY_EVENT}: ${rows.length} artifacts, ${write ? 'written' : 'dry run'}`,
            artifacts: rows.length,
            write,
            outcomes: counts,
            faults,
            permanent: total(PERMANENT),
        }),
    );

    return faults > 0 ? 1 : 0;
};
