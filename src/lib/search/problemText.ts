import type { Problem } from './v2/types.ts';

const ALLOWANCES: Record<string, { counted: string; account: boolean }> = {
    answer: { counted: 'searches', account: true },
    model_spend: { counted: 'new searches', account: true },
    build: { counted: 'new datasets', account: true },
    'read-heavy': { counted: 'data reads', account: true },
};
const OTHER = { counted: 'requests', account: false };

const AN_HOUR_S = 3600;

/** Null for any other refusal. Starts again at midnight UTC, or as `retry_after` says. */
export const spentAllowanceText = (
    { code, retry_after: wait, params }: Partial<Pick<Problem, 'code' | 'retry_after' | 'params'>>,
    guest: boolean,
): string | null => {
    if (code !== 'allowance_exhausted') return null;

    const { counted, account } = ALLOWANCES[params?.allowance ?? ''] ?? OTHER;
    const minutes = wait !== undefined && wait <= AN_HOUR_S ? Math.max(1, Math.ceil(wait / 60)) : 0;
    const spent = minutes
        ? `The ${counted} for this hour are used up. They start again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`
        : `Today's ${counted} are used up. They start again at 00:00 UTC.`;

    return guest && account
        ? `${spent} Sign in to go on sooner: an account has a higher limit.`
        : spent;
};

export const problemText = (
    problem: Problem,
    { fallback, guest }: { fallback: string; guest: boolean },
): string => spentAllowanceText(problem, guest) ?? problem.detail ?? problem.title ?? fallback;
