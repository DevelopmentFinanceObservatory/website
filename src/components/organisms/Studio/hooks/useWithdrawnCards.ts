'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

import type { useChat } from './useChat';
import { THIS_VERSION_WITHDRAWN } from '@/lib/search/withdrawn';
import { checkHrefs, withdrawnData, withholdWithdrawn } from '@/lib/studio/withdrawnCards';

/**
 * A reopened conversation without the figures that were withdrawn since. Its
 * cards come from the saved copy and then from the harness's, so each card is
 * checked as it arrives. `opening` is a new object for each conversation
 * reopened, whose cards are checked afresh, and null for a new conversation.
 */
export const useWithdrawnCards = (
    {
        widgets,
        messages,
        activity,
    }: Pick<ReturnType<typeof useChat>, 'widgets' | 'messages' | 'activity'>,
    opening: object | null,
) => {
    const [withdrawn, setWithdrawn] = useState<ReadonlySet<string>>(() => new Set());
    const asked = useRef({ opening, hrefs: new Set<string>() });

    useEffect(() => {
        if (opening === null) return;

        if (asked.current.opening !== opening) asked.current = { opening, hrefs: new Set() };

        const { hrefs } = asked.current;
        const fresh = checkHrefs(widgets).filter((href) => !hrefs.has(href));

        if (fresh.length === 0) return;

        fresh.forEach((href) => hrefs.add(href));
        void withdrawnData(fresh).then((found) => {
            if (found.length > 0) setWithdrawn((known) => new Set([...known, ...found]));
        });
    }, [widgets, opening]);

    return useMemo(() => {
        const { shown, cardIds } = withholdWithdrawn({ widgets, messages, activity }, withdrawn);

        return {
            shown,
            unavailable: Object.fromEntries(cardIds.map((id) => [id, THIS_VERSION_WITHDRAWN])),
            withdrawn,
        };
    }, [widgets, messages, activity, withdrawn]);
};
