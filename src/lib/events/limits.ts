/** /api/events answers 413 past this, so a stray payload can't bloat the table. The search
 *  events are shaped to fit it. */
export const MAX_PROPS_BYTES = 8 * 1024;

export const fitsProps = (props: unknown): boolean =>
    JSON.stringify(props).length <= MAX_PROPS_BYTES;

/** The export drops a longer list prop (db/event-export.ts). */
export const MAX_LIST_IDS = 10;

/** Stands for a part with no id, so two parallel lists (`specIds`, `measures`) stay one entry
 *  per part. */
export const NO_ID = '-';

/** The export keeps a `token`, a `digest` or a list entry only when it matches this. */
export const TOKEN_PATTERN = /^[A-Za-z0-9][\w.:/-]{0,127}$/;

/** TOKEN_PATTERN plus `|`, which joins the members of a described measure in rows the v1 search
 *  page wrote. Only `measures` takes it. */
export const MEASURE_PATTERN = /^[A-Za-z0-9][\w.:/|-]{0,127}$/;

/** The export keeps a page only when it matches this. Spaces, `@`, `,` and `%` escapes are
 *  refused, so text a visitor typed does not pass. */
export const PAGE_PATH = /^\/[\w.:/-]{0,299}$/;

// A share id opens its share, so no sink keeps it.
const SHARE_PATH = /^\/(s|embed)\/[^/?#]+/;

export const redactSharePage = (page: string): string => page.replace(SHARE_PATH, '/$1/:id');

/**
 * The Postgres SQLSTATE of the error or its cause, else the error's name, so the result is safe to
 * log.
 */
export const safeErrorCode = (error: unknown): string => {
    const code = (value: unknown): string | undefined =>
        typeof value === 'object' &&
        value !== null &&
        'code' in value &&
        typeof value.code === 'string'
            ? value.code
            : undefined;
    const cause =
        typeof error === 'object' && error !== null && 'cause' in error ? error.cause : undefined;

    return code(error) ?? code(cause) ?? (error instanceof Error ? error.name : 'unknown');
};
