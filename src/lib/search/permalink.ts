/**
 * The search page's permalink: `?q=` is the query text. Once the user has edited a part, every
 * part's latest edit goes along as `?s=`, deflated and base64url'd, so a refresh or a pasted link
 * replays the edits.
 */

import { asRecord } from '../asRecord.ts';
import { readBoundedText } from '../proxy/boundedBody.ts';
import { isAssumptions } from './assumptions.ts';
import type { DatasetIdentityEntry, DatasetParsedEntry } from './types';

const PREFIX_DEFLATE = 'd.';

/** The Search API bounds the decoded request at 64 KiB. */
export const PERMALINK_LIMIT = 64 * 1024;
export const ENCODED_PERMALINK_LIMIT = 4 * Math.ceil((PERMALINK_LIMIT + 128) / 3) + 2;

const fromBase64Url = (text: string): Uint8Array => {
    const padded = text
        .replace(/-/g, '+')
        .replace(/_/g, '/')
        .padEnd(Math.ceil(text.length / 4) * 4, '=');

    return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
};

const decodeState = async (text: string): Promise<unknown> => {
    const compressed = text.startsWith(PREFIX_DEFLATE);

    if (text.length > ENCODED_PERMALINK_LIMIT || !/^[dp]\.[A-Za-z0-9_-]+$/.test(text)) {
        return null;
    }

    try {
        const input = fromBase64Url(text.slice(2));
        if (!compressed && input.byteLength > PERMALINK_LIMIT) return null;

        const stream = new Blob([input as BlobPart]).stream();
        const decoded = compressed
            ? stream.pipeThrough(new DecompressionStream('deflate-raw'))
            : stream;
        const body = await readBoundedText(decoded, PERMALINK_LIMIT, { fatal: true });

        return body === null ? null : JSON.parse(body);
    } catch {
        return null;
    }
};

export interface PermalinkEdit {
    part: number;
    variableText: string | null;
    entry: DatasetIdentityEntry | DatasetParsedEntry;
}

export interface PermalinkState {
    query: string;
    edits: PermalinkEdit[];
}

const isReplayableEditEntryKind = (kind: unknown): kind is PermalinkEdit['entry']['entry_kind'] =>
    kind === 'identity' || kind === 'parsed';

/**
 * Older links also have the base the edit was made from and the StatVars it served, which Search
 * refuses. The entry's `assumptions` survive as stored, [] included, when Search would take them,
 * and a list it would refuse is dropped.
 */
const replayableEntry = (entry: PermalinkEdit['entry']): PermalinkEdit['entry'] => {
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

/** Any unusable edit invalidates the whole restore. */
export const decodeRestorablePermalink = async (text: string): Promise<PermalinkState | null> => {
    const state = asRecord(await decodeState(text));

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
