import 'server-only';

import { and, asc, desc, eq, inArray, isNotNull, isNull, like, or, sql } from 'drizzle-orm';
import { cache } from 'react';

import { libraryArtifact, libraryArtifactTopic, libraryTopic } from '../../../db/schema.ts';

import type {
    ArtifactKind,
    ArtifactMode,
    LibraryArtifact,
    LibrarySource,
    LibraryStep,
    Replacement,
    ReplacementChoice,
    WithdrawnArtifact,
} from './artifact.ts';
import { type ArtifactText, freeSlug, slugOf } from './publish.ts';
import type { LibraryCardCite, LibraryCardDates } from '../../../db/schema.ts';

import { db, libraryLookupDb } from '@/lib/db';
import { uuid } from '@/lib/uuid';

/**
 * The Library's artifacts in the website's tables. The writes trust their caller: ./admin.ts checks
 * who asks and narrows what they send. Every read names its columns, so the share's write token
 * reaches only `artifactShare` and stays out of pages and the props they hand the browser.
 */

const topicsOf = async (
    ids: string[],
    executor: Pick<typeof db, 'select'> = db,
): Promise<Map<string, string[]>> => {
    const byArtifact = new Map<string, string[]>();

    if (ids.length === 0) {
        return byArtifact;
    }

    const rows = await executor
        .select({ artifactId: libraryArtifactTopic.artifactId, label: libraryTopic.label })
        .from(libraryArtifactTopic)
        .innerJoin(libraryTopic, eq(libraryTopic.id, libraryArtifactTopic.topicId))
        .where(inArray(libraryArtifactTopic.artifactId, ids))
        .orderBy(asc(libraryTopic.label));

    for (const row of rows) {
        byArtifact.set(row.artifactId, [...(byArtifact.get(row.artifactId) ?? []), row.label]);
    }

    return byArtifact;
};

const ARTIFACT_COLUMNS = {
    id: libraryArtifact.id,
    slug: libraryArtifact.slug,
    shareId: libraryArtifact.shareId,
    kind: libraryArtifact.kind,
    mode: libraryArtifact.mode,
    title: libraryArtifact.title,
    description: libraryArtifact.description,
    contentTitle: libraryArtifact.contentTitle,
    content: libraryArtifact.content,
    sources: libraryArtifact.sources,
    steps: libraryArtifact.steps,
    cardDates: libraryArtifact.cardDates,
    cardCites: libraryArtifact.cardCites,
    publishedAt: libraryArtifact.publishedAt,
    updatedAt: libraryArtifact.updatedAt,
    revision: libraryArtifact.revision,
    withdrawnAt: libraryArtifact.withdrawnAt,
    replacedBy: libraryArtifact.replacedBy,
};

const selectArtifacts = () => db.select(ARTIFACT_COLUMNS).from(libraryArtifact);

type ArtifactRow = Awaited<ReturnType<typeof selectArtifacts>>[number];

const toArtifact = (row: ArtifactRow, topics: string[]): LibraryArtifact => ({
    id: row.id,
    slug: row.slug,
    shareId: row.shareId,
    kind: row.kind as ArtifactKind,
    mode: row.mode as ArtifactMode,
    title: row.title,
    description: row.description,
    contentTitle: row.contentTitle,
    content: row.content,
    sources: row.sources,
    steps: row.steps,
    topics,
    cardDates: row.cardDates,
    cardCites: row.cardCites,
    publishedAt: row.publishedAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    revision: row.revision,
});

const live = isNull(libraryArtifact.withdrawnAt);

export const listArtifacts = async (): Promise<LibraryArtifact[]> => {
    const rows = await selectArtifacts().where(live).orderBy(desc(libraryArtifact.publishedAt));
    const topics = await topicsOf(rows.map((row) => row.id));

    return rows.map((row) => toArtifact(row, topics.get(row.id) ?? []));
};

export const librarySlugs = async (): Promise<string[]> =>
    (await db.select({ slug: libraryArtifact.slug }).from(libraryArtifact).where(live)).map(
        (row) => row.slug,
    );

export type PublishedShare = { slug: string; cardCites: LibraryCardCite[] };

export type ArtifactAtSlug =
    | { status: 'published'; artifact: LibraryArtifact }
    | { status: 'withdrawn'; artifact: WithdrawnArtifact };

