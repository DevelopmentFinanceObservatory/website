import { writeFile } from 'node:fs/promises';

import type { Pool } from 'pg';

import { userSubject } from '../src/lib/tokens/subject.ts';

/** Only the two ownership columns cross the boundary to the component mapper. */
export const exportComponentOwners = async (pool: Pool, path: string): Promise<void> => {
    const { rows } = await pool.query<{ share_id: string; user_id: string }>(
        'SELECT share_id, user_id FROM share_token ORDER BY share_id',
    );
    const owners = Object.fromEntries(
        rows.map(({ share_id, user_id }) => [share_id, userSubject(user_id)]),
    );

    await writeFile(path, JSON.stringify(owners) + '\n', { flag: 'wx', mode: 0o600 });
};
