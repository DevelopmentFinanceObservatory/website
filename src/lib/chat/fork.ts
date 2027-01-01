import { withInherited } from '../studio/transcript.ts';

import { forkedCanvas, withUnheldShownCards } from './canvas.ts';
import type { SavedConversation } from './history.ts';

/**
 * None of the inherited turn keys numbers the fork's own session. `saveWriter` and `saveSeq` order
 * the source's saves only.
 */
export const forkOf = (
    saved: SavedConversation,
): Pick<
    SavedConversation,
    'messages' | 'canvas' | 'localIds' | 'removedIds' | 'owedRemovals' | 'saveWriter' | 'saveSeq'
> => ({
    messages: withInherited(saved.messages),
    ...forkedCanvas(saved),
    saveWriter: undefined,
    saveSeq: undefined,
});

/**
 * A save with no harness session is a fork that has not run a turn yet. One saved before forks
 * named their local cards has them named here.
 */
export const openedSave = (stored: SavedConversation): SavedConversation => {
    const saved = withUnheldShownCards(stored);

    if (saved.sessionId) {
        return saved;
    }

    return stored.localIds
        ? { ...saved, messages: withInherited(saved.messages) }
        : { ...saved, ...forkOf(saved) };
};
