import * as Sentry from '@sentry/nextjs';

// Inert without NEXT_PUBLIC_SENTRY_DSN. No PII and no replay, so it needs no cookie consent.
Sentry.init({
    dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
    environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT ?? process.env.NODE_ENV,
    tracesSampleRate: 0.1,
    sendDefaultPii: false,
    // Same-origin tunnel (src/app/api/monitoring).
    tunnel: '/api/monitoring',
});

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
