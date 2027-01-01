import type { Problem } from './v2/types.ts';

// What each allowance of the API counts, as the search page names it, and whether an account has a
// higher one.
const ALLOWANCES: Record<string, { counted: string; account: boolean }> = {
    answer: { counted: 'searches', account: true },
    model_spend: { counted: 'new searches', account: true },
    build: { counted: 'new datasets', account: true },
    'read-heavy': { counted: 'data reads', account: true },
};
const OTHER = { counted: 'requests', account: false };

const AN_HOUR_S = 3600;

/** What a refusal for a spent allowance (`allowance_exhausted`) says, or null for any other. An
 *  allowance starts again at midnight UTC, or within the hour where its `retry_after` says so. */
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

/** What the page says of a problem the API sent. */
export const problemText = (
    problem: Problem,
    { fallback, guest }: { fallback: string; guest: boolean },
): string => spentAllowanceText(problem, guest) ?? problem.detail ?? problem.title ?? fallback;
