import fs from 'node:fs/promises';

import { exportDigest } from '../src/lib/proxy/account.ts';

import {
    type ExportBigQuery,
    type ExportDb,
    type FailedLoad,
    type Load,
    settleLoad,
    type TableField,
} from './bounded.ts';
import { type JobProgress, jobProgress } from './event-export.ts';

/**
 * All three views leave out accounts being deleted. The agent session id is a bearer credential for
 * the agent, and the conversation id can equal it, so only their SHA-256 digests leave. A query
 * joins Langfuse sessions with `to_hex(sha256(session_id))`.
 */

export type AccountRow = {
    // UTC, 2026-10-20
    day: string;
    // Null on a day without new accounts, its one row
    organisation: string | null;
    accounts: number;
};

export const ACCOUNT_SCHEMA: TableField[] = [
    {
        name: 'day',
        type: 'DATE',
        mode: 'REQUIRED',
        description: 'The UTC day the accounts were created',
    },
    {
        name: 'organisation',
        type: 'STRING',
        description:
            'The lower-cased email domain once it holds at least 3 accounts, ' +
            '`Personal email` for a webmail domain, `Other organisations` for any other. ' +
            'NULL on a day without new accounts, whose one row has 0 accounts',
    },
    {
        name: 'accounts',
        type: 'INT64',
        mode: 'REQUIRED',
        description: 'The accounts created that day in that organisation, 0 on a day without any',
    },
];

export type AccountOrganisationRow = {
    user_hash: string;
    organisation: string;
};

export const ACCOUNT_ORGANISATION_SCHEMA: TableField[] = [
    {
        name: 'user_hash',
        type: 'STRING',
        mode: 'REQUIRED',
        description:
            "The account's digest, HMAC-SHA256 of its user id under EXPORT_ID_HMAC_KEY, " +
            'equal to `user_hash` on the events it made',
    },
    {
        name: 'organisation',
        type: 'STRING',
        mode: 'REQUIRED',
        description:
            'The lower-cased email domain once it holds at least 3 accounts, ' +
            '`Personal email` for a webmail domain, `Other organisations` for any other. ' +
            'The `organisation` of `account_daily`',
    },
];

export type AccountOrganisationSource = {
    userId: string;
    organisation: string;
};

export type ConversationExportRow = {
    id_sha256: string;
    // null before the conversation's first turn
    agent_session_sha256: string | null;
    user_hash: string;
    // UTC, 2026-10-20T09:30:00.123456Z
    created_at: string;
};

export const CONVERSATION_SCHEMA: TableField[] = [
    {
        name: 'id_sha256',
        type: 'STRING',
        mode: 'REQUIRED',
        description:
            "Lower-case hex SHA-256 of the conversation's id, the `id` of the Studio conversation",
    },
    {
        name: 'agent_session_sha256',
        type: 'STRING',
        description:
            "Lower-case hex SHA-256 of the agent's session id for the conversation, NULL " +
            'before its first turn. Equals `to_hex(sha256(session_id))` of the Langfuse ' +
            'session, so it joins the agent traces',
    },
    {
        name: 'user_hash',
        type: 'STRING',
        mode: 'REQUIRED',
        description:
            "The owner's digest, HMAC-SHA256 of its user id under EXPORT_ID_HMAC_KEY, " +
            'equal to `user_hash` on the events it made',
    },
    {
        name: 'created_at',
        type: 'TIMESTAMP',
        mode: 'REQUIRED',
        description: 'When the conversation was first saved, UTC',
    },
];

export type ConversationSource = {
    idSha256: string;
    agentSessionSha256: string | null;
    userId: string;
    createdAt: string;
};

/** Whether `webmail_domain` has any domain is in `webmailDomains`. */
export type AccountSnapshot = {
    rows: AccountRow[];
    organisations: AccountOrganisationSource[];
    webmailDomains: boolean;
};

/**
 * Set wide and not measured. runAccountExport logs each read's time, so the bound can follow it.
 */
export const ACCOUNT_STATEMENT_MS = 2 * 60_000;

/** One snapshot, so the queries share one `now()`. */
export const readAccounts = async (db: ExportDb): Promise<AccountSnapshot> =>
    db.snapshot(async (query) => {
        const rows = await query<AccountRow>(
            `SELECT to_char(day, 'YYYY-MM-DD') AS day, organisation, accounts
             FROM account_daily
             ORDER BY day, organisation`,
        );
        const source = await query<{ webmailDomains: boolean }>(
            `SELECT webmail_domains AS "webmailDomains" FROM account_daily_source`,
        );

        // The view always returns one row, so any other count is a read that did not see the schema
        // it expects.
        if (source.length !== 1) {
            throw new Error(`account_daily_source returned ${source.length} rows`);
        }

        const organisations = await query<AccountOrganisationSource>(
            `SELECT user_id AS "userId", organisation
             FROM account_organisation
             ORDER BY user_id`,
        );

        return { rows, organisations, ...source[0]! };
    });

/** Apart from the account tables, so a failure in either read leaves the other to load. */
export const readConversations = async (db: ExportDb): Promise<ConversationSource[]> =>
    db.query<ConversationSource>(
        `SELECT id_sha256 AS "idSha256", agent_session_sha256 AS "agentSessionSha256",
                user_id AS "userId",
                to_char("created_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
                    AS "createdAt"
         FROM conversation_export
         ORDER BY id_sha256`,
    );

export const accountOrganisationRow = (
    { userId, organisation }: AccountOrganisationSource,
    hmacKey: string,
): AccountOrganisationRow => ({
    user_hash: exportDigest(userId, hmacKey),
    organisation,
});

