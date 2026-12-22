/**
 * Fails one query on the database at argv[2] whose params and refused cast
 * hold argv[3], reports it to Sentry under the site's options and a fake
 * transport, logs it, and leaves a second one unhandled. Prints the envelopes
 * Sentry would have sent. Run by error-values.test.ts.
 */
import { createRequire } from 'node:module';

import type * as SentryModule from '@sentry/nextjs';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';

import { sentryOptions } from '../../src/lib/sentryOptions.ts';
import { Pool } from '../client.ts';

const Sentry = createRequire(import.meta.url)('@sentry/nextjs') as typeof SentryModule;
const [, , connectionString, value] = process.argv;

Sentry.init({
    ...sentryOptions(Sentry, {
        SENTRY_DSN: 'https://public@o0.ingest.sentry.io/0',
        NODE_ENV: 'test',
    }),
    transport: () => ({
        send: async (envelope: unknown) => {
            console.log(JSON.stringify(envelope));

            return { statusCode: 200 };
        },
        flush: async () => true,
    }),
});

const pool = new Pool({ connectionString });
const refused = () => drizzle(pool).execute(sql`select ${value}::int`);

await refused().catch((error: unknown) => {
    console.error(error);
    Sentry.captureException(error);
});

// A drizzle query runs once something waits on it.
void refused().then(() => {});
await new Promise((resolve) => process.once('unhandledRejection', resolve));
await pool.end();
await Sentry.flush(2000);
