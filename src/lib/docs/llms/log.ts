import { requestAgent } from '../../bot.ts';
import { docsCorpusSetting, docsUnconfiguredResponse } from '../source/setting.ts';

/**
 * The only record of a read of a Markdown twin or an llms file: the proxy matcher skips paths with
 * an extension and PostHog's `page.view` is client-side.
 */
export const logDocsRead = (request: Request, status: number): void => {
    const { agent, agentName } = requestAgent(request.headers);

    console.log(
        JSON.stringify({
            severity: 'INFO',
            message: 'docs_read',
            path: new URL(request.url).pathname,
            agent,
            agent_name: agentName,
            status,
        }),
    );
};

const HEADERS = {
    'Content-Type': 'text/plain; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    // The site checks for a new corpus version once a minute, so a cache keeps the text no longer
    // than that.
    'Cache-Control': 'public, max-age=60',
} as const;

export const textResponse = (
    request: Request,
    text: string | undefined,
    contentType: string = HEADERS['Content-Type'],
): Response => {
    const status = text === undefined ? 404 : 200;

    logDocsRead(request, status);

    return text === undefined
        ? new Response('Not found', { status })
        : new Response(text, { headers: { ...HEADERS, 'Content-Type': contentType } });
};

/** Answers 503 while no corpus is set, so a site without one serves every other route. */
export const docsRoute =
    <TArgs extends unknown[]>(handler: (request: Request, ...args: TArgs) => Promise<Response>) =>
    async (request: Request, ...args: TArgs): Promise<Response> => {
        if (!docsCorpusSetting()) {
            logDocsRead(request, 503);

            return docsUnconfiguredResponse();
        }

        return handler(request, ...args);
    };
