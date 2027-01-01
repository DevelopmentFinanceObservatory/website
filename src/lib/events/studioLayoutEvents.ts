// No db, server-only or alias imports, so the route, the client, the export and the tests read one
// definition under plain node.

import { CHANGE_REFUSAL_CODES } from '../studio/changeRefusalCodes.ts';
import { STUDIO_VARIANTS, type StudioVariant } from '../studio/variant.ts';

/**
 * No member takes free text, so no prompt, reply, card title, place, id or anything the reader
 * typed can pass. `{ optional }` is a fixed list the event may leave out.
 */
export type LayoutMember = readonly string[] | 'boolean' | { readonly optional: readonly string[] };

/**
 * Sent once per reader action from the handler that performs it, never for the layout's own opens.
 */
export const STUDIO_LAYOUT_EVENTS = {
    'studio.panel': {
        action: ['open', 'close'],
        how: ['button', 'keyboard', 'card'],
    },
    // `overview` is the way back to the overview. The member is `view`, since every sink sets
    // `page` itself, to the request's path.
    'studio.panel_page': {
        view: ['overview', 'turn', 'stage', 'plan', 'card', 'source'],
        from: ['panel', 'card'],
    },
    'studio.card_select': {
        selected: 'boolean',
    },
    'studio.focus': {
        on: 'boolean',
        how: ['button', 'pill'],
    },
    // `why` of a refusal is the harness's code, `assistant` for one it gave as its closing
    // sentence, or `queue` for one the change queue dropped. `why` of a block says what the change
    // waits for.
    'studio.change': {
        step: ['open', 'apply', 'cancel', 'refused', 'blocked'],
        kind: ['years', 'places', 'unit'],
        why: {
            optional: [
                ...CHANGE_REFUSAL_CODES,
                'assistant',
                'queue',
                'plan',
                'question',
                'pending',
            ],
        },
    },
    'studio.sheet': {
        sheet: ['reply', 'conversation'],
        action: ['open', 'fold'],
        how: ['button', 'keyboard', 'canvas', 'panel'],
    },
    'studio.plan': {
        decision: ['approve', 'cancel'],
        from: ['dock', 'full_plan'],
    },
    'studio.new_session': {
        how: ['button', 'back'],
    },
} as const satisfies Record<string, Record<string, LayoutMember>>;

type Events = typeof STUDIO_LAYOUT_EVENTS;

export type LayoutEventName = keyof Events;

export const LAYOUT_EVENT_NAMES = Object.keys(STUDIO_LAYOUT_EVENTS) as LayoutEventName[];

type ValueOf<M> = M extends 'boolean' ? boolean : M extends readonly string[] ? M[number] : never;

type RequiredMembers<E> = {
    -readonly [K in keyof E as E[K] extends { optional: unknown } ? never : K]: ValueOf<E[K]>;
};

type OptionalMembers<E> = {
    -readonly [K in keyof E as E[K] extends { optional: unknown } ? K : never]?: E[K] extends {
        optional: readonly string[];
    }
        ? E[K]['optional'][number]
        : never;
};

export type LayoutMembers<N extends LayoutEventName> = RequiredMembers<Events[N]> &
    OptionalMembers<Events[N]>;

export type LayoutEventProps<N extends LayoutEventName> = LayoutMembers<N> & {
    variant: StudioVariant;
};

export const isLayoutEventName = (name: unknown): name is LayoutEventName =>
    typeof name === 'string' && Object.hasOwn(STUDIO_LAYOUT_EVENTS, name);

const passes = (member: LayoutMember, value: unknown): boolean => {
    if (member === 'boolean') return typeof value === 'boolean';

    const values: readonly string[] = 'optional' in member ? member.optional : member;

    return typeof value === 'string' && values.includes(value);
};

/**
 * Null when `props` are exactly what `name` takes, else the JSON pointer of the first member
 * missing, unknown or out of its list.
 */
export const layoutEventProblem = (
    name: LayoutEventName,
    props: Record<string, unknown>,
): string | null => {
    const members: Record<string, LayoutMember> = {
        ...STUDIO_LAYOUT_EVENTS[name],
        variant: STUDIO_VARIANTS,
    };

    for (const key of Object.keys(props)) {
        if (!Object.hasOwn(members, key) || !passes(members[key], props[key])) {
            return `/${key}`;
        }
    }

    for (const [key, member] of Object.entries(members)) {
        if (!(typeof member === 'object' && 'optional' in member) && !Object.hasOwn(props, key)) {
            return `/${key}`;
        }
    }

    return null;
};
