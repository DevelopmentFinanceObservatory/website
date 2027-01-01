import type { RoadmapData } from './corpusRoadmap.ts';

/**
 * The roadmap of the docs corpus version the site serves. The docs pointer refuses a version whose
 * roadmap breaks its schemas, so a roadmap read here has passed them.
 *
 * A version published before the roadmap joined the corpus, or a restore to one, still serves the
 * docs. The roadmap is then null, and a `roadmap_missing` line goes to the log at ERROR, once per
 * version and then at most once a minute.
 */

export const MISSING_LOG_INTERVAL_MS = 60_000;

export type RoadmapCorpus = { version: string; roadmap: RoadmapData | null };

export type MissingLog = { logged?: { version: string; at: number } };

export type ServedRoadmapOptions = {
    corpus: () => Promise<RoadmapCorpus>;
    state?: MissingLog;
    now?: () => number;
    log?: (line: Record<string, unknown>) => void;
};

const logLine = (line: Record<string, unknown>) => console.error(JSON.stringify(line));

export const createServedRoadmap =
    ({ corpus, state = {}, now = Date.now, log = logLine }: ServedRoadmapOptions) =>
    async (): Promise<RoadmapData | null> => {
        const current = await corpus();

        if (current.roadmap) {
            return current.roadmap;
        }

        const { logged } = state;

        if (logged?.version !== current.version || now() - logged.at >= MISSING_LOG_INTERVAL_MS) {
            state.logged = { version: current.version, at: now() };
            log({ severity: 'ERROR', message: 'roadmap_missing', version: current.version });
        }

        return null;
    };
