import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { apisCall } from '../src/lib/apis/call.ts';
import { readShareRecord, SharesError, type SharesBackend } from '../src/lib/chat/apisShares.ts';
import { ComponentError, readComponent } from '../src/lib/components/client.ts';
import { COMPONENT_ID, componentPagesEnabled } from '../src/lib/components/paths.ts';
import { SHARE_CALL_DEADLINE_MS } from '../src/lib/share/readBudgets.ts';
import { shownDataCardIds } from '../src/lib/studio/slotCards.ts';
import { type LibraryCardCite, libraryArtifact } from './schema.ts';

/**
 * The card citation backfill (db/backfill-card-cites.ts): gives each stored
 * citation of a published Library artifact the id of the card it cites
 * (`LibraryCardCite.card`), so the embed text reads it by id
 * (`storedCreditsOf` in src/lib/share/storedCredits.ts). A row published
 * before citations named their cards holds them in the order of the data
 * cards its share's page shows (`shownDataCardIds`), so the backfill reads
 * the share from dfo-apis and names the citation at each place by the card
 * at that place.
 *
 * A withdrawn row is never read, since its citations are erased and a write
 * to it fires the erase trigger (migrations 0033 and 0035). A row is written
 * only when its share shows as many distinct data cards as it holds
 * citations, and only while its citations equal the ones read. The write sets
 * `card_cites` alone, so `updated_at`, the page's last text change, and
 * `revision` stay as they are.
 *
 * dfo-apis answers 404 `not_found` both for a share it does not hold and for
 * a path it has no route for, so a base URL that misses the Presentation API
 * would read every share as gone. The run therefore reads the Presentation
 * API's health route (`CONTROL_PATH`) first, and refuses to read any share
 * unless it answers 200 with `status` `ok`.
 */

/** The event name of each artifact's line. */
export const ARTIFACT_EVENT = 'library_card_cites_backfill';
/** The event name of the run's last line, its counts. */
export const SUMMARY_EVENT = 'library_card_cites_backfill_summary';
/** The event name of the one line of a run that the control refused. */
export const REFUSED_EVENT = 'library_card_cites_backfill_refused';

/** The Presentation API's health route, which answers 200 with `status`
 *  `ok` only where the base URL reaches the Presentation API. */
export const CONTROL_PATH = '/api/presentation/healthz';

// What the control read found wrong, or null when the base URL reaches the
// Presentation API.
const controlFailure = async (backend: SharesBackend): Promise<object | null> => {
    const headers = new Headers({ accept: 'application/json' });

    backend.nameCaller(headers);

    try {
        const v2 = componentPagesEnabled();
        const res = await apisCall(backend.fetch, `${backend.base}${v2 ? '/v2' : CONTROL_PATH}`, {
            headers,
            signal: AbortSignal.timeout(SHARE_CALL_DEADLINE_MS),
        });
        const body: unknown = await res.json().catch(() => null);
        const fields = (typeof body === 'object' && body !== null ? body : {}) as Record<
            string,
            unknown
        >;

        if (
            res.ok &&
            (v2
                ? typeof fields.stability === 'string' && Array.isArray(fields.formats)
                : fields.status === 'ok')
        ) {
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

/** A published artifact's citations as stored. */
export type CiteRow = {
    id: string;
    slug: string;
    shareId: string;
    cardCites: LibraryCardCite[];
};

/**
 * What the backfill did with one artifact. `written`: its citations name
 * their cards. `would_write`: a dry run that would write them. `keyed`:
 * every citation names its card already. `empty`: it holds no citation.
 * `mixed`: some citations name a card and some do not. `share_gone`:
 * dfo-apis answers `not_found` for its share's id. `unreadable`: its share or the cards
 * its page shows could not be read. `count_mismatch`: its share shows a
 * different number of data cards than it holds citations. `duplicate_ids`:
 * its share's page shows one card id more than once, so a place does not
 * name one card. `changed`: its citations changed, or it was withdrawn,
 * after they were read.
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

// Outcomes that leave a row's citations unnamed for a fault an operator can
// act on, which fail the run.
const FAULTS = new Set<CiteOutcome>(['unreadable', 'count_mismatch', 'duplicate_ids', 'changed']);

// Outcomes that leave a row's citations unnamed for good: its share is gone,
// or its citations were stored half named. Their lines warn, and the summary
// counts them apart from the faults.
const PERMANENT = new Set<CiteOutcome>(['mixed', 'share_gone']);

/** Every published artifact's citations, oldest first. */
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

/**
 * Names `row`'s citations by the cards they cite, in one statement that
 * applies only while the row is published and holds the citations read.
 * True when it wrote.
 */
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

// What `row` needs: nothing, a write of its citations named by the cards
// its share's page shows, or a skip for the reason it names.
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
            const unread = items.find((item) => typeof item === 'string');

            if (unread !== undefined) {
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
        // The control read showed the base URL reaches the Presentation API,
        // so its `not_found` here names a missing share. A 404 from a proxy
        // carries another code and is retried.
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

/**
 * Backfill `rows`, one at a time: each row's share read from `backend`, and
 * with `write`, its citations written (`writeCiteCards`). Logs one
 * `ARTIFACT_EVENT` line per row, named by its id and slug with its
 * `CiteOutcome`, then one `SUMMARY_EVENT` line counting the outcomes, the
 * faults (`unreadable`, `count_mismatch`, `duplicate_ids`, `changed`) and
 * the permanent states (`share_gone`, `mixed`). 0 when no row was left
 * unnamed for a fault, else 1. When the control read (`CONTROL_PATH`)
 * fails, it logs one `REFUSED_EVENT` line, reads no share, writes no row,
 * and returns 1.
 */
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
                message: `${REFUSED_EVENT}: ${backend.base}${CONTROL_PATH} did not answer as the Presentation API, so no share was read; check SEARCH_API_BASE`,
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
