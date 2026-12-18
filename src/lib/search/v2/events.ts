/**
 * The search usage events (docs/analytics.md) for a v2 run, with the names
 * and run fields v1 sends (searchEvents.ts): `search.query` or
 * `search.empty` when a base run answers, `search.edit` when an action on a
 * part answers, `search.error` when either fails, `search.abandon` when one
 * is left in flight, and `search.studio_handoff`'s answer props.
 *
 * A v2 answer holds fewer of the props v1 describes an answer with. Each
 * definite part gives its dataset id to `specIds`; `measures` holds `-` per
 * entry, since a v2 part names no measure token, and each `resolved` entry
 * is empty, since a v2 part carries none of v1's StatVar, entity and source
 * counts or its hashed identity. `operations` are the verbs of the parts'
 * `steps`. A refused part gives its question as `variableText` and its
 * refusal's code as `reason`, with no entity terms. A settle carries no
 * `engineMs`, `byStep` or `timedOut`, which the v2 stream does not send.
 *
 * No runtime imports beyond the event limits, so `node --test` imports it
 * directly.
 */

import { fitsProps, MAX_LIST_IDS, NO_ID } from '../../events/limits.ts';
import type { AbandonReason, EditKind, SearchSource } from '../searchEvents.ts';
import type { HandoffTrigger } from '../studioHandoff.ts';

import type { Answer, AnswerStatus, Part } from './types.ts';

const MAX_QUERY = 500;
const MAX_TERM = 100;
const MAX_SPEC_ID = 64;

const clip = (text: string, max: number): string => {
    const clipped = text.slice(0, max);

    return /[\uD800-\uDBFF]$/.test(clipped) && text.length > max ? clipped.slice(0, -1) : clipped;
};

/** What every event of one post carries, as v1's SearchRunProps. */
export type RunPropsV2 = {
    searchId: string;
    post: number;
    source: SearchSource;
    edited: boolean;
    editKind?: EditKind;
    traceId: string | null;
    ms: number;
    hidden?: true;
};

export type SearchEventPropsV2 = Partial<RunPropsV2> & {
    query: string;
    edited: boolean;
    kind: 'resolution' | 'declined';
    reason: string | null;
    operations: string[];
    outcome?: AnswerStatus;
    seeds?: number;
    trigger?: HandoffTrigger;
    probability?: number | null;
    truncated?: true;
    specIds: string[];
    measures: string[];
    resolved: Record<string, never>[];
    refused: {
        variableText: string | null;
        status: string;
        reason: string | null;
        entityTerms: string[];
    }[];
};

/** The props that describe the answer on screen: `parts` as shown, and the
 *  answer's status and refusal when it has landed. */
export const searchEventPropsV2 = ({
    query,
    edited,
    answer,
    parts,
    seeds,
    trigger,
    probability,
    run,
}: {
    query: string;
    edited: boolean;
    answer: Pick<Answer, 'status' | 'refusal'> | null;
    parts: readonly Part[];
    seeds?: number;
    trigger?: HandoffTrigger;
    probability?: number | null;
    run?: Partial<RunPropsV2> & { outcome?: AnswerStatus };
}): SearchEventPropsV2 => {
    const definite = parts.flatMap((part) => (part.status === 'definite' ? [part] : []));
    const specIds = [...new Set(definite.map((part) => part.dataset.id))]
        .map((id) => clip(id, MAX_SPEC_ID))
        .slice(0, MAX_LIST_IDS);
    const operations = [
        ...new Set(parts.flatMap((part) => (part.steps ?? []).flatMap((step) => step.verb ?? []))),
    ];
    const refused = parts
        .filter((part) => part.status !== 'definite')
        .map((part) => ({
            variableText: part.question ? clip(part.question, MAX_TERM) : null,
            status: part.status,
            reason: 'refusal' in part ? part.refusal.code : null,
            entityTerms: [],
        }));
    const props: SearchEventPropsV2 = {
        ...run,
        query: clip(query, MAX_QUERY),
        edited,
        kind: answer?.status === 'declined' ? 'declined' : 'resolution',
        reason: answer?.status === 'declined' ? (answer.refusal?.code ?? null) : null,
        operations,
        ...(seeds !== undefined && { seeds }),
        ...(trigger && { trigger }),
        ...(probability !== undefined && { probability }),
        specIds,
        measures: specIds.map(() => NO_ID),
        resolved: specIds.map(() => ({})),
        refused,
    };

    // The query and the refused list are the only parts that grow with the
    // question; a v2 answer holds at most six parts.
    return fitsProps(props) ? props : { ...props, query: '', refused: [], truncated: true };
};

