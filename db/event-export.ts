import { createHash, createHmac } from 'node:crypto';
import fs from 'node:fs/promises';

import type { PromptIntent } from '../src/lib/studio/promptAllowance.ts';
import type { StudioVariant } from '../src/lib/studio/variant.ts';
import type { PromptSource } from '../src/lib/studio/wire.ts';
import type { ShareMode } from '../src/lib/chat/shareMode.ts';
import type { ShareKind } from '../src/lib/chat/sharePrune.ts';
import type { Widget } from '../src/lib/chat/widgets.ts';
import type { ShareCopied } from '../src/lib/events/shareCopy.ts';
import type { DocsAction } from '../src/lib/events/docsAction.ts';
import type { DocsAssistant } from '../src/lib/docs/layout/openIn.ts';
import type { DataViewVia } from '../src/lib/events/dataView.ts';
import type { ShareViewer } from '../src/lib/events/shareView.ts';
import type { StudioDownloadSource } from '../src/lib/events/studioDownload.ts';
import { type LayoutMember, STUDIO_LAYOUT_EVENTS } from '../src/lib/events/studioLayoutEvents.ts';
import type { EventName } from '../src/lib/events/track.ts';
import { exportDigest } from '../src/lib/proxy/account.ts';
import type { DatasetFormat } from '../src/lib/search/searchClient.ts';
import type {
    AbandonReason,
    AnswerKind,
    EditKind,
    SearchOutcome,
    SearchSource,
} from '../src/lib/search/searchEvents.ts';
import type { SearchShareMode } from '../src/lib/search/searchShareRequest.ts';
import type { HandoffTrigger } from '../src/lib/search/studioHandoff.ts';
import type { RouteStayTrigger } from '../src/lib/search/studioRoute.ts';
import type { DeclinedReason } from '../src/lib/search/types.ts';

import {
    CONNECTION_TIMEOUT_MS,
    type ExportBigQuery,
    type ExportDb,
    type FailedLoad,
    type Load,
    LOAD_SLOT_MS,
    MAX_BYTES_BILLED,
    QUERY_GRACE_MS,
    settleLoad,
    type TableField,
    TIMED_OUT,
    within,
} from './bounded.ts';
import { requiredEnv } from './connection.ts';
import {
    MAX_LIST_IDS,
    MEASURE_PATTERN,
    NO_ID,
    PAGE_PATH,
    TOKEN_PATTERN,
} from '../src/lib/events/limits.ts';

/**
 * Rows keep no raw ids and no free text. `visitor_id`, `user_id` and the `shareId` prop become
 * HMAC-SHA256 digests, since a share id opens its share. `day_visitor` is copied as it is: it is
 * already a digest under a salt deleted once its day has passed. POST /api/events takes any page
 * and props from the browser, so each prop is checked against its rule in PROP_RULES.
 */

type PropRule =
    | 'boolean'
    | 'count'
    // one id or code without spaces: a UUID, a share or spec id, a dcid, a problem code, a hostname
    | 'token'
    | 'digest'
    | 'caller'
    // up to MAX_LIST_IDS tokens, each a token or NO_ID
    | 'tokens'
    // up to MAX_LIST_IDS measure tokens (MEASURE_PATTERN, which admits `|`), each one or NO_ID
    | 'measures'
    | 'probability'
    | readonly string[];

const TOKEN = TOKEN_PATTERN;
const MEASURE = MEASURE_PATTERN;
const CALLER = /^ip:[0-9a-f]{32}$/;

// tsc fails when the site adds a member that the list lacks and the export would drop.
const every =
    <T extends string>() =>
    <const L extends readonly T[]>(list: L & ([T] extends [L[number]] ? unknown : never)) =>
        list;

