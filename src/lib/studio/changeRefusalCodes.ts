// No imports, so studioLayoutEvents.ts reads it under plain node.

/** `place_options_unavailable` is a 503's `constraint_id` and `capability_unavailable` a 503's
 *  `error`. The others are a 422's `constraint_id`. */
export const CHANGE_REFUSAL_CODES = [
    'scope_choice_stale',
    'change_not_offered',
    'unit_not_offered',
    'change_no_data',
    'dataset_history_only',
    'place_options_unavailable',
    'capability_unavailable',
] as const;

export type ChangeRefusalCode = (typeof CHANGE_REFUSAL_CODES)[number];
