/* eslint-disable @typescript-eslint/no-explicit-any -- request bodies are validated field by field below */
import type { SavedConversation } from './history.ts';
import { problem, requestInvalidProblem } from '../proxy/problem.ts';
import type { ShareKind } from './sharePrune.ts';

/**
 * Read the mode only through `isLiveStudioShare` and `searchShareMode`: a Studio share with no
 * stored mode is a snapshot, and a search share with none is live. No database or path-alias
 * dependency, so `node --test` imports it.
 */

export type ShareMode = 'live' | 'snapshot';

export type StudioShareKind = Exclude<ShareKind, 'search'>;

const MODES: ShareMode[] = ['live', 'snapshot'];

export const STUDIO_KINDS: StudioShareKind[] = ['conversation', 'canvas', 'card'];

// A conversation share has the chat, which is written once.
const LIVE_KINDS: string[] = ['canvas', 'card'] satisfies StudioShareKind[];

export const isStudioKind = (kind: string): kind is StudioShareKind =>
    (STUDIO_KINDS as string[]).includes(kind);

export const isLiveStudioShare = (row: { kind: string; mode: string | null }): boolean =>
    LIVE_KINDS.includes(row.kind) && row.mode === 'live';

export const searchShareMode = (mode: string | null): ShareMode =>
    mode === 'snapshot' ? 'snapshot' : 'live';

export type StudioShareRequest = {
    kind: StudioShareKind;
    mode: ShareMode;
    saved: SavedConversation;
    cardId?: string;
};

/** A request that names no mode asks for a snapshot. */
export const readStudioShareRequest = (body: any): StudioShareRequest | Response => {
    const saved = body?.conversation;

    if (
        typeof body?.kind !== 'string' ||
        !isStudioKind(body.kind) ||
        !saved ||
        typeof saved.id !== 'string' ||
        !Array.isArray(saved.widgets) ||
        (body.kind === 'card' && typeof body.cardId !== 'string')
    ) {
        return requestInvalidProblem(
            'The body needs a kind, a conversation with an id and widgets, and a cardId for a card.',
        );
    }

    const mode: unknown = body.mode ?? 'snapshot';

    if (!(MODES as unknown[]).includes(mode)) {
        return requestInvalidProblem('The mode is `live` or `snapshot`.', '/mode');
    }

    if (mode === 'live' && !LIVE_KINDS.includes(body.kind)) {
        return problem({
            status: 400,
            code: 'live_unsupported_kind',
            detail: 'Only a canvas or a card can be a live share.',
            retryable: false,
        });
    }

    return { kind: body.kind, mode: mode as ShareMode, saved, cardId: body.cardId };
};

export const shareCreateProps = (created: {
    id: string;
    kind: ShareKind;
    mode: ShareMode;
}): { shareId: string; kind: ShareKind; mode: ShareMode } => ({
    shareId: created.id,
    kind: created.kind,
    mode: created.mode,
});
