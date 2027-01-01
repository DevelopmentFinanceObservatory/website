import { DATA_AVAILABILITY_PROMPT, EXAMPLE_PROMPTS } from '../src/lib/studio/examples.ts';

import type { ExportBigQuery, TableField } from './bounded.ts';

/**
 * One row per question production offers or offered as a pick. Each run sets `last_seen_at` on the
 * rows the build offers, so a row's two times bound the hours some deployed build offered it.
 */

export const STUDIO_EXAMPLES_TABLE = 'studio_examples';

export type StudioExample = { kind: 'example' | 'availability'; text: string };

/** Times of the production releases that first shipped the question and that dropped it. */
export type OfferedBefore = StudioExample & { firstSeenAt: string; lastSeenAt?: string };

/** Timed by the release merges on `main`. A run also moves `first_seen_at` back to these. */
export const OFFERED_BEFORE_EXPORT: readonly OfferedBefore[] = [
    {
        kind: 'example',
        text: 'Life expectancy in Nigeria',
        firstSeenAt: '2026-09-14T14:02:16Z',
        lastSeenAt: '2026-10-13T15:06:49Z',
    },
    {
        kind: 'example',
        text: 'GDP per capita of Vietnam in 2023',
        firstSeenAt: '2026-09-14T14:02:16Z',
        lastSeenAt: '2026-10-13T15:06:49Z',
    },
    {
        kind: 'example',
        text: 'Give me a comprehensive overview of health spending in Kenya',
        firstSeenAt: '2026-09-14T14:02:16Z',
    },
    ...[
        'Compare per capita health spending in Kenya, Niger, and Liberia',
        'What does G7 aid data for the latest year look like?',
        'Compare under-5 mortality rates in Sierra Leone and Nigeria',
        'How much does the DRC spend to service its debt each year since 2008?',
        "Show me Zimbabwe's debt composition held in different currencies",
        'Compare remittances to Nigeria, Ethiopia and South Africa since 2015',
        'What share of the ODA Kenya receives goes to health?',
        'Which donor gave Kenya the most ODA in each year from 2018 to 2022?',
        "Show Kenya's and Nigeria's external debt as a share of GDP over time",
    ].map((text): OfferedBefore => ({
        kind: 'example',
        text,
        firstSeenAt: '2026-10-13T15:06:49Z',
    })),
    {
        kind: 'availability',
        text: DATA_AVAILABILITY_PROMPT,
        firstSeenAt: '2026-11-12T22:48:11Z',
    },
];

export const STUDIO_EXAMPLES_SCHEMA: TableField[] = [
    { name: 'kind', type: 'STRING', mode: 'REQUIRED' },
    { name: 'text', type: 'STRING', mode: 'REQUIRED' },
    { name: 'first_seen_at', type: 'TIMESTAMP', mode: 'REQUIRED' },
    { name: 'last_seen_at', type: 'TIMESTAMP', mode: 'REQUIRED' },
];

/** Each (kind, text) once, since MERGE refuses two source rows that match one table row. */
export const studioExamples = (
    examples: readonly string[] = EXAMPLE_PROMPTS,
    availability: string = DATA_AVAILABILITY_PROMPT,
): StudioExample[] => [
    ...[...new Set(examples)].map((text): StudioExample => ({ kind: 'example', text })),
    { kind: 'availability', text: availability },
];

export type MergeEntry = StudioExample & {
    offered: boolean;
    since: string | null;
    until: string | null;
};

const exampleKey = ({ kind, text }: StudioExample) => JSON.stringify([kind, text]);

/**
 * Leaves out a text in `before` that has no last time and that the build does not offer: it was
 * dropped after the export first ran, so the table already has its row.
 */