/** Null when no artifact ever had the slug. One read per request, however many readers. */
export const artifactBySlug = cache(async (slug: string): Promise<ArtifactAtSlug | null> => {
    const [row] = await selectArtifacts().where(eq(libraryArtifact.slug, slug));

    if (!row) {
        return null;
    }

    if (row.withdrawnAt) {
        return {
            status: 'withdrawn',
            artifact: {
                id: row.id,
                slug: row.slug,
                kind: row.kind as ArtifactKind,
                publishedAt: row.publishedAt.toISOString(),
                withdrawnAt: row.withdrawnAt.toISOString(),
                replacedBy: row.replacedBy,
                replacement: await replacementOf(row.id),
            },
        };
    }

    return {
        status: 'published',
        artifact: toArtifact(row, (await topicsOf([row.id])).get(row.id) ?? []),
    };
});

/** A longer chain, or a loop of withdrawn artifacts, links nowhere. */
export const REPLACEMENT_HOPS = 5;

/** Read on each request, so a replacement withdrawn later hands on to its replacement. */
export const replacementOf = async (id: string): Promise<Replacement | null> => {
    const { rows } = await db.execute<Replacement>(sql`
        with recursive chain (id, replaced_by, withdrawn_at, slug, title, hops) as (
            select dst.id, dst.replaced_by, dst.withdrawn_at, dst.slug, dst.title, 1
              from ${libraryArtifact} src
              join ${libraryArtifact} dst on dst.id = src.replaced_by
             where src.id = ${id}
            union all
            select dst.id, dst.replaced_by, dst.withdrawn_at, dst.slug, dst.title,
                   chain.hops + 1
              from chain
              join ${libraryArtifact} dst on dst.id = chain.replaced_by
             where chain.withdrawn_at is not null and chain.hops < ${REPLACEMENT_HOPS}
        )
        select slug, title from chain where withdrawn_at is null order by hops limit 1
    `);

    return rows[0] ?? null;
};

export const replacementChoices = async (): Promise<ReplacementChoice[]> =>
    db
        .select({ id: libraryArtifact.id, title: libraryArtifact.title })
        .from(libraryArtifact)
        .where(live)
        .orderBy(asc(libraryArtifact.title));

export const isArtifactPublished = async (id: string): Promise<boolean> =>
    (
        await db
            .select({ id: libraryArtifact.id })
            .from(libraryArtifact)
            .where(and(eq(libraryArtifact.id, id), live))
    ).length > 0;

/**
 * Null when no artifact has the share, or the one that does is withdrawn. A share backs at most one
 * artifact (`library_artifact_share_id_idx`). One read per request, on the bounded lookup pool,
 * whose statements stop at 400 ms.
 */
export const publishedSlugOfShare = cache(async (shareId: string): Promise<string | null> => {
    const [row] = await libraryLookupDb
        .select({ slug: libraryArtifact.slug })
        .from(libraryArtifact)
        .where(and(eq(libraryArtifact.shareId, shareId), live));

    return row?.slug ?? null;
});

/** As `publishedSlugOfShare`, with the stored citations. */
export const publishedArtifactOfShare = cache(
    async (shareId: string): Promise<PublishedShare | null> => {
        const [row] = await libraryLookupDb
            .select({ slug: libraryArtifact.slug, cardCites: libraryArtifact.cardCites })
            .from(libraryArtifact)
            .where(and(eq(libraryArtifact.shareId, shareId), live));

        return row ?? null;
    },
);

// Locks both rows until the transaction ends, in id order so two writers lock them in the same
// order, and answers whether `replacedBy` is another artifact on show. A row on show has no
// replacement (the `library_artifact_replaced_by_withdrawn` check), and a pointer is written only
// to a row on show under this lock, so no chain of replacements comes back to where it started.
const lockReplacement = async (
    tx: Tx,
    id: string,
    replacedBy: string,
): Promise<{ self: { withdrawn: boolean } | null; available: boolean }> => {
    const rows = await tx
        .select({ id: libraryArtifact.id, withdrawnAt: libraryArtifact.withdrawnAt })
        .from(libraryArtifact)
        .where(inArray(libraryArtifact.id, [id, replacedBy]))
        .orderBy(asc(libraryArtifact.id))
        .for('update');
    const self = rows.find((row) => row.id === id);
    const target = rows.find((row) => row.id === replacedBy);

    return {
        self: self ? { withdrawn: self.withdrawnAt !== null } : null,
        available: replacedBy !== id && target !== undefined && target.withdrawnAt === null,
    };
};