const SEARCH_SOURCES = every<SearchSource>()([
    'typed',
    'example',
    'catalogue',
    'refine',
    'retry',
    'permalink',
    'share',
    'version_link',
    'route_back',
    'move_back',
    'route_stay',
    'routing_off',
]);
const EDIT_KINDS = every<EditKind>()([
    'slot',
    'entity',
    'window',
    'facet',
    'pick',
    'measure',
    'dataset',
    'parsed',
    'shared',
    'replay',
]);
const OUTCOMES = every<SearchOutcome>()([
    'definite',
    'candidates',
    'no_data',
    'unsupported',
    'mixed',
    'catalogue',
    'declined',
]);
const ANSWER_KINDS = every<AnswerKind>()(['resolution', 'catalogue', 'declined']);
const DECLINED_REASONS = every<DeclinedReason>()(['out_of_scope', 'requires_analysis']);
const ABANDON_REASONS = every<AbandonReason>()(['hidden', 'superseded', 'reset', 'left']);
const SHARE_KINDS = every<ShareKind>()(['conversation', 'canvas', 'card', 'search']);
const SHARE_MODES = every<SearchShareMode | ShareMode>()(['live', 'snapshot']);
// A prompt with no card target is `new` on the first turn.
const PROMPT_INTENTS = every<PromptIntent>()([
    'new',
    'follow_up',
    'edit',
    'apply_choice',
    'apply_unit',
    'apply_years',
    'apply_places',
]);
// A typed prompt has no `source`.
const PROMPT_SOURCES = every<PromptSource>()(['example', 'availability', 'search_example']);
const CARD_KINDS = every<Widget['kind']>()(['key_number', 'chart', 'table', 'text']);
// Nothing emits gallery.open, but its recorded rows stay in the event table.
const GALLERY_KINDS = ['conversation', 'canvas', 'card', 'dataset'] as const;
const DATASET_FORMATS = every<DatasetFormat>()(['csv', 'xlsx', 'parquet']);
const DATA_VIEW_VIA = every<DataViewVia>()(['share']);
const SHARE_VIEWERS = every<ShareViewer>()(['owner', 'other', 'signed_out', 'unknown']);
const SHARE_COPIED = every<ShareCopied>()(['link', 'embed_code', 'download_link', 'query_link']);
const DOWNLOAD_SOURCES = every<StudioDownloadSource>()([
    'card',
    'share_dialog',
    'library',
    'share',
]);
// Absent on rows recorded before the prop.
const STUDIO_VARIANTS = every<StudioVariant>()(['classic', 'prompt']);
const HANDOFF_TRIGGERS = every<HandoffTrigger>()(['auto', 'offer', 'out_of_prompts', 'button']);
const ROUTE_STAY_TRIGGERS = every<RouteStayTrigger>()(['button', 'escape', 'out_of_prompts']);
const DOCS_ACTIONS = every<DocsAction['action']>()([
    'copy_page',
    'copy_address',
    'open_assistant',
    'view_markdown',
    'rss',
]);
const DOCS_ASSISTANTS = every<DocsAssistant['name']>()(['Claude', 'ChatGPT', 'Gemini']);

const RUN: Record<string, PropRule> = {
    searchId: 'token',
    post: 'count',
    source: SEARCH_SOURCES,
    edited: 'boolean',
    editKind: EDIT_KINDS,
    traceId: 'token',
    ms: 'count',
    hidden: 'boolean',
};

// `byStep` is left out, since `engineMs` sums it up.
const SETTLE: Record<string, PropRule> = {
    outcome: OUTCOMES,
    engineMs: 'count',
    timedOut: 'boolean',
};

// `query` and `refused` have the visitor's text, and `resolved` and `operations` are nested, so
// none is exported.
const ANSWER: Record<string, PropRule> = {
    kind: ANSWER_KINDS,
    reason: DECLINED_REASONS,
    truncated: 'boolean',
    // Flat copies of ids from the nested `resolved` list.
    specIds: 'tokens',
    measures: 'measures',
};

// True when the signed-in user's email is on INTERNAL_ENG_EMAILS. track() sets it on every event.
const EVERY_EVENT: Record<string, PropRule> = { internal_eng: 'boolean' };

const layoutRules = (members: Record<string, LayoutMember>): Record<string, PropRule> => ({
    ...EVERY_EVENT,
    ...Object.fromEntries(
        Object.entries(members).map(([key, member]) => [
            key,
            typeof member === 'object' && 'optional' in member ? member.optional : member,
        ]),
    ),
    variant: STUDIO_VARIANTS,
});

