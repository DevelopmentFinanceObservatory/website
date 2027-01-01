'use client';

/**
 * The search page's v2 logic: a `useSearchRunV2` run, the question it asks and where it came from,
 * its usage events, and the handoff to Studio.
 * The starting point's own question shows the page's catalogue with no search call. An `ask` that
 * is not for one shown part, as on a declined or failed answer, asks route 4 again as a new base
 * run.
 * `moveToStudio()` runs once per search. `stay(trigger)` asks the question again with the route off
 * and, out of an automatic move, keeps the route as an offer. Once the move has started, a stay
 * does nothing and returns false.
 * The browser's pieces (`navigate`, `track`, the page path, the seed store) are arguments, so `node
 * --test` drives the hook through hookRuntime.ts.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { STARTING_POINT_QUERY } from '../catalogue.ts';
import type { EditKind, SearchSource } from '../searchEvents.ts';
import type { Seed } from '../../studio/wire.ts';
import {
    handoffSeedsV2,
    handoffTargetV2,
    type HandoffTrigger,
    searchFromExample,
} from '../studioHandoff.ts';
import type { RouteStayTrigger } from '../studioRoute.ts';
import { optsIntoStudioRouting } from '../studioRoutingSetting.ts';

import { postTrackerV2, type PostTrackerV2, searchEventPropsV2 } from './events.ts';
import { askChangesPart, isEdited, moveArmed, type RunFailure } from './run.ts';
import type { AnswerRequest, Part, Route } from './types.ts';
import { useSearchRunV2 } from './useSearchRunV2.ts';
import { answerCallout, type CandidateCard, type ViewAction } from './view.ts';

export type TrackV2 = (name: string, props: Record<string, unknown>, page: string) => void;

export type DataSearchV2Options = {
    studioRouting: boolean;
    /** A guest with no free Studio prompt left is offered Studio, not moved. */
    guestOutOfPrompts: boolean;
    navigate: (href: string) => void;
    track: TrackV2;
    page: () => string;
    newId: () => string;
    storeSeeds: (seeds: Seed[]) => string | null;
    now?: () => number;
};

/** A move the reader stayed out of, kept as an offer while the page searches the same question as
 *  data. */
export type StayedRoute = {
    query: string;
    route: Route;
    traceId: string | null;
    trigger: RouteStayTrigger;
};

const failureFields = (failure: RunFailure) =>
    failure.kind === 'problem'
        ? { code: failure.problem.code, status: failure.status }
        : { code: failure.code, status: null };

/** Each definite part's sentence and every other part's question. A no-data part's sentence states
 *  its refusal, which is no question to ask. */
export const editedQuestion = (parts: Part[]): string | null =>
    parts
        .flatMap((part) =>
            part.status === 'definite' ? [part.sentence] : part.question ? [part.question] : [],
        )
        .join('; ') || null;

