import type { Problem } from './types.ts';

/** Whether `value` is a problem document a reader can act on: it has a code and an action. */
export const isProblem = (value: unknown): value is Problem =>
    typeof value === 'object' &&
    value !== null &&
    typeof (value as Record<string, unknown>).code === 'string' &&
    typeof (value as Record<string, unknown>).action === 'string';
