import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';

import type { Browser } from 'playwright-core';

import { launchBrowser } from '../browser.ts';

export const startBrowser = (): Promise<Browser | string> =>
    launchBrowser().catch((error: Error) => error.message);

/**
 * Without a browser the test skips, and under CI it fails, so a runner missing Chrome cannot drop
 * these tests unseen.
 */
export const hasBrowser = (t: TestContext, browser: Browser | string): browser is Browser => {
    if (typeof browser !== 'string') {
        return true;
    }

    if (process.env.CI) {
        assert.fail(browser);
    }

    t.skip(browser);

    return false;
};
