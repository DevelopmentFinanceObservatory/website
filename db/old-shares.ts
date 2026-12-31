import { createHash } from 'node:crypto';
import type { Pool } from 'pg';

import { CollectionRefused, place, type Fetch, type Target } from './identity-references.ts';

// The old `share` table, whose rows dfo-apis holds a copy of
// (docs/share-export.md, "Erase the old table").

const COLUMNS = `id, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at`;

type OldShare = { id: string; created_at: string };

// One text for one set of rows, whatever order the database gives them in.
const listingOf = (rows: OldShare[]): string =>
    JSON.stringify(
        Object.fromEntries(
            rows.toSorted((a, b) => (a.id < b.id ? -1 : 1)).map((row) => [row.id, row.created_at]),
        ),
    );

/** Writes each old share's id and creation date, which dfo-apis' `admin
 *  check-old-shares` reads, and returns how many there are. */
export const writeOldShares = (
    pool: Pool,
    { target, fetchImpl = fetch }: { target: Target; fetchImpl?: Fetch },
): Promise<number> =>
    place(target, fetchImpl, async (append) => {
        const { rows } = await pool.query<OldShare>(`SELECT ${COLUMNS} FROM share`);

        await append(listingOf(rows));

        return rows.length;
    });

/**
 * Erases every old share for good, `share_ref` rows included, and returns how
 * many there were. `checked` is the digest of the listing that passed dfo-apis'
 * check. Rows that make any other listing are all kept.
 */
export const eraseOldShares = async (pool: Pool, checked: string): Promise<number> => {
    const client = await pool.connect();

    try {
        await client.query('BEGIN');

        const { rows } = await client.query<OldShare>(`DELETE FROM share RETURNING ${COLUMNS}`);

        if (createHash('sha256').update(listingOf(rows)).digest('hex') !== checked) {
            throw new CollectionRefused(
                'the old shares are not the ones checked; list and check them again',
            );
        }

        await client.query('COMMIT');

        return rows.length;
    } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
    } finally {
        client.release();
    }
};
