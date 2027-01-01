import type { DocsCorpusStatus, DocsPointer } from './pointer.ts';

/**
 * For an uptime check: 200 while the site serves the version current.json names, else 503. A probe
 * moves the site to a new version, or logs the refusal of a bad one again, inside its own request.
 */

export const pointerStatus = async (pointer: DocsPointer): Promise<DocsCorpusStatus> => {
    await pointer.refresh();

    return pointer.status();
};

export const isServing = (status: DocsCorpusStatus): boolean =>
    status.live_version !== null && !status.fallback;

export const createDocsCorpusHandler =
    (status: () => Promise<DocsCorpusStatus>) => async (): Promise<Response> => {
        const answer = await status();

        return Response.json(answer, {
            status: isServing(answer) ? 200 : 503,
            headers: { 'Cache-Control': 'no-store' },
        });
    };
