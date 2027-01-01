import { relations } from 'drizzle-orm';
import {
    boolean,
    index,
    integer,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
} from 'drizzle-orm/pg-core';

export const user = pgTable('user', {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    email: text('email').notNull().unique(),
    emailVerified: boolean('email_verified').default(false).notNull(),
    image: text('image'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
        .defaultNow()
        .$onUpdate(() => /* @__PURE__ */ new Date())
        .notNull(),
    // Set when the account's deletion begins, so no share token is stored for it after.
    deletingAt: timestamp('deleting_at', { withTimezone: true }),
    // The `user_components_deleted` trigger reads it when the row is deleted.
    componentsDeletedAt: timestamp('components_deleted_at', { withTimezone: true }),
    // Calls per window for API keys. Null is the deployment default (RATE_LIMIT_KEYED).
    apiRateLimit: integer('api_rate_limit'),
    // API calls per UTC day over all keys. Null is the default (API_KEY_DAILY_LIMIT).
    apiDailyLimit: integer('api_daily_limit'),
});

export const session = pgTable(
    'session',
    {
        id: text('id').primaryKey(),
        expiresAt: timestamp('expires_at').notNull(),
        token: text('token').notNull().unique(),
        createdAt: timestamp('created_at').defaultNow().notNull(),
        updatedAt: timestamp('updated_at')
            .$onUpdate(() => /* @__PURE__ */ new Date())
            .notNull(),
        ipAddress: text('ip_address'),
        userAgent: text('user_agent'),
        userId: text('user_id')
            .notNull()
            .references(() => user.id, { onDelete: 'cascade' }),
    },
    (table) => [index('session_userId_idx').on(table.userId)],
);

export const account = pgTable(
    'account',
    {
        id: text('id').primaryKey(),
        accountId: text('account_id').notNull(),
        providerId: text('provider_id').notNull(),
        userId: text('user_id')
            .notNull()
            .references(() => user.id, { onDelete: 'cascade' }),
        accessToken: text('access_token'),
        refreshToken: text('refresh_token'),
        idToken: text('id_token'),
        accessTokenExpiresAt: timestamp('access_token_expires_at'),
        refreshTokenExpiresAt: timestamp('refresh_token_expires_at'),
        scope: text('scope'),
        password: text('password'),
        createdAt: timestamp('created_at').defaultNow().notNull(),
        updatedAt: timestamp('updated_at')
            .$onUpdate(() => /* @__PURE__ */ new Date())
            .notNull(),
    },
    (table) => [index('account_userId_idx').on(table.userId)],
);

export const verification = pgTable(
    'verification',
    {
        id: text('id').primaryKey(),
        identifier: text('identifier').notNull(),
        value: text('value').notNull(),
        expiresAt: timestamp('expires_at').notNull(),
        createdAt: timestamp('created_at').defaultNow().notNull(),
        updatedAt: timestamp('updated_at')
            .defaultNow()
            .$onUpdate(() => /* @__PURE__ */ new Date())
            .notNull(),
    },
    (table) => [index('verification_identifier_idx').on(table.identifier)],
);

/**
 * Two differences from the plugin's schema: deleting a `user` deletes its keys, and the index on
 * `key`, the SHA-256 of the key, is unique.
 */
export const apikey = pgTable(
    'apikey',
    {
        id: text('id').primaryKey(),
        configId: text('config_id').default('default').notNull(),
        name: text('name'),
        start: text('start'),
        referenceId: text('reference_id')
            .notNull()
            .references(() => user.id, { onDelete: 'cascade' }),
        prefix: text('prefix'),
        key: text('key').notNull(),
        refillInterval: integer('refill_interval'),
        refillAmount: integer('refill_amount'),
        lastRefillAt: timestamp('last_refill_at'),
        enabled: boolean('enabled').default(true),
        rateLimitEnabled: boolean('rate_limit_enabled').default(true),
        rateLimitTimeWindow: integer('rate_limit_time_window'),
        rateLimitMax: integer('rate_limit_max'),
        requestCount: integer('request_count').default(0),
        remaining: integer('remaining'),
        lastRequest: timestamp('last_request'),
        expiresAt: timestamp('expires_at'),
        createdAt: timestamp('created_at').notNull(),
        updatedAt: timestamp('updated_at').notNull(),
        permissions: text('permissions'),
        metadata: text('metadata'),
        // Calls per UTC day for this key. Null is no cap for the key.
        dailyLimit: integer('daily_limit'),
        // Shown as in `dfo_k_RCd…Qjsd`. Null for keys made before the column.
        tail: text('tail'),
    },
    (table) => [
        index('apikey_configId_idx').on(table.configId),
        index('apikey_referenceId_idx').on(table.referenceId),
        uniqueIndex('apikey_key_idx').on(table.key),
    ],
);

export const userRelations = relations(user, ({ many }) => ({
    sessions: many(session),
    accounts: many(account),
}));

export const sessionRelations = relations(session, ({ one }) => ({
    user: one(user, {
        fields: [session.userId],
        references: [user.id],
    }),
}));

export const accountRelations = relations(account, ({ one }) => ({
    user: one(user, {
        fields: [account.userId],
        references: [user.id],
    }),
}));