/** `replacedBy` must be another artifact on show when the write commits. */
export const setReplacement = (
    id: string,
    replacedBy: string | null,
): Promise<{ slug: string } | 'not_found' | 'replacement_unavailable'> =>
    db.transaction(async (tx) => {
        if (replacedBy !== null) {
            const { self, available } = await lockReplacement(tx, id, replacedBy);

            if (!self?.withdrawn) {
                return 'not_found' as const;
            }

            if (!available) {
                return 'replacement_unavailable' as const;
            }
        }

        const [row] = await tx
            .update(libraryArtifact)
            .set({ replacedBy })
            .where(and(eq(libraryArtifact.id, id), isNotNull(libraryArtifact.withdrawnAt)))
            .returning({ slug: libraryArtifact.slug });

        return row ?? ('not_found' as const);
    });

export type PublishTarget = {
    /** An earlier try's artifact. A withdrawn one has no title left, so `title` is empty. */
    earlier: { slug: string; title: string; withdrawn: boolean } | null;
    /** Withdrawn artifacts count. False when `earlier` has the slug. */
    slugHeld: boolean;
};

/** One statement and so one snapshot, so a slug an earlier try has never reads as `slugHeld`. */
export const publishTarget = async (
    publishKey: string,
    slug?: string | null,
): Promise<PublishTarget> => {
    const rows = await db
        .select({
            publishKey: libraryArtifact.publishKey,
            slug: libraryArtifact.slug,
            title: libraryArtifact.title,
            withdrawn: sql<boolean>`${libraryArtifact.withdrawnAt} is not null`,
        })
        .from(libraryArtifact)
        .where(
            slug
                ? or(eq(libraryArtifact.publishKey, publishKey), eq(libraryArtifact.slug, slug))
                : eq(libraryArtifact.publishKey, publishKey),
        );
    const mine = rows.find((row) => row.publishKey === publishKey);

    return {
        earlier: mine ? { slug: mine.slug, title: mine.title, withdrawn: mine.withdrawn } : null,
        slugHeld: !mine && rows.length > 0,
    };
};

export const listTopics = async (): Promise<string[]> =>
    (await db.select({ label: libraryTopic.label }).from(libraryTopic))
        .map((row) => row.label)
        .sort((a, b) => a.localeCompare(b, 'en'));

/** The unique index on `lower(label)` decides, so two adds at once make one topic. */
export const addTopic = async (label: string): Promise<boolean> =>
    (
        await db
            .insert(libraryTopic)
            .values({ id: uuid(), label })
            .onConflictDoNothing()
            .returning({ id: libraryTopic.id })
    ).length > 0;

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

// False when a label is not a topic, and the caller must then roll the transaction back.
const setTopics = async (tx: Tx, artifactId: string, labels: string[]): Promise<boolean> => {
    const topics =
        labels.length > 0
            ? await tx.select().from(libraryTopic).where(inArray(libraryTopic.label, labels))
            : [];

    if (topics.length !== labels.length) {
        return false;
    }

    await tx.delete(libraryArtifactTopic).where(eq(libraryArtifactTopic.artifactId, artifactId));

    if (topics.length > 0) {
        await tx
            .insert(libraryArtifactTopic)
            .values(topics.map((topic) => ({ artifactId, topicId: topic.id })));
    }

    return true;
};

class UnknownTopic extends Error {}

const orUnknownTopic = async <T>(work: Promise<T>): Promise<T | 'unknown_topic'> => {
    try {
        return await work;
    } catch (error) {
        if (error instanceof UnknownTopic) {
            return 'unknown_topic';
        }

        throw error;
    }
};

// Two publishes of one slug at once raise this. Drizzle wraps the driver's error in `cause`.
const isSlugTaken = (error: unknown): boolean =>
    typeof error === 'object' &&
    error !== null &&
    [error, 'cause' in error ? error.cause : null].some(
        (value) =>
            typeof value === 'object' &&
            value !== null &&
            'code' in value &&
            value.code === '23505' &&
            'constraint' in value &&
            value.constraint === 'library_artifact_slug_idx',
    );

export type ArtifactInsert = ArtifactText & {
    publishKey: string;
    slug?: string;
    shareId: string;
    shareWriteToken: string;
    kind: ArtifactKind;
    mode: ArtifactMode;
    sources: LibrarySource[];
    steps: LibraryStep[];
    cardDates: LibraryCardDates[];
    cardCites: LibraryCardCite[];
};