/** The view has digested the two ids unkeyed, so the session digest joins Langfuse's. */
export const conversationRow = (
    { idSha256, agentSessionSha256, userId, createdAt }: ConversationSource,
    hmacKey: string,
): ConversationExportRow => ({
    id_sha256: idSha256,
    agent_session_sha256: agentSessionSha256,
    user_hash: exportDigest(userId, hmacKey),
    created_at: createdAt,
});

export const ACCOUNT_TABLES = {
    account_daily: ACCOUNT_SCHEMA,
    account_organisation: ACCOUNT_ORGANISATION_SCHEMA,
    conversation: CONVERSATION_SCHEMA,
} satisfies Record<string, TableField[]>;

export type AccountTable = keyof typeof ACCOUNT_TABLES;

export const bigQueryAccountTable =
    (bigquery: ExportBigQuery) =>
    (table: AccountTable, file: string): Promise<Load> =>
        bigquery.load(table, file, {
            sourceFormat: 'NEWLINE_DELIMITED_JSON',
            writeDisposition: 'WRITE_TRUNCATE',
            schema: { fields: ACCOUNT_TABLES[table] },
        });

export type FailedTable = { table: AccountTable; outcome: FailedLoad['outcome'] };

export class AccountExportError extends AggregateError {
    readonly failedTables: FailedTable[];

    constructor(errors: Error[], failedTables: FailedTable[]) {
        super(errors, errors.map((error) => error.message).join('; '));
        this.name = 'AccountExportError';
        this.failedTables = failedTables;
    }
}

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

/**
 * Two groups fail apart: the account tables, then `conversation`. Their reads are separate
 * snapshots, so a join on `user_hash` can disagree until the next run.
 * While `webmail_domain` is empty, both account tables fail and keep their rows. Otherwise a read
 * with no rows means that no account is older than today, so both are emptied and a deleted account
 * leaves the export.
 */
export const runAccountExport = async ({
    readAccounts,
    readConversations,
    replace,
    hmacKey,
    scratchFile,
    log,
    progress = jobProgress(),
}: {
    readAccounts: () => Promise<AccountSnapshot>;
    readConversations: () => Promise<ConversationSource[]>;
    replace: (table: AccountTable, file: string) => Promise<Load>;
    hmacKey: string;
    scratchFile: string;
    log: (line: string) => void;
    progress?: JobProgress;
}): Promise<void> => {
    const failedTables: FailedTable[] = [];
    const errors: Error[] = [];
    progress.faults.accounts = () => errors.map((error) => error.message);

    const fail = (
        table: AccountTable,
        message: string,
        outcome: FailedTable['outcome'],
        cause?: unknown,
    ) => {
        failedTables.push({ table, outcome });
        errors.push(new Error(`${table}: ${message}, table ${outcome}`, { cause }));
        log(`${table}: ${message}, table ${outcome}`);
    };

    // `build` makes the table's rows, so a row it cannot make fails that table alone.
    const write = async (table: AccountTable, build: () => object[]) => {
        let rows: object[];

        try {
            rows = build();
            await fs.writeFile(scratchFile, rows.map((row) => `${JSON.stringify(row)}\n`).join(''));
        } catch (error) {
            fail(table, `rows not written, ${messageOf(error)}`, 'kept', error);
            return;
        }

        progress.loading.add(table);

        let loaded: Load;

        try {
            loaded = await settleLoad(() => replace(table, scratchFile));
        } finally {
            progress.loading.delete(table);
        }

        if (loaded.outcome !== 'replaced') {
            fail(table, loaded.error.message, loaded.outcome, loaded.error);
            return;
        }

        log(
            loaded.late
                ? `${table}: ${rows.length} rows loaded, confirmed after the load's ${loaded.late}, table replaced`
                : `${table}: ${rows.length} rows loaded`,
        );
    };

    const load = async (table: AccountTable, build: () => object[]) => {
        progress.accounts = `the load of ${table}`;

        try {
            await write(table, build);
        } finally {
            try {
                await fs.rm(scratchFile, { force: true });
            } catch (error) {
                log(`${table}: scratch file not removed, ${messageOf(error)}`);
            }
        }
    };

    // Logged on every run, so ACCOUNT_STATEMENT_MS can follow the measured times.
    const timed = async <T>(label: string, read: () => Promise<T>): Promise<T> => {
        const started = performance.now();

        progress.accounts = `the ${label}`;

        try {
            return await read();
        } finally {
            log(`${label} took ${Math.round(performance.now() - started)} ms`);
        }
    };

    let snapshot: AccountSnapshot | undefined;

    try {
        snapshot = await timed('account read', readAccounts);
    } catch (error) {
        fail('account_daily', `read failed, ${messageOf(error)}`, 'kept', error);
        fail('account_organisation', `read failed, ${messageOf(error)}`, 'kept', error);
    }

    if (snapshot !== undefined) {
        const { rows, organisations, webmailDomains } = snapshot;

        if (rows.length === 0 && !webmailDomains) {
            fail('account_daily', 'read no rows, webmail_domain is empty', 'kept');
            fail('account_organisation', 'read no rows, webmail_domain is empty', 'kept');
        } else {
            await load('account_daily', () => rows);
            await load('account_organisation', () =>
                organisations.map((source) => accountOrganisationRow(source, hmacKey)),
            );
        }
    }

    let conversations: ConversationSource[] | undefined;

    try {
        conversations = await timed('conversation read', readConversations);
    } catch (error) {
        fail('conversation', `read failed, ${messageOf(error)}`, 'kept', error);
    }

    if (conversations !== undefined) {
        await load('conversation', () =>
            conversations.map((source) => conversationRow(source, hmacKey)),
        );
    }

    if (errors.length > 0) {
        throw new AccountExportError(errors, failedTables);
    }
};
