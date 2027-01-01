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
 * Each pool is cached on globalThis, so that Next dev's hot reloads do not leak connections.
 * Nothing here throws at import time without database settings, which is how `next build` runs.
 */
const globalForDb = globalThis as unknown as {
    pool?: Pool;
    counterPool?: Pool;
    keyPool?: Pool;
    libraryLookupPool?: Pool;
};

const pool = globalForDb.pool ?? buildRuntimePool();

// Separate, so sessions and history do not queue behind counters. The connect bound is looser
// because a quiet instance opens a connection through the Cloud SQL connector again after 30 s
// idle.
const counterPool = globalForDb.counterPool ?? buildCounterPool();

// Separate for the same reason.
const keyPool = globalForDb.keyPool ?? buildKeyPool();

// A stalled Library lookup of a public share page must not hold a main pool connection.
const libraryLookupPool = globalForDb.libraryLookupPool ?? buildLibraryLookupPool();

globalForDb.pool = pool;
globalForDb.counterPool = counterPool;
globalForDb.keyPool = keyPool;
globalForDb.libraryLookupPool = libraryLookupPool;

export const db = drizzle(pool, { schema });

export const counterDb = drizzle(counterPool, { schema });

export const keyDb = drizzle(keyPool, { schema });

export const libraryLookupDb = drizzle(libraryLookupPool, { schema });

export const closePools = async (): Promise<void> => {
    await Promise.all([pool.end(), counterPool.end(), keyPool.end(), libraryLookupPool.end()]);
};

export type Db = typeof db;
