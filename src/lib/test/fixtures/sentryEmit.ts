/**
 * Sends an ordinary error, a failed query, a refusal of each kind of mail and
 * one transaction from a keyed request through Sentry, set up with the site's options and a fake transport, and prints every
 * envelope it would have sent as JSON. Run in its own process per runtime by
 * src/lib/test/sentryHeaders.test.ts: plain `node` loads the Node SDK, and
 * `node --conditions=edge-light` loads the Edge one.
 *
 * SENTRY_EMIT_DEFAULTS=1 leaves the site's integrations and hooks out, so the test can
 * show that the probe catches the leak it guards against.
 */
import { createRequire } from 'node:module';

import { DrizzleQueryError } from 'drizzle-orm/errors';
import { DatabaseError } from 'pg';

import type * as SentryModule from '@sentry/nextjs';

import { signInCodeMessage } from '../../auth/emailSignIn.ts';
import { sendFeedbackEmail } from '../../feedback/mailer.ts';
import { sendMail } from '../../mail/send.ts';
import { refusingServer } from '../../mail/test/refusingServer.ts';
import { sentryOptions } from '../../sentryOptions.ts';

// Loaded with require, as Next's bundles do, so `--conditions=edge-light`
// picks the Edge build and its imports resolve without file extensions.
const Sentry = createRequire(import.meta.url)('@sentry/nextjs') as typeof SentryModule;

const sent: unknown[] = [];

const options = sentryOptions(Sentry, {
    SENTRY_DSN: 'https://public@o0.ingest.sentry.io/0',
    NODE_ENV: 'test',
});

Sentry.init({
    ...options,
    ...(process.env.SENTRY_EMIT_DEFAULTS === '1' && {
        integrations: [],
        beforeSend: undefined,
        beforeBreadcrumb: undefined,
    }),
    tracesSampleRate: 1,
    transport: () => ({
        send: async (envelope: unknown) => {
            sent.push(envelope);

            return { statusCode: 200 };
        },
        flush: async () => true,
    }),
});

const headers = {
    authorization: `Bearer ${process.env.PROBE_BEARER}`,
    'x-api-key': process.env.PROBE_ALIAS ?? '',
    'user-agent': 'sentry-probe/1',
};

// The error path: Next.js logs a request's error whole, then calls
// onRequestError (src/instrumentation.ts).
const refused = new DrizzleQueryError(
    'insert into "user" ("email") values ($1)',
    [process.env.PROBE_VALUE],
    Object.assign(
        new DatabaseError(`Failing row contains (${process.env.PROBE_VALUE}).`, 1, 'error'),
        { severity: 'ERROR', code: '23505', table: 'user' },
    ),
);

const address = process.env.PROBE_VALUE ?? '';
const { env: smtp, close } = await refusingServer(address);

Object.assign(process.env, smtp, { FEEDBACK_FROM: 'a@site.test', FEEDBACK_TO: 'b@site.test' });

const mails = await Promise.allSettled([
    sendFeedbackEmail({ message: 'hello', email: address, page: null }),
    sendMail({ from: 'a@site.test', to: address, ...signInCodeMessage('123456') }),
]);

close();

const refusals = mails.map((mail) => (mail.status === 'rejected' ? mail.reason : null));

for (const error of [new Error('probe error'), refused, ...refusals]) {
    // stdout holds the envelopes alone, and Sentry records the line first.
    console.error(error);
    Sentry.captureRequestError(
        error,
        { path: '/api/v1/probe', method: 'GET', headers },
        { routerKind: 'App Router', routePath: '/api/v1/[...path]', routeType: 'route' },
    );
}

// The transaction path: a sampled request with no error.
Sentry.withIsolationScope((scope) => {
    scope.setSDKProcessingMetadata({
        normalizedRequest: { url: 'http://localhost/api/v1/probe', method: 'GET', headers },
    });
    Sentry.startSpan({ name: 'GET /api/v1/probe', forceTransaction: true }, () => {
        Sentry.startSpan({ name: 'child' }, () => {});
    });
});

await Sentry.flush(2000);
process.stdout.write(JSON.stringify(sent));
