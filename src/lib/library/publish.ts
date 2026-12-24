/**
 * What a publisher sends to put a Studio output in the Library, or to change
 * one that is there, and the rules it is held to. Pure, so the Studio's
 * dialog, the artifact page's dialog and the routes share them (the routes
 * are in ./admin.ts).
 *
 * The body arrives from the network, so each field is narrowed before use and
 * the first one that fails is named by its JSON pointer.
 */

import type {
    ArtifactKind,
    LibraryCardCite,
    LibraryCardCredit,
    LibrarySource,
    LibraryStep,
} from './artifact.ts';
import { shownCardsOf } from '../chat/canvas.ts';
import type { SavedConversation } from '../chat/history.ts';
import type { ShareMode, StudioShareRequest } from '../chat/shareMode.ts';
import { pruneForShare } from '../chat/sharePrune.ts';
import { sourcePath } from '../sources/url.ts';
import type { PanelView } from '../studio/descriptionBlocks.ts';

export const LIMITS = {
    title: 140,
    description: 600,
    contentTitle: 140,
    content: 8000,
    topic: 40,
    topics: 12,
    sources: 30,
    steps: 30,
    line: 300,
    slug: 80,
} as const;

/** The fields a publisher writes, in the publish and the edit dialogs. */
export type ArtifactText = {
    title: string;
    description: string;
    contentTitle: string | null;
    content: string | null;
    /** Topic labels, each one of the Library's topics. */
    topics: string[];
};

/** What the Library shows, the canvas or one card of it. */
export type PublishedShare = {
    kind: 'canvas' | 'card';
    conversation: SavedConversation;
    /** The card's id, for a card. */
    cardId?: string;
    mode: ShareMode;
};

/**
 * The body of `POST /api/library/artifacts`. `publishKey` is a random UUID
 * the publisher makes once per artifact and mode and sends again on every
 * try, so a publish whose answer was lost makes no second artifact. The
 * server makes the share from `share`, and reads the artifact's kind, mode,
 * sources and steps from the cards that share shows.
 */
export type PublishInput = ArtifactText & {
    publishKey: string;
    /** The artifact's address in `slugOf` form. Without it the server makes
     *  one from the title. */
    slug?: string;
    share: PublishedShare;
};

/** A publish as the route reads it. `share` is checked for its kind alone,
 *  and the share route's reader (`readStudioShareRequest`) reads the rest. */
export type PublishRequest = {
    text: ArtifactText;
    publishKey: string;
    /** The slug the publisher chose, or null to make one from the title. */
    slug: string | null;
    share: Record<string, unknown> & { kind: 'canvas' | 'card' };
};

export type Read<T> = { ok: true; value: T } | { ok: false; pointer: string; detail: string };

const PUBLISH_KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The bar the Library's list params join their values with (./artifact.ts),
// which a topic's label and a source's name therefore leave out.
const SEPARATOR = '|';

const squeeze = (text: string): string => text.trim().replace(/[ \t]+/g, ' ');

const refuse = (pointer: string, detail: string) => ({ ok: false as const, pointer, detail });

/** A topic's label as it is stored: trimmed, single-spaced. Null when it is
 *  empty or too long. */
export const topicLabel = (raw: unknown): string | null => {
    if (typeof raw !== 'string') {
        return null;
    }

    const label = squeeze(raw.replace(/\s+/g, ' '));

    return label.length > 0 && label.length <= LIMITS.topic && !label.includes(SEPARATOR)
        ? label
        : null;
};

// A required line of text within `max`.
const line = (raw: unknown, max: number): string | null => {
    if (typeof raw !== 'string') {
        return null;
    }

    const text = squeeze(raw.replace(/\s+/g, ' '));

    return text.length > 0 && text.length <= max ? text : null;
};

// Required text within `max` whose line breaks are kept.
const paragraphs = (raw: unknown, max: number): string | null => {
    if (typeof raw !== 'string') {
        return null;
    }

    const text = raw.trim();

    return text.length > 0 && text.length <= max ? text : null;
};

// Optional text, where null or blank reads as none. `false` marks text that
// is not a string or runs past `max`.
const optional = (raw: unknown, max: number, lines: boolean): string | null | false => {
    if (raw === null || raw === undefined) {
        return null;
    }

    if (typeof raw !== 'string') {
        return false;
    }

    const text = lines ? raw.trim() : squeeze(raw.replace(/\s+/g, ' '));

    if (text.length > max) {
        return false;
    }

    return text || null;
};

