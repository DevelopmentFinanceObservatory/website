import type { Assumption, EntityGroup, RequestedOperation } from '../src/lib/search/v1Wire.ts';
import { sql } from 'drizzle-orm';
import {
    bigint,
    boolean,
    check,
    customType,
    date,
    index,
    integer,
    jsonb,
    pgTable,
    primaryKey,
    text,
    timestamp,
    uniqueIndex,
    type AnyPgColumn,
} from 'drizzle-orm/pg-core';

import { user } from './auth-schema.ts';

// The Better Auth CLI generates the auth tables in auth-schema.ts. Everything app-specific is here.
export * from './auth-schema.ts';

/**
 * `agentSessionId` is the agent's server-side conversation, so a reopened one resumes with its
 * context. The account rewrites it on every save, so it grants nothing: `studioSessionOwner` says
 * which account a harness conversation belongs to.
 */
export const conversation = pgTable(
    'conversation',
    {
        id: text('id').primaryKey(),
        userId: text('user_id')
            .notNull()
            .references(() => user.id, { onDelete: 'cascade' }),
        title: text('title').notNull(),
        agentSessionId: text('agent_session_id'),
        turnCount: integer('turn_count').default(0).notNull(),
        data: jsonb('data').notNull(),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    },
    (table) => [
        index('conversation_user_updated_idx').on(table.userId, table.updatedAt),
        index('conversation_agent_session_idx').on(table.agentSessionId),
    ],
);

export type ConversationRow = typeof conversation.$inferSelect;

/** Keeps a save from a tab that has a deleted conversation open from storing it again. */
export const deletedConversation = pgTable(
    'deleted_conversation',
    {
        id: text('id').primaryKey(),
        userId: text('user_id')
            .notNull()
            .references(() => user.id, { onDelete: 'cascade' }),
        deletedAt: timestamp('deleted_at', { withTimezone: true }).defaultNow().notNull(),
    },
    (table) => [index('deleted_conversation_user_idx').on(table.userId)],
);

/**
 * The account a harness conversation (`agentSessionId`) belongs to, which the Studio proxy checks
 * on each call that names one. That is the account of the oldest save naming it, or with no save
 * the one whose turn made the claim. A later save by another account changes nothing.
 *
 * Deleting the account sets `userId` to null and keeps the row, so the proxy refuses every call
 * about the conversation. The daily erasure (db/conversation-erase.ts) does the same once the owner
 * has had no save naming it for a day, and sets `erasedAt` once the harness has nothing under the
 * id.
 */
export const studioSessionOwner = pgTable(
    'studio_session_owner',
    {
        agentSessionId: text('agent_session_id').primaryKey(),
        userId: text('user_id').references(() => user.id, { onDelete: 'set null' }),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        unsavedAt: timestamp('unsaved_at', { withTimezone: true }),
        queuedAt: timestamp('queued_at', { withTimezone: true }),
        erasedAt: timestamp('erased_at', { withTimezone: true }),
    },
    (table) => [index('studio_session_owner_user_idx').on(table.userId)],
);

/** An operator erases these rows (db/erase-old-shares.ts). dfo-apis serves the shares. */
export const share = pgTable(
    'share',
    {
        id: text('id').primaryKey(),
        // Null for a share made without an account.
        userId: text('user_id').references(() => user.id, { onDelete: 'cascade' }),
        kind: text('kind').notNull(),
        // 'live' or 'snapshot'. Null is live for 'search', snapshot for the rest
        // (lib/chat/shareMode).
        mode: text('mode'),
        conversationId: text('conversation_id'),
        cardId: text('card_id'),
        title: text('title').notNull(),
        data: jsonb('data').notNull(),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    },
    (table) => [index('share_user_idx').on(table.userId)],
);

/**
 * One row per part of a search share, in part order. `spec_id` and `identity` are enough to replay
 * the part without the language model. `entity_groups` is keyed by role key. `operations` is what
 * the question asked of the part beyond its data.
 */
