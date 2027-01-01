import { randomBytes } from 'node:crypto';
import { constants, openAsBlob } from 'node:fs';
import { copyFile, mkdtemp, open, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';

import { asRecord } from '../src/lib/asRecord.ts';
import { userSubject } from '../src/lib/tokens/subject.ts';

/**
 * The website's part of an identity snapshot (db/collect-identity-references.ts):
 * every dataset (`spec_`) and computed frame (`ops_`) id the database stores,
 * as the JSON Lines file dfo-apis' `scripts/identity_assemble.py` joins with
 * the parts of the other two services. dfo-apis defines the format in
 * `src/dfo_apis/maintenance/identity_parts.py`.
 *
 * The run writes nothing to the database, and reads it in one repeatable-read
 * transaction, through cursors of FETCH_ROWS rows. It takes references from
 * SOURCES. In a saved Studio document (`conversation.data`, `share.data`) a
 * reference is:
 *
 * - a `spec_id` member, with the `content_version` beside it: a card's
 *   `frame`, `unitChange` and `cardChanges`, and an answer's chips;
 * - an `id` or `ref` member beside a `content_version`: what a card's
 *   description describes, cites, draws on and read as input;
 * - an id inside any other string or member name that has no whitespace: a
 *   scope choice (`spec_…:sector`), a slot or step name (`source_spec_…`),
 *   and a link (`/api/datasets/spec_…/cv_…`, `/data?spec=spec_…&v=cv_…`),
 *   whose version it takes.
 *
 * An id in a string with whitespace, such as a link in a reply or a message a
 * person typed, makes no reference line. The search below reports it, and its
 * version, where no line names them.
 *
 * The run accounts for every column of the database. Each is read by a
 * source, declared in UNREAD, or of a type that cannot hold an id, and any
 * other stops the run. Every read and unread column is then searched whole
 * for ids and versions, and what no line names goes into the trailer: under
 * `usage_log` from USAGE_LOG, and under `unextracted` and
 * `unextracted_versions` from the rest. The matching runs in the database, so ids, versions and, from
 * `share_ref`, identity documents are all that leave it.
 */

const ID = '(?:spec_[0-9a-f]{32}|ops_[0-9a-f]{6,64})';
const ID_IN_TEXT = `(${ID})(?![0-9a-f])`;
const SPEC_ID = `^${ID}$`;
const CONTENT_VERSION = '^(cv_[0-9a-f]{32}|ocv_[0-9a-f]{6,64})$';
const COLLECTION_ID = '^col_[0-9a-zA-Z_]{1,64}$';

// An id and the version that follows it in a link or a pin, if one does.
// `","content_version":"` is a pair in JSON packed into a string.
const PAIR_IN_TEXT = `${ID_IN_TEXT}(?:(?:[/@:,|]|/versions/|[?&](?:v|version|content_version)=|","content_version":")(o?cv_[0-9A-Za-z_-]+))?`;

// A version anywhere in a text, with the id before it where at most 60
// characters part them and none is a bracket, an id or a version, so the two
// belong together. An id further off is taken as unknown.
const VERSION_IN_TEXT = `(?:${ID_IN_TEXT}(?:(?!spec_|ops_|o?cv_)[^][{}]){1,60})?(o?cv_[0-9a-f]{6,64})(?![0-9a-f])`;

/** The rows one `FETCH` reads. A saved conversation can run to megabytes. */
const FETCH_ROWS = 50;

/** How long one statement may run. */
const STATEMENT_TIMEOUT = '300s';

export type SourceName = 'share_ref' | 'conversation.data' | 'share.data';

/** A check stopped the run. The message holds table and column names, codes
 *  and counts alone, so the command prints it. */
export class CollectionRefused extends Error {
    override name = 'CollectionRefused';
}

// One reference as the database returns it: `id` is null when the stored
// value is no `spec_` or `ops_` id, and `collection` says it is a `col_` id.
// `dropped` marks a version outside its grammar.
type Found = {
    id: string | null;
    collection: boolean;
    version: string | null;
    dropped: boolean | null;
    definition?: unknown;
};

type Source = {
    columns: readonly string[];
    /** One row per stored row, its `refs` a JSON array of Found. */
    rows: string;
    /** Rows whose `n` add up to the references, counted by another route. */
    count: string;
};

const found = (id: string, version: string, extra = ''): string =>
    `jsonb_build_object(
        'id', CASE WHEN ${id} ~ '${SPEC_ID}' THEN ${id} END,
        'collection', ${id} ~ '${COLLECTION_ID}',
        'version', CASE WHEN ${version} ~ '${CONTENT_VERSION}' THEN ${version} END,
        'dropped', ${version} !~ '${CONTENT_VERSION}'${extra})`;

// The objects and arrays of a document `t.data` with a member that can be a
// reference. Reading the members of the others, such as a chart's points,
// would hold many times the document's size in memory, and so would the test of
// every member's name, so a document gets that one only when its text shows an
// id inside a name.
const holders = (named: string): string => `'strict $.** ? (
    @.type() == "object" && (exists(@.spec_id) || exists(@.content_version)
        || exists(@.* ? (@ like_regex "spec_|ops_"))${named})
    || @.type() == "array" && exists(@[*] ? (@ like_regex "spec_|ops_")))'`;
const HOLDERS = `CASE WHEN t.data::text ~ '${ID}(?:[^"\\\\]|\\\\.)*":'
    THEN ${holders(' || exists(@.keyvalue() ? (@.key like_regex "spec_|ops_"))')}
    ELSE ${holders('')} END::jsonpath`;

// The references of a saved document, by a walk over the members of its
// holders. `stated` is a member that holds an id by its name.
// `jsonb_path_query` lists the members because `jsonb_each` keeps memory for
// each object it is called on until the statement ends.
const documentRows = (table: string): string => `
    SELECT (
        SELECT jsonb_agg(${found('r.id', 'r.version')})
        FROM jsonb_path_query(t.data, ${HOLDERS}) AS node,
            jsonb_path_query(node, CASE jsonb_typeof(node)
                WHEN 'object' THEN '$.keyvalue()' ELSE '$[*]' END::jsonpath) AS item,
            LATERAL (
                SELECT CASE jsonb_typeof(node) WHEN 'object' THEN item ->> 'key' END AS key,
                    CASE jsonb_typeof(node) WHEN 'object' THEN item -> 'value' ELSE item END AS value
            ) AS member,
            LATERAL (
                SELECT CASE jsonb_typeof(member.value) WHEN 'string'
                        THEN member.value #>> '{}' END AS word,
                    coalesce(jsonb_typeof(member.value) = 'string' AND (
                        member.key = 'spec_id'
                        OR member.key IN ('id', 'ref')
                            AND jsonb_typeof(node -> 'spec_id') IS DISTINCT FROM 'string'
                            AND jsonb_typeof(node -> 'content_version') = 'string'), false) AS stated
            ) AS held,
            LATERAL (
                SELECT held.word AS id, node ->> 'content_version' AS version WHERE held.stated
                UNION ALL
                SELECT m[1], m[2] FROM regexp_matches(held.word, '${PAIR_IN_TEXT}', 'g') AS m
                WHERE NOT held.stated AND held.word !~ '\\s'
                UNION ALL
                SELECT m[1], m[2] FROM regexp_matches(member.key, '${PAIR_IN_TEXT}', 'g') AS m
                WHERE member.key !~ '\\s'
            ) AS r
    ) AS refs
    FROM ${table} t`;

// The same references counted in the document's text: the ids in its strings
// that have no whitespace, less those in the members that state an id by
// their name, plus one for each of those members.
const documentCount = (table: string): string => `
    SELECT (
        SELECT coalesce(sum(regexp_count(s.word, '${ID_IN_TEXT}')), 0)
        FROM regexp_matches(t.data::text, '"(?:[^"\\\\]|\\\\.)*"', 'g') AS token,
            LATERAL (SELECT CASE WHEN token[1] ~ 'spec_|ops_'
                THEN token[1]::jsonb #>> '{}' END AS word) AS s
        WHERE s.word !~ '\\s'
    ) + (
        SELECT coalesce(sum(1 - CASE WHEN stated.word ~ '\\s' THEN 0
            ELSE regexp_count(stated.word, '${ID_IN_TEXT}') END), 0)
        FROM (
            SELECT o ->> 'spec_id' AS word FROM jsonb_path_query(
                t.data, 'strict $.** ? (@.spec_id.type() == "string")') AS o
            UNION ALL
            SELECT o ->> name FROM unnest(ARRAY['id', 'ref']) AS name, jsonb_path_query(
                t.data, 'strict $.** ? (@.content_version.type() == "string")') AS o
            WHERE jsonb_typeof(o -> 'spec_id') IS DISTINCT FROM 'string' AND jsonb_typeof(o -> name) = 'string'
        ) AS stated
    ) AS n
    FROM ${table} t`;

const SOURCES: Record<SourceName, Source> = {
    share_ref: {
        columns: ['share_ref.spec_id', 'share_ref.content_version', 'share_ref.identity'],
        rows: `SELECT jsonb_build_array(${found(
            't.spec_id',
            't.content_version',
            ", 'definition', t.identity",
        )}) AS refs FROM public.share_ref t`,
        count: 'SELECT count(*) AS n FROM public.share_ref',
    },
    'conversation.data': {
        columns: ['conversation.data'],
        rows: documentRows('public.conversation'),
        count: documentCount('public.conversation'),
    },
    'share.data': {
        columns: ['share.data'],
        rows: documentRows('public.share'),
        count: documentCount('public.share'),
    },
};

const OWN = "an id, name, state or label of the website's own";
const PERSON = 'it identifies a person, an account or a client';
const SECRET = 'a token, a key, a salt or a digest of one';
const TYPED = 'text a person typed';
const PUBLISHED = 'text copied or typed when a Library artifact was published';
const SHARED = 'what a search share replays beside the identity, which names no dataset';

const UNREAD_COLUMNS: readonly (readonly [table: string, columns: string, reason: string])[] = [
    ['__drizzle_migrations', 'hash', 'the checksum of a migration file'],
    ['account', 'id account_id provider_id user_id scope', PERSON],
    ['account', 'access_token refresh_token id_token password', SECRET],
    ['account_daily', 'organisation', PERSON],
    ['account_organisation', 'user_id organisation', PERSON],
    ['apikey', 'id reference_id', PERSON],
    ['apikey', 'start prefix key tail', SECRET],
    ['apikey', 'name', TYPED],
    ['apikey', 'config_id permissions metadata', OWN],
    ['conversation', 'id agent_session_id', OWN],
    ['conversation', 'user_id', PERSON],
    ['conversation', 'title', TYPED],
    ['conversation_export', 'id_sha256 agent_session_sha256', SECRET],
    ['conversation_export', 'user_id', PERSON],
    ['day_salt', 'salt', SECRET],
    ['deleted_conversation', 'id', OWN],
    ['deleted_conversation', 'user_id', PERSON],
    ['event', 'name page', OWN],
    ['event', 'user_id visitor_id day_visitor', PERSON],
    [
        'event',
        'props',
        'a usage record. A search or data view event names the datasets it showed (specIds, ' +
            'contentVersions), and nothing opens one from it',
    ],
    ['feedback', 'message', TYPED],
    ['feedback', 'email user_agent', PERSON],
    ['feedback', 'page', 'the address, query included, a person sent feedback from'],
    ['guest_move', 'guest user_id', PERSON],
    ['library_artifact', 'id slug publish_key share_id kind mode replaced_by', OWN],
    ['library_artifact', 'share_write_token', SECRET],
    ['library_artifact', 'published_by', PERSON],
    [
        'library_artifact',
        'title description content_title content sources steps card_dates card_cites',
        PUBLISHED,
    ],
    ['library_artifact_topic', 'artifact_id topic_id', OWN],
    ['library_topic', 'id label', OWN],
    ['limit_counter', 'key', PERSON],
    ['roadmap_vote', 'user_id', PERSON],
    ['roadmap_vote', 'entry_id', OWN],
    ['session', 'id token', SECRET],
    ['session', 'ip_address user_agent user_id', PERSON],
    ['share', 'id kind mode conversation_id card_id', OWN],
    ['share', 'user_id', PERSON],
    ['share', 'title', TYPED],
    ['share_cleanup', 'share_id reason', OWN],
    ['share_cleanup', 'user_id', PERSON],
    ['share_cleanup', 'write_token', SECRET],
    ['share_ref', 'share_id', OWN],
    ['share_ref', 'variable_text', TYPED],
    ['share_ref', 'entity_groups operations assumptions', SHARED],
    ['share_ref', 'artifact_digest', 'the digest of the file the pair beside it names'],
    ['share_token', 'share_id', OWN],
    ['share_token', 'user_id', PERSON],
    ['share_token', 'write_token', SECRET],
    ['studio_session_owner', 'agent_session_id', OWN],
    ['studio_session_owner', 'user_id', PERSON],
    ['user', 'id name email image', PERSON],
    ['verification', 'id identifier', PERSON],
    ['verification', 'value', SECRET],
    ['webmail_domain', 'domain', 'a public list of email domains'],
];

/** Why no reference is taken from each of these columns of schema `public`.
 *  Each is still searched for ids. A migration that adds a column stops the
 *  run until the column is declared here or read by a source. */
export const UNREAD: ReadonlyMap<string, string> = new Map(
    UNREAD_COLUMNS.flatMap(([table, columns, reason]) =>
        columns.split(' ').map((column) => [`public.${table}.${column}`, reason] as const),
    ),
);

/** The column of usage records, whose ids open nothing. Its unnamed ids and
 *  versions are reported apart, under its name in the part. */
const USAGE_LOG = { column: 'public.event.props', name: 'event.props' } as const;

/** The one column the runtime role may lack a grant on: migration 0000 grants
 *  it the tables created after it, and drizzle creates this one first. */
const UNGRANTED = 'public.__drizzle_migrations.hash';

// The types whose values cannot hold an id, as `format_type(type, NULL)`
// prints them. An array is as its element.
const IDLESS_TYPES = new Set([
    'bigint',
    'boolean',
    'date',
    'double precision',
    'integer',
    'interval',
    'numeric',
    'real',
    'smallint',
    'time without time zone',
    'timestamp with time zone',
    'timestamp without time zone',
    'uuid',
]);

// `information_schema` would leave out the columns the role cannot read.
const COLUMNS_SQL = `
    SELECT n.nspname::text AS schema, c.relname::text AS relation, a.attname::text AS name,
        format_type(a.atttypid, NULL) AS type,
        has_schema_privilege(n.oid, 'USAGE')
            AND has_column_privilege(c.oid, a.attnum, 'SELECT') AS granted
    FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname <> 'information_schema' AND n.nspname !~ '^pg_'
        AND c.relkind IN ('r', 'p', 'f', 'm', 'v') AND a.attnum > 0 AND NOT a.attisdropped
    ORDER BY n.nspname, c.relname, a.attnum`;

type Treatment =
    | { treatment: 'read'; sources: SourceName[] }
    | { treatment: 'unread' | 'type' | 'ungranted'; reason: string };

type TextIds = { found: number; occurrences: number; unextracted?: string[] };

type UsageLog = { references: number; ids: string[]; versions: string[] };

export type Trailer = {
    counts: Record<SourceName, number>;
    collections: Partial<Record<SourceName, number>>;
    other_ids: Partial<Record<SourceName, number>>;
    schemas: string[];
    columns: Record<string, Treatment>;
    text_ids: Record<string, TextIds>;
    /** Each version no line names, as `<id>@<version>` where its id is known. */
    unextracted_versions: string[];
    /** The columns each of `unextracted_versions` was found in. */
    version_columns: Record<string, string[]>;
    usage_log: Record<typeof USAGE_LOG.name, UsageLog>;
    /** The ids of the `share_ref` identities left out for not reading as one
     *  (`identityDocument`). */
    definitions_withheld: string[];
    read_at: { website: [string, string] };
};

const quoted = (name: string): string => `"${name.replaceAll('"', '""')}"`;

const sourceNames = Object.keys(SOURCES) as SourceName[];

const bump = (counts: Partial<Record<SourceName, number>>, source: SourceName): void => {
    counts[source] = (counts[source] ?? 0) + 1;
};

// A name in an identity is a graph id or a code, neither of which has
// whitespace or an `@`, so a sentence or an address is not one.
const name = z
    .string()
    .max(1024)
    .regex(/^[^\s@\p{Cc}]*$/u);
const year = z.int().min(1).max(9999);
const currencyRole = z.strictObject({
    role: z.enum(['observationAbout', 'origin', 'destination']),
});
const facet = z.strictObject({
    state: z.enum(['value', 'set']),
    ref: name.nullable().optional(),
    refs: z.array(name).optional(),
    request: z
        .strictObject({
            currency: z.union([z.string().regex(/^[A-Z]{3}$/), currencyRole]),
            prices: z.enum(['current', 'constant']),
            base_year: year.optional(),
        })
        .optional(),
    national_currency: currencyRole.optional(),
});

// The members and closed values of a version 1 identity.
const identitySchema = z.strictObject({
    identity_version: z.literal('spec1'),
    shape: z.strictObject({
        kind: z.enum(['statvar_schema', 'stat_var']),
        id: name.optional(),
        population_type: name.optional(),
        measured_property: name.optional(),
        stat_type: name.optional(),
        measurement_qualifier: name.optional(),
        measurement_denominator: z
            .strictObject({ ref: name.optional(), unresolved: z.literal(true).optional() })
            .optional(),
    }),
    slots: z.array(
        z.strictObject({
            property: name,
            binding: z.strictObject({
                state: z.enum(['value', 'set', 'exact', 'unbound']),
                ref: name.optional(),
                refs: z.array(name).optional(),
            }),
        }),
    ),
    entities: z.record(name, z.array(name)),
    open_roles: z.array(z.enum(['origin', 'destination'])).optional(),
    facets: z
        .strictObject({
            provenance: facet.optional(),
            measurementMethod: facet.optional(),
            unit: facet.optional(),
        })
        .optional(),
    requested_window: z.strictObject({
        kind: z.enum(['all', 'latest', 'range']),
        start_year: year.optional(),
        end_year: year.optional(),
        include: z.array(z.enum(['partial', 'projected'])).optional(),
    }),
});

/** A stored identity as a line may carry it: a version 1 identity document,
 *  or null. The browser sent it, and the share route checked only that it is
 *  an object, so one with any other member, or a value that could be a
 *  person's words, is left out. */
export const identityDocument = (value: unknown): Record<string, unknown> | null => {
    const identity = asRecord(value);

    return identity && identitySchema.safeParse(identity).success ? identity : null;
};

// The rows of `sql`, FETCH_ROWS a statement.
async function* rowsOf<Row extends object>(client: PoolClient, sql: string): AsyncGenerator<Row> {
    await client.query(`DECLARE identity_rows NO SCROLL CURSOR FOR ${sql}`);

    for (;;) {
        const { rows } = await client.query<Row>(`FETCH ${FETCH_ROWS} FROM identity_rows`);

        if (rows.length === 0) {
            break;
        }

        yield* rows;
    }

    await client.query('CLOSE identity_rows');
}

const refuseAny = (problem: string, names: string[]): void => {
    if (names.length > 0) {
        throw new CollectionRefused(`${problem}: ${names.join(', ')}`);
    }
};

// How each column of the database is treated, by table. Refuses a table
// outside `public`, a column that is not declared and whose type can hold an
// id, a source's column the database lacks, and a column the role cannot read.
const treatColumns = async (client: PoolClient): Promise<Map<string, Map<string, Treatment>>> => {
    const readers = new Map<string, SourceName[]>();

    for (const source of sourceNames) {
        for (const column of SOURCES[source].columns) {
            readers.set(`public.${column}`, [source]);
        }
    }

    const { rows } = await client.query<{
        schema: string;
        relation: string;
        name: string;
        type: string;
        granted: boolean;
    }>(COLUMNS_SQL);
    const tables = new Map<string, Map<string, Treatment>>();
    const foreign = new Set<string>();
    const undeclared: string[] = [];
    const ungranted: string[] = [];

    for (const { schema, relation, name, type, granted } of rows) {
        const table = `${schema}.${relation}`;
        const column = `${table}.${name}`;
        const sources = readers.get(column);
        const reason = UNREAD.get(column);
        let treated: Treatment;

        if (schema !== 'public') {
            foreign.add(table);
            continue;
        } else if (sources) {
            treated = { treatment: 'read', sources };
        } else if (reason !== undefined) {
            treated = { treatment: 'unread', reason };
        } else if (IDLESS_TYPES.has(type.replace(/\[\]$/, ''))) {
            treated = { treatment: 'type', reason: type };
        } else {
            undeclared.push(column);
            continue;
        }

        if (treated.treatment !== 'type' && !granted) {
            if (column !== UNGRANTED || reason === undefined) {
                ungranted.push(column);
                continue;
            }

            treated = { treatment: 'ungranted', reason };
        }

        const columns = tables.get(table) ?? new Map<string, Treatment>();

        columns.set(name, treated);
        tables.set(table, columns);
    }

    const present = new Set(rows.map((row) => `${row.schema}.${row.relation}.${row.name}`));

    refuseAny('tables outside the declared schema', [...foreign]);
    refuseAny('columns no source reads and no reason excuses', undeclared);
    refuseAny('columns the role has no grant on', ungranted);
    refuseAny(
        'columns a source reads and the database lacks',
        [...readers.keys()].filter((column) => !present.has(column)),
    );

    return tables;
};

// The ids and the versions in the text of each of `columns`, repeats
// included, as `i0`, `v0`, `i1`, `v1`…
const searchSql = (table: string, columns: string[]): string =>
    `SELECT ${columns
        .map((name, index) => {
            const text = `t.${quoted(name)}::text`;

            return `ARRAY(SELECT m[1] FROM regexp_matches(${text}, '${ID_IN_TEXT}', 'g') AS m) AS i${index},
                ARRAY(SELECT coalesce(m[1] || '@', '') || m[2]
                    FROM regexp_matches(${text}, '${VERSION_IN_TEXT}', 'g') AS m) AS v${index}`;
        })
        .join(', ')} FROM ${table.split('.').map(quoted).join('.')} t`;

/**
 * Reads every reference in one snapshot of the database, passes each line of
 * the part to `write`, the header first and the trailer last, and resolves
 * what it found. Throws a CollectionRefused, with no trailer written, when a
 * column is not accounted for or a source's count differs from its rows.
 */
export const collectPart = async (
    pool: Pool,
    { release, write }: { release: string; write: (line: string) => Promise<void> },
): Promise<Trailer> => {
    const client = await pool.connect();
    // A connection lost between statements fails the next one, which reports it.
    const ignore = () => {};

    client.on('error', ignore);

    try {
        const startedAt = new Date().toISOString();

        await write(
            JSON.stringify({ part_version: 1, store: 'website', release, started_at: startedAt }),
        );
        await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
        await client.query(`SET LOCAL statement_timeout = '${STATEMENT_TIMEOUT}'`);
        // A row policy then fails the read where it would have hidden rows.
        await client.query('SET LOCAL row_security = off');
        // Makes `::text` print the characters bytes hold, so the search reads them.
        await client.query("SET LOCAL bytea_output = 'escape'");

        const trailer = await collectIn(client, startedAt, write);

        await client.query('COMMIT');
        await write(JSON.stringify(trailer));

        return trailer;
    } finally {
        // Closed, not kept idle: the pool logs an idle client's error whole.
        client.release(true);
    }
};

const collectIn = async (
    client: PoolClient,
    startedAt: string,
    write: (line: string) => Promise<void>,
): Promise<Trailer> => {
    const tables = await treatColumns(client);
    const counts: Trailer['counts'] = { share_ref: 0, 'conversation.data': 0, 'share.data': 0 };
    const written: Trailer['counts'] = { ...counts };
    const collections: Trailer['collections'] = {};
    const otherIds: Trailer['other_ids'] = {};
    // Each id, each version and each `<id>@<version>` a line holds.
    const named = new Set<string>();
    const withheld = new Set<string>();

    for (const source of sourceNames) {
        for await (const { refs } of rowsOf<{ refs: Found[] | null }>(
            client,
            SOURCES[source].rows,
        )) {
            for (const { id, collection, version, dropped, definition: stored } of refs ?? []) {
                if (id === null) {
                    bump(collection ? collections : otherIds, source);
                    continue;
                }

                const definition = stored === undefined ? null : identityDocument(stored);

                if (stored !== undefined && !definition) {
                    withheld.add(id);
                }

                await write(
                    JSON.stringify({
                        key: randomBytes(16).toString('hex'),
                        source,
                        spec_id: id,
                        ...(version !== null && { content_version: version }),
                        ...(dropped && { version_dropped: true }),
                        ...(definition && { definition }),
                    }),
                );
                written[source] += 1;
                named.add(id);

                if (version !== null) {
                    named.add(version).add(`${id}@${version}`);
                }
            }
        }

        for await (const { n } of rowsOf<{ n: string }>(client, SOURCES[source].count)) {
            counts[source] += Number(n);
        }
    }

    refuseAny(
        'rows read differ from the counts',
        sourceNames.flatMap((source) => {
            const read = written[source] + (collections[source] ?? 0) + (otherIds[source] ?? 0);

            return read === counts[source]
                ? []
                : [`${source} read ${read}, counted ${counts[source]}`];
        }),
    );

    const columns: Trailer['columns'] = {};
    const textIds: Trailer['text_ids'] = {};
    const versionColumns: Trailer['version_columns'] = {};
    const usageLog: UsageLog = { references: 0, ids: [], versions: [] };
    const unnamed = (values: Set<string>) =>
        [...values].filter((value) => !named.has(value)).sort();

    for (const [table, treatments] of tables) {
        const searched: {
            name: string;
            ids: Set<string>;
            versions: Set<string>;
            occurrences: number;
        }[] = [];

        for (const [name, treated] of treatments) {
            columns[`${table}.${name}`] = treated;

            if (treated.treatment === 'read' || treated.treatment === 'unread') {
                searched.push({ name, ids: new Set(), versions: new Set(), occurrences: 0 });
            }
        }

        if (searched.length === 0) {
            continue;
        }

        const sql = searchSql(
            table,
            searched.map(({ name }) => name),
        );

        for await (const row of rowsOf<Record<string, string[]>>(client, sql)) {
            searched.forEach((column, index) => {
                const ids = row[`i${index}`]!;

                ids.forEach((id) => column.ids.add(id));
                row[`v${index}`]!.forEach((version) => column.versions.add(version));
                column.occurrences += ids.length;
            });
        }

        for (const { name, ids, versions, occurrences } of searched) {
            const column = `${table}.${name}`;
            const unextracted = unnamed(ids);

            if (column === USAGE_LOG.column) {
                usageLog.references = occurrences;
                usageLog.ids = unextracted;
                usageLog.versions = unnamed(versions);
                textIds[column] = { found: ids.size, occurrences };
                continue;
            }

            textIds[column] = {
                found: ids.size,
                occurrences,
                ...(unextracted.length > 0 && { unextracted }),
            };
            unnamed(versions).forEach((version) => (versionColumns[version] ??= []).push(column));
        }
    }

    return {
        counts,
        collections,
        other_ids: otherIds,
        schemas: ['public'],
        columns,
        text_ids: textIds,
        unextracted_versions: Object.keys(versionColumns).sort(),
        version_columns: versionColumns,
        usage_log: { [USAGE_LOG.name]: usageLog },
        definitions_withheld: [...withheld].sort(),
        read_at: { website: [startedAt, new Date().toISOString()] },
    };
};

const METADATA_TOKEN_URL =
    'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token';
const METADATA_TIMEOUT_MS = 5_000;
const UPLOAD_TIMEOUT_MS = 10 * 60_000;

export type Fetch = (input: string | URL, init?: RequestInit) => Promise<Response>;

/** Where a part goes: a new local file, or a new object in a bucket. */
export type Target = { file: string } | { bucket: string; object: string };

/** The target `out` names, or null for a `gs://` URI without an object. */
export const targetOf = (out: string): Target | null => {
    if (!out.startsWith('gs://')) {
        return out.trim() === '' ? null : { file: path.resolve(out) };
    }

    const [, bucket, object] = /^gs:\/\/([^/]+)\/(.*[^/])$/.exec(out) ?? [];

    return bucket && object ? { bucket, object } : null;
};

// Copies the finished part to a new object as the runtime service account,
// whose token the metadata server gives. `ifGenerationMatch=0` makes Cloud
// Storage refuse a name that is taken.
const upload = async (
    file: string,
    { bucket, object }: { bucket: string; object: string },
    fetchImpl: Fetch,
): Promise<void> => {
    const minted = await fetchImpl(METADATA_TOKEN_URL, {
        headers: { 'metadata-flavor': 'Google' },
        signal: AbortSignal.timeout(METADATA_TIMEOUT_MS),
    });
    const token = minted.ok ? asRecord(await minted.json())?.['access_token'] : undefined;

    if (typeof token !== 'string') {
        throw new CollectionRefused(`the metadata server gave no token (HTTP ${minted.status})`);
    }

    const query = new URLSearchParams({
        uploadType: 'media',
        name: object,
        ifGenerationMatch: '0',
    });
    const answer = await fetchImpl(
        `https://storage.googleapis.com/upload/storage/v1/b/${encodeURIComponent(bucket)}/o?${query}`,
        {
            method: 'POST',
            headers: {
                authorization: `Bearer ${token}`,
                'content-type': 'application/x-ndjson',
            },
            body: await openAsBlob(file),
            signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
        },
    );

    if (!answer.ok) {
        throw new CollectionRefused(
            answer.status === 412
                ? 'the object exists; name a new one'
                : `Cloud Storage refused the upload (HTTP ${answer.status})`,
        );
    }
};

const exists = (file: string): Promise<boolean> =>
    stat(file).then(
        () => true,
        () => false,
    );

const copyTo = async (scratch: string, file: string): Promise<void> => {
    try {
        await copyFile(scratch, file, constants.COPYFILE_EXCL);
    } catch (error) {
        // An existing file is someone else's. Any other failure can leave part of a copy.
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
            await rm(file, { force: true });
        }

        throw error;
    }
};

