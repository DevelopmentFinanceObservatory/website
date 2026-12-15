/**
 * What a Studio action on the search page hands to Studio: a question, and
 * a seed for each definite part, its dataset id and operations. The question
 * is the user's query until they edit a part (a year, a place, a pick or a
 * slot); from then on it is the sentence on screen, so the question, the
 * seeds and their operations all describe the data the user sees.
 */

import {
    HANDOFF_EXAMPLE_PARAM,
    HANDOFF_HOLD_PARAM,
    HANDOFF_TRACE_PARAM,
    HANDOFF_VIA_PARAM,
} from '../studio/examples.ts';
import type { Seed, SeedOperation } from '../studio/wire.ts';

import type { SearchSource } from './searchEvents.ts';
import { type HydratedPart, knownPart, type Operation } from './types.ts';
import type { AnswerStep, Part } from './v2/types.ts';

/** Whether the answer on screen may differ from the query's own reading: a
 *  part was edited, or the answer was opened from a share link, which stores
 *  each part's current identity and never the query that led to it. */
export function handoffEdited({
    editCount,
    fromShare,
}: {
    editCount: number;
    fromShare: boolean;
}): boolean {
    return editCount > 0 || fromShare;
}

/** The question Studio opens on: `sentence`, the sentence on screen without
 *  its notes, once any part was edited, and the query otherwise. */
export function handoffQuestion({
    query,
    edited,
    sentence,
}: {
    query: string;
    edited: boolean;
    sentence: string | null | undefined;
}): string {
    return (edited && sentence?.trim()) || query;
}

/** One seed per dataset, in part order, each with the operations of every
 *  part that reads it and no operation twice. */
function seedsOf(entries: { datasetId: string; operations: SeedOperation[] }[]): Seed[] {
    const seeds = new Map<string, Seed>();

    for (const { datasetId, operations } of entries) {
        const seed = seeds.get(datasetId) ?? { dataset_id: datasetId, operations: [] };
        const known = new Set(seed.operations.map(operationKey));

        seed.operations.push(...operations.filter((op) => !known.has(operationKey(op))));
        seeds.set(datasetId, seed);
    }

    return [...seeds.values()];
}

/**
 * One seed per definite part, in part order: the part's dataset id, its
 * Spec's `spec_id`, and the part's operations. A folded part shares its
 * representative's spec, so the two make one seed carrying the operations
 * of both.
 */
export function handoffSeeds(parts: HydratedPart[]): Seed[] {
    return seedsOf(
        parts.flatMap((hydrated) => {
            const part = knownPart(hydrated.part);

            return part?.status === 'definite'
                ? [
                      {
                          datasetId: part.spec.spec_id,
                          operations: part.operations.filter(isSeedOperation),
                      },
                  ]
                : [];
        }),
    );
}

/**
 * One seed per definite part of a v2 answer, in part order: the part's
 * `dataset.id`, and the steps the question asked of it that Studio reads
 * (seedOperation). Two parts reading one dataset make one seed.
 */
export function handoffSeedsV2(parts: Part[]): Seed[] {
    return seedsOf(
        parts.flatMap((part) =>
            part.status === 'definite'
                ? [
                      {
                          datasetId: part.dataset.id,
                          operations: (part.steps ?? []).flatMap(seedOperation),
                      },
                  ]
                : [],
        ),
    );
}

const SEED_VERBS: Record<SeedOperation['verb'], true> = {
    rank: true,
    aggregate: true,
    growth: true,
    share_of: true,
    explain: true,
    forecast: true,
    report: true,
};

const SEED_AXES: Record<NonNullable<SeedOperation['over']>, true> = {
    place: true,
    origin: true,
    destination: true,
    category: true,
    year: true,
};

const isSeedVerb = (verb: unknown): verb is SeedOperation['verb'] =>
    typeof verb === 'string' && Object.hasOwn(SEED_VERBS, verb);

const isSeedAxis = (over: unknown): over is SeedOperation['over'] =>
    over == null || (typeof over === 'string' && Object.hasOwn(SEED_AXES, over));

/** True for an operation Studio reads: one whose verb and axis Studio's wire names. A verb or
 *  axis the Search API adds before Studio knows it stays out of the handoff. */
const isSeedOperation = (op: Operation): op is Operation & SeedOperation =>
    isSeedVerb(op.verb) && isSeedAxis(op.over);

/** A v2 step as the operation Studio reads, or none when its verb, phrase or
 *  axis is not one Studio's wire takes. A step states no forecast year. */
const seedOperation = ({ verb, phrase, over }: AnswerStep): SeedOperation[] =>
    isSeedVerb(verb) && typeof phrase === 'string' && phrase.length > 0 && isSeedAxis(over)
        ? [{ verb, phrase, ...(over != null && { over }) }]
        : [];