export const shareRef = pgTable(
    'share_ref',
    {
        shareId: text('share_id')
            .notNull()
            .references(() => share.id, { onDelete: 'cascade' }),
        partIndex: integer('part_index').notNull(),
        specId: text('spec_id').notNull(),
        identity: jsonb('identity').notNull(),
        entityGroups: jsonb('entity_groups').$type<Record<string, EntityGroup>>(),
        variableText: text('variable_text'),
        contentVersion: text('content_version'),
        // Null for a live share and for snapshots stored before the column.
        artifactDigest: text('artifact_digest'),
        operations: jsonb('operations').$type<RequestedOperation[]>().notNull().default([]),
        // As the response gave them, [] included. Null for a share stored before the column.
        assumptions: jsonb('assumptions').$type<Assumption[]>(),
    },
    (table) => [primaryKey({ columns: [table.shareId, table.partIndex] })],
);

export type ShareRefRow = typeof shareRef.$inferSelect;

/**
 * dfo-apis' write token for a signed-in user's share, sent on that user's replace and delete
 * requests. The share is in dfo-apis, so `share_id` references no table.
 */
export const shareToken = pgTable('share_token', {
    shareId: text('share_id').primaryKey(),
    userId: text('user_id')
        .notNull()
        .references(() => user.id, { onDelete: 'cascade' }),
    writeToken: text('write_token').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export type ShareTokenRow = typeof shareToken.$inferSelect;

/**
 * A share in dfo-apis that no stored write token could take down. `user_id` references no table, so
 * the row outlives the account. An operator runs dfo-apis' `datasets-maintenance take-down-share
 * <id>` and deletes the row.
 */
export const shareCleanup = pgTable('share_cleanup', {
    shareId: text('share_id').primaryKey(),
    userId: text('user_id').notNull(),
    writeToken: text('write_token').notNull(),
    reason: text('reason').notNull(),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).defaultNow().notNull(),
});

/**
 * One row once any server that gives accounts components has started on this database. From then on
 * every account deletion asks dfo-apis to delete the account's components, and a trigger (migration
 * 0036) refuses to delete a `user` row without `components_deleted_at`. The runtime role cannot
 * change or delete the row.
 */
export const componentAccountsServed = pgTable(
    'component_accounts_served',
    {
        id: boolean('id').primaryKey().default(true),
        firstServedAt: timestamp('first_served_at', { withTimezone: true }).defaultNow().notNull(),
    },
    (table) => [check('component_accounts_served_one_row', sql`${table.id}`)],
);

/**
 * A guest whose components in dfo-apis are still to move to the account that signed in on the
 * guest's browser. Written before the browser gives up the guest's cookie. An account's deletion
 * settles its rows first, since only the account they move to can remove those components.
 */
export const guestMove = pgTable(
    'guest_move',
    {
        guest: text('guest').primaryKey(),
        userId: text('user_id')
            .notNull()
            .references(() => user.id, { onDelete: 'cascade' }),
    },
    (table) => [index('guest_move_user_idx').on(table.userId)],
);

/** The entry id comes from the corpus, so a re-synced roadmap keeps its votes. */
export const roadmapVote = pgTable(
    'roadmap_vote',
    {
        userId: text('user_id')
            .notNull()
            .references(() => user.id, { onDelete: 'cascade' }),
        entryId: text('entry_id').notNull(),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    },
    (table) => [
        primaryKey({ columns: [table.userId, table.entryId] }),
        index('roadmap_vote_entry_idx').on(table.entryId),
    ],
);

export type RoadmapVoteRow = typeof roadmapVote.$inferSelect;

export type ShareRow = typeof share.$inferSelect;

/** No reference to `user`: signed-out visitors can send it, and `email` is unverified. */
export const feedback = pgTable(
    'feedback',
    {
        id: bigint('id', { mode: 'number' }).generatedAlwaysAsIdentity().primaryKey(),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        message: text('message').notNull(),
        email: text('email'),
        page: text('page'),
        userAgent: text('user_agent'),
    },
    (table) => [
        check('feedback_message_length', sql`char_length(${table.message}) BETWEEN 1 AND 5000`),
        index('feedback_created_at_idx').on(table.createdAt.desc()),
    ],
);

export type FeedbackRow = typeof feedback.$inferSelect;

/**
 * `userId` has no foreign key, so the row outlives the account. `visitorId` is stored only with
 * consent. `dayVisitor` is null for an event with no browser request or client address. No IPs, no
 * prompt text.
 */
export const event = pgTable(
    'event',
    {
        id: bigint('id', { mode: 'number' }).generatedAlwaysAsIdentity().primaryKey(),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        name: text('name').notNull(),
        userId: text('user_id'),
        visitorId: text('visitor_id'),
        dayVisitor: text('day_visitor'),
        page: text('page'),
        props: jsonb('props').$type<Record<string, unknown>>().default({}).notNull(),
    },
    (table) => [
        index('event_created_at_idx').on(table.createdAt.desc()),
        index('event_name_created_at_idx').on(table.name, table.createdAt.desc()),
    ],
);

export type EventRow = typeof event.$inferSelect;

/**
 * `key` names the allowance and the caller (`api:203.0.113.7`, `studio-user:<inbox digest>`), and
 * `count` is the hits between `windowStart` and `expiresAt`. The default `infinity` marks a row
 * whose writer set no `expiresAt`, which pruneCounters deletes by `windowStart` age.
 */
export const limitCounter = pgTable(
    'limit_counter',
    {
        key: text('key').primaryKey(),
        windowStart: timestamp('window_start', { withTimezone: true }).notNull(),
        count: integer('count').notNull(),
        expiresAt: timestamp('expires_at', { withTimezone: true })
            .notNull()
            .default(sql`'infinity'`),
    },
    (table) => [
        index('limit_counter_window_start_idx').on(table.windowStart),
        index('limit_counter_expires_at_idx').on(table.expiresAt),
    ],
);

const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' });

/**
 * A day's first event creates its salt and deletes every earlier day's, so once its day has passed
 * a visitor key cannot be recomputed from the live database or linked to another day's. Backups
 * keep a deleted row until they expire.
 */
export const daySalt = pgTable('day_salt', {
    day: date('day', { mode: 'string' }).primaryKey(),
    salt: bytea('salt').notNull(),
});

/** Every migration run rewrites this table to the `free-email-domains` package's list. */
export const webmailDomain = pgTable('webmail_domain', {
    domain: text('domain').primaryKey(),
});

export type LibrarySource = { name: string; url: string | null };

/** `verb` and `object` are the halves of `title`. A row without them shows `title` alone. */
export type LibraryStep = {
    title: string;
    detail: string | null;
    verb?: string | null;
    object?: string;
};

/** As of publication, null when the card did not say. `dataThrough` is a period ("2025-Q2"). */
export type LibraryCardDates = { dataThrough: string | null; lastRefreshed: string | null };

export type LibraryCardCredit = { key: string; name: string; licence?: string };

/**
 * A card whose description gives a citation has `text`, the source's attribution, and `title`, the
 * dataset's title. Any other has the names of its `sources` and the card's `title`. Rows published
 * before a field was stored lack it. A row's entries all have `card`, the id of the card cited, or
 * none does, and then it is read by position.
 */
export type LibraryCardCite = (
    { text: string; title: string; retrieved?: string } | { sources: string[]; title: string }
) & { credits?: LibraryCardCredit[]; computed?: true; card?: string };

/**
 * `publish_key` is the id of one publish, so a retry finds the artifact the first try made.
 * `card_dates` is in the order the publisher's cards came in, and `card_cites` in the share's page
 * order.
 *
 * A withdrawn artifact keeps its row, so its slug stays taken. A trigger (migrations 0033 and 0035)
 * erases the publisher's text, sources, steps, citations and topic links from any row with
 * `withdrawn_at` set. An artifact is withdrawn only once its share is gone from dfo-apis or
 * recorded in `share_cleanup`, and the same write clears `share_write_token`. An edit applies only
 * at the `revision` it was made from, so it cannot overwrite a newer one.
 */
export const libraryArtifact = pgTable(
    'library_artifact',
    {
        id: text('id').primaryKey(),
        slug: text('slug').notNull(),
        publishKey: text('publish_key').notNull(),
        shareId: text('share_id').notNull(),
        shareWriteToken: text('share_write_token'),
        kind: text('kind').notNull(),
        mode: text('mode').notNull(),
        title: text('title').notNull(),
        description: text('description').notNull(),
        contentTitle: text('content_title'),
        content: text('content'),
        sources: jsonb('sources')
            .$type<LibrarySource[]>()
            .notNull()
            .default(sql`'[]'::jsonb`),
        steps: jsonb('steps')
            .$type<LibraryStep[]>()
            .notNull()
            .default(sql`'[]'::jsonb`),
        cardDates: jsonb('card_dates')
            .$type<LibraryCardDates[]>()
            .notNull()
            .default(sql`'[]'::jsonb`),
        cardCites: jsonb('card_cites')
            .$type<LibraryCardCite[]>()
            .notNull()
            .default(sql`'[]'::jsonb`),
        publishedBy: text('published_by').references(() => user.id, { onDelete: 'set null' }),
        publishedAt: timestamp('published_at', { withTimezone: true }).defaultNow().notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
        revision: integer('revision').notNull().default(0),
        withdrawnAt: timestamp('withdrawn_at', { withTimezone: true }),
        replacedBy: text('replaced_by').references((): AnyPgColumn => libraryArtifact.id, {
            onDelete: 'set null',
        }),
    },
    (table) => [
        uniqueIndex('library_artifact_slug_idx').on(table.slug),
        uniqueIndex('library_artifact_publish_key_idx').on(table.publishKey),
        uniqueIndex('library_artifact_share_id_idx').on(table.shareId),
        check(
            'library_artifact_kind',
            sql`${table.kind} IN ('chart', 'table', 'key_number', 'canvas', 'data')`,
        ),
        check('library_artifact_mode', sql`${table.mode} IN ('live', 'snapshot')`),
        check(
            'library_artifact_replaced_by_withdrawn',
            sql`${table.replacedBy} IS NULL OR ${table.withdrawnAt} IS NOT NULL`,
        ),
        check(
            'library_artifact_replaced_by_other',
            sql`${table.replacedBy} IS NULL OR ${table.replacedBy} <> ${table.id}`,
        ),
        index('library_artifact_published_at_idx').on(table.publishedAt.desc()),
    ],
);

export type LibraryArtifactRow = typeof libraryArtifact.$inferSelect;

/** Admins add topics, and publishers pick from them. A label is unique in any case. */
export const libraryTopic = pgTable(
    'library_topic',
    {
        id: text('id').primaryKey(),
        label: text('label').notNull(),
    },
    (table) => [uniqueIndex('library_topic_label_idx').on(sql`lower(${table.label})`)],
);

export const libraryArtifactTopic = pgTable(
    'library_artifact_topic',
    {
        artifactId: text('artifact_id')
            .notNull()
            .references(() => libraryArtifact.id, { onDelete: 'cascade' }),
        topicId: text('topic_id')
            .notNull()
            .references(() => libraryTopic.id, { onDelete: 'cascade' }),
    },
    (table) => [
        primaryKey({ columns: [table.artifactId, table.topicId] }),
        index('library_artifact_topic_topic_idx').on(table.topicId),
    ],
);
