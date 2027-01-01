import * as Sentry from '@sentry/nextjs';

import { sentryOptions } from './src/lib/sentryOptions';

// Node runtime. Inert without SENTRY_DSN. No request headers are sent.
Sentry.init(sentryOptions(Sentry));
