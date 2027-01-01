import type { SavedConversation } from './history.ts';
import type { SaveOutcome } from './historyClient.ts';
import {
    changesOf,
    type ConversationSave,
    type SaveChange,
    SESSION,
    withChanges,
} from './saveChanges.ts';

type Turn = { saved: SavedConversation; answer: Promise<SaveOutcome> };

/**
 * One at a time, since a save that lands late could undo a newer one. Saves made while one is on
 * its way wait as one, the latest, and share its outcome. `over` puts what the page changed since
 * over another page's newer document.
 */
export const createSaveQueue = (
    stored: SavedConversation | undefined,
    push: (save: ConversationSave) => Promise<SaveOutcome>,
): {
    save: (saved: SavedConversation) => Promise<SaveOutcome>;
    over: (newer: SavedConversation, page: SavedConversation) => SavedConversation;
} => {
    const sessionSave = stored?.sessionSave;
    let base = stored;
    // The parts of failed saves, any of which can have landed, and the session once another page's
    // stays.
    let unsure: SaveChange[] = [];
    let last: Promise<unknown> = Promise.resolve();
    let waiting: Turn | null = null;

    const send = async (page: SavedConversation): Promise<SaveOutcome> => {
        const saved = { ...page, sessionSave };
        const changed = base && changesOf(base, saved, unsure);
        const outcome = await push(changed ? { ...saved, changed } : saved);

        if (outcome === 'failed' || outcome === 'deleted') {
            unsure = changed ?? [];
        } else {
            base = saved;
            unsure = outcome === 'behind' ? [[SESSION]] : [];
        }

        return outcome;
    };

    const save = (saved: SavedConversation): Promise<SaveOutcome> => {
        if (waiting) {
            waiting.saved = saved;

            return waiting.answer;
        }

        const turn: Turn = {
            saved,
            answer: last.then(() => {
                waiting = null;

                return send(turn.saved);
            }),
        };

        waiting = turn;
        last = turn.answer.catch(() => undefined);

        return turn.answer;
    };

    return {
        save,
        over: (newer, page) => {
            const now = { ...page, sessionSave };

            return base ? withChanges(newer, now, changesOf(base, now, unsure)).saved : newer;
        },
    };
};