// A source's page, which is an outside https page or the source's page on
// this site.
const sourceUrl = (raw: unknown): string | null | false => {
    if (raw === null || raw === undefined) {
        return null;
    }

    if (typeof raw !== 'string' || raw.length > 500) {
        return false;
    }

    if (raw.startsWith('/data/sources/') && !raw.includes('//')) {
        return raw;
    }

    return URL.canParse(raw) && new URL(raw).protocol === 'https:' ? raw : false;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The fields a publisher writes, narrowed, or the first one at fault by its
 * JSON pointer with the sentence to show. The edit route reads its body
 * with it, the publish route the text of its body, and the dialogs check
 * their fields with it before they send them.
 */
export const readArtifactText = (body: unknown): Read<ArtifactText> => {
    if (!isRecord(body)) {
        return refuse('', 'Send a JSON object.');
    }

    const title = line(body.title, LIMITS.title);

    if (!title) {
        return refuse('/title', `Give it a title of 1 to ${LIMITS.title} characters.`);
    }

    const description = paragraphs(body.description, LIMITS.description);

    if (!description) {
        return refuse(
            '/description',
            `Give it a description of 1 to ${LIMITS.description} characters.`,
        );
    }

    const contentTitle = optional(body.contentTitle, LIMITS.contentTitle, false);

    if (contentTitle === false) {
        return refuse(
            '/contentTitle',
            `Keep the content title to ${LIMITS.contentTitle} characters.`,
        );
    }

    const content = optional(body.content, LIMITS.content, true);

    if (content === false) {
        return refuse('/content', `Keep the content to ${LIMITS.content} characters.`);
    }

    const raw = body.topics ?? [];

    if (!Array.isArray(raw) || raw.length > LIMITS.topics) {
        return refuse('/topics', `Pick up to ${LIMITS.topics} topics.`);
    }

    const topics = raw.map(topicLabel);

    if (topics.some((topic) => topic === null)) {
        return refuse('/topics', 'A topic is not one of the Library’s.');
    }

    return {
        ok: true,
        value: {
            title,
            description,
            contentTitle: content ? contentTitle : null,
            content,
            topics: [...new Set(topics as string[])],
        },
    };
};

/**
 * A chosen slug: null when there is none (the body's `slug` absent or
 * null), which leaves the server to make one from the title, or a slug
 * already in `slugOf` form. The publish route
 * reads the body's `slug` with it, and the Publish tab checks its URL field
 * with it before sending.
 */
export const readSlug = (raw: unknown): Read<string | null> => {
    if (raw === undefined || raw === null) {
        return { ok: true, value: null };
    }

    return typeof raw === 'string' && raw !== '' && slugOf(raw) === raw
        ? { ok: true, value: raw }
        : refuse(
              '/slug',
              `Give it a URL of 1 to ${LIMITS.slug} lower-case letters, digits and single hyphens.`,
          );
};

/** An edit's body: the text and topics, and the revision they were read at
 *  (`LibraryArtifact.revision`). */
export type ArtifactEdit = { text: ArtifactText; revision: number };

/** Reads an edit: the text as `readArtifactText` reads it, and `revision`, a
 *  whole number from 0. */
export const readEdit = (body: unknown): Read<ArtifactEdit> => {
    const text = readArtifactText(body);

    if (!text.ok) {
        return text;
    }

    const revision = isRecord(body) ? body.revision : undefined;

    return typeof revision === 'number' && Number.isSafeInteger(revision) && revision >= 0
        ? { ok: true, value: { text: text.value, revision } }
        : refuse('/revision', 'Send the revision the text was loaded at.');
};

/**
 * The `replacedBy` of a withdrawal or of a later change to it: the id of the
 * artifact the withdrawn one's address links to, or null for none.
 * `undefined` is an empty body, which a withdrawal reads as none. A body
 * must be a JSON object, and with `required`, as a later change sends, it
 * must hold `replacedBy`, null to clear it. A withdrawal's body may leave
 * the member out.
 */
export const readReplacement = (
    body: unknown,
    { required = false }: { required?: boolean } = {},
): Read<string | null> => {
    if (body === undefined && !required) {
        return { ok: true, value: null };
    }

    if (!isRecord(body)) {
        return refuse('', 'Send a JSON object.');
    }

    if (!('replacedBy' in body)) {
        return required
            ? refuse('/replacedBy', 'Name the replacement by its id, or send null to clear it.')
            : { ok: true, value: null };
    }

    const raw = body.replacedBy;

    if (raw === null) {
        return { ok: true, value: null };
    }

    return typeof raw === 'string' && raw.length > 0 && raw.length <= 64
        ? { ok: true, value: raw }
        : refuse('/replacedBy', 'Name the replacement by its id.');
};

/**
 * The publish key's slot in the Publish tab: one key per artifact picked,
 * mode and chosen slug (`readSlug`'s value, null while the slug follows the
 * title). A retry with all three unchanged sends the key again, so a publish
 * whose answer was lost makes no second artifact. A changed slug gets a new
 * key, so the retry is not answered with an artifact under the old one.
 */
export const publishKeySlot = (picked: string, mode: string, slug: string | null): string =>
    JSON.stringify([picked, mode, slug]);

/** The body of a publish, or the first field at fault. A conversation
 *  share is not an artifact, so `share.kind` is `canvas` or `card`. */
export const readPublish = (body: unknown): Read<PublishRequest> => {
    const text = readArtifactText(body);

    if (!text.ok || !isRecord(body)) {
        return text.ok ? refuse('', 'Send a JSON object.') : text;
    }

    if (typeof body.publishKey !== 'string' || !PUBLISH_KEY.test(body.publishKey)) {
        return refuse('/publishKey', 'The publish has no key.');
    }

    const slug = readSlug(body.slug);

    if (!slug.ok) {
        return slug;
    }

    const share = body.share;

    if (!isRecord(share) || (share.kind !== 'canvas' && share.kind !== 'card')) {
        return refuse('/share/kind', 'Publish a canvas or one card of it.');
    }

    return {
        ok: true,
        value: {
            text: text.value,
            publishKey: body.publishKey,
            slug: slug.value,
            share: { ...share, kind: share.kind },
        },
    };
};

/**
 * The cards a publish of `request` shows, in its canvas's order
 * (`shownCardsOf`). The share
 * it makes holds the same widgets in the same order with the same canvas
 * fields (`studioShareBody`), so its page reads its data cards back in this
 * order (`shownDataCardIds`).
 */
export const publishedCards = ({
    saved,
    kind,
    cardId,
}: Pick<StudioShareRequest, 'saved' | 'kind' | 'cardId'>) =>
    shownCardsOf({ kind, saved: pruneForShare(saved, kind, cardId) });

/**
 * The artifact's kind: `canvas` for a canvas, and for one card the card's
 * own kind. `shown` is the cards the share shows. Null for a card that is
 * not a chart, a table or a key number, which leaves a text card out.
 */
export const publishedKind = (
    shareKind: 'canvas' | 'card',
    shown: readonly { kind: string }[],
): Exclude<ArtifactKind, 'data'> | null => {
    if (shareKind === 'canvas') {
        return 'canvas';
    }

    const [card] = shown;
    const kind = shown.length === 1 ? card.kind : null;

    return kind === 'chart' || kind === 'table' || kind === 'key_number' ? kind : null;
};

// Lower-case ASCII words joined by single hyphens, with no length limit.
const slugWords = (text: string): string =>
    text
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-');

/**
 * The title as the artifact's address: lower-case ASCII words joined by
 * hyphens, at most 80 characters. A title with no letter or digit in it
 * reads `artifact`. A slug is its own `slugOf`.
 */
export const slugOf = (title: string): string =>
    slugWords(title)
        .slice(0, LIMITS.slug)
        .replace(/^-+|-+$/g, '') || 'artifact';

/** `base`, or `base-2`, `base-3`… the first that `taken` does not hold. */
export const freeSlug = (base: string, taken: ReadonlySet<string>): string => {
    if (!taken.has(base)) {
        return base;
    }

    let count = 2;

    while (taken.has(`${base}-${count}`)) {
        count += 1;
    }

    return `${base}-${count}`;
};

const clip = (text: string, max: number): string =>
    squeeze(text.replace(/\s+/g, ' ')).slice(0, max);

/** A source's name as the Library keeps it, which a list param can carry.
 *  The cut end is trimmed, so a kept name reads back unchanged and a drawn
 *  credit's name compares with a stored one through it. */
export const sourceName = (name: string): string =>
    clip(name.replaceAll(SEPARATOR, '/'), LIMITS.line).trimEnd();

/**
 * How the Library cites one published card titled `title`. A card whose
 * description gives a citation (`cite`) keeps it, with the day its data was
 * read where it states one, and any other card keeps
 * its own title. Every card keeps the names of the sources its panel view
 * lists, each once, for its citation (`cardCitations` in ./citation.ts), and the
 * sources it credits as its drawn copy credits them (`credited`, from
 * `cardCreditsOf`), each once by key and name, for the embed's source line
 * when the card cannot be drawn. `computed` marks a card DFO computed. Each
 * value is cut to the Library's limits, a name as `sourceName` cuts it. The
 * credits keep every source, as the drawn card's line credits every source.
 */
export const publishedCite = (
    title: string,
    view: PanelView | null,
    cite: { text: string; title: string; retrieved?: string } | null,
    credited: {
        sources: readonly { key: string; name: string; licence: string | null }[];
        computed: boolean;
    } | null,
): LibraryCardCite => {
    const text = cite ? clip(cite.text, LIMITS.line) : '';
    const dataset = cite ? clip(cite.title, LIMITS.line) : '';
    const sources = [...new Set((view?.sources ?? []).map((source) => sourceName(source.name)))]
        .filter(Boolean)
        .slice(0, LIMITS.sources);
    const credits = new Map<string, LibraryCardCredit>();

    for (const { key, name, licence } of credited?.sources ?? []) {
        const kept = sourceName(name);
        const stated = licence ? clip(licence, LIMITS.line) : '';

        const id = JSON.stringify([key, kept]);

        if (key && kept && !credits.has(id)) {
            credits.set(id, stated ? { key, name: kept, licence: stated } : { key, name: kept });
        }
    }

    const facts = {
        credits: [...credits.values()],
        ...(credited?.computed ? { computed: true as const } : {}),
    };

    if (text && dataset) {
        return {
            text,
            title: dataset,
            ...(cite?.retrieved ? { retrieved: cite.retrieved } : {}),
            ...facts,
        };
    }

    return { sources, title: clip(title, LIMITS.line), ...facts };
};

/**
 * The citations an artifact stores (`cardCites`): one for each id of `ids`,
 * the data cards its share's page shows in page order (`shownDataCardIds`),
 * each `citeOf` the card of `cards`, the publisher's cards, with that id,
 * and naming it as `card`. The embed text reads a card's citation by its
 * id (`storedCreditsOf` in src/lib/share/storedCredits.ts), so the order
 * `cards` come in does not decide which card a citation credits. An id none
 * of `cards` holds gets no citation, so the publish refuses cards that
 * `sameCardIds` rejects before it stores these.
 */
export const keyedCites = <Card extends { id: string }>(
    ids: readonly string[],
    cards: readonly Card[],
    citeOf: (card: Card) => LibraryCardCite,
): LibraryCardCite[] => {
    const byId = new Map(cards.map((card) => [card.id, card]));

    return ids.flatMap((id) => {
        const card = byId.get(id);

        return card ? [{ ...citeOf(card), card: id }] : [];
    });
};

/**
 * Whether `cardIds`, the ids of the publisher's data cards, name each of
 * `ids`, the data cards its share's page shows (`shownDataCardIds`), exactly
 * once, in any order. When they do not, `keyedCites` would store no
 * citation for a shown card, so the publish refuses them (`cards_mismatch`).
 */
export const sameCardIds = (ids: readonly string[], cardIds: readonly string[]): boolean => {
    const shown = new Set(ids);

    return (
        shown.size === ids.length &&
        new Set(cardIds).size === cardIds.length &&
        cardIds.length === ids.length &&
        cardIds.every((id) => shown.has(id))
    );
};

/**
 * Runs `create`, which makes the share at dfo-apis, only when `cardIds` pass
 * `sameCardIds` against `ids`. Null when they do not, with `create` never
 * called, so a mismatch leaves no share behind.
 */
export const createIfCardsMatch = async <Created>(
    ids: readonly string[],
    cardIds: readonly string[],
    create: () => Promise<Created>,
): Promise<Created | null> => (sameCardIds(ids, cardIds) ? create() : null);

/**
 * What the Library copies from the cards an artifact of `kind` shows, which
 * is every source they credit, each once by name, and, for an artifact of
 * one card, the steps it was made by, each with its verb and object as
 * the card's info panel names them and their joined `title`. A canvas has no steps of its own.
 * Each value is cut to the Library's limits, and a source page that is
 * neither https nor a source page of this site is left out.
 */
export const publishedFacts = (
    kind: ArtifactKind,
    views: readonly PanelView[],
): { sources: LibrarySource[]; steps: LibraryStep[] } => {
    const sources = new Map<string, LibrarySource>();

    for (const view of views) {
        for (const source of view.sources) {
            const name = sourceName(source.name);

            if (name && !sources.has(name)) {
                const url = sourceUrl(source.url ?? (source.page ? sourcePath(source.page) : null));

                sources.set(name, { name, url: url || null });
            }
        }
    }

    const [only] = views;
    const made =
        kind !== 'canvas' && views.length === 1 && only.kind === 'described' ? only.made : null;

    return {
        sources: [...sources.values()].slice(0, LIMITS.sources),
        steps: (made?.steps ?? [])
            .map((step) => ({
                title: clip(step.verb ? `${step.verb} ${step.object}` : step.object, LIMITS.line),
                verb: step.verb ? clip(step.verb, LIMITS.line) || null : null,
                object: clip(step.object, LIMITS.line),
                detail: step.detail ? clip(step.detail, LIMITS.line * 4) || null : null,
            }))
            .filter((step) => step.title)
            .slice(0, LIMITS.steps),
    };
};
