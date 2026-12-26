/**
 * The search page's permalink: `?q=` is the query text; when the user has
 * edited one or more parts (a slot, the dates, an added criterion, a picked
 * candidate), every part's latest edit travels along as `?s=`, deflated and
 * base64url'd, so a refresh (or a pasted link) replays the same edits instead
 * of falling back to the raw text.
 *
 * The v2 reader restores the decoded state through the site's dedicated route.
 * The v1 reader runs the base query and replays its edits in a second request.
 */

import { asRecord } from '../asRecord.ts';
import { readBoundedText } from '../proxy/boundedBody.ts';
import { isAssumptions } from './searchShareRequest.ts';
import type { DatasetIdentityEntry, DatasetParsedEntry } from './types';

const PREFIX_DEFLATE = 'd.';
const PREFIX_PLAIN = 'p.';

/** The Search API bounds the decoded request at 64 KiB. */
export const PERMALINK_LIMIT = 64 * 1024;
export const ENCODED_PERMALINK_LIMIT = 4 * Math.ceil((PERMALINK_LIMIT + 128) / 3) + 2;

const toBase64Url = (bytes: Uint8Array): string => {
    // Chunked: a spread of a large array blows the call stack.
    let binary = '';

    for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }

    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const fromBase64Url = (text: string): Uint8Array => {
    const padded = text
        .replace(/-/g, '+')
        .replace(/_/g, '/')
        .padEnd(Math.ceil(text.length / 4) * 4, '=');

    return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
};

const pipe = async (bytes: Uint8Array, stream: ReadableWritablePair<Uint8Array, BufferSource>) => {
    const out = new Blob([bytes as BlobPart]).stream().pipeThrough(stream);

    return new Uint8Array(await new Response(out).arrayBuffer());
};

export const encodeSearchState = async (input: unknown): Promise<string> => {
    const raw = new TextEncoder().encode(JSON.stringify(input));

    if (typeof CompressionStream === 'undefined') {
        return PREFIX_PLAIN + toBase64Url(raw);
    }

    try {
        return PREFIX_DEFLATE + toBase64Url(await pipe(raw, new CompressionStream('deflate-raw')));
    } catch {
        return PREFIX_PLAIN + toBase64Url(raw);
    }
};

const decodeState = async <T>(text: string, bounded: boolean): Promise<T | null> => {
    const compressed = text.startsWith(PREFIX_DEFLATE);

    if (
        (!compressed && !text.startsWith(PREFIX_PLAIN)) ||
        (bounded && (text.length > ENCODED_PERMALINK_LIMIT || !/^[dp]\.[A-Za-z0-9_-]+$/.test(text)))
    ) {
        return null;
    }

    try {
        const input = fromBase64Url(text.slice(2));
        if (bounded && !compressed && input.byteLength > PERMALINK_LIMIT) return null;

        const stream = new Blob([input as BlobPart]).stream();
        const decoded = compressed
            ? stream.pipeThrough(new DecompressionStream('deflate-raw'))
            : stream;
        const body = bounded
            ? await readBoundedText(decoded, PERMALINK_LIMIT, { fatal: true })
            : await new Response(decoded).text();

        return body === null ? null : (JSON.parse(body) as T);
    } catch {
        return null;
    }
};

export const decodeSearchState = <T = unknown>(text: string): Promise<T | null> =>
    decodeState<T>(text, false);

// ---------------------------------------------------------------------------
// `?s=` payload: the raw query plus every part's latest edit.
// ---------------------------------------------------------------------------

/** Self-contained: an identity entry's identity and a parsed entry's part
 *  carry every input the door needs, so a stored edit replays regardless of what the fresh query returns. Guards a
 *  stale replay: an edit only replays when the freshly-run query's part at
 *  this index still asks the same base variable it did when recorded.
 *  Otherwise it's skipped with a one-line note. */
export interface PermalinkEdit {
    part: number;
    variableText: string | null;
    entry: DatasetIdentityEntry | DatasetParsedEntry;
}

