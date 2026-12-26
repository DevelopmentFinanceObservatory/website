import { makeShare } from '@/lib/chat/shareStore';
import { searchApiBase } from '@/lib/searchApi';
import { registerDefinitions } from '../registerDefinitions.ts';
import { searchSharePayload, type Captured } from '../searchSharePayload.ts';
import type { SearchShareMode, SearchSharePart } from '../searchShareRequest.ts';
import { captureShareSnapshot } from '../snapshot.ts';
import { versionsEnabled } from '../versionsSetting.ts';

// A capture runs inside a server request, so its poll gets a short
// deadline; a capture still running past it throws like any other capture
// failure, and POST /api/share answers 502 `platform_refused` without
// storing a link that cannot open.
const CAPTURE_POLL_DEADLINE_MS = 50_000;
const capture = (part: SearchSharePart) =>
    captureShareSnapshot({
        versions: versionsEnabled(),
        base: searchApiBase(),
        specId: part.specId,
        definition: part.definition,
        principal: process.env.DFO_PRINCIPAL,
        pollDeadlineMs: CAPTURE_POLL_DEADLINE_MS,
    });

export const createSearchShare = async (
    incoming: Headers,
    userId: string | null,
    mode: SearchShareMode,
    query: string,
    parts: SearchSharePart[],
): Promise<{ id: string }> => {
    const ordered = [...parts].sort((a, b) => a.partIndex - b.partIndex);
    // Two parts can fold onto one dataset: register / capture each once.
    const distinct = [...new Map(ordered.map((part) => [part.specId, part])).values()];
    const capturedBySpec = new Map<string, Captured>();

    if (mode === 'snapshot') {
        const results = await Promise.all(distinct.map(capture));

        distinct.forEach((part, index) => capturedBySpec.set(part.specId, results[index]!));
    } else {
        await registerDefinitions({
            base: searchApiBase(),
            definitions: distinct.map((part) => part.definition),
        });
    }

    return makeShare(incoming, userId, {
        kind: 'search',
        latest: mode === 'live',
        title: query,
        cards: [],
        payload: searchSharePayload(
            query,
            ordered.map((part) => ({ part, captured: capturedBySpec.get(part.specId) ?? null })),
        ),
    });
};
