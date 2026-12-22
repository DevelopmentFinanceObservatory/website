/**
 * The copy a page shows in draft mode, to an editor previewing it in the
 * Studio's Presentation tool (docs/design/cms.md, decision 10). Each render in
 * draft mode reads every document with a Viewer token (SANITY_READ_TOKEN): its
 * draft where it has one, else its published version. The copy in memory
 * (copy.ts) is left as it is.
 *
 * Sanity appends invisible characters to each text it answers with, which the
 * overlay (DraftPreview/VisualEditing.tsx) reads to open the text's field. The checks read
 * each document without them, so a limit counts what the editor typed, and the
 * copy a document passes with takes back the characters of each text
 * (`marked`). A document or an item that fails shows its published version, and
 * the preview names its field and the reason (`DraftCopy.refused`).
 */

import 'server-only';

import { type ClientPerspective, createClient, type SanityClient } from '@sanity/client';
import { stegaClean } from '@sanity/client/stega';

import {
    API_VERSION,
    COLLECTION_MINIMUM,
    type CollectionType,
    type Copies,
    type DocumentId,
    documentOf,
    type Items,
    itemsOf,
    type Read,
    readDocument,
    readItem,
    type Refusal,
    SITE_COPY_QUERY,
} from './content.ts';
import { READ_TIMEOUT_MS } from './copy.ts';
import type { CmsConfig } from './setting.ts';

/** A document or an item whose draft fails its reader, or a collection with
 *  fewer items that pass than the site needs (`document` is its type). */
export type DraftRefusal = Refusal & { document: string };

export type DraftCopy = {
    copies: Copies;
    refused: DraftRefusal[];
    /** Whether the drafts could not be read, so `copies` is the copy in
     *  memory. */
    unread: boolean;
};

/** A client that reads drafts with the Viewer token, or null without one. The
 *  preview route checks the Studio's secret through it. */
export const draftClient = (
    sanity: CmsConfig | null,
    env: Record<string, string | undefined> = process.env,
): SanityClient | null => {
    const token = env.SANITY_READ_TOKEN?.trim();

    return sanity && token
        ? createClient({
              ...sanity,
              apiVersion: API_VERSION,
              useCdn: false,
              token,
              perspective: 'drafts',
              timeout: READ_TIMEOUT_MS,
              // The overlay opens a text's field in the Studio it runs in, so
              // the address Sanity writes into the characters needs no host.
              stega: { enabled: true, studioUrl: '/' },
          })
        : null;
};

/** The view of the dataset the Studio's perspective menu picked, which the
 *  preview route and the overlay keep in a cookie: `published`, `drafts`, or
 *  releases stacked over the drafts, as `rName,drafts`. Anything else reads
 *  the drafts. */
export const perspectiveOf = (value: string | undefined): ClientPerspective => {
    if (!value || !/^[\w-]+(?:,[\w-]+)*$/.test(value) || value.split(',').includes('raw')) {
        return 'drafts';
    }

    return value === 'published' || value === 'drafts' ? value : value.split(',');
};

/** Every document the site reads, as `perspective` shows it, with the
 *  characters on each text. It rejects on an answer that is not a list and
 *  after READ_TIMEOUT_MS. */
