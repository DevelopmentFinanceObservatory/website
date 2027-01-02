'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { useChat } from './useChat';
import type { SavedConversation } from '@/lib/chat/history';
import { THIS_VERSION_WITHDRAWN } from '@/lib/search/withdrawn';
import { guestCheckClear, readGuestCheck } from '@/lib/studio/guestCheck';
import { useGuestCheck } from '@/lib/studio/useGuestCheck';
import {
    checkHrefs,
    NOTHING_WITHHELD,
    withdrawnData,
    withheldCardIds,
    withholdWithdrawn,
    turnsBehind,
    withoutTurnsFrom,
    withTurnsBehind,
    type Withheld,
} from '@/lib/studio/withdrawnCards';

/** What a conversation opens with: the turns its save says are hidden, and for
 *  each address of withdrawn data the first turn asked after it was found. */
export type Opening = { turns: number[]; askedFrom: Record<string, number> };

export const openingOf = ({ withheld }: SavedConversation): Opening => ({
    turns: withheld?.turns ?? [],
    askedFrom: withheld?.askedFrom ?? {},
});

// `behind` holds, for each address asked for, the turns its cards stood
// behind when the check started, since a card can move on before the answer.
const checksOf = (opening: Opening | null) => ({
    opening,
    behind: new Map<string, number[]>(),
    found: new Set<string>(),
    asked: new Set<string>(),
    // The addresses that have not answered.
    open: new Set<string>(),
    pending: Promise.resolve(),
});

const startOf = (opening: Opening | null): Withheld =>
    opening ? { ...NOTHING_WITHHELD, turns: new Set(opening.turns) } : NOTHING_WITHHELD;

const withFound = (
    { hrefs, turns }: Withheld,
    { behind }: ReturnType<typeof checksOf>,
    found: Iterable<string>,
): Withheld => ({
    hrefs: new Set([...hrefs, ...found]),
    turns: new Set([...turns, ...[...found].flatMap((href) => behind.get(href) ?? [])]),
});

/**
 * A reopened conversation without the figures that were withdrawn since. Its
 * cards come from the saved copy and then from the harness's, so each card is
 * checked as it arrives. `opening` is a new object for each conversation
 * reopened, whose cards are checked afresh, and null for a new conversation.
 * `asked` is the first turn asked or answered since, or Infinity before one is.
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
    const checks = useRef(checksOf(opening));
    const askedFrom = useCallback(
        (href: string) => Math.min(asked, opening?.askedFrom[href] ?? Infinity),
        [asked, opening],
    );
    const last = useMemo(
        () => (state.opening === opening ? state.withheld : startOf(opening)),
        [state, opening],
    );
    const withheld = useMemo(
        () =>
            withoutTurnsFrom(
                withTurnsBehind({ widgets, messages, activity }, last, askedFrom),
                asked,
            ),
        [widgets, messages, activity, last, askedFrom, asked],
    );

    // Kept in the render that finds it, so no frame shows an answer again.
    if (state.opening !== opening || state.withheld !== withheld) {
        setState({ opening, withheld });
    }

    const { status: guestCheck } = useGuestCheck();

    useEffect(() => {
        if (checks.current.opening !== opening) {
            checks.current = checksOf(opening);
        }

        if (opening === null) return;

        const check = checks.current;
        const fresh = checkHrefs(widgets).filter((href) => !check.asked.has(href));

        if (fresh.length === 0) return;

        fresh.forEach((href) => {
            check.behind.set(href, turnsBehind({ widgets, messages, activity }, href, askedFrom));
            check.open.add(href);
        });

        // A guest's own card answers only once the guest is known.
        if (!guestCheckClear(readGuestCheck())) return;

        fresh.forEach((href) => check.asked.add(href));

        const answered = withdrawnData(fresh, (href, gone) => {
            check.open.delete(href);

            if (gone) check.found.add(href);
        }).then((found) => {
            if (found.length === 0) return;

            setState((now) =>
                now.opening === opening
                    ? { opening, withheld: withFound(now.withheld, check, check.found) }
                    : now,
            );
        });

        check.pending = Promise.all([check.pending, answered]).then(() => undefined);
    }, [widgets, messages, activity, opening, askedFrom, guestCheck]);

    /** What is left out once every check has answered. `within` bounds the wait
     *  in ms, after which data that has not answered is left out too. */
    const settled = useCallback(
        async (within?: number): Promise<Withheld> => {
            const check = checks.current;

            await (within === undefined
                ? check.pending
                : Promise.race([
                      check.pending,
                      new Promise((resolve) => setTimeout(resolve, within)),
                  ]));

            return withoutTurnsFrom(
                withFound(withheld, check, [...check.found, ...check.open]),
                asked,
            );
        },
        [withheld, asked],
    );
    /** What a save keeps of it (SavedConversation.withheld). */
    const mark = useMemo(
        () =>
            withheld.turns.size === 0
                ? undefined
                : {
                      turns: [...withheld.turns],
                      askedFrom: {
                          ...opening?.askedFrom,
                          ...Object.fromEntries(
                              [...withheld.hrefs]
                                  .map((href) => [href, askedFrom(href)] as const)
                                  .filter(([, turn]) => turn < Infinity),
                          ),
                      },
                  },
        [withheld, opening, askedFrom],
    );

    return useMemo(
        () => ({
            withheld,
            settled,
            mark,
            shown: withholdWithdrawn({ widgets, messages, activity }, withheld),
            unavailable: Object.fromEntries(
                withheldCardIds(widgets, withheld).map((id) => [id, THIS_VERSION_WITHDRAWN]),
            ),
        }),
        [widgets, messages, activity, withheld, settled, mark],
    );
};