/** A base run's settle is `search.query` when a part resolved, else
 *  `search.empty`; an action's settle is `search.edit`. */
export const settleEventName = (
    props: SearchEventPropsV2,
): 'search.query' | 'search.empty' | 'search.edit' =>
    props.edited && (props.post ?? 0) > 0
        ? 'search.edit'
        : props.resolved.length > 0
          ? 'search.query'
          : 'search.empty';

export type PostEventNameV2 =
    'search.query' | 'search.empty' | 'search.edit' | 'search.error' | 'search.abandon';

/**
 * The usage events of one post, a base run (`post` 0) or one part action,
 * ending exactly once on the first of `settle`, `fail` or `abandon`, as
 * v1's searchPostTracker. `hide` sends one `hidden` abandon while the post
 * is in flight and marks its later terminal event `hidden: true`.
 */
export const postTrackerV2 = (
    post: {
        searchId: string;
        post: number;
        source: SearchSource;
        editKind: EditKind | null;
        query: string;
        page: string;
    },
    {
        emit,
        now,
    }: {
        emit: (name: PostEventNameV2, props: Record<string, unknown>, page: string) => void;
        now: () => number;
    },
) => {
    const startedAt = now();
    const edited = post.post > 0;
    let ended = false;
    let hidden = false;

    const runProps = (traceId: string | null): RunPropsV2 => ({
        searchId: post.searchId,
        post: post.post,
        source: post.source,
        edited,
        ...(post.editKind && { editKind: post.editKind }),
        traceId,
        ms: Math.round(now() - startedAt),
        ...(hidden && { hidden: true as const }),
    });
    const end = (): boolean => {
        if (ended) return false;
        ended = true;

        return true;
    };

    return {
        get ended() {
            return ended;
        },
        settle({
            answer,
            parts,
            traceId,
        }: {
            answer: Pick<Answer, 'status' | 'refusal'> | null;
            parts: readonly Part[];
            traceId: string | null;
        }) {
            if (!end()) return;

            const props = searchEventPropsV2({
                query: post.query,
                edited,
                answer,
                parts,
                run: { ...runProps(traceId), ...(answer && { outcome: answer.status }) },
            });

            emit(settleEventName(props), props, post.page);
        },
        fail({
            code,
            status,
            traceId,
        }: {
            code: string | null;
            status: number | null;
            traceId: string | null;
        }) {
            if (!end()) return;

            emit(
                'search.error',
                {
                    ...runProps(traceId),
                    query: clip(post.query, MAX_QUERY),
                    error: code ?? (status != null ? String(status) : 'stream'),
                    ...(status != null && { status }),
                },
                post.page,
            );
        },
        abandon(reason: Exclude<AbandonReason, 'hidden'>, traceId: string | null) {
            if (!end()) return;

            emit('search.abandon', { ...runProps(traceId), reason, step: null }, post.page);
        },
        hide(traceId: string | null) {
            if (ended || hidden) return;

            emit(
                'search.abandon',
                { ...runProps(traceId), reason: 'hidden', step: null },
                post.page,
            );
            hidden = true;
        },
    };
};

export type PostTrackerV2 = ReturnType<typeof postTrackerV2>;
