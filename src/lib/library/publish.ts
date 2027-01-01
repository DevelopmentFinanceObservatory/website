/**
 * What a publisher sends to publish or change a Library artifact, and the rules it is held to.
 * Pure, so the dialogs and the routes share them. The body arrives from the network, so each field
 * is narrowed before use and the first one that fails is named by its JSON pointer.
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

export type ArtifactText = {
    title: string;
    description: string;
    contentTitle: string | null;
    content: string | null;
    topics: string[];
};

export type PublishedShare = {
    kind: 'canvas' | 'card';
    conversation: SavedConversation;
    cardId?: string;
    mode: ShareMode;
};

/**
 * The body of `POST /api/library/artifacts`. `publishKey` is a random UUID made once per artifact
 * and mode and sent again on every try, so a publish whose answer was lost makes no second
 * artifact.
 */
export type PublishInput = ArtifactText & {
    publishKey: string;
    /** In `slugOf` form. Without it the server makes one from the title. */
    slug?: string;
    share: PublishedShare;
};

/** `share` is checked for its kind alone, and `readStudioShareRequest` reads the rest. */
export type PublishRequest = {
    text: ArtifactText;
    publishKey: string;
    slug: string | null;
    share: Record<string, unknown> & { kind: 'canvas' | 'card' };
};

export type Read<T> = { ok: true; value: T } | { ok: false; pointer: string; detail: string };

const PUBLISH_KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// List params join values with a bar (./artifact.ts), so labels and names leave it out.
const SEPARATOR = '|';

const squeeze = (text: string): string => text.trim().replace(/[ \t]+/g, ' ');

const refuse = (pointer: string, detail: string) => ({ ok: false as const, pointer, detail });

export const topicLabel = (raw: unknown): string | null => {
    if (typeof raw !== 'string') {
        return null;
    }

    const label = squeeze(raw.replace(/\s+/g, ' '));

    return label.length > 0 && label.length <= LIMITS.topic && !label.includes(SEPARATOR)
        ? label
        : null;
};

const line = (raw: unknown, max: number): string | null => {
    if (typeof raw !== 'string') {
        return null;
    }

    const text = squeeze(raw.replace(/\s+/g, ' '));

    return text.length > 0 && text.length <= max ? text : null;
};

const paragraphs = (raw: unknown, max: number): string | null => {
    if (typeof raw !== 'string') {
        return null;
    }

    const text = raw.trim();

    return text.length > 0 && text.length <= max ? text : null;
};

// Null or blank reads as none. `false` marks text that is not a string or runs past `max`.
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

/** The dialogs and the routes both check with it, so they agree. */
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

/** Null when absent. A chosen slug must already be in `slugOf` form. */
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

export type ArtifactEdit = { text: ArtifactText; revision: number };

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
 * `undefined` is an empty body, which reads as no replacement. With `required`, the body must have
 * `replacedBy`, null to clear it.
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
 * A changed slug gets a new key, so the retry is not answered with an artifact under the old one.
 */
export const publishKeySlot = (picked: string, mode: string, slug: string | null): string =>
    JSON.stringify([picked, mode, slug]);

/** A conversation share is not an artifact, so `share.kind` is `canvas` or `card`. */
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

/** In the canvas's order, in which the share's page reads its data cards back. */
export const publishedCards = ({
    saved,
    kind,
    cardId,
}: Pick<StudioShareRequest, 'saved' | 'kind' | 'cardId'>) =>
    shownCardsOf({ kind, saved: pruneForShare(saved, kind, cardId) });

/** Null for a text card, which the Library has no kind for. */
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

const slugWords = (text: string): string =>
    text
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-');

/** A title with no letter or digit reads `artifact`. `slugOf` leaves a slug unchanged. */
export const slugOf = (title: string): string =>
    slugWords(title)
        .slice(0, LIMITS.slug)
        .replace(/^-+|-+$/g, '') || 'artifact';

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

/** The cut end is trimmed, so a kept name reads back unchanged. */
export const sourceName = (name: string): string =>
    clip(name.replaceAll(SEPARATOR, '/'), LIMITS.line).trimEnd();

/**
 * How the Library cites one published card. `credited` is for the embed's source line when the card
 * cannot be drawn, and keeps every source, as the drawn card's line does. Each value is cut to the
 * Library's limits.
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
 * One for each id of `ids`, the data cards the share's page shows in page order, so the order
 * `cards` come in does not decide which card a citation credits. An id none of `cards` has gets no
 * citation, so refuse cards that `sameCardIds` rejects first.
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

export const sameCardIds = (ids: readonly string[], cardIds: readonly string[]): boolean => {
    const shown = new Set(ids);

    return (
        shown.size === ids.length &&
        new Set(cardIds).size === cardIds.length &&
        cardIds.length === ids.length &&
        cardIds.every((id) => shown.has(id))
    );
};

/** Null on a mismatch, with `create` never called, so a mismatch leaves no share behind. */
export const createIfCardsMatch = async <Created>(
    ids: readonly string[],
    cardIds: readonly string[],
    create: () => Promise<Created>,
): Promise<Created | null> => (sameCardIds(ids, cardIds) ? create() : null);

/** A source page that is neither https nor on this site is left out. */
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