export const readDrafts = async (
    client: SanityClient,
    perspective: ClientPerspective = 'drafts',
): Promise<unknown[]> => {
    const answer: unknown = await client.fetch(
        SITE_COPY_QUERY,
        {},
        { perspective, signal: AbortSignal.timeout(READ_TIMEOUT_MS) },
    );

    if (!Array.isArray(answer)) {
        throw new Error('Sanity answered without a list of documents');
    }

    return answer;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

// The copy's fields the site uses as an address, a date, an id, or a search,
// or writes into a page's metadata, where the characters break it.
const UNMARKED = new Set([
    'key',
    'kind',
    'seo',
    'tabTitle',
    'queries',
    'prompts',
    'contactEmail',
    'shareImage',
    'alt',
    'date',
    'updated',
    'asOf',
]);

const unmarked = (field: string): boolean => UNMARKED.has(field) || /href$/i.test(field);

/** The characters Sanity appended to `value`, a text it answered with, and
 *  the text as typed and trimmed, or null for a value without them. */
const markerOf = (value: unknown): { text: string; marker: string } | null => {
    if (typeof value !== 'string') {
        return null;
    }

    const typed = stegaClean(value);

    return value !== typed && typed.trim() && value.startsWith(typed)
        ? { text: typed.trim(), marker: value.slice(typed.length) }
        : null;
};

/** The characters Sanity appended to each text of `document`, by the text as
 *  typed and trimmed. The first of two equal texts keeps its characters. */
const markersOf = (value: unknown, markers = new Map<string, string>()): Map<string, string> => {
    const own = markerOf(value);

    if (own) {
        if (!markers.has(own.text)) {
            markers.set(own.text, own.marker);
        }
    } else if (Array.isArray(value)) {
        value.forEach((item) => markersOf(item, markers));
    } else if (isRecord(value)) {
        Object.values(value).forEach((item) => markersOf(item, markers));
    }

    return markers;
};

/**
 * `copy` with each of its texts followed by the characters Sanity appended to
 * the same text in `document`, which the copy was read from. A text takes the
 * characters of the field at its own path when that field holds the text,
 * else of the first field that does, so two fields of equal text each open
 * their own where the copy keeps the document's path. A text the reader changed, or one of the
 * UNMARKED fields, keeps none.
 */
export const marked = <T>(copy: T, document: unknown): T => {
    const markers = markersOf(document);
    const mark = (value: unknown, source: unknown): unknown => {
        if (typeof value === 'string') {
            const own = markerOf(source);

            return (
                value +
                (own?.text === value.trim() ? own.marker : (markers.get(value.trim()) ?? ''))
            );
        }

        if (Array.isArray(value)) {
            return value.map((item, index) =>
                mark(item, Array.isArray(source) ? source[index] : undefined),
            );
        }

        return isRecord(value)
            ? Object.fromEntries(
                  Object.entries(value).map(([field, item]) => [
                      field,
                      unmarked(field)
                          ? item
                          : mark(item, isRecord(source) ? source[field] : undefined),
                  ]),
              )
            : value;
    };

    // `mark` keeps the shape of what it is given.
    return mark(copy, document) as T;
};

/**
 * The copy of `drafts`, Sanity's answer with the characters on each text, with
 * each document or item that fails its reader at its version in `published`.
 * An item that fails without a published version stays off the page, and a
 * collection with fewer items that pass than COLLECTION_MINIMUM shows as
 * published.
 */
export const draftCopies = (published: Copies, drafts: unknown[]): DraftCopy => {
    const refused: DraftRefusal[] = [];
    const taken = <Copy>(id: string, document: unknown, read: Read<Copy>): Copy | null => {
        if (read.ok) {
            return marked(read.copy, document);
        }

        refused.push({ document: id, ...read.refusal });

        return null;
    };
    const singleton = <Id extends DocumentId>(id: Id): Copies[Id] => {
        const document = documentOf(drafts, id);

        return taken(id, document, readDocument(id, stegaClean(document))) ?? published[id];
    };
    const items = <Type extends CollectionType>(type: Type): Items[Type][] => {
        const before = new Map(published[type].map((item) => [item.key, item]));
        const next = itemsOf(drafts, type).flatMap((document) => {
            const item =
                taken(document._id, document, readItem(type, stegaClean(document))) ??
                before.get(document._id);

            return item ? [item] : [];
        });

        if (next.length < COLLECTION_MINIMUM[type]) {
            refused.push({ document: type, field: 'document', reason: 'missing' });

            return published[type];
        }

        return next;
    };

    return {
        copies: {
            homePage: singleton('homePage'),
            aboutPage: singleton('aboutPage'),
            aiPolicyPage: singleton('aiPolicyPage'),
            publicationsPage: singleton('publicationsPage'),
            studioPage: singleton('studioPage'),
            dataPage: singleton('dataPage'),
            sourcesPage: singleton('sourcesPage'),
            roadmapPage: singleton('roadmapPage'),
            libraryPage: singleton('libraryPage'),
            navigation: singleton('navigation'),
            siteSettings: singleton('siteSettings'),
            publication: items('publication'),
        },
        refused,
        unread: false,
    };
};

/** The path and query of the page `address` names, an address or a path, for
 *  the preview routes' redirects, with one leading slash, so it cannot name
 *  another host. An address that names no path, such as `mailto:`, or that
 *  does not parse leads home. */
export const sitePath = (address: string | null | undefined): string => {
    const page = URL.parse(address ?? '/', 'http://site');

    return page?.pathname.startsWith('/')
        ? `${page.pathname.replace(/^\/+/, '/')}${page.search}`
        : '/';
};