type Inserted =
    | { slug: string; title: string; created: boolean; withdrawn?: boolean }
    | 'unknown_topic'
    | 'slug_taken';

/**
 * A slug counts as taken while any artifact has it, withdrawn ones included. A slug made from the
 * title then gets a number after it, and a chosen one answers `slug_taken`.
 *
 * When an artifact with the same `publishKey` exists, it answers that one with `created: false` and
 * stores nothing, so the share in `input` is the caller's to take down. When another publish takes
 * the slug first, the insert runs again, up to three times.
 */
export const insertArtifact = async (
    input: ArtifactInsert,
    publishedBy: string,
): Promise<Inserted> => {
    for (let attempt = 1; ; attempt += 1) {
        try {
            return await insertOnce(input, publishedBy);
        } catch (error) {
            if (!isSlugTaken(error)) {
                throw error;
            }

            if (attempt === 3) {
                if (input.slug) {
                    return 'slug_taken';
                }

                throw error;
            }
        }
    }
};

const insertOnce = (input: ArtifactInsert, publishedBy: string): Promise<Inserted> =>
    orUnknownTopic(
        db.transaction(async (tx): Promise<Inserted> => {
            const { topics, slug: chosen, ...fields } = input;
            let slug: string;

            if (chosen) {
                // The holder may be an earlier try of this publish, which the insert below answers.
                const [holder] = await tx
                    .select({ publishKey: libraryArtifact.publishKey })
                    .from(libraryArtifact)
                    .where(eq(libraryArtifact.slug, chosen));

                if (holder && holder.publishKey !== input.publishKey) {
                    return 'slug_taken';
                }

                slug = chosen;
            } else {
                const base = slugOf(input.title);
                const taken = await tx
                    .select({ slug: libraryArtifact.slug })
                    .from(libraryArtifact)
                    .where(like(libraryArtifact.slug, `${base}%`));

                slug = freeSlug(base, new Set(taken.map((row) => row.slug)));
            }

            const id = uuid();

            // When a publish with this key commits first, this insert waits for it and does
            // nothing.
            const [made] = await tx
                .insert(libraryArtifact)
                .values({ id, slug, publishedBy, ...fields })
                .onConflictDoNothing({ target: libraryArtifact.publishKey })
                .returning({ slug: libraryArtifact.slug });

            if (!made) {
                const [first] = await tx
                    .select({
                        slug: libraryArtifact.slug,
                        title: libraryArtifact.title,
                        withdrawnAt: libraryArtifact.withdrawnAt,
                    })
                    .from(libraryArtifact)
                    .where(eq(libraryArtifact.publishKey, input.publishKey));

                return {
                    slug: first.slug,
                    title: first.title,
                    created: false,
                    withdrawn: first.withdrawnAt !== null,
                };
            }

            if (!(await setTopics(tx, id, topics))) {
                throw new UnknownTopic();
            }

            return { slug, title: input.title, created: true };
        }),
    );

/**
 * Applies only while the row is at `revision`, and answers `artifact_changed` otherwise. The slug
 * stays, since the URL is what readers cite. `updated_at` moves only when a text field changes, so
 * the page's "Text updated" means the text changed.
 */
export const updateArtifact = (
    id: string,
    { topics, ...fields }: ArtifactText,
    revision: number,
): Promise<
    { slug: string; revision: number } | 'not_found' | 'artifact_changed' | 'unknown_topic'
> =>
    orUnknownTopic(
        db.transaction(async (tx) => {
            const [row] = await tx
                .update(libraryArtifact)
                .set({
                    ...fields,
                    // The right side reads the row as it was before this update.
                    updatedAt: sql`case
                        when (${libraryArtifact.title}, ${libraryArtifact.description},
                              ${libraryArtifact.contentTitle}, ${libraryArtifact.content})
                             is distinct from
                             (${fields.title}::text, ${fields.description}::text,
                              ${fields.contentTitle}::text, ${fields.content}::text)
                        then now()
                        else ${libraryArtifact.updatedAt}
                    end`,
                    revision: sql`${libraryArtifact.revision} + 1`,
                })
                .where(
                    and(eq(libraryArtifact.id, id), live, eq(libraryArtifact.revision, revision)),
                )
                .returning({ slug: libraryArtifact.slug, revision: libraryArtifact.revision });

            if (!row) {
                const [held] = await tx
                    .select({ id: libraryArtifact.id })
                    .from(libraryArtifact)
                    .where(and(eq(libraryArtifact.id, id), live));

                return held ? ('artifact_changed' as const) : ('not_found' as const);
            }

            if (!(await setTopics(tx, id, topics))) {
                throw new UnknownTopic();
            }

            return row;
        }),
    );

