/** The dialogs' calls to /api/library. Each answers with its value or the sentence to show. */

import { asRecord } from '../asRecord.ts';
import { limitsText, PAGE_LIMITS_CODE } from '../components/pageLimits.ts';
import {
    CARDS_REFUSED_CODE,
    DATA_WITHDRAWN_CODE,
    refusedCardsText,
} from '../components/refusedCards.ts';
import type { ArtifactText, PublishInput } from './publish.ts';
import { readShareAnswer, type SharedCard, withdrawalText } from '../studio/shareDialog.ts';

export type Answer<T> = { ok: true; value: T } | { ok: false; detail: string; problem: unknown };

const call = async <T>(
    path: string,
    init: RequestInit | undefined,
    fallback: string,
): Promise<Answer<T>> => {
    try {
        const response = await fetch(path, {
            cache: 'no-store',
            ...init,
            headers: init?.body ? { 'content-type': 'application/json' } : undefined,
        });
        const body: unknown = response.status === 204 ? null : await response.json();

        if (response.ok) {
            return { ok: true, value: body as T };
        }

        const detail =
            typeof body === 'object' && body !== null && 'detail' in body ? body.detail : null;

        return {
            ok: false,
            detail: typeof detail === 'string' ? detail : fallback,
            problem: body,
        };
    } catch {
        return { ok: false, detail: fallback, problem: null };
    }
};

const send = (method: string, body: unknown): RequestInit => ({
    method,
    body: JSON.stringify(body),
});

export const loadTopics = () =>
    call<{ topics: string[] }>('/api/library/topics', undefined, 'The topics did not load.');

export const addTopic = (label: string) =>
    call<{ topics: string[] }>(
        '/api/library/topics',
        send('POST', { label }),
        'The topic was not added. Try again.',
    );

export const publishArtifact = (input: PublishInput) =>
    call<{ slug: string; title: string }>(
        '/api/library/artifacts',
        send('POST', input),
        'It was not published. Try again.',
    );

export const isArtifactWithdrawnRefusal = (problem: unknown): boolean =>
    asRecord(problem)?.['code'] === 'artifact_withdrawn';

/** Its key already made a page of other cards, so the next try needs a new one. */
export const isKeyReusedRefusal = (problem: unknown): boolean =>
    asRecord(problem)?.['code'] === 'idempotency_key_reused';

export const isSlugTakenRefusal = (problem: unknown): boolean =>
    asRecord(problem)?.['code'] === 'slug_taken';

export type EvergreenField = 'title' | 'description' | 'contentTitle' | 'content';

/** `start` and `end` index the field as the server stores it, after `readArtifactText`. */
export type EvergreenError = {
    field: EvergreenField;
    start: number;
    end: number;
    quote: string;
    kind: string;
    reason: string;
};

/** `evergreen_check_refused` is a refusal of the text, which a retry would not mend. */
export type EvergreenAnswer =
    | {
          code: 'not_evergreen';
          fix: string;
          errors: EvergreenError[];
          warnings: EvergreenWarning[];
      }
    | { code: 'evergreen_too_long'; field: EvergreenField; detail: string }
    | { code: 'evergreen_check_unavailable' }
    | { code: 'evergreen_check_refused' };

const EVERGREEN_FIELDS: readonly EvergreenField[] = [
    'title',
    'description',
    'contentTitle',
    'content',
];