export const mergeEntries = (
    offered: readonly StudioExample[],
    before: readonly OfferedBefore[] = OFFERED_BEFORE_EXPORT,
): MergeEntry[] => {
    const history = new Map(before.map((entry) => [exampleKey(entry), entry]));
    const offeredKeys = new Set(offered.map(exampleKey));

    return [
        ...offered.map(({ kind, text }) => ({
            kind,
            text,
            offered: true,
            since: history.get(exampleKey({ kind, text }))?.firstSeenAt ?? null,
            until: null,
        })),
        ...before
            .filter((entry) => entry.lastSeenAt && !offeredKeys.has(exampleKey(entry)))
            .map(({ kind, text, firstSeenAt, lastSeenAt }) => ({
                kind,
                text,
                offered: false,
                since: firstSeenAt,
                until: lastSeenAt ?? null,
            })),
    ];
};

// One statement, so a run marks every offered row or none.
const MERGE_EXAMPLES_SQL = `MERGE ${STUDIO_EXAMPLES_TABLE} AS t
 USING (SELECT JSON_VALUE(entry, '$.kind') AS kind, JSON_VALUE(entry, '$.text') AS text,
               JSON_VALUE(entry, '$.offered') = 'true' AS offered,
               TIMESTAMP(JSON_VALUE(entry, '$.since')) AS since,
               TIMESTAMP(JSON_VALUE(entry, '$.until')) AS until
        FROM UNNEST(JSON_QUERY_ARRAY(@examples)) AS entry) AS s
 ON t.kind = s.kind AND t.text = s.text
 WHEN MATCHED AND s.offered THEN UPDATE SET
   first_seen_at = LEAST(t.first_seen_at, COALESCE(s.since, t.first_seen_at)),
   last_seen_at = CURRENT_TIMESTAMP()
 WHEN MATCHED THEN UPDATE SET first_seen_at = LEAST(t.first_seen_at, s.since)
 WHEN NOT MATCHED THEN INSERT (kind, text, first_seen_at, last_seen_at)
   VALUES (s.kind, s.text, COALESCE(s.since, CURRENT_TIMESTAMP()),
           IF(s.offered, CURRENT_TIMESTAMP(), s.until))`;

export type ExportLock = <T>(work: () => Promise<T>) => Promise<T>;

// Two overlapping MERGEs would each insert a new text, so the merge runs under an advisory lock.
// The key is the first 52 bits of sha256('dfo-website:db/example-export.ts:advisory-lock').
const EXAMPLE_LOCK_KEY = 1112866248700761;

export type LockPool = {
    connect(): Promise<{
        query(sql: string, params: unknown[]): Promise<unknown>;
        release(error?: Error): void;
    }>;
};

export const pgExportLock =
    (pool: LockPool): ExportLock =>
    async (work) => {
        const client = await pool.connect();
        let failure: Error | undefined;

        try {
            await client.query('select pg_advisory_lock($1)', [EXAMPLE_LOCK_KEY]);

            try {
                return await work();
            } finally {
                await client.query('select pg_advisory_unlock($1)', [EXAMPLE_LOCK_KEY]);
            }
        } catch (error) {
            failure = error instanceof Error ? error : new Error(String(error));
            throw error;
        } finally {
            // A connection whose statement failed is destroyed, not reused.
            client.release(failure);
        }
    };

export const runExampleExport = async ({
    bigquery,
    lock,
    examples = studioExamples(),
    before = OFFERED_BEFORE_EXPORT,
    log,
}: {
    bigquery: Pick<ExportBigQuery, 'tableExists' | 'createTable' | 'query'>;
    lock: ExportLock;
    examples?: StudioExample[];
    before?: readonly OfferedBefore[];
    log: (line: string) => void;
}): Promise<void> => {
    await lock(async () => {
        if (!(await bigquery.tableExists(STUDIO_EXAMPLES_TABLE))) {
            await bigquery.createTable(STUDIO_EXAMPLES_TABLE, {
                schema: { fields: STUDIO_EXAMPLES_SCHEMA },
            });
        }

        await bigquery.query(MERGE_EXAMPLES_SQL, {
            examples: JSON.stringify(mergeEntries(examples, before)),
        });
    });
    log(`${STUDIO_EXAMPLES_TABLE}: marked ${examples.length} offered questions`);
};
