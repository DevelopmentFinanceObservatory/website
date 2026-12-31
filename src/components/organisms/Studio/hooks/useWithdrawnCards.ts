'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

import type { useChat } from './useChat';
import { THIS_VERSION_WITHDRAWN } from '@/lib/search/withdrawn';
import {
    checkHrefs,
    NOTHING_WITHHELD,
    withdrawnData,
    withheldCardIds,
    withholdWithdrawn,
    withTurnsBehind,
} from '@/lib/studio/withdrawnCards';

/**
 * A reopened conversation without the figures that were withdrawn since. Its
 * cards come from the saved copy and then from the harness's, so each card is
 * checked as it arrives. `opening` is a new object for each conversation
 * reopened, whose cards are checked afresh, and null for a new conversation.
 * `askedFrom` is the first turn asked since, or Infinity before one is.
 */
export const useWithdrawnCards = (
    {
        widgets,
        messages,
        activity,
    }: Pick<ReturnType<typeof useChat>, 'widgets' | 'messages' | 'activity'>,
    opening: object | null,
    askedFrom: number,
) => {
    const [state, setState] = useState({ opening, withheld: NOTHING_WITHHELD });
    const asked = useRef({ opening, hrefs: new Set<string>() });
    const last = state.opening === opening ? state.withheld : NOTHING_WITHHELD;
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

        if (asked.current.opening !== opening) asked.current = { opening, hrefs: new Set() };

        const { hrefs } = asked.current;
        const fresh = checkHrefs(widgets).filter((href) => !hrefs.has(href));

        if (fresh.length === 0) return;

        fresh.forEach((href) => hrefs.add(href));
        void withdrawnData(fresh).then((found) => {
            if (found.length === 0) return;

            setState((now) =>
                now.opening === opening
                    ? {
                          opening,
                          withheld: {
                              ...now.withheld,
                              hrefs: new Set([...now.withheld.hrefs, ...found]),
                          },
                      }
                    : now,
            );
        });
    }, [widgets, opening]);

    return useMemo(
        () => ({
            withheld,
            shown: withholdWithdrawn({ widgets, messages, activity }, withheld),
            unavailable: Object.fromEntries(
                withheldCardIds(widgets, withheld).map((id) => [id, THIS_VERSION_WITHDRAWN]),
            ),
        }),
        [widgets, messages, activity, withheld],
    );
};
