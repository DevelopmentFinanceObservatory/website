import type { RoadmapData } from './corpusRoadmap.ts';

/**
 * The roadmap the site serves: the one in the docs corpus version the site
 * serves (docs corpus contract, "Roadmap"). The docs pointer refuses a
 * version whose roadmap breaks its schemas and keeps the version before it,
 * so a roadmap read here has passed them.
 *
 * A version without a roadmap still serves the docs: one published before
 * the roadmap joined the corpus, or a restore to one. The roadmap then
 * stays the last one this process served, and with none the call rejects
 * with a RoadmapUnavailableError. Either way a `roadmap_missing` line goes
 * to the log at ERROR, once per version and then at most once a minute.
 */

export const MISSING_LOG_INTERVAL_MS = 60_000;

export class RoadmapUnavailableError extends Error {
    override name = 'RoadmapUnavailableError';
}

/** What the docs corpus gives the roadmap: its version and its roadmap. */
export type RoadmapCorpus = { version: string; roadmap: RoadmapData | null };

/** The roadmap last served, kept across the copies of this module Next
 *  bundles into each route. */
export type HeldRoadmap = {
    held?: { version: string; roadmap: RoadmapData };
    logged?: { version: string; at: number };
};

export type ServedRoadmapOptions = {
    corpus: () => Promise<RoadmapCorpus>;
    state?: HeldRoadmap;
    now?: () => number;
    log?: (line: Record<string, unknown>) => void;
};

const logLine = (line: Record<string, unknown>) => console.error(JSON.stringify(line));

export const createServedRoadmap =
    ({ corpus, state = {}, now = Date.now, log = logLine }: ServedRoadmapOptions) =>
    async (): Promise<RoadmapData> => {
        const current = await corpus();

        if (current.roadmap) {
            state.held = { version: current.version, roadmap: current.roadmap };

            return current.roadmap;
        }

        const { logged } = state;

        if (logged?.version !== current.version || now() - logged.at >= MISSING_LOG_INTERVAL_MS) {
            state.logged = { version: current.version, at: now() };
            log({
                severity: 'ERROR',
                message: 'roadmap_missing',
                version: current.version,
                // The version whose roadmap the page shows instead, or null
                // when the page has none to show.
                served_version: state.held?.version ?? null,
            });
        }

        if (state.held) {
            return state.held.roadmap;
        }

        throw new RoadmapUnavailableError(
            `docs corpus version ${current.version} holds no roadmap, and none was served before it`,
        );
    };
