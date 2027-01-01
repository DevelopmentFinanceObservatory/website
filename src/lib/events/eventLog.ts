export type EventLogEntry = {
    severity: 'INFO';
    message: 'event';
    name: string;
    props: Record<string, unknown>;
    page: string | null;
    signedIn: boolean;
};

/**
 * Has no `userId` and no `visitorId`, so the log cannot link events to a person. `page` keeps the
 * path alone, since feedback sends its page with the query string.
 */
export const eventLogEntry = (
    name: string,
    props: Record<string, unknown>,
    who: { userId?: string | null; page?: string | null },
): EventLogEntry => ({
    severity: 'INFO',
    message: 'event',
    name,
    props,
    page: who.page?.split(/[?#]/, 1)[0] ?? null,
    signedIn: Boolean(who.userId),
});

/**
 * One JSON line on stdout, which Cloud Logging stores as a structured entry. Never throws: a
 * logging fault must not fail the request.
 */
export const logEvent = (
    name: string,
    props: Record<string, unknown>,
    who: { userId?: string | null; page?: string | null },
): void => {
    try {
        console.log(JSON.stringify(eventLogEntry(name, props, who)));
    } catch (error) {
        console.error('event log failed', name, error);
    }
};