export const PROP_RULES = {
    'search.query': { ...EVERY_EVENT, ...RUN, ...SETTLE, ...ANSWER },
    'search.empty': { ...EVERY_EVENT, ...RUN, ...SETTLE, ...ANSWER },
    'search.edit': { ...EVERY_EVENT, ...RUN, ...SETTLE, ...ANSWER },
    // `query` is left out.
    'search.error': { ...EVERY_EVENT, ...RUN, error: 'token', status: 'count' },
    'search.abandon': { ...EVERY_EVENT, ...RUN, reason: ABANDON_REASONS, step: 'token' },
    'search.start_point': { ...EVERY_EVENT, source: SEARCH_SOURCES },
    'search.studio_handoff': {
        ...EVERY_EVENT,
        ...ANSWER,
        searchId: 'token',
        traceId: 'token',
        seeds: 'count',
        trigger: HANDOFF_TRIGGERS,
        probability: 'probability',
    },
    'search.route_stay': { ...EVERY_EVENT, traceId: 'token', trigger: ROUTE_STAY_TRIGGERS },
    'search.action': {
        ...EVERY_EVENT,
        searchId: 'token',
        traceId: 'token',
        action: ['pick_reading', 'download', 'share'],
        partIndex: 'count',
        specId: 'token',
        format: DATASET_FORMATS,
        bundle: 'boolean',
        mode: SHARE_MODES,
        shareId: 'digest',
    },
    'studio.prompt': {
        ...EVERY_EVENT,
        turn: 'count',
        intent: PROMPT_INTENTS,
        length: 'count',
        guest: 'boolean',
        source: PROMPT_SOURCES,
        variant: STUDIO_VARIANTS,
    },
    // `unit` is text built from labels, and `years` an object, so both are left out.
    'studio.card': {
        ...EVERY_EVENT,
        kind: CARD_KINDS,
        turn: 'count',
        source: 'token',
        guest: 'boolean',
        variant: STUDIO_VARIANTS,
    },
    'studio.download': {
        ...EVERY_EVENT,
        format: DATASET_FORMATS,
        bundle: 'boolean',
        kind: CARD_KINDS,
        cardId: 'token',
        shared: 'boolean',
        source: DOWNLOAD_SOURCES,
        variant: STUDIO_VARIANTS,
    },
    'studio.session_end': {
        ...EVERY_EVENT,
        turns: 'count',
        cards: 'count',
        pins: 'count',
        guest: 'boolean',
        variant: STUDIO_VARIANTS,
    },
    'auth.signin': { ...EVERY_EVENT, provider: 'token' },
    'studio.route_back': { ...EVERY_EVENT, traceId: 'token' },
    'guest.wall_hit': { ...EVERY_EVENT, prompts: 'count', variant: STUDIO_VARIANTS },
    'feedback.submit': { ...EVERY_EVENT, kind: ['chat', 'widget'] },
    'embed.view': {
        ...EVERY_EVENT,
        shareId: 'digest',
        kind: SHARE_KINDS,
        host: 'token',
        viewer: SHARE_VIEWERS,
    },
    'share.create': { ...EVERY_EVENT, shareId: 'digest', kind: SHARE_KINDS, mode: SHARE_MODES },
    'share.copy': {
        ...EVERY_EVENT,
        shareId: 'digest',
        kind: SHARE_KINDS,
        mode: SHARE_MODES,
        copied: SHARE_COPIED,
    },
    'share.open': {
        ...EVERY_EVENT,
        shareId: 'digest',
        kind: SHARE_KINDS,
        mode: SHARE_MODES,
        host: 'token',
        viewer: SHARE_VIEWERS,
    },
    'gallery.open': { ...EVERY_EVENT, slug: 'token', kind: GALLERY_KINDS },
    'data.view': {
        ...EVERY_EVENT,
        specIds: 'tokens',
        contentVersions: 'tokens',
        via: DATA_VIEW_VIA,
        host: 'token',
        caller: 'caller',
    },
    'page.view': { ...EVERY_EVENT },
    // The `query` and the `opened` result's URL are left out.
    'docs.search': {
        ...EVERY_EVENT,
        results: 'count',
        failed: 'boolean',
        rank: 'count',
        repeat: 'boolean',
    },
    // An address's `label` is left out.
    'docs.action': {
        ...EVERY_EVENT,
        action: DOCS_ACTIONS,
        assistant: DOCS_ASSISTANTS,
        ok: 'boolean',
    },
    'studio.panel': layoutRules(STUDIO_LAYOUT_EVENTS['studio.panel']),
    'studio.panel_page': layoutRules(STUDIO_LAYOUT_EVENTS['studio.panel_page']),
    'studio.card_select': layoutRules(STUDIO_LAYOUT_EVENTS['studio.card_select']),
    'studio.focus': layoutRules(STUDIO_LAYOUT_EVENTS['studio.focus']),
    'studio.change': layoutRules(STUDIO_LAYOUT_EVENTS['studio.change']),
    'studio.sheet': layoutRules(STUDIO_LAYOUT_EVENTS['studio.sheet']),
    'studio.plan': layoutRules(STUDIO_LAYOUT_EVENTS['studio.plan']),
    'studio.new_session': layoutRules(STUDIO_LAYOUT_EVENTS['studio.new_session']),
} satisfies Record<EventName, Record<string, PropRule>>;

// exportDigest also names a Studio account to the harness, so a turn joins the account's events. A
// change here bumps ROW_SHAPE_VERSION.
const digest = (key: string, id: string | null): string | null =>
    id === null ? null : exportDigest(id, key);

const listOf = (pattern: RegExp, value: unknown): boolean =>
    Array.isArray(value) &&
    value.length <= MAX_LIST_IDS &&
    value.every((item) => item === NO_ID || (typeof item === 'string' && pattern.test(item)));

const passes = (rule: PropRule, value: unknown): boolean => {
    switch (rule) {
        case 'boolean':
            return typeof value === 'boolean';
        case 'count':
            return Number.isSafeInteger(value) && (value as number) >= 0;
        case 'token':
        case 'digest':
            return typeof value === 'string' && TOKEN.test(value);
        case 'caller':
            return typeof value === 'string' && CALLER.test(value);
        case 'tokens':
            return listOf(TOKEN, value);
        case 'measures':
            return listOf(MEASURE, value);
        case 'probability':
            return value === null || (typeof value === 'number' && value >= 0 && value <= 1);
        default:
            return typeof value === 'string' && rule.includes(value);
    }
};