export const artifactText = (
    id: string,
): Promise<(ArtifactText & { revision: number; mode: ArtifactMode; shareId: string }) | null> =>
    // One snapshot, so the topics belong to the revision read beside them.
    db.transaction(
        async (tx) => {
            const [row] = await tx
                .select({
                    title: libraryArtifact.title,
                    description: libraryArtifact.description,
                    contentTitle: libraryArtifact.contentTitle,
                    content: libraryArtifact.content,
                    revision: libraryArtifact.revision,
                    mode: libraryArtifact.mode,
                    shareId: libraryArtifact.shareId,
                })
                .from(libraryArtifact)
                .where(and(eq(libraryArtifact.id, id), live));

            return row
                ? {
                      ...row,
                      mode: row.mode as ArtifactMode,
                      topics: (await topicsOf([id], tx)).get(id) ?? [],
                  }
                : null;
        },
        { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );

export type ArtifactShare = { slug: string; shareId: string; shareWriteToken: string };

/** Null once the row has no token. Only the withdrawal reads the token. */
export const artifactShare = async (id: string): Promise<ArtifactShare | null> => {
    const [row] = await db
        .select({
            slug: libraryArtifact.slug,
            shareId: libraryArtifact.shareId,
            shareWriteToken: libraryArtifact.shareWriteToken,
        })
        .from(libraryArtifact)
        .where(and(eq(libraryArtifact.id, id), isNotNull(libraryArtifact.shareWriteToken)));

    return row?.shareWriteToken ? { ...row, shareWriteToken: row.shareWriteToken } : null;
};

export const isShareHeld = async (shareId: string): Promise<boolean> =>
    (
        await db
            .select({ id: libraryArtifact.id })
            .from(libraryArtifact)
            .where(and(eq(libraryArtifact.shareId, shareId), live))
    ).length > 0;

export const isArtifactWithdrawn = async (id: string): Promise<boolean> =>
    (
        await db
            .select({ id: libraryArtifact.id })
            .from(libraryArtifact)
            .where(and(eq(libraryArtifact.id, id), isNotNull(libraryArtifact.withdrawnAt)))
    ).length > 0;

/**
 * Withdraws an artifact and drops its share token. Call it only once the share is gone from
 * dfo-apis or its `share_cleanup` record has committed, since the token is the only way to take the
 * share down again.
 *
 * The `library_artifact_erase_withdrawn` trigger erases the text, sources, steps and topics of any
 * row written with `withdrawn_at` set, so every writer erases, an older release's included.
 *
 * The slug stays taken, so a cited URL keeps naming this artifact. The publish key makes a retried
 * publish answer `artifact_withdrawn`.
 *
 * A `replacedBy` that is not on show when the withdrawal commits is left out and the withdrawal
 * goes ahead, since the share is settled by then: `replacement` is `refused`, and an admin names
 * another from the withdrawn page.
 *
 * Answers `not_found` for a row whose token is gone. A withdrawn row that has a token keeps its
 * first withdrawal date.
 */
export const withdrawArtifact = (
    id: string,
    replacedBy: string | null = null,
): Promise<{ slug: string; replacement: 'set' | 'none' | 'refused' } | 'not_found'> =>
    db.transaction(async (tx) => {
        const available =
            replacedBy !== null && (await lockReplacement(tx, id, replacedBy)).available;
        const [row] = await tx
            .update(libraryArtifact)
            .set({
                withdrawnAt: sql`coalesce(${libraryArtifact.withdrawnAt}, now())`,
                shareWriteToken: null,
                replacedBy: available ? replacedBy : null,
            })
            .where(and(eq(libraryArtifact.id, id), isNotNull(libraryArtifact.shareWriteToken)))
            .returning({ slug: libraryArtifact.slug });

        if (!row) {
            return 'not_found' as const;
        }

        return {
            slug: row.slug,
            replacement: replacedBy === null ? 'none' : available ? 'set' : 'refused',
        } as const;
    });
