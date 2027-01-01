import { createHash } from 'node:crypto';
import type { Pool } from 'pg';

import { CollectionRefused, place, type Fetch, type Target } from './identity-references.ts';

// dfo-apis has a copy of these rows (docs/share-export.md, "Erase the old table").

const COLUMNS = `id, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at`;

type OldShare = { id: string; created_at: string };

const listingOf = (rows: OldShare[]): string =>
    JSON.stringify(
        Object.fromEntries(
            rows.toSorted((a, b) => (a.id < b.id ? -1 : 1)).map((row) => [row.id, row.created_at]),
        ),
    );

/** Writes the listing that dfo-apis' `admin check-old-shares` reads. */
export const writeOldShares = (
    pool: Pool,
    { target, fetchImpl = fetch }: { target: Target; fetchImpl?: Fetch },
): Promise<number> =>
    place(target, fetchImpl, async (append) => {
        const { rows } = await pool.query<OldShare>(`SELECT ${COLUMNS} FROM share`);

        await append(listingOf(rows));

        return rows.length;
    });

/** Erases nothing unless the rows make the listing that passed dfo-apis' check (`checked`). */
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