const operationKey = ({ verb, phrase, over, target_year }: SeedOperation): string =>
    JSON.stringify([verb, phrase, over ?? null, target_year ?? null]);

/** Whether a search asks a Data search example's text: it was picked as
 *  an example, or it reruns the same question of a search that was, as a
 *  Retry or as the data search a reader stays on instead of the router's
 *  move to Studio (`route_stay`). `previous` is the search it replaces. */
export function searchFromExample(source: SearchSource, previous: boolean): boolean {
    return source === 'example' || ((source === 'retry' || source === 'route_stay') && previous);
}

/** Whether the question handed to Studio is a Data search example's text:
 *  the search on screen asks an example (searchFromExample) and no part was
 *  edited, so the question is the example as offered. */
export function handoffFromExample({
    fromExample,
    edited,
}: {
    fromExample: boolean;
    edited: boolean;
}): boolean {
    return fromExample && !edited;
}

/** What started a Studio handoff: the search API's automatic move (`auto`),
 *  a click on its Studio offer (`offer`), a click on the Studio card a
 *  guest with no free prompt left gets in place of the move
 *  (`out_of_prompts`), or a click on any other Studio action (`button`). */
export type HandoffTrigger = 'auto' | 'offer' | 'out_of_prompts' | 'button';

/** How a handed-over question came from search, as Studio's `via` param. */
export type HandoffVia = 'example' | 'route_auto' | 'route_offer';

/** The `via` a handoff carries: the route's own value for a routed one, and
 *  `example` for a button click on a search example's question. */
export function handoffVia({
    trigger,
    fromExample,
}: {
    trigger: HandoffTrigger;
    fromExample: boolean;
}): HandoffVia | null {
    if (trigger === 'auto') return 'route_auto';
    if (trigger === 'offer' || trigger === 'out_of_prompts') return 'route_offer';
    return fromExample ? 'example' : null;
}

/** The navigation transition types of every Get Data handoff to Studio
 *  (the router's automatic move, its offer, and the other Studio actions)
 *  and of Studio's way back to the data search. RouteMove, around the site
 *  layout and the /studio page, animates only these
 *  (src/styles/_route-move.scss). */
export const ROUTE_TO_STUDIO = 'route-to-studio';
export const ROUTE_TO_DATA = 'route-to-data';

/** Studio's URL for a handoff: the question, the token the seeds are
 *  stored under when there are any, how the question came (`via`), the
 *  search's trace id for a routed one, `example=1` for a routed question
 *  that is a Data search example's text (handoffFromExample), and the token
 *  of the turn the automatic move started for Studio to adopt
 *  (`holdToken`, HANDOFF_HOLD_PARAM). */
export function studioHref(
    question: string,
    token: string | null,
    {
        via = null,
        traceId = null,
        fromExample = false,
        holdToken = null,
    }: {
        via?: HandoffVia | null;
        traceId?: string | null;
        fromExample?: boolean;
        holdToken?: string | null;
    } = {},
): string {
    const params = new URLSearchParams({ q: question });

    if (token) {
        params.set('seed', token);
    }

    if (via) {
        params.set(HANDOFF_VIA_PARAM, via);
    }

    if (via === 'route_auto' || via === 'route_offer') {
        if (traceId) {
            params.set(HANDOFF_TRACE_PARAM, traceId);
        }

        if (fromExample) {
            params.set(HANDOFF_EXAMPLE_PARAM, '1');
        }
    }

    if (holdToken) {
        params.set(HANDOFF_HOLD_PARAM, holdToken);
    }

    return `/studio?${params}`;
}

/**
 * A v2 search's handoff to Studio: Studio's URL and the message its arrival
 * sends. `seedToken` is the token the parts' seeds (handoffSeedsV2) are
 * stored under, or null when there are none. The question is the query
 * until an action changed a part, then the sentence on screen
 * (handoffQuestion). A routed handoff carries the trace id route 4's
 * `accepted` event gave.
 */
export function handoffTargetV2({
    query,
    edited,
    sentence,
    trigger,
    fromExample,
    traceId,
    seedToken,
}: {
    query: string;
    edited: boolean;
    sentence: string | null;
    trigger: HandoffTrigger;
    fromExample: boolean;
    traceId: string | null;
    seedToken: string | null;
}): { href: string; question: string; fromExample: boolean } {
    const question = handoffQuestion({ query, edited, sentence });
    const example = handoffFromExample({ fromExample, edited });

    return {
        href: studioHref(question, seedToken, {
            via: handoffVia({ trigger, fromExample: example }),
            traceId,
            fromExample: example,
        }),
        question,
        fromExample: example,
    };
}
