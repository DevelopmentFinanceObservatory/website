/**
 * What may be printed of an error. Postgres quotes the row it refused in an
 * error's message, `detail` and `where`, drizzle adds the query and its
 * params to its own message, and JSON.parse quotes its input, so logging an
 * error's text logs what people stored. An error prints here by its class,
 * code, the names the database gives and its stack frames, and the same for
 * each error in its `cause` chain.
 *
 * It imports nothing, so the server, the edge and the jobs under db/
 * (db/job-errors.ts) can all use it.
 */

/** Marks an error whose message prints (ReportedError). */
export const REPORTED = Symbol('reported');

/**
 * An error whose message prints as it stands. The message holds fixed
 * text, counts, ids, names from the schema or the settings, and what
 * failureLine says of another error, and nothing a database, a parser or
 * another service answered.
 */
export class ReportedError extends Error {
    readonly [REPORTED] = true;

    constructor(message: string, options?: ErrorOptions) {
        super(message, options);
        this.name = new.target.name;
    }
}

/** What may be printed of an error. */
export type Failure = {
    /** The error's class. */
    type: string;
    /** The message of a ReportedError, and of no other. */
    message?: string;
    /** The SQLSTATE of a database error, or the code another error carries. */
    code?: string | number;
    schema?: string;
    table?: string;
    column?: string;
    constraint?: string;
    /** The stack's frames, each a function with its file and line. */
    at: string[];
    cause?: Failure;
    /** The errors of an AggregateError. */
    errors?: Failure[];
};

const NAMES = ['schema', 'table', 'column', 'constraint'] as const;

const CODE = /^\w{1,64}$/;

/** `value` when it has a code's form, letters, digits and `_` alone. */
export const codeOr = <T>(value: unknown, otherwise: T): string | T =>
    typeof value === 'string' && CODE.test(value) ? value : otherwise;

/** An id read from stored JSON, which a browser wrote, when it has an id's form. */
export const printableId = (id: unknown): string =>
    typeof id === 'string' && /^[\w.:-]{1,128}$/.test(id) ? id : '(an id of another form)';

type Fields = Record<string, unknown>;

// Told by their fields, since a build can rename a class and a module that
// runs at the edge cannot import the driver.
const isDatabaseError = (error: object): boolean => {
    const { code, severity } = error as Fields;

    return typeof severity === 'string' && typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code);
};

const isQueryError = (error: object): boolean =>
    typeof (error as Fields)['query'] === 'string' && 'params' in error;

const typeOf = (error: unknown): string => {
    if (!(error instanceof Error)) {
        return typeof error;
    }

    if (isDatabaseError(error)) {
        return 'DatabaseError';
    }

    if (isQueryError(error)) {
        return 'DrizzleQueryError';
    }

    return codeOr(error.name === 'Error' ? error.constructor.name : error.name, 'Error');
};

// The stack opens with the message as it was when the error was made, so a
// stack that does not hold the message as it is now has no part known to be
// frames alone.
const framesOf = ({ stack = '', message }: Error): string[] => {
    const start = stack.indexOf(message);

    if (start === -1) {
        return [];
    }

    return stack
        .slice(start + message.length)
        .split('\n')
        .filter((line) => /^\s+at /.test(line))
        .map((line) => line.trim());
};

const failureWithin = (error: unknown, outer: readonly unknown[]): Failure => {
    const type = typeOf(error);

    if (!(error instanceof Error)) {
        return { type, at: [] };
    }

    const { code } = error as { code?: unknown };
    const inner = (value: unknown): Failure | undefined =>
        value === undefined || value === null || outer.includes(value) || value === error
            ? undefined
            : failureWithin(value, [...outer, error]);
    const cause = inner(error.cause);
    const errors =
        error instanceof AggregateError
            ? error.errors.flatMap((value: unknown) => inner(value) ?? [])
            : [];

    return {
        type,
        ...(REPORTED in error && { message: error.message }),
        ...((Number.isInteger(code) || codeOr(code, null) !== null) && {
            code: code as string | number,
        }),
        ...(isDatabaseError(error) &&
            Object.fromEntries(
                NAMES.flatMap((name) => {
                    const value = (error as unknown as Fields)[name];

                    return typeof value === 'string' && value ? [[name, value]] : [];
                }),
            )),
        at: framesOf(error),
        ...(cause && { cause }),
        ...(errors.length > 0 && { errors }),
    };
};

/** What may be printed of `error`, as fields for a JSON log line. */
export const describeFailure = (error: unknown): Failure => failureWithin(error, []);

const headOf = (failure: Failure): string =>
    [
        failure.type,
        ...(failure.code === undefined ? [] : [`code ${failure.code}`]),
        ...NAMES.flatMap((name) => (failure[name] ? [`${name} "${failure[name]}"`] : [])),
    ].join(' ');

const lineOf = (failure: Failure): string => {
    if (failure.message !== undefined) {
        return failure.message;
    }

    return [
        headOf(failure),
        ...(failure.errors ? [`(${failure.errors.map(lineOf).join('; ')})`] : []),
        ...(failure.cause ? [`from ${lineOf(failure.cause)}`] : []),
    ].join(' ');
};

/** `error` in one line without its stack: a ReportedError's message, or the
 *  class, code and names of any other and of its causes. */
export const failureLine = (error: unknown): string => lineOf(describeFailure(error));

const textOf = (failure: Failure): string =>
    [
        failure.message === undefined ? headOf(failure) : `${headOf(failure)}: ${failure.message}`,
        ...failure.at.map((frame) => `    ${frame}`),
        ...(failure.errors ?? []).map((error) => `with ${textOf(error)}`),
        ...(failure.cause ? [`from ${textOf(failure.cause)}`] : []),
    ].join('\n');

/** `error` and its causes, each with its stack's frames under it. */
export const failureText = (error: unknown): string => textOf(describeFailure(error));

/** Whether `error` or one under it can quote a value: a database error, the
 *  query and params of a failed query, or a parser's error. */
export const quotesValues = (error: unknown, outer: readonly unknown[] = []): boolean =>
    error instanceof Error &&
    !outer.includes(error) &&
    (isDatabaseError(error) ||
        isQueryError(error) ||
        error instanceof SyntaxError ||
        [error.cause, ...(error instanceof AggregateError ? error.errors : [])].some((inner) =>
            quotesValues(inner, [...outer, error]),
        ));

/** The message of `error`, or its failureLine when the message can quote a
 *  value, for a log line whose errors mostly say something of their own. */
export const messageOrFailure = (error: unknown): string =>
    error instanceof Error && !quotesValues(error) ? error.message : failureLine(error);