/** `?s=` payload: the raw query plus every part's latest edit, in part
 *  order. On load the page runs `query`, then, right after its `response`
 *  event (not `done`, not serially), builds one `entries` list from those
 *  fresh parts with every edit applied as an override at its own index, and
 *  posts it once through `dataset_resubmit` (useSearchRun.ts's `replay`). A
 *  link with edits costs two engine round trips on open, regardless of how
 *  many parts were edited. */
export interface PermalinkState {
    query: string;
    edits: PermalinkEdit[];
}

export const encodePermalinkState = (state: PermalinkState): Promise<string> =>
    encodeSearchState(state);

/** An older identity-only link decodes unchanged. Any other landed kind is
 *  dropped rather than failing the whole ?s= payload. */
const isReplayableEditEntryKind = (kind: unknown): kind is PermalinkEdit['entry']['entry_kind'] =>
    kind === 'identity' || kind === 'parsed';

/** An identity entry as a link stores it: the edit's identity, groups,
 *  operations and assumptions. Its origin, asked and excluded sources are
 *  left out, since the replay takes them from the reloaded part's own entry
 *  (`buildReplayPlan`). A link stored before the door derived membership
 *  from the identity also carries the base it was edited from and the
 *  StatVars it served, which the door refuses. The entry's `assumptions`
 *  echo survives as stored, [] included, when Search would take it. A list
 *  it would refuse is dropped, and the replay then posts the reloaded part's
 *  own list. */
export const replayableEntry = (entry: PermalinkEdit['entry']): PermalinkEdit['entry'] => {
    if (entry.entry_kind !== 'identity') return entry;

    const { variable_text, identity, entity_groups, operations, assumptions } = entry;

    return {
        entry_kind: 'identity',
        variable_text,
        identity,
        ...(entity_groups ? { entity_groups } : {}),
        ...(operations ? { operations } : {}),
        ...(isAssumptions(assumptions) ? { assumptions } : {}),
    };
};

export const decodePermalinkState = async (text: string): Promise<PermalinkState | null> => {
    const decoded = await decodeSearchState<PermalinkState>(text);
    if (!decoded) return null;

    const edits = Array.isArray(decoded.edits)
        ? decoded.edits
              .filter((edit) => isReplayableEditEntryKind(edit?.entry?.entry_kind))
              .map((edit) => ({ ...edit, entry: replayableEntry(edit.entry) }))
        : [];

    return { ...decoded, edits };
};

/** Reads the whole edited link. Any unusable edit invalidates the restore. */
export const decodeRestorablePermalink = async (text: string): Promise<PermalinkState | null> => {
    const state = asRecord(await decodeState(text, true));

    if (
        typeof state?.query !== 'string' ||
        !state.query.trim() ||
        !Array.isArray(state.edits) ||
        state.edits.length === 0 ||
        state.edits.length > 32
    ) {
        return null;
    }

    const edits: PermalinkEdit[] = [];
    const positions = new Set<number>();

    for (const raw of state.edits) {
        const edit = asRecord(raw);
        const entry = asRecord(edit?.entry);

        if (
            typeof edit?.part !== 'number' ||
            !Number.isSafeInteger(edit.part) ||
            edit.part < 0 ||
            edit.part > 31 ||
            positions.has(edit.part) ||
            (typeof edit.variableText !== 'string' && edit.variableText !== null) ||
            !entry ||
            !isReplayableEditEntryKind(entry.entry_kind) ||
            (entry.entry_kind === 'identity'
                ? !asRecord(entry.identity) || typeof entry.variable_text !== 'string'
                : !asRecord(entry.part) || typeof asRecord(entry.part)?.variable_text !== 'string')
        ) {
            return null;
        }

        positions.add(edit.part);
        edits.push({
            part: edit.part,
            variableText: edit.variableText,
            entry: replayableEntry(entry as PermalinkEdit['entry']),
        });
    }

    return { query: state.query, edits };
};