/**
 * Writes with `fill` into a scratch file and then puts that at `target`, so a
 * run that fails leaves nothing there. Refuses a target that exists.
 */
export const place = async <T>(
    target: Target,
    fetchImpl: Fetch,
    fill: (append: (text: string) => Promise<void>) => Promise<T>,
): Promise<T> => {
    if ('file' in target && (await exists(target.file))) {
        throw new CollectionRefused('the output file exists; name a new one');
    }

    const directory = await mkdtemp(path.join(tmpdir(), 'identity-part-'));
    const scratch = path.join(directory, 'part.jsonl');

    try {
        const file = await open(scratch, 'wx', 0o600);
        let filled: T;

        try {
            filled = await fill((text) => file.appendFile(text));
        } finally {
            await file.close();
        }

        if ('file' in target) {
            await copyTo(scratch, target.file);
        } else {
            await upload(scratch, target, fetchImpl);
        }

        return filled;
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
};

/** Collects the part and puts it at `target`. */
export const writePart = (
    pool: Pool,
    { release, target, fetchImpl = fetch }: { release: string; target: Target; fetchImpl?: Fetch },
): Promise<Trailer> =>
    place(target, fetchImpl, (append) =>
        collectPart(pool, { release, write: (line) => append(`${line}\n`) }),
    );

/**
 * Writes the owner subject of each share made while signed in, as the JSON
 * object that dfo-apis' `admin map-components --owner-export` reads, and
 * returns how many shares it names. The API stores no owner when it makes a
 * share.
 */
export const writeShareOwners = (
    pool: Pool,
    { target, fetchImpl = fetch }: { target: Target; fetchImpl?: Fetch },
): Promise<number> =>
    place(target, fetchImpl, async (append) => {
        const { rows } = await pool.query<{ share_id: string; user_id: string }>(
            'SELECT share_id, user_id FROM share_token ORDER BY share_id',
        );

        await append(
            JSON.stringify(
                Object.fromEntries(rows.map((row) => [row.share_id, userSubject(row.user_id)])),
            ),
        );

        return rows.length;
    });

/** The one line a run ends with. A database or file error can quote a stored
 *  value, a role or a path, so its class, code and code lines stand for it. */
export const outcomeLine = (
    outcome: { release: string; trailer: Trailer } | { shares: number } | { error: unknown },
): Record<string, unknown> => {
    if ('shares' in outcome) {
        return { event: 'share_owners_collected', severity: 'INFO', shares: outcome.shares };
    }

    if ('trailer' in outcome) {
        const { trailer } = outcome;
        const usage = trailer.usage_log[USAGE_LOG.name];
        const unextracted = Object.fromEntries(
            Object.entries(trailer.text_ids).flatMap(([column, ids]) =>
                ids.unextracted ? [[column, ids.unextracted.length]] : [],
            ),
        );
        const ungranted = Object.entries(trailer.columns).flatMap(([column, { treatment }]) =>
            treatment === 'ungranted' ? [column] : [],
        );
        const warns =
            Object.keys({ ...unextracted, ...trailer.other_ids }).length > 0 ||
            trailer.unextracted_versions.length + trailer.definitions_withheld.length > 0;

        return {
            event: 'identity_references_collected',
            severity: warns ? 'WARNING' : 'INFO',
            release: outcome.release,
            counts: trailer.counts,
            collections: trailer.collections,
            other_ids: trailer.other_ids,
            unextracted,
            unextracted_versions: trailer.unextracted_versions.length,
            usage_log: {
                [USAGE_LOG.name]: {
                    references: usage.references,
                    ids: usage.ids.length,
                    versions: usage.versions.length,
                },
            },
            ungranted,
            definitions_withheld: trailer.definitions_withheld,
        };
    }

    const { error } = outcome;
    const code = (error as { code?: unknown } | null)?.code;

    return {
        event: 'identity_references_failed',
        severity: 'ERROR',
        error:
            error instanceof CollectionRefused
                ? error.message
                : 'a read or the write failed; error_type, code and at say where',
        error_type: error instanceof Error ? error.constructor.name : typeof error,
        ...(typeof code === 'string' && /^\w{1,40}$/.test(code) && { code }),
        at: (error instanceof Error ? (error.stack ?? '').replace(error.message, () => '') : '')
            .split('\n')
            .filter((line) => /^\s+at /.test(line))
            .map((line) => line.trim()),
    };
};
