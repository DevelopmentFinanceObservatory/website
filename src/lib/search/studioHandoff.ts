/** What a Studio action on the search page hands to Studio. Once the user edits a part, the
 *  question is the sentence on screen instead of their query, so the question and the seeds
 *  describe the same data. */

import {
    HANDOFF_EXAMPLE_PARAM,
    HANDOFF_TRACE_PARAM,
    HANDOFF_VIA_PARAM,
} from '../studio/examples.ts';
import type { Seed, SeedStep } from '../studio/wire.ts';

import type { SearchSource } from './searchEvents.ts';
import type { Part } from './v2/types.ts';
import { isWithdrawn } from './withdrawn.ts';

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

const SEED_VERBS: Record<SeedStep['verb'], true> = {
    rank: true,
    aggregate: true,
    growth: true,
    share_of: true,
    explain: true,
    forecast: true,
    report: true,
};

const SEED_AXES: Record<NonNullable<SeedStep['over']>, true> = {
    place: true,
    origin: true,
    destination: true,
    category: true,
    year: true,
};

/** The Search API's cap on a part's operations, which the harness applies to a seed. */
const MAX_SEED_STEPS = 8;
const MAX_STEP_PHRASE_CHARS = 200;
const MIN_PERIOD = 1000;
const MAX_PERIOD = 2200;

/** One seed per dataset of the definite parts, with no step twice. A step Studio's wire does not
 *  take is left out, since the harness refuses the whole turn over one. Withdrawn data makes no
 *  seed. */
export function handoffSeedsV2(parts: Part[]): Seed[] {
    const seeds = new Map<string, Seed>();

    for (const part of parts) {
        if (part.status !== 'definite' || isWithdrawn(part)) {
            continue;
        }

        const seed = seeds.get(part.dataset.id) ?? {
            dataset: {
                id: part.dataset.id,
                ...(part.dataset.href !== undefined && { href: part.dataset.href }),
            },
            steps: [],
        };
        const known = new Set(seed.steps.map(stepKey));

        for (const step of (part.steps ?? []).flatMap(seedStep)) {
            if (seed.steps.length < MAX_SEED_STEPS && !known.has(stepKey(step))) {
                seed.steps.push(step);
                known.add(stepKey(step));
            }
        }

        seeds.set(part.dataset.id, seed);
    }

    return [...seeds.values()];
}

const seedStep = (step: {
    verb?: unknown;
    phrase?: unknown;
    over?: unknown;
    period?: unknown;
}): SeedStep[] => {
    const { verb, phrase, over, period } = step;

    if (
        typeof verb !== 'string' ||
        !Object.hasOwn(SEED_VERBS, verb) ||
        typeof phrase !== 'string' ||
        phrase.length === 0 ||
        phrase.length > MAX_STEP_PHRASE_CHARS ||
        !(over == null || (typeof over === 'string' && Object.hasOwn(SEED_AXES, over)))
    ) {
        return [];
    }

    if (
        period != null &&
        (verb !== 'forecast' ||
            !Number.isInteger(period) ||
            (period as number) < MIN_PERIOD ||
            (period as number) > MAX_PERIOD)
    ) {
        return [];
    }

    return [
        {
            verb: verb as SeedStep['verb'],
            phrase,
            ...('over' in step && { over: over as SeedStep['over'] }),
            ...('period' in step && { period: period as number | null }),
        },
    ];
};

const stepKey = ({ verb, phrase, over, period }: SeedStep): string =>
    JSON.stringify([verb, phrase, over ?? null, period ?? null]);

/** Whether a search asks an example's text. A retry, or the data search a reader stays on instead
 *  of moving to Studio (`route_stay`), counts when the search it replaces did. */
export function searchFromExample(source: SearchSource, previous: boolean): boolean {
    return source === 'example' || ((source === 'retry' || source === 'route_stay') && previous);
}

export function handoffFromExample({
    fromExample,
    edited,
}: {
    fromExample: boolean;
    edited: boolean;
}): boolean {
    return fromExample && !edited;
}

/** `auto` is the search API's automatic move, and `out_of_prompts` the Studio card that a guest
 *  with no free prompt left gets in its place. `button` is any Studio action but the router's
 *  `offer`. */
export type HandoffTrigger = 'auto' | 'offer' | 'out_of_prompts' | 'button';

export type HandoffVia = 'example' | 'route_auto' | 'route_offer';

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

/** Transition types of the moves between Get Data and Studio. `RouteMove` animates only these
 *  (src/styles/_route-move.scss). */
export const ROUTE_TO_STUDIO = 'route-to-studio';
export const ROUTE_TO_DATA = 'route-to-data';

export function studioHref(
    question: string,
    token: string | null,
    {
        via = null,
        traceId = null,
        fromExample = false,
    }: {
        via?: HandoffVia | null;
        traceId?: string | null;
        fromExample?: boolean;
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

    return `/studio?${params}`;
}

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
