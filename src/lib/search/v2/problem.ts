import type { Problem } from './types.ts';

export const isProblem = (value: unknown): value is Problem =>
    typeof value === 'object' &&
    value !== null &&
    typeof (value as Record<string, unknown>).code === 'string' &&
    typeof (value as Record<string, unknown>).action === 'string';
