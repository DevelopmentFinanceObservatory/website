/** The section's root lives in signIn.ts, which the proxy loads. */
import { GRAPH_EXPLORER_PATH } from './signIn.ts';

export const EXPLORE_PATH = GRAPH_EXPLORER_PATH;

export const SEED_PATH = `${GRAPH_EXPLORER_PATH}/seed`;

export const CHECK_SHEET_PATH = `${GRAPH_EXPLORER_PATH}/check-sheet`;

export type GraphExplorerScreen = 'explore' | 'seed' | 'check-sheet';

export const screenOf = (path: string): GraphExplorerScreen => {
    if (path.startsWith(SEED_PATH)) return 'seed';
    if (path.startsWith(CHECK_SHEET_PATH)) return 'check-sheet';
    return 'explore';
};
