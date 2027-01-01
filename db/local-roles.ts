import { Client } from './client.ts';

// No identifier here is user input. This guards against a typo breaking out of the quotes.
const VALID_IDENTIFIER = /^[A-Za-z0-9_]+$/;

function quoteIdentifier(name: string): string {
    if (!VALID_IDENTIFIER.test(name)) {
        throw new Error(`invalid identifier: ${JSON.stringify(name)}`);
    }

    return `"${name}"`;
}

// Postgres's role DDL takes no query parameters, so the password is escaped as a literal.
function quoteLiteral(value: string): string {
    return `'${value.replace(/'/g, "''")}'`;
}

export interface AdminConnection {
    host: string;
    port: number;
    user: string;
    password: string;
}

export interface DatabaseRolesOptions {
    databaseName: string;
    migratorUser: string;
    migratorPassword: string;
    runtimeUser: string;
    runtimePassword: string;
}

/** Resets the password of an existing role, so a re-run converges on the requested state. */
async function ensureRole(client: Client, roleName: string, password: string): Promise<void> {
    const quotedRole = quoteIdentifier(roleName);
    const { rows } = await client.query('select 1 from pg_roles where rolname = $1', [roleName]);

    const quotedPassword = quoteLiteral(password);

    if (rows.length === 0) {
        await client.query(`create role ${quotedRole} login password ${quotedPassword}`);
    } else {
        await client.query(`alter role ${quotedRole} with login password ${quotedPassword}`);
    }
}

/** Cluster-wide (migration 0019), so parallel tests share it and may create it at once. */
export const EXPORT_READER_ROLE = 'website_export_reader';

async function ensureExportReaderRole(client: Client): Promise<void> {
    await client.query(`
        DO $$
        BEGIN
            CREATE ROLE ${quoteIdentifier(EXPORT_READER_ROLE)} NOLOGIN;
        EXCEPTION WHEN duplicate_object OR unique_violation THEN
            NULL;
        END
        $$`);
}

async function ensureDatabaseExists(client: Client, databaseName: string): Promise<void> {
    const { rows } = await client.query('select 1 from pg_database where datname = $1', [
        databaseName,
    ]);

    if (rows.length === 0) {
        await client.query(`create database ${quoteIdentifier(databaseName)}`);
    }
}

/**
 * The roles and grants that dfo-infra's Terraform gives the migrator and runtime roles on Cloud
 * SQL: keep the two in step. Safe to run again. `adminConnection` is a superuser's.
 */
export async function ensureDatabaseRoles(
    adminConnection: AdminConnection,
    options: DatabaseRolesOptions,
): Promise<void> {
    const { databaseName, migratorUser, migratorPassword, runtimeUser, runtimePassword } = options;

    const bootstrap = new Client({ ...adminConnection, database: 'postgres' });
    await bootstrap.connect();

    try {
        await ensureRole(bootstrap, migratorUser, migratorPassword);
        await ensureRole(bootstrap, runtimeUser, runtimePassword);
        await ensureExportReaderRole(bootstrap);
        await ensureDatabaseExists(bootstrap, databaseName);
        await bootstrap.query(
            `grant connect, create on database ${quoteIdentifier(databaseName)} to ${quoteIdentifier(migratorUser)}`,
        );
        await bootstrap.query(
            `grant connect on database ${quoteIdentifier(databaseName)} to ${quoteIdentifier(runtimeUser)}`,
        );
        await bootstrap.query(
            `grant connect on database ${quoteIdentifier(databaseName)} to ${quoteIdentifier(EXPORT_READER_ROLE)}`,
        );
        await bootstrap.query(
            `revoke connect on database ${quoteIdentifier(databaseName)} from public`,
        );
    } finally {
        await bootstrap.end();
    }

    const withinDatabase = new Client({ ...adminConnection, database: databaseName });
    await withinDatabase.connect();

    try {
        await withinDatabase.query(
            `grant create, usage on schema public to ${quoteIdentifier(migratorUser)}`,
        );
        await withinDatabase.query(
            `grant usage on schema public to ${quoteIdentifier(runtimeUser)}`,
        );
        await withinDatabase.query(
            `grant usage on schema public to ${quoteIdentifier(EXPORT_READER_ROLE)}`,
        );
    } finally {
        await withinDatabase.end();
    }
}
