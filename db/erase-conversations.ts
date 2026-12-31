import { parseArgs } from 'node:util';
import { drizzle } from 'drizzle-orm/node-postgres';

import { openPool } from '../scripts/open-pool.ts';
import {
    eraseConversations,
    eraseInHarness,
    FAILURE_EVENT,
    SUMMARY_EVENT,
} from './conversation-erase.ts';

// The conversation erasure Job's command (`node dist/erase-conversations.cjs`,
// see deploy/Dockerfile). It reads the database as the runtime does and the
// harness at STUDIO_API_BASE with STUDIO_TOKEN. It counts what is due unless
// given --apply.

// Under the Job's 1800 s task timeout.
const RUN_DEADLINE_MS = 25 * 60_000;

const required = (name: string): string => {
    const value = process.env[name]?.trim();

    if (!value) {
        throw new Error(`missing required environment variable ${name}`);
    }

    return value;
};

const main = async (): Promise<void> => {
    const { values } = parseArgs({ options: { apply: { type: 'boolean', default: false } } });
    const signal = AbortSignal.timeout(RUN_DEADLINE_MS);
    const erase = eraseInHarness({
        base: required('STUDIO_API_BASE').replace(/\/+$/, ''),
        token: required('STUDIO_TOKEN'),
        signal,
    });
    const { pool, close } = await openPool();

    try {
        const { counts, failure } = await eraseConversations(drizzle(pool), erase, {
            apply: values.apply,
            signal,
        });

        console.log(JSON.stringify({ event: SUMMARY_EVENT, apply: values.apply, ...counts }));

        if (counts.failed > 0) {
            throw failure;
        }
    } finally {
        await close();
    }
};

// A database error's message can quote a row, so the line carries its cause's
// code and leaves the message out.
main().catch((error: unknown) => {
    const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;

    console.error(
        JSON.stringify({
            severity: 'ERROR',
            event: FAILURE_EVENT,
            code: (cause as { code?: unknown } | null)?.code ?? null,
            detail:
                error instanceof Error && error.cause === undefined ? error.message : 'see code',
        }),
    );
    process.exitCode = 1;
});