/** A name the site does not emit keeps no props. A change here bumps ROW_SHAPE_VERSION. */
export const exportProps = (
    name: string,
    props: Record<string, unknown>,
    hmacKey: string,
): Record<string, unknown> => {
    const rules: Record<string, PropRule> = Object.hasOwn(PROP_RULES, name)
        ? PROP_RULES[name as EventName]
        : {};

    return Object.fromEntries(
        Object.entries(rules)
            .filter(([key, rule]) => Object.hasOwn(props, key) && passes(rule, props[key]))
            .map(([key, rule]) => [
                key,
                rule === 'digest' ? digest(hmacKey, String(props[key])) : props[key],
            ]),
    );
};

export type SourceEvent = {
    id: number;
    createdAt: string;
    name: string;
    userId: string | null;
    visitorId: string | null;
    dayVisitor: string | null;
    page: string | null;
    props: Record<string, unknown>;
};

export type ExportRow = {
    id: number;
    created_at: string;
    name: string;
    page: string | null;
    signed_in: boolean;
    visitor_hash: string | null;
    user_hash: string | null;
    props: Record<string, unknown>;
    export_rules: string;
    day_visitor: string | null;
};

// A load can add NULLABLE columns only, so tsc refuses a REQUIRED one with another name.
type CreatedRequired = 'id' | 'created_at' | 'name' | 'signed_in' | 'props';

export type ExportField = TableField & ({ name: CreatedRequired } | { mode?: 'NULLABLE' });

export const EXPORT_SCHEMA: ExportField[] = [
    { name: 'id', type: 'INT64', mode: 'REQUIRED' },
    { name: 'created_at', type: 'TIMESTAMP', mode: 'REQUIRED' },
    { name: 'name', type: 'STRING', mode: 'REQUIRED' },
    { name: 'page', type: 'STRING' },
    { name: 'signed_in', type: 'BOOL', mode: 'REQUIRED' },
    { name: 'visitor_hash', type: 'STRING' },
    { name: 'user_hash', type: 'STRING' },
    { name: 'props', type: 'JSON', mode: 'REQUIRED' },
    { name: 'export_rules', type: 'STRING' },
    { name: 'day_visitor', type: 'STRING' },
];

// The share pages and everything under them. The id segment opens the share.
const SHARE_PATH = /^\/(s|embed)\/[^/]+/;

