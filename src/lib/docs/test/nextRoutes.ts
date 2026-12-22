/**
 * The redirects and rewrites `next start` applies, read from next.config.ts by
 * Next's own loader, so a test or script sees the routes the server sees.
 * Loading takes up to five seconds on a cold cache, most of it Next compiling
 * the config.
 */
import { createRequire } from 'node:module';
import path from 'node:path';

import type { Redirect, Rewrite } from 'next/dist/lib/load-custom-routes';

// Next's server modules are CommonJS with an `__esModule` default, which an
// ESM import under Node wraps once more.
const requireCjs = createRequire(import.meta.url);

const { default: loadConfig } = requireCjs(
    'next/dist/server/config.js',
) as typeof import('next/dist/server/config');
const { default: loadCustomRoutes } = requireCjs(
    'next/dist/lib/load-custom-routes.js',
) as typeof import('next/dist/lib/load-custom-routes');
const { PHASE_PRODUCTION_BUILD } = requireCjs(
    'next/dist/shared/lib/constants.js',
) as typeof import('next/dist/shared/lib/constants');

const ROOT = path.resolve(import.meta.dirname, '../../../..');

export type NextRoutes = {
    redirects: Redirect[];
    // In the order the server tries them: before the filesystem, after it,
    // and after the dynamic routes.
    beforeFiles: Rewrite[];
    afterFiles: Rewrite[];
    fallback: Rewrite[];
};

export const loadNextRoutes = async (): Promise<NextRoutes> => {
    const config = await loadConfig(PHASE_PRODUCTION_BUILD, ROOT, { silent: true });
    const { redirects, rewrites } = await loadCustomRoutes(config);

    return { redirects, ...rewrites };
};
