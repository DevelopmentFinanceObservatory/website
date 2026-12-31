'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { useChat } from './useChat';
import type { SavedConversation } from '@/lib/chat/history';
import { THIS_VERSION_WITHDRAWN } from '@/lib/search/withdrawn';
import {
    checkHrefs,
    NOTHING_WITHHELD,
    withdrawnData,
    withheldCardIds,
    withholdWithdrawn,
    withTurnsBehind,
    type Withheld,
} from '@/lib/studio/withdrawnCards';

/** What a conversation opens with: the turns its save says are hidden, and the
 *  first turn asked after they were. */
export type Opening = { turns: number[]; askedFrom: number };

export const openingOf = ({ withheld }: SavedConversation): Opening => ({
    turns: withheld?.turns ?? [],
    askedFrom: withheld?.askedFrom ?? Infinity,
});

const startOf = (opening: Opening | null): Withheld =>
    opening ? { ...NOTHING_WITHHELD, turns: new Set(opening.turns) } : NOTHING_WITHHELD;

/**
 * A reopened conversation without the figures that were withdrawn since. Its
 * cards come from the saved copy and then from the harness's, so each card is
 * checked as it arrives. `opening` is a new object for each conversation
 * reopened, whose cards are checked afresh, and null for a new conversation.
 * `asked` is the first turn asked since, or Infinity before one is.
 */
export const useWithdrawnCards = (
    {
        widgets,
        messages,
        activity,
    }: Pick<ReturnType<typeof useChat>, 'widgets' | 'messages' | 'activity'>,
    opening: Opening | null,
    asked: number,
) => {
    const [state, setState] = useState(() => ({ opening, withheld: startOf(opening) }));
    const checks = useRef({
        opening,
        hrefs: new Set<string>(),
        found: new Set<string>(),
        pending: Promise.resolve(),
    });
    const askedFrom = Math.min(asked, opening?.askedFrom ?? Infinity);
    const last = useMemo(
        () => (state.opening === opening ? state.withheld : startOf(opening)),
        [state, opening],
    );
    const withheld = useMemo(
        () => withTurnsBehind({ widgets, messages, activity }, last, askedFrom),
        [widgets, messages, activity, last, askedFrom],
    );

    // Kept in the render that finds it, so no frame shows an answer again.
    if (state.opening !== opening || state.withheld !== withheld) {
        setState({ opening, withheld });
    }

    useEffect(() => {
        if (opening === null) return;

        if (checks.current.opening !== opening) {
            checks.current = {
                opening,
                hrefs: new Set(),
                found: new Set(),
                pending: Promise.resolve(),
            };
        }

        const check = checks.current;
        const fresh = checkHrefs(widgets).filter((href) => !check.hrefs.has(href));

        if (fresh.length === 0) return;

        fresh.forEach((href) => check.hrefs.add(href));

        const answered = withdrawnData(fresh).then((found) => {
            if (found.length === 0) return;

            found.forEach((href) => check.found.add(href));
            setState((now) =>
                now.opening === opening
                    ? { opening, withheld: { ...now.withheld, hrefs: new Set(check.found) } }
                    : now,
            );
        });

        check.pending = Promise.all([check.pending, answered]).then(() => undefined);
    }, [widgets, opening]);

    /** `saved` as a share may send it, once every check has answered. */
    const forShare = useCallback(
        async (saved: SavedConversation): Promise<SavedConversation> => {
            const check = checks.current;

            await check.pending;

            const hrefs = new Set([...withheld.hrefs, ...check.found]);

            return withholdWithdrawn(
                saved,
                withTurnsBehind(saved, { hrefs, turns: withheld.turns }, askedFrom),
            );
        },
        [withheld, askedFrom],
    );
    /** What a save keeps of it (SavedConversation.withheld). */
    const mark = useMemo(
        () =>
            withheld.turns.size === 0
                ? undefined
                : {
                      turns: [...withheld.turns],
                      ...(askedFrom < Infinity && { askedFrom }),
                  },
        [withheld, askedFrom],
    );

    return useMemo(
        () => ({
            withheld,
            forShare,
            mark,
            shown: withholdWithdrawn({ widgets, messages, activity }, withheld),
            unavailable: Object.fromEntries(
                withheldCardIds(widgets, withheld).map((id) => [id, THIS_VERSION_WITHDRAWN]),
            ),
        }),
        [widgets, messages, activity, withheld, forShare, mark],
    );
};