/** The page's path, null unless it is a site path. A change here bumps ROW_SHAPE_VERSION. */
// The query-string strip repeats eventLogEntry's in src/lib/events/eventLog.ts.
const exportPage = (page: string | null): string | null => {
    const path = page?.split(/[?#]/, 1)[0];

    return path !== undefined && PAGE_PATH.test(path) ? path.replace(SHARE_PATH, '/$1/:id') : null;
};

// Bump by hand with any change to digest, passes, exportProps, exportPage or exportRow, so it
// reaches every day. READ_DAY_SQL is digested as text and needs no bump.
export const ROW_SHAPE_VERSION = 5;

/** $1 page's lower bound, $2 next midnight, $3 last id read, $4 kept prop keys, $5 page size. */
const READ_DAY_SQL = `SELECT id::float8 AS id,
        to_char(created_at AT TIME ZONE 'UTC',
                'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "createdAt",
        name, user_id AS "userId", visitor_id AS "visitorId",
        day_visitor AS "dayVisitor", page,
        coalesce((SELECT jsonb_object_agg(key, value)
                  FROM jsonb_each(props)
                  WHERE key = ANY($4::text[])), '{}') AS props
 FROM event
 WHERE created_at >= $1 AND created_at < $2 AND (created_at, id) > ($1, $3)
 ORDER BY created_at, id
 LIMIT $5`;

export const ROW_SHAPE = {
    PROP_RULES,
    TOKEN: TOKEN.source,
    MEASURE: MEASURE.source,
    CALLER: CALLER.source,
    PAGE_PATH: PAGE_PATH.source,
    SHARE_PATH: SHARE_PATH.source,
    EXPORT_SCHEMA,
    READ_DAY_SQL,
    MAX_LIST_IDS,
    NO_ID,
    ROW_SHAPE_VERSION,
};

/** A day with a row of another digest, or none, reloads. A new `hmacKey` changes it too. */
export const exportRules = (hmacKey: string): string =>
    createHash('sha256')
        .update(
            JSON.stringify({
                ...ROW_SHAPE,
                key: createHmac('sha256', hmacKey).update('export_rules').digest('hex'),
            }),
        )
        .digest('hex');

const KEPT_PROPS = [...new Set(Object.values(PROP_RULES).flatMap((rules) => Object.keys(rules)))];

export const exportRow = (row: SourceEvent, hmacKey: string, rules: string): ExportRow => ({
    id: row.id,
    created_at: row.createdAt,
    name: row.name,
    // Feedback sends its page with the query string, which can include a search.
    page: exportPage(row.page),
    signed_in: row.userId !== null,
    visitor_hash: digest(hmacKey, row.visitorId),
    user_hash: digest(hmacKey, row.userId),
    props: exportProps(row.name, row.props, hmacKey),
    export_rules: rules,
    day_visitor: row.dayVisitor,
});

const DAY_MS = 86_400_000;

/** Set wide and not measured. runExport logs the day counts' time, so the bound can follow it. */
export const EVENT_STATEMENT_MS = 5 * 60_000;

/** A page due later than this after the day's start fails its day. */
const DAY_READ_MS = 90_000;

/** Two minutes before the Job's 1800 s task timeout, so the report is out before the kill. */
export const JOB_DEADLINE_MS = 28 * 60_000;

/** Every page, the last of which may start at DAY_READ_MS, then the load to its outcome. */
export const DAY_WORST_MS =
    DAY_READ_MS + CONNECTION_TIMEOUT_MS + EVENT_STATEMENT_MS + QUERY_GRACE_MS + LOAD_SLOT_MS;

/** Lets a day in flight end with its outcome known before the Job's deadline. */
export const REPORT_MARGIN_MS = 5_000;

/** What the days query bills per event row, from its two columns. */
const DAYS_BYTES_PER_ROW = 74;

const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

export type DayCounts = ReadonlyMap<string, number>;

/**
 * First the days from the day before BigQuery's latest through `today`, or every day when it has
 * none. Then the backlog, oldest first: every other day whose counts differ or that is `stale`. A
 * day that loaded short thus stays in every run until it matches.
 */
export const exportDays = ({
    today,
    events,
    partitions,
    stale = new Set(),
}: {
    today: string;
    events: DayCounts;
    partitions: DayCounts;
    stale?: ReadonlySet<string>;
}): string[] => {
    const latest = [...partitions.keys()].sort().at(-1);
    const start =
        latest !== undefined ? dayOf(Date.parse(latest) - DAY_MS) : [...events.keys()].sort()[0];
    const window = new Set<string>();

    if (start !== undefined) {
        for (let ms = Date.parse(start); ms <= Date.parse(today); ms += DAY_MS) {
            window.add(dayOf(ms));
        }
    }

    const mismatched = [...new Set([...events.keys(), ...partitions.keys()])].filter(
        (day) => (events.get(day) ?? 0) !== (partitions.get(day) ?? 0),
    );
    const backlog = new Set([...stale, ...mismatched].filter((day) => !window.has(day)));

    return [...window, ...[...backlog].sort()];
};

export type EventSource = {
    dayCounts(): Promise<DayCounts>;
    /** Ordered by `created_at`, then id, a page at a time. */
    readDay(day: string): AsyncIterable<SourceEvent[]>;
};

export type Warehouse = {
    ensureTable(): Promise<void>;
    days(rules: string): Promise<{ counts: DayCounts; stale: ReadonlySet<string> }>;
    replaceDay(day: string, file: string): Promise<Load>;
};

const PAGE_SIZE = 5_000;

/**
 * Events are only ever added, and each page starts after the last row of the one before, so the
 * pages need no shared snapshot. A page due later than `readMs` fails the read.
 */
export const pgEventSource = (
    db: ExportDb,
    { pageSize = PAGE_SIZE, readMs = DAY_READ_MS }: { pageSize?: number; readMs?: number } = {},
): EventSource => ({
    async dayCounts() {
        const rows = await db.query<{ day: string; n: number }>(
            `SELECT to_char(day, 'YYYY-MM-DD') AS day, n
             FROM (SELECT (created_at AT TIME ZONE 'UTC')::date AS day, count(*)::int AS n
                   FROM event
                   GROUP BY 1) AS days`,
        );

        return new Map(rows.map(({ day, n }) => [day, n]));
    },
    async *readDay(day) {
        const to = `${dayOf(Date.parse(day) + DAY_MS)}T00:00:00Z`;
        // Ids start at 1, so (midnight, 0) precedes the day's first row.
        let after = { createdAt: `${day}T00:00:00Z`, id: 0 };
        const deadline = Date.now() + readMs;

        for (;;) {
            if (Date.now() > deadline) {
                throw new Error(`read ran past its ${readMs / 1000} s deadline`);
            }

            const rows = await db.query<SourceEvent>(READ_DAY_SQL, [
                after.createdAt,
                to,
                after.id,
                KEPT_PROPS,
                pageSize,
            ]);

            if (rows.length > 0) {
                yield rows;
            }

            if (rows.length < pageSize) {
                return;
            }

            after = rows[rows.length - 1]!;
        }
    },
});

/** A query past MAX_BYTES_BILLED fails, and the run fails with it. */
export const bigQueryWarehouse = ({ bigquery }: { bigquery: ExportBigQuery }): Warehouse => ({
    async ensureTable() {
        if (!(await bigquery.tableExists('event'))) {
            await bigquery.createTable('event', {
                schema: { fields: EXPORT_SCHEMA },
                timePartitioning: { type: 'DAY', field: 'created_at' },
            });
        }
    },
    async days(rules) {
        const fields = await bigquery.tableFields('event');
        // Without the column every day with rows is stale, and the next load adds it.
        const stale = fields.some((field) => field.name === 'export_rules')
            ? 'LOGICAL_OR(export_rules IS DISTINCT FROM @rules)'
            : 'TRUE';

        try {
            // Scans the created_at and export_rules columns, about DAYS_BYTES_PER_ROW bytes a row.
            const rows = await bigquery.query<{ day: string; n: unknown; stale: boolean }>(
                `SELECT FORMAT_DATE('%F', DATE(created_at)) AS day,
                        COUNT(*) AS n,
                        ${stale} AS stale
                 FROM event
                 GROUP BY day`,
                { rules },
            );

            return {
                counts: new Map(rows.map(({ day, n }) => [day, Number(n)])),
                stale: new Set(rows.filter((row) => row.stale).map(({ day }) => day)),
            };
        } catch (error) {
            if (/bytes ?billed/i.test(messageOf(error))) {
                throw new Error(
                    `a query exceeded the ${MAX_BYTES_BILLED / 1e9} GB maximumBytesBilled cap, ` +
                        `which the days query reaches at about ${(MAX_BYTES_BILLED / DAYS_BYTES_PER_ROW / 1e6).toFixed(1)} million event rows`,
                    { cause: error },
                );
            }

            throw error;
        }
    },
    replaceDay: (day, file) =>
        bigquery.load(`event$${day.replaceAll('-', '')}`, file, {
            sourceFormat: 'NEWLINE_DELIMITED_JSON',
            writeDisposition: 'WRITE_TRUNCATE',
            schema: { fields: EXPORT_SCHEMA },
            // A NULLABLE column added to EXPORT_SCHEMA reaches the table on the next load.
            schemaUpdateOptions: ['ALLOW_FIELD_ADDITION'],
        }),
});

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

/** What a Job run has in flight, which runAndExit names when its deadline fires. */
export type JobProgress = {
    /** The event export's step, `done`, or `failed: ` and its error's message. */
    events: string;
    accounts: string;
    examples: string;
    failures: Partial<Record<JobPhase, Error>>;
    loading: Set<string>;
    unstarted: readonly string[];
    faults: Record<JobPhase, () => readonly string[]>;
};

export type JobPhase = 'events' | 'accounts' | 'examples';

export const jobProgress = (): JobProgress => ({
    events: 'the start',
    accounts: 'the start',
    examples: 'the start',
    failures: {},
    loading: new Set(),
    unstarted: [],
    faults: { events: () => [], accounts: () => [], examples: () => [] },
});

export type FailedDay = { day: string; outcome: FailedLoad['outcome'] };

/** A day whose read had fewer rows than its partition or than the source counts for it. */
export type ShortDay = {
    day: string;
    read: number;
    count: number;
    countedIn: 'partition' | 'source';
};

export class EventExportError extends AggregateError {
    readonly failedDays: FailedDay[];
    readonly shortDays: ShortDay[];
    readonly daysLeft: string[];

    constructor(
        message: string,
        errors: Error[],
        {
            failedDays,
            shortDays,
            daysLeft,
        }: { failedDays: FailedDay[]; shortDays: ShortDay[]; daysLeft: string[] },
    ) {
        super(errors, message);
        this.name = 'EventExportError';
        this.failedDays = failedDays;
        this.shortDays = shortDays;
        this.daysLeft = daysLeft;
    }
}

/**
 * Nothing deletes `event` rows, so a read with fewer rows than the partition is a fault (a wrong
 * database, an emptied table, a lagging replica): the day keeps its partition and fails every run
 * until it matches. A read below the day's source count is a fault too. Today's count is taken
 * before its read, so a read above the count is normal.
 *
 * A failed day leaves the later days to load. A day starts only while DAY_WORST_MS still fits
 * before `stopAt`. The run rejects at the end with an EventExportError that lists the failed, short
 * and left days.
 */
export const runExport = async ({
    source,
    warehouse,
    hmacKey,
    today,
    scratchFile,
    log,
    progress = jobProgress(),
    stopAt = Number.POSITIVE_INFINITY,
    now = Date.now,
}: {
    source: EventSource;
    warehouse: Warehouse;
    hmacKey: string;
    today: string;
    scratchFile: string;
    log: (line: string) => void;
    progress?: JobProgress;
    /** When the run must be done by, in `now`'s milliseconds. */
    stopAt?: number;
    now?: () => number;
}): Promise<{ day: string; rows: number }[]> => {
    const rules = exportRules(hmacKey);

    progress.events = 'the event table check and day counts';
    await warehouse.ensureTable();

    const dayCounts = async () => {
        const started = performance.now();

        try {
            return await source.dayCounts();
        } finally {
            log(`day counts took ${Math.round(performance.now() - started)} ms`);
        }
    };
    const [events, { counts: partitions, stale }] = await Promise.all([
        dayCounts(),
        warehouse.days(rules),
    ]);
    const days = exportDays({ today, events, partitions, stale });
    const read: { day: string; rows: number }[] = [];
    const failed: (FailedDay & { error: Error })[] = [];
    const short: ShortDay[] = [];
    let left: string[] = [];
    const faultsSoFar = () => [
        ...failed.map(({ day, error }) => `${day}: ${error.message}`),
        ...(short.length > 0
            ? [
                  `short days: ${short
                      .map(({ day, read, count, countedIn }) =>
                          countedIn === 'partition'
                              ? `${day} read ${read} of ${count} in BigQuery`
                              : `${day} read ${read} of source ${count}`,
                      )
                      .join(', ')}`,
              ]
            : []),
        ...(left.length > 0 ? [`days left for the next run: ${left.join(', ')}`] : []),
    ];
    progress.faults.events = faultsSoFar;

    try {
        for (const [index, day] of days.entries()) {
            if (now() + DAY_WORST_MS > stopAt) {
                left = days.slice(index);
                log(
                    `days left for the next run, as a day's worst case no longer fits before the run's stop: ${left.join(', ')}`,
                );
                break;
            }

            progress.unstarted = days.slice(index + 1);
            let rows = 0;
            let late: Extract<Load, { outcome: 'replaced' }>['late'] = null;
            const held = partitions.get(day) ?? 0;
            const counted = events.get(day) ?? 0;

            try {
                await fs.rm(scratchFile, { force: true });
                progress.events = `the read of ${day}`;

                for await (const page of source.readDay(day)) {
                    const lines = page.map(
                        (row) => `${JSON.stringify(exportRow(row, hmacKey, rules))}\n`,
                    );

                    await fs.appendFile(scratchFile, lines.join(''));
                    rows += page.length;
                }
            } catch (error) {
                // No load was sent, so the partition is as it was.
                log(`${day}: failed, partition kept: ${messageOf(error)}`);
                failed.push({
                    day,
                    outcome: 'kept',
                    error: error instanceof Error ? error : new Error(messageOf(error)),
                });
                continue;
            }

            if (rows > 0 && rows >= held) {
                progress.events = `the load of ${day}`;
                progress.loading.add(day);

                let loaded: Load;

                try {
                    loaded = await settleLoad(() => warehouse.replaceDay(day, scratchFile));
                } finally {
                    progress.loading.delete(day);
                }

                if (loaded.outcome !== 'replaced') {
                    log(`${day}: failed, partition ${loaded.outcome}: ${loaded.error.message}`);
                    failed.push({ day, outcome: loaded.outcome, error: loaded.error });
                    continue;
                }

                late = loaded.late;
            }

            const belowSource = rows < counted ? `, source counts ${counted}` : '';

            if (rows < held) {
                log(
                    `${day}: ${rows} events read, partition holds ${held}, partition kept${belowSource}`,
                );
                short.push({ day, read: rows, count: held, countedIn: 'partition' });
            } else {
                log(
                    `${rows > 0 ? `${day}: ${rows} events loaded` : `${day}: no events`}${late ? `, confirmed after the load's ${late}, partition replaced` : ''}${belowSource}`,
                );
            }

            if (rows < counted) {
                short.push({ day, read: rows, count: counted, countedIn: 'source' });
            }
            read.push({ day, rows });
        }
    } finally {
        progress.unstarted = [];
        await fs.rm(scratchFile, { force: true });
    }

    const faults = faultsSoFar();

    if (faults.length > 0) {
        throw new EventExportError(
            faults.join('; '),
            failed.map(({ error }) => error),
            {
                failedDays: failed.map(({ day, outcome }) => ({ day, outcome })),
                shortDays: short,
                daysLeft: left,
            },
        );
    }

    return read;
};

/** Runs the exports at once, so a stalled call costs its own phase alone. */
export const runExportJob = async ({
    exportAccounts,
    exportEvents,
    exportExamples = async () => undefined,
    progress = jobProgress(),
}: {
    exportAccounts: () => Promise<void>;
    exportEvents: () => Promise<unknown>;
    exportExamples?: () => Promise<void>;
    progress?: JobProgress;
}): Promise<void> => {
    const run = async (phase: JobPhase, work: () => Promise<unknown>) => {
        try {
            await work();
            progress[phase] = 'done';
        } catch (error) {
            const failure = error instanceof Error ? error : new Error(messageOf(error));

            progress[phase] = `failed: ${failure.message}`;
            progress.failures[phase] = failure;
            throw failure;
        }
    };
    const [events, accounts, examples] = await Promise.allSettled([
        run('events', exportEvents),
        run('accounts', exportAccounts),
        run('examples', exportExamples),
    ]);
    // A phase's error names no phase, so the run's error names it.
    const failures: { error: Error; line: string }[] = [];

    if (accounts.status === 'rejected') {
        const error = new Error(`account export failed: ${messageOf(accounts.reason)}`, {
            cause: accounts.reason,
        });

        failures.push({ error, line: error.message });
    }

    if (events.status === 'rejected') {
        const error =
            events.reason instanceof Error ? events.reason : new Error(messageOf(events.reason));

        failures.push({ error, line: `event export failed: ${error.message}` });
    }

    if (examples.status === 'rejected') {
        const error = new Error(`example export failed: ${messageOf(examples.reason)}`, {
            cause: examples.reason,
        });

        failures.push({ error, line: error.message });
    }

    if (failures.length > 1) {
        throw new AggregateError(
            failures.map(({ error }) => error),
            failures.map(({ line }) => line).join('; '),
        );
    }

    if (failures[0] !== undefined) {
        throw failures[0].error;
    }
};

/** `cause` is what `main` rejected with, or at the deadline an already failed phase's error. */
export class ExportJobError extends Error {
    readonly events: string;
    readonly accounts: string;
    readonly examples: string;
    readonly unknown: string[];
    readonly unstarted: string[];
    readonly faults: string[];

    constructor(lead: string, progress: JobProgress, { rejected }: { rejected?: unknown } = {}) {
        const unknown = [...progress.loading];
        const unstarted = [...progress.unstarted];
        const phases: JobPhase[] = ['events', 'accounts', 'examples'];
        const faults = phases
            .filter((phase) => progress.failures[phase] === undefined)
            .flatMap((phase) => progress.faults[phase]());
        const failures = phases.flatMap((phase) => progress.failures[phase] ?? []);
        const cause =
            rejected !== undefined
                ? rejected
                : failures.length > 1
                  ? new AggregateError(failures)
                  : failures[0];

        super(
            [
                lead,
                `event export: ${progress.events}`,
                `account export: ${progress.accounts}`,
                `example export: ${progress.examples}`,
                ...(unknown.length > 0
                    ? [`loads stopped, outcome unknown: ${unknown.join(', ')}`]
                    : []),
                ...(unstarted.length > 0 ? [`days not started: ${unstarted.join(', ')}`] : []),
                // A rejection's message already names its faults.
                ...(rejected === undefined ? faults : []),
            ].join('; '),
            cause === undefined ? undefined : { cause },
        );
        this.name = 'ExportJobError';
        this.events = progress.events;
        this.accounts = progress.accounts;
        this.examples = progress.examples;
        this.unknown = unknown;
        this.unstarted = unstarted;
        this.faults = faults;
    }
}

/**
 * Exits the process, so a socket left open cannot hold the Job to its task timeout. Cloud Run's
 * stdout and stderr are pipes, which Node writes synchronously on Linux, so every line is out
 * before the exit.
 */
export const runAndExit = async (
    main: (progress: JobProgress, deadlineAt: number) => Promise<unknown>,
    {
        deadlineMs = JOB_DEADLINE_MS,
        exit = process.exit,
        logError,
    }: {
        deadlineMs?: number;
        exit?: (code: number) => void;
        logError: (error: unknown) => void;
    },
): Promise<void> => {
    const deadlineAt = Date.now() + deadlineMs;
    const progress = jobProgress();
    let code = 0;

    try {
        if ((await within(main(progress, deadlineAt), deadlineAt - Date.now())) === TIMED_OUT) {
            logError(
                new ExportJobError(
                    `export Job stopped at its deadline, ${deadlineMs / 1000} s from its start`,
                    progress,
                ),
            );
            code = 1;
        }
    } catch (error) {
        const lead =
            Object.keys(progress.failures).length > 0
                ? 'export Job failed'
                : `export Job failed: ${messageOf(error)}`;

        logError(new ExportJobError(lead, progress, { rejected: error }));
        code = 1;
    }

    exit(code);
};

export const readExportEnv = () => ({
    projectId: requiredEnv('EXPORT_BQ_PROJECT'),
    datasetId: requiredEnv('EXPORT_BQ_DATASET'),
    // A job looked up outside the dataset's location reads as unknown.
    location: process.env.EXPORT_BQ_LOCATION || undefined,
    hmacKey: requiredEnv('EXPORT_ID_HMAC_KEY'),
});