const fieldOf = (pointer: unknown): EvergreenField | null => {
    const name = typeof pointer === 'string' ? pointer.replace(/^\//, '') : null;

    return EVERGREEN_FIELDS.find((field) => field === name) ?? null;
};

/** The text was accepted, and the sentence may state something a data update can change. */
export type EvergreenWarning = {
    field: EvergreenField;
    start: number;
    end: number;
    quote: string;
    kind: string;
};

export const readEvergreenWarnings = (body: unknown): EvergreenWarning[] => {
    const entries: unknown = asRecord(body)?.['warnings'];

    return Array.isArray(entries)
        ? entries.flatMap((entry: unknown): EvergreenWarning[] => {
              const record = asRecord(entry);
              const field = fieldOf(record?.['pointer']);
              const { start, end, quote, kind } = record ?? {};

              return field !== null &&
                  typeof start === 'number' &&
                  typeof end === 'number' &&
                  typeof quote === 'string' &&
                  typeof kind === 'string'
                  ? [{ field, start, end, quote, kind }]
                  : [];
          })
        : [];
};

export const readRevision = (body: unknown): number | null => {
    const revision = asRecord(body)?.['revision'];

    return typeof revision === 'number' && Number.isInteger(revision) ? revision : null;
};

const readEvergreenError = (entry: unknown): EvergreenError | null => {
    const record = asRecord(entry);
    const field = fieldOf(record?.['pointer']);
    const { start, end, quote, kind, reason } = record ?? {};

    if (
        field === null ||
        typeof start !== 'number' ||
        typeof end !== 'number' ||
        typeof quote !== 'string' ||
        typeof kind !== 'string' ||
        typeof reason !== 'string'
    ) {
        return null;
    }

    return { field, start, end, quote, kind, reason };
};

/** Null when no entry reads as a sentence of a known field, so the caller shows `detail`. */
export const readEvergreenAnswer = (problem: unknown): EvergreenAnswer | null => {
    const body = asRecord(problem);

    switch (body?.['code']) {
        case 'evergreen_too_long': {
            // Read from the pointer and `detail` alone, so the limit's fields are not needed.
            const field = fieldOf(body['pointer']);
            const detail = body['detail'];

            return field && typeof detail === 'string'
                ? { code: 'evergreen_too_long', field, detail }
                : null;
        }
        case 'evergreen_check_unavailable':
            return { code: 'evergreen_check_unavailable' };
        case 'evergreen_check_refused':
            return { code: 'evergreen_check_refused' };
        case 'not_evergreen': {
            const entries: unknown = body['errors'];
            const errors = Array.isArray(entries)
                ? entries.flatMap((entry: unknown) => readEvergreenError(entry) ?? [])
                : [];
            const fix = body['detail'];

            return errors.length > 0 && typeof fix === 'string'
                ? { code: 'not_evergreen', fix, errors, warnings: readEvergreenWarnings(body) }
                : null;
        }
        default:
            return null;
    }
};

/** A refusal belongs to the value that was sent, so it applies only while the two match. */
export const sameField = (
    submitted: ArtifactText,
    current: ArtifactText,
    field: EvergreenField,
): boolean => (submitted[field] ?? '') === (current[field] ?? '');

export const isArtifactChangedRefusal = (problem: unknown): boolean =>
    asRecord(problem)?.['code'] === 'artifact_changed';

export type StoredText = { text: ArtifactText; revision: number };

const isText = (value: unknown): value is string => typeof value === 'string';
const isTextOrNull = (value: unknown): value is string | null =>
    value === null || typeof value === 'string';

export const readStored = (body: unknown): StoredText | null => {
    const { title, description, contentTitle, content, topics, revision } = asRecord(body) ?? {};

    return isText(title) &&
        isText(description) &&
        isTextOrNull(contentTitle) &&
        isTextOrNull(content) &&
        Array.isArray(topics) &&
        topics.every(isText) &&
        typeof revision === 'number' &&
        Number.isInteger(revision)
        ? { text: { title, description, contentTitle, content, topics }, revision }
        : null;
};

export const readLatest = (problem: unknown): StoredText | null =>
    isArtifactChangedRefusal(problem) ? readStored(asRecord(problem)?.['latest']) : null;

/** An empty optional field matches a missing one, and topics match whatever their order. */
export const differingFields = (
    draft: ArtifactText,
    latest: ArtifactText,
): (keyof ArtifactText)[] => {
    const topics = (text: ArtifactText) => [...text.topics].sort().join('\n');
    const fields: (keyof ArtifactText)[] = [
        'title',
        'description',
        'topics',
        'contentTitle',
        'content',
    ];

    return fields.filter((field) =>
        field === 'topics' ? topics(draft) !== topics(latest) : !sameField(draft, latest, field),
    );
};

export type EditMerge = {
    text: ArtifactText;
    /** Fields both sides changed. `text` has them as in `mine` until the editor picks. */
    conflicts: EvergreenField[];
};

/** Topics merge one by one, so they never conflict. */
export const mergeEdit = (
    base: ArtifactText,
    mine: ArtifactText,
    theirs: ArtifactText,
): EditMerge => {
    const conflicts: EvergreenField[] = [];

    const pick = <F extends EvergreenField>(field: F): ArtifactText[F] => {
        if (sameField(mine, base, field)) {
            return theirs[field];
        }

        if (!sameField(theirs, base, field) && !sameField(mine, theirs, field)) {
            conflicts.push(field);
        }

        return mine[field];
    };

    const kept = (topic: string) => {
        const inMine = mine.topics.includes(topic);

        return inMine === theirs.topics.includes(topic) ? inMine : !base.topics.includes(topic);
    };

    const text: ArtifactText = {
        title: pick('title'),
        description: pick('description'),
        contentTitle: pick('contentTitle'),
        content: pick('content'),
        topics: [...new Set([...mine.topics, ...theirs.topics])].filter(kept),
    };

    return { text, conflicts };
};

export const evergreenFailureText = (answer: EvergreenAnswer): string | null => {
    switch (answer.code) {
        case 'evergreen_check_unavailable':
            return 'The text check is not available right now. Try again in a few seconds.';
        case 'evergreen_check_refused':
            return 'The check refused this text. Shorten or simplify it, then try again.';
        default:
            return null;
    }
};

const AS_SNAPSHOT = 'Publish it as a snapshot.';

/**
 * The share refusals read as the Share dialog words them (`withdrawalText`), with the way out a
 * publisher has: a live share over the card cap, or with cards that cannot show live data, can go
 * as a snapshot. `cards` name the blocked ones, and `single` is a publish of one card.
 */
export const publishRefusalText = (
    problem: unknown,
    detail: string,
    cards: readonly SharedCard[],
    single: boolean,
): string => {
    if (isArtifactWithdrawnRefusal(problem)) {
        return 'This was published and then withdrawn. Publish it again to make a new page.';
    }

    if (isSlugTakenRefusal(problem)) {
        return 'Another artifact uses this URL. Choose a different one.';
    }

    const answer = readShareAnswer(false, problem);
    const refusal = 'refusal' in answer ? answer.refusal : null;

    switch (refusal?.code) {
        case 'live_too_many_cards':
            return `${withdrawalText({ reason: 'limit', limit: refusal.limit, count: refusal.count }, single)} ${AS_SNAPSHOT}`;
        case 'live_cards_blocked': {
            const blocked = cards.filter((card) => refusal.cardIds.includes(card.id));

            return `${withdrawalText({ reason: 'cards', cards: blocked }, single)} ${AS_SNAPSHOT}`;
        }
        case PAGE_LIMITS_CODE:
            return `A published page cannot keep everything shown here. ${limitsText(refusal.limits)} Change this on the canvas, then publish again.`;
        case CARDS_REFUSED_CODE:
            return refusedCardsText(refusal, false);
        case 'share_limit':
            return "This network has made today's links. Try again tomorrow.";
        case DATA_WITHDRAWN_CODE:
            return 'Data behind this page was withdrawn, so it cannot be published.';
        case 'payload_too_large':
        case 'share_refused':
            return 'This cannot be published as it stands.';
        default:
            return detail;
    }
};

const editBody = (text: ArtifactText, revision: number) => ({ ...text, revision });

export const editArtifact = (id: string, text: ArtifactText, revision: number) =>
    call<{ slug: string; revision: number }>(
        `/api/library/artifacts/${encodeURIComponent(id)}`,
        send('PATCH', editBody(text, revision)),
        'The changes were not saved. Try again.',
    );

export const loadStored = async (id: string): Promise<Answer<StoredText>> => {
    const answer = await call<unknown>(
        `/api/library/artifacts/${encodeURIComponent(id)}`,
        undefined,
        'The latest version did not load. Try again.',
    );

    if (!answer.ok) {
        return answer;
    }

    const stored = readStored(answer.value);

    return stored
        ? { ok: true, value: stored }
        : { ok: false, detail: 'The latest version did not load. Try again.', problem: null };
};

/** Its replacement was withdrawn meanwhile. */
export const withdrawnWithoutReplacement = (problem: unknown): string | null => {
    const record = asRecord(problem);
    const slug = record?.['slug'];

    return record?.['code'] === 'withdrawn_without_replacement' && typeof slug === 'string'
        ? slug
        : null;
};

export const deleteArtifact = (id: string, replacedBy: string | null = null) =>
    call<null>(
        `/api/library/artifacts/${encodeURIComponent(id)}`,
        replacedBy ? send('DELETE', { replacedBy }) : { method: 'DELETE' },
        'It was not deleted. Try again.',
    );

export const replaceArtifact = (id: string, replacedBy: string | null) =>
    call<{ slug: string }>(
        `/api/library/artifacts/${encodeURIComponent(id)}/replacement`,
        send('PUT', { replacedBy }),
        'The replacement was not saved. Try again.',
    );
