import { join } from 'node:path';
import { after, before, type TestContext } from 'node:test';

import { build } from 'esbuild';
import { chromium, type Browser, type Route } from 'playwright-core';

const ROOT = join(import.meta.dirname, '../..');
export const ORIGIN = 'https://legacy-link.test';
const FIRST_SHARD = /^(?:1\/\d+)?$/.test(process.env.STUDIO_REPLAY_SHARD ?? '');
export const replay = { skip: !FIRST_SHARD && 'the first shard runs it' };
export type Handler = (route: Route) => Promise<void>;

export const createSearchReplay = (contents: string, forbidLegacy: boolean) => {
    let browser: Browser;
    let script: string;

    before(async () => {
        if (!FIRST_SHARD) return;

        const result = await build({
            absWorkingDir: ROOT,
            stdin: {
                contents,
                resolveDir: ROOT,
                loader: 'tsx',
            },
            bundle: true,
            write: false,
            platform: 'browser',
            jsx: 'automatic',
            define: {
                'process.env': '{}',
                'process.env.NODE_ENV': '"production"',
                'process.env.NEXT_PUBLIC_SEARCH_API_BASE': '""',
            },
            alias: { '@': './src' },
            plugins: [
                {
                    name: 'browser-shell',
                    setup(build) {
                        // The viewer, its React state, and its API clients run unchanged.
                        build.onResolve(
                            {
                                filter: /^(?:next\/(?:navigation|link)|node:crypto)$|\.(?:scss|svg)$/,
                            },
                            ({ path }) => ({ path, namespace: 'browser-shell' }),
                        );
                        build.onLoad({ filter: /.*/, namespace: 'browser-shell' }, ({ path }) => ({
                            contents:
                                path === 'next/navigation'
                                    ? 'const params = new URLSearchParams(location.search); export const useSearchParams = () => params; export const useRouter = () => ({ push: (href) => location.assign(href) });'
                                    : path === 'next/link'
                                      ? `import {createElement} from 'react'; export default function Link({prefetch, ...props}) { return createElement('a', props); }`
                                      : path === 'node:crypto'
                                        ? 'export const createHash = () => { throw new Error("Server hash reached the browser"); };'
                                        : path.endsWith('.scss')
                                          ? 'export default {}'
                                          : 'export default () => null;',
                            resolveDir: ROOT,
                        }));
                    },
                },
            ],
        });
        script = result.outputFiles[0]!.text;
        browser = await chromium.launch({ headless: true });
    });

    after(async () => browser?.close());

    return async (
        t: TestContext,
        params: URLSearchParams,
        handlers: Record<string, Handler>,
        { fileUrl, mainAttributes = '' }: { fileUrl?: string; mainAttributes?: string } = {},
    ) => {
        const page = await browser.newPage();
        page.setDefaultTimeout(5000);
        const errors: string[] = [];
        const calls: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await page.route('**/*', async (route) => {
            if (route.request().url() === fileUrl) return route.continue();

            const { origin, pathname } = new URL(route.request().url());
            if (origin === ORIGIN && pathname === '/data') {
                return route.fulfill({
                    contentType: 'text/html',
                    body: `<!doctype html><main ${mainAttributes}></main>`,
                });
            }
            if (origin === ORIGIN && pathname === '/api/events')
                return route.fulfill({ status: 204 });
            if (
                forbidLegacy &&
                /^\/api\/(?:v1\/|legacy-search\/|datasets(?:\/|$)|search(?:\/|$))/.test(pathname)
            ) {
                errors.push(`Unexpected v1 request ${route.request().url()}`);
                return route.abort();
            }
            if (origin === ORIGIN && pathname in handlers) {
                calls.push(`${route.request().method()} ${pathname}`);
                return handlers[pathname]!(route);
            }
            errors.push(`Unexpected request ${route.request().url()}`);
            return route.abort();
        });
        t.after(async () => {
            if (errors.length) t.diagnostic(errors.join('\n'));
            await page.close();
        });
        await page.goto(`${ORIGIN}/data?${params}`);
        await page.addScriptTag({ content: script });
        return { page, calls, errors };
    };
};
