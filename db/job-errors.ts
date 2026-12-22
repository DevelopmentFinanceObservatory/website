import { setTimeout as sleep } from 'node:timers/promises';
import { inspect } from 'node:util';

import { failureText, ReportedError } from '../src/lib/failure.ts';

/**
 * How a job reports a failure. Every job runs under runJob, which prints an
 * error as src/lib/failure.ts describes it, without the values it quotes.
 *
 * A job's own text prints when its error is a ReportedError. Text about
 * another error takes its words from failureLine.
 */
export * from '../src/lib/failure.ts';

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
