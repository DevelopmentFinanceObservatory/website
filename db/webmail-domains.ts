import freeEmailDomains from 'free-email-domains';
import type { Pool } from 'pg';

/**
 * pnpm skips the package's postinstall script, which would refetch the list, so the list is the one
 * the locked version ships. One statement, so a reader sees the old list or the new one.
 */
export async function syncWebmailDomains(pool: Pool): Promise<void> {
    await pool.query(
        `WITH listed AS (SELECT DISTINCT lower(unnest($1::text[])) AS domain),
         removed AS (
             DELETE FROM webmail_domain WHERE domain NOT IN (SELECT domain FROM listed)
         )
         INSERT INTO webmail_domain (domain) SELECT domain FROM listed
         ON CONFLICT DO NOTHING`,
        [freeEmailDomains],
    );
}
