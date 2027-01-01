import {
    AuthTypes,
    Connector,
    IpAddressTypes,
    type DriverOptions,
} from '@google-cloud/cloud-sql-connector';
import type { PoolConfig } from 'pg';

import { Pool } from './client.ts';

/**
 * As dfo-infra's Terraform sets them. Nothing reads the Job's WEBSITE_DB_HOST, since the connector
 * dials by `instanceConnectionName`.
 */
export interface MigratorEnv {
    databaseName: string;
    migratorDbUser: string;
    runtimeDbUser: string;
    instanceConnectionName: string;
}

export function requiredEnv(name: string): string {
    const value = process.env[name];

    if (!value) {
        throw new Error(`missing required environment variable ${name}`);
    }

    return value;
}

export function readMigratorEnv(): MigratorEnv {
    return {
        databaseName: requiredEnv('WEBSITE_DB_NAME'),
        migratorDbUser: requiredEnv('WEBSITE_MIGRATOR_DB_USER'),
        runtimeDbUser: requiredEnv('WEBSITE_RUNTIME_DB_USER'),
        instanceConnectionName: requiredEnv('WEBSITE_DB_INSTANCE_CONNECTION_NAME'),
    };
}

/**
 * `ipType: 'PSC'`, because the instance has no public IP. The caller must close the connector
 * together with the pool, since it runs a background refresh.
 */
export async function buildMigratorPool(
    env: MigratorEnv,
): Promise<{ pool: Pool; connector: Connector }> {
    const connector = new Connector();
    const clientOpts = await connector.getOptions({
        instanceConnectionName: env.instanceConnectionName,
        authType: AuthTypes.IAM,
        ipType: IpAddressTypes.PSC,
    });
    const pool = new Pool({
        ...clientOpts,
        user: env.migratorDbUser,
        database: env.databaseName,
        max: 1,
    });

    return { pool, connector };
}

export interface CloudSqlRuntimeConnection {
    kind: 'cloud-sql';
    instanceConnectionName: string;
    user: string;
    database: string;
}

export interface UrlRuntimeConnection {
    kind: 'url';
    connectionString: string;
}

export type RuntimeConnection = CloudSqlRuntimeConnection | UrlRuntimeConnection;

/** `NodeJS.ProcessEnv` without Next's required `NODE_ENV`, so a test can pass part of one. */
type EnvLike = Record<string, string | undefined>;

/** Must never throw: src/lib/db/index.ts calls it at import, also during `next build`. */
export function isCloudSqlConfigured(env: EnvLike = process.env): boolean {
    return !!env.WEBSITE_DB_INSTANCE_CONNECTION_NAME;
}

/** Throws when variables are missing, so call it at process start, never at import. */
export function resolveRuntimeConnection(env: EnvLike = process.env): RuntimeConnection {
    if (isCloudSqlConfigured(env)) {
        const missing = ['WEBSITE_DB_USER', 'WEBSITE_DB_NAME'].filter((name) => !env[name]);

        if (missing.length > 0) {
            throw new Error(
                `Cloud SQL runtime connection is missing required environment variable(s): ${missing.join(', ')}`,
            );
        }

        return {
            kind: 'cloud-sql',
            instanceConnectionName: env.WEBSITE_DB_INSTANCE_CONNECTION_NAME!,
            user: env.WEBSITE_DB_USER!,
            database: env.WEBSITE_DB_NAME!,
        };
    }

    if (env.DATABASE_URL) {
        return { kind: 'url', connectionString: env.DATABASE_URL };
    }

    throw new Error(
        'No runtime database configuration found: set WEBSITE_DB_INSTANCE_CONNECTION_NAME ' +
            '(with WEBSITE_DB_USER and WEBSITE_DB_NAME) for Cloud SQL, or DATABASE_URL for a local Postgres.',
    );
}

/** The caller must close the `Connector`. The server leaves it open until it exits. */
export async function connectCloudSqlRuntime(
    connection: CloudSqlRuntimeConnection,
): Promise<{ connector: Connector; stream: DriverOptions['stream'] }> {
    const connector = new Connector();
    const { stream } = await connector.getOptions({
        instanceConnectionName: connection.instanceConnectionName,
        authType: AuthTypes.IAM,
        ipType: IpAddressTypes.PSC,
    });

    return { connector, stream };
}

interface CloudSqlRuntimeGlobal {
    cloudSqlRuntimeStream?: DriverOptions['stream'];
}

const globalForCloudSqlRuntime = globalThis as unknown as CloudSqlRuntimeGlobal;

/** Pools read it at connect time, so src/lib/db/index.ts stays safe to import in `next build`. */
export function setCloudSqlRuntimeStream(stream: DriverOptions['stream']): void {
    globalForCloudSqlRuntime.cloudSqlRuntimeStream = stream;
}

/** Throws only when pg connects, so a misconfigured deploy still builds and starts. */
export function getCloudSqlRuntimeStream(): DriverOptions['stream'] {
    const stream = globalForCloudSqlRuntime.cloudSqlRuntimeStream;

    if (!stream) {
        throw new Error(
            "Cloud SQL stream factory is not set on globalThis -- instrumentation.ts's " +
                "register() or, in the export Job, db/export-events.ts's main() must set it " +
                'before the runtime pool connects.',
        );
    }

    return stream;
}

/**
 * Must never throw at import, since `next build` runs with no database environment, so a missing
 * stream or URL fails on the first connection instead.
 *
 * pg-pool emits `'error'` when an idle client fails, and an emitter with no listener throws, which
 * would crash the server. The dead client is already out of the pool by then, so the listener only
 * logs.
 */
export function buildRuntimePool(
    env: EnvLike = process.env,
    sizing: Pick<
        PoolConfig,
        'max' | 'connectionTimeoutMillis' | 'query_timeout' | 'statement_timeout'
    > = {},
): Pool {
    const pool = isCloudSqlConfigured(env)
        ? new Pool({
              stream: () => getCloudSqlRuntimeStream()(),
              user: env.WEBSITE_DB_USER,
              database: env.WEBSITE_DB_NAME,
              max: 5,
              idleTimeoutMillis: 30_000,
              ...sizing,
          })
        : new Pool({
              connectionString: env.DATABASE_URL,
              max: 5,
              idleTimeoutMillis: 30_000,
              ...sizing,
          });

    pool.on('error', (error) => {
        console.error('idle database client failed:', error);
    });

    return pool;
}

export function buildCounterPool(env: EnvLike = process.env): Pool {
    return buildRuntimePool(env, {
        max: 2,
        connectionTimeoutMillis: 2_000,
        query_timeout: 500,
        statement_timeout: 400,
    });
}

/** Apart from the counters' pool, so neither slows the other when its queries are slow. */
export function buildKeyPool(env: EnvLike = process.env): Pool {
    return buildRuntimePool(env, {
        max: 2,
        connectionTimeoutMillis: 1_000,
        query_timeout: 500,
        statement_timeout: 400,
    });
}

/** Apart from the main pool, so a slow Library lookup takes none of its connections. */
export function buildLibraryLookupPool(env: EnvLike = process.env): Pool {
    return buildRuntimePool(env, {
        max: 2,
        connectionTimeoutMillis: 1_000,
        query_timeout: 500,
        statement_timeout: 400,
    });
}
