/**
 * The origins field of the key forms (account panel and admin page): a
 * publishable key's origins typed one per line, checked line by line with the
 * server's own parser (./origins) so each fault shows beside its line, and the
 * wording of an origins refusal, which the account routes and admin actions
 * share. No Next.js or server imports, so the browser and `node --test` load it.
 */

import { MAX_ORIGINS, type OriginsError, normaliseOrigin } from './origins.ts';

/** A fault on one line of the field; `line` counts from 1. */
export type LineProblem = { line: number; message: string };

export type OriginLines =
    | { ok: true; origins: string[] }
    // `problems` holds the faults of single lines; `message` a fault of the whole list.
    | { ok: false; problems: LineProblem[]; message: string | null };

const RULE = 'Use https://host, with a port if needed, and no path or wildcard.';

/** The message for one origin a key may not list. */
const invalidText = (origin: string): string =>
    /^http:\/\//i.test(origin.trim())
        ? `${origin.trim()} is not https. Only localhost and 127.0.0.1 may use http.`
        : `${origin.trim()} is not an origin. ${RULE}`;

/** The text the field shows for `origins`, one per line. */
export const originsText = (origins: readonly string[]): string => origins.join('\n');

/**
 * The origins typed in `text`, one per line, as the server would store them,
 * or every fault: each line that is not an origin a key may list, each line
 * that repeats an earlier one, and an empty or too-long list. Blank lines are
 * skipped and keep the line numbers of the rest.
 */
export const checkOriginLines = (text: string): OriginLines => {
    const problems: LineProblem[] = [];
    const origins: string[] = [];

    text.split('\n').forEach((raw, index) => {
        if (!raw.trim()) {
            return;
        }

        const line = index + 1;
        const origin = normaliseOrigin(raw);

        if (!origin) {
            problems.push({ line, message: invalidText(raw) });
        } else if (origins.includes(origin)) {
            problems.push({ line, message: `${origin} is listed on an earlier line.` });
        } else {
            origins.push(origin);
        }
    });

    const entries = origins.length + problems.length;
    const message =
        entries === 0
            ? 'List at least one origin, such as https://example.org.'
            : entries > MAX_ORIGINS
              ? `List at most ${MAX_ORIGINS} origins.`
              : null;

    return problems.length === 0 && message === null
        ? { ok: true, origins }
        : { ok: false, problems, message };
};

/** The message for a refused list of origins, as the server's parser (./origins) reports it. */
export const originsErrorText = (error: OriginsError): string => {
    switch (error.error) {
        case 'not_a_list':
            return 'Send allowedOrigins as a list of origins.';
        case 'empty':
            return 'A publishable key needs at least one origin, such as https://example.org.';
        case 'too_many':
            return `List at most ${error.max} origins.`;
        case 'invalid':
            return invalidText(error.origin);
        case 'duplicate':
            return `${error.origin.trim()} is listed twice.`;
    }
};
