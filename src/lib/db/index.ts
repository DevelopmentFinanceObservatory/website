import { drizzle } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';

import {
    buildCounterPool,
    buildKeyPool,
    buildLibraryLookupPool,
    buildRuntimePool,
} from '../../../db/connection';
import * as schema from '../../../db/schema';

/**
 * The server's Postgres pools. Next dev hot-reloads modules, so each
 * pool is cached on globalThis to avoid leaking connections on every edit.
 * It is cached in production too, so a second import of this module (there
 * should only ever be one) reuses the same pools. `buildRuntimePool`
 * (db/connection.ts) does the actual construction. It is shared with
 * db/test/runtime-pool.test.ts so both exercise the same code path, and it
 * is safe to call at import time: nothing in it throws with no DB env at
 * all, which is how `next build` runs.
 */
const globalForDb = globalThis as unknown as {
    pool?: Pool;
    counterPool?: Pool;
    keyPool?: Pool;
    libraryLookupPool?: Pool;
};

const pool = globalForDb.pool ?? buildRuntimePool();

// Rate limits, Studio prompt allowances and sign-in code caps get two
// connections of their own through buildCounterPool. They give up in 400 ms
// in Postgres, 500 ms in the client, or 2 s while waiting for a connection.
// The main pool's sessions and history do not queue behind counters. The connect bound is looser because it
// also covers opening a connection through the Cloud SQL connector, which a
// quiet instance does again after 30 s idle.
const counterPool = globalForDb.counterPool ?? buildCounterPool();

// The proxy's API key lookups get a pool of their own for the same reason,
// with a tighter connect bound (buildKeyPool).
const keyPool = globalForDb.keyPool ?? buildKeyPool();

// The Library slug lookup of public share pages, embeds and share CSVs gets
// one too, so a stalled lookup holds no main pool connection
// (buildLibraryLookupPool).
const libraryLookupPool = globalForDb.libraryLookupPool ?? buildLibraryLookupPool();

globalForDb.pool = pool;
globalForDb.counterPool = counterPool;
globalForDb.keyPool = keyPool;
globalForDb.libraryLookupPool = libraryLookupPool;

/** Accounts, conversation history, and shares. */
export const db = drizzle(pool, { schema });

/** Per-address rate limits, Studio prompt allowances and sign-in code caps. */
export const counterDb = drizzle(counterPool, { schema });

/** The proxy's API key lookups (src/lib/proxy/keyVerifier). */
export const keyDb = drizzle(keyPool, { schema });

/** The Library lookups of a share (src/lib/library/store's
 *  `publishedSlugOfShare` and `publishedArtifactOfShare`). */
export const libraryLookupDb = drizzle(libraryLookupPool, { schema });

/** Ends every pool this module caches. For a test's teardown. */
export const closePools = async (): Promise<void> => {
    await Promise.all([pool.end(), counterPool.end(), keyPool.end(), libraryLookupPool.end()]);
};

export type Db = typeof db;
