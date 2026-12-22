import { setTimeout as sleep } from 'node:timers/promises';
import { inspect } from 'node:util';
import { DatabaseError } from 'pg';

/**
 * How a job reports a failure. Postgres quotes the row it refused in an
 * error's message, `detail` and `where`, drizzle adds the query and its
 * params to its own message, and JSON.parse quotes its input, so a job that
 * logs an error's text logs what people stored. Every job runs under runJob,
 * which prints an error by its class, code, the names the database gives and
 * its stack frames, and the same for each error in its `cause` chain.
 *
 * A job's own text prints when its error is a ReportedError. Text about
 * another error takes its words from failureLine.
 */

/** Marks an error whose message a job prints (ReportedError). */
export const REPORTED = Symbol('reported');

/**
 * An error whose message a job prints as it stands. The message holds fixed
 * text, counts, ids, names from the schema or the settings, and what
 * failureLine says of another error, and nothing a database, a parser or
 * another service answered.
 */
export class ReportedError extends Error {
    override name = 'ReportedError';
    readonly [REPORTED] = true;
}

/** What a job may print of an error. */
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

const typeOf = (error: unknown): string => {
    if (!(error instanceof Error)) {
        return typeof error;
    }

    // A DOMException's name, such as TimeoutError, is what tells one from another.
    return codeOr(error instanceof DOMException ? error.name : error.constructor.name, 'Error');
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
        ...(error instanceof DatabaseError &&
            Object.fromEntries(
                NAMES.flatMap((name) => (error[name] ? [[name, error[name]]] : [])),
            )),
        at: framesOf(error),
        ...(cause && { cause }),
        ...(errors.length > 0 && { errors }),
    };
};

/** What a job may print of `error`, as fields for a JSON log line. */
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

/** `read`'s settings. Its errors name environment variables alone, so they print. */
export const settings = <T>(read: () => T): T => {
    try {
        return read();
    } catch (error) {
        throw new ReportedError(error instanceof Error ? error.message : 'no settings');
    }
};

// How long a job waits for its log lines to reach the reader before it exits.
const DRAIN_MS = 60_000;

// Resolves once every line written to `stream` so far has been handed to
// the reader: a write's callback runs after the writes queued before it.
const drained = (stream: NodeJS.WriteStream): Promise<void> =>
    new Promise((resolve) => {
        stream.write('', () => resolve());
    });

/**
 * Runs a job's `main`. A rejection goes to `report`, and the exit code is 1.
 * Otherwise the exit code is the one `main` resolves with, or
 * `process.exitCode` when it resolves with none. An error nothing caught,
 * such as a pool's `error` event with no listener, goes to `report` too and
 * ends the process with 1. An error any module passes to the console prints
 * as failureText has it.
 *
 * With `exitWhenDone` the process exits once `main` settles and its lines
 * are out, so a connection or connector left open cannot hold a Job to its
 * task timeout. A pipe's writes can be asynchronous (on macOS, or a slow
 * reader), so the exit waits for both streams to drain, for at most DRAIN_MS.
 */
export const runJob = async (
    main: () => Promise<number | void>,
    {
        report = (error) => console.error(`ERROR: ${failureText(error)}`),
        exitWhenDone = false,
    }: { report?: (error: unknown) => void; exitWhenDone?: boolean } = {},
): Promise<void> => {
    // The console formats an error with the method of this name when it has
    // one, wherever the error sits in what is logged.
    for (const { prototype } of [Error, DOMException]) {
        Object.defineProperty(prototype, inspect.custom, {
            configurable: true,
            value(this: Error) {
                return failureText(this);
            },
        });
    }

    // Node raises an unhandled rejection as an uncaught exception.
    process.on('uncaughtException', (error) => {
        try {
            report(error);
        } finally {
            process.exit(1);
        }
    });

    try {
        process.exitCode = (await main()) ?? process.exitCode;
    } catch (error) {
        report(error);
        process.exitCode = 1;
    }

    if (exitWhenDone) {
        await Promise.race([
            Promise.all([drained(process.stdout), drained(process.stderr)]),
            sleep(DRAIN_MS),
        ]);
        process.exit();
    }
};