export const useDataSearchV2 = ({
    studioRouting,
    guestOutOfPrompts,
    navigate,
    track,
    page,
    newId,
    storeSeeds,
    now = () => performance.now(),
}: DataSearchV2Options) => {
    const run = useSearchRunV2({ guestOutOfPrompts });
    const [baseQuery, setQuery] = useState('');
    const restored = run.request && 'permalink' in run.request;
    const query = restored ? (run.answer?.question ?? baseQuery) : baseQuery;
    const [startingPoint, setStartingPoint] = useState(false);
    const [stayed, setStayed] = useState<StayedRoute | null>(null);

    const searchIdRef = useRef<string | null>(null);
    const fromExampleRef = useRef(false);
    const sourceRef = useRef<SearchSource>('typed');
    const baseRef = useRef<PostTrackerV2 | null>(null);
    const partRefs = useRef(new Map<number, PostTrackerV2>());
    const postCount = useRef(0);
    // The search whose automatic move has started or been stayed out of.
    const movedRef = useRef<string | null>(null);

    const traceId = run.stream.accepted?.trace_id ?? null;
    const traceRef = useRef(traceId);
    useEffect(() => {
        traceRef.current = traceId;
    }, [traceId]);

    const edited = isEdited(run);
    const shownParts = run.parts.map(({ part }) => part);

    const startPost = useCallback(
        (text: string, post: number, source: SearchSource, editKind: EditKind | null) =>
            postTrackerV2(
                {
                    searchId: searchIdRef.current ?? '',
                    post,
                    source,
                    editKind,
                    query: text,
                    page: page(),
                },
                { emit: track, now },
            ),
        [page, track, now],
    );

    const abandonAll = useCallback((reason: 'superseded' | 'reset' | 'left') => {
        baseRef.current?.abandon(reason, traceRef.current);

        for (const tracker of partRefs.current.values()) {
            tracker.abandon(reason, traceRef.current);
        }

        partRefs.current.clear();
    }, []);

    useEffect(() => {
        const base = baseRef.current;

        if (!base) return;

        if (run.phase === 'answered' && run.answer) {
            base.settle({ answer: run.answer, parts: run.answer.parts, traceId });
        } else if (run.phase === 'failed' && run.failure) {
            base.fail({ ...failureFields(run.failure), traceId });
        }
    }, [run.phase, run.answer, run.failure, traceId]);

    useEffect(() => {
        for (const [index, tracker] of partRefs.current) {
            const action = run.actions[index];

            if (action?.phase === 'answered') {
                tracker.settle({ answer: null, parts: [action.part], traceId });
            } else if (action?.phase === 'failed') {
                tracker.fail({ ...failureFields(action.failure), traceId });
            }
        }
    }, [run.actions, traceId]);

    // A hidden page marks the posts in flight, and leaving the page ends them.
    useEffect(() => {
        if (typeof document === 'undefined') return;

        const onVisibility = () => {
            if (document.visibilityState !== 'hidden') return;

            baseRef.current?.hide(traceRef.current);

            for (const tracker of partRefs.current.values()) tracker.hide(traceRef.current);
        };

        document.addEventListener('visibilitychange', onVisibility);

        return () => document.removeEventListener('visibilitychange', onVisibility);
    }, []);

    useEffect(() => () => abandonAll('left'), [abandonAll]);

    const startBase = useCallback(
        (text: string, source: SearchSource) => {
            abandonAll('superseded');
            searchIdRef.current = newId();
            postCount.current = 0;
            fromExampleRef.current = searchFromExample(source, fromExampleRef.current);
            sourceRef.current = source;
            baseRef.current = startPost(text, 0, source, null);
            setQuery(text);
            setStartingPoint(false);
        },
        [abandonAll, newId, startPost],
    );

    const submit = useCallback(
        (text: string, source: SearchSource, { routingOff }: { routingOff: boolean }) => {
            if (source !== 'route_stay') setStayed(null);

            if (text === STARTING_POINT_QUERY) {
                abandonAll('superseded');
                baseRef.current = null;
                searchIdRef.current = null;
                run.reset();
                setQuery(text);
                setStartingPoint(true);
                track('search.start_point', { source }, page());

                return;
            }

            startBase(text, source);
            run.run(text, {
                studioRouting: optsIntoStudioRouting({
                    enabled: studioRouting,
                    routingOff,
                }),
            });
        },
        [abandonAll, run, startBase, studioRouting, track, page],
    );

    const restore = useCallback(
        (permalink: string) => {
            setStayed(null);
            startBase('', 'permalink');
            run.ask({ permalink });
        },
        [run, startBase],
    );

    const ask = useCallback(
        (request: AnswerRequest) => {
            setStayed(null);
            startBase(request.question ?? query, 'refine');
            run.ask(request);
        },
        [run, startBase, query],
    );

    const act = useCallback(
        (index: number, action: ViewAction, editKind: EditKind) => {
            // A failed run shows no parts, so its asks are new runs.
            const inPlace =
                action.kind !== 'ask' ||
                (askChangesPart(action.request) &&
                    run.phase !== 'failed' &&
                    run.parts.some((shown) => shown.index === index));

            if (!inPlace) {
                ask(action.request);

                return;
            }

            partRefs.current.get(index)?.abandon('superseded', traceRef.current);
            postCount.current += 1;
            partRefs.current.set(
                index,
                startPost(query, postCount.current, sourceRef.current, editKind),
            );

            if (action.kind === 'dataset') {
                run.dataset(index, action.dataset);
            } else if (action.kind === 'edit') {
                run.edit(index, action.edit);
            } else {
                run.askPart(index, action.request);
            }
        },
        [ask, run, startPost, query],
    );

    const pickReading = useCallback(
        (index: number, card: CandidateCard) => {
            if (card.action.kind === 'dataset') {
                track(
                    'search.action',
                    {
                        searchId: searchIdRef.current,
                        traceId: traceRef.current,
                        action: 'pick_reading',
                        partIndex: index,
                        specId: card.action.dataset,
                    },
                    page(),
                );
            }

            act(index, card.action, 'pick');
        },
        [act, track, page],
    );

    const stayedRoute = stayed?.query === query && !guestOutOfPrompts ? stayed : null;
    const move = run.move;
    const offerRoute = useMemo(
        () =>
            (move === 'offer' || move === 'out_of_prompts') && run.route
                ? { route: run.route, traceId }
                : stayedRoute,
        [move, run.route, traceId, stayedRoute],
    );

    const sentence = edited ? editedQuestion(shownParts) : (run.answer?.sentence ?? null);

    const studio = useCallback(
        (trigger: HandoffTrigger, routed: { route: Route; traceId: string | null } | null) => {
            const handoffTrace = routed?.traceId ?? traceId;
            const seeds = handoffSeedsV2(shownParts);
            const seedToken = seeds.length > 0 ? storeSeeds(seeds) : null;
            const target = handoffTargetV2({
                query,
                edited,
                sentence,
                trigger,
                fromExample: fromExampleRef.current,
                traceId: routed ? handoffTrace : null,
                seedToken,
            });

            track(
                'search.studio_handoff',
                searchEventPropsV2({
                    query,
                    edited,
                    answer: run.answer,
                    parts: shownParts,
                    seeds: seedToken ? seeds.length : 0,
                    trigger,
                    ...(routed && { probability: routed.route.probability }),
                    run: {
                        ...(searchIdRef.current && { searchId: searchIdRef.current }),
                        traceId: handoffTrace,
                    },
                }),
                page(),
            );
            navigate(target.href);
        },
        [
            query,
            edited,
            sentence,
            traceId,
            run.answer,
            shownParts,
            track,
            page,
            navigate,
            storeSeeds,
        ],
    );

    const studioClick = useCallback(
        () =>
            offerRoute
                ? studio(move === 'out_of_prompts' ? 'out_of_prompts' : 'offer', offerRoute)
                : studio('button', null),
        [studio, offerRoute, move],
    );

    const moveToStudio = useCallback(() => {
        const searchId = searchIdRef.current;

        if (move !== 'auto' || !run.route || !searchId || movedRef.current === searchId) return;

        movedRef.current = searchId;
        studio('auto', { route: run.route, traceId: traceRef.current });
    }, [move, run.route, studio]);

    const stay = useCallback(
        (trigger: RouteStayTrigger) => {
            const searchId = searchIdRef.current;

            if (searchId && movedRef.current === searchId) return false;

            movedRef.current = searchId;

            const route = run.route;
            const stayTrace = traceRef.current;

            track('search.route_stay', { traceId: stayTrace, trigger }, page());
            submit(query, 'route_stay', { routingOff: true });

            if (route && trigger !== 'out_of_prompts') {
                setStayed({ query, route, traceId: stayTrace, trigger });
            }

            return true;
        },
        [run.route, track, page, submit, query],
    );

    const retry = useCallback(() => {
        const request = run.request;

        if (!request) return;

        startBase(query, 'retry');
        run.ask(request);
    }, [run, startBase, query]);

    const declined = useMemo(() => (run.answer ? answerCallout(run.answer) : null), [run.answer]);

    const reset = useCallback(() => {
        abandonAll('reset');
        baseRef.current = null;
        searchIdRef.current = null;
        run.reset();
        setQuery('');
        setStartingPoint(false);
        setStayed(null);
    }, [abandonAll, run]);

    return {
        phase: run.phase,
        answer: run.answer,
        failure: run.failure,
        stream: run.stream,
        parts: run.parts,
        actions: run.actions,
        previews: run.previews,
        preview: run.preview,
        options: run.options,
        query,
        startingPoint,
        edited,
        traceId,
        move,
        autoMove: moveArmed(run.phase, move),
        offerRoute,
        stayed: stayedRoute,
        declined,
        submit,
        restore,
        act,
        retry,
        pickReading,
        studio,
        studioClick,
        moveToStudio,
        stay,
        reset,
    };
};
