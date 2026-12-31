import type { ChatMessage, TurnWidget } from '@/components/organisms/Studio/hooks/useChat';

import { apisCall, globalFetch } from '../apis/call.ts';
import type { Fetch } from '../googleIdToken.ts';
import { versionHref } from '../search/v2/versionOpen.ts';
import { VERSION_SHAPE } from '../search/versionLink.ts';
import { isWithdrawnVersion } from '../search/withdrawn.ts';
import type { ActivityEntry } from './activity.ts';
import { messageTurns } from './activityView.ts';
import { gateOf } from './gate.ts';
import { heldDataCard, LIVE_REFRESH_CONCURRENCY } from './liveCards.ts';
import { widgetTitle } from './widgetTitle.ts';

/**
 * A saved conversation keeps the figures its cards and answers showed. When it
 * is reopened, each stored version behind a card is asked for once, and what a
 * withdrawn version put on the page is left out of everything the page draws.
 * The saved copy keeps its figures.
 */

/** What stands in place of an answer that a withdrawn card came with. */
export const ANSWER_WITHHELD =
    'This answer is hidden because data it used was withdrawn. Ask again to use the current data.';

/** Where the API says whether the data `widget` shows was withdrawn. Cards on
 *  one stored version share an address. A frame from before `cv_` versions has
 *  none of its own, so its card's revision is asked for. */
const checkHref = (widget: TurnWidget): string | null => {
    if (widget.kind === 'text') return null;

    const { frame, ref } = widget;

    if (frame && VERSION_SHAPE.test(frame.content_version)) {
        return versionHref(frame.spec_id, frame.content_version);
    }

    return ref
        ? `/api/studio/components/${encodeURIComponent(ref.component_id)}?revision=${ref.revision}`
        : null;
};

export const checkHrefs = (widgets: readonly TurnWidget[]): string[] => [
    ...new Set(widgets.map(checkHref).filter((href) => href !== null)),
];

/** Those of `hrefs` that answer that the data was withdrawn.
 *  A check that fails for another reason leaves its cards as they are. */
export const withdrawnData = async (
    hrefs: readonly string[],
    fetchImpl: Fetch = globalFetch,
): Promise<string[]> => {
    const gate = gateOf(LIVE_REFRESH_CONCURRENCY);

    const checked = await Promise.all(
        hrefs.map((href) =>
            gate(async () => {
                try {
                    const response = await apisCall(fetchImpl, href, { cache: 'no-cache' });

                    if (response.ok) {
                        await response.body?.cancel();

                        return [];
                    }

                    if (isWithdrawnVersion(await response.json())) return [href];

                    console.warn('studio: a saved card was not checked', href, response.status);
                } catch (error) {
                    console.warn('studio: a saved card was not checked', href, error);
                }

                return [];
            }),
        ),
    );

    return checked.flat();
};

/** `widget` with its title and reference and none of its figures. */
const withheldCard = (widget: Exclude<TurnWidget, { kind: 'text' }>): TurnWidget => {
    const { madeIn, replaced, changedIn, placeholderId, frame } = widget;
    const held = heldDataCard(widget, widget.ref);
    const name = widgetTitle(widget);

    return {
        madeIn,
        replaced,
        changedIn,
        placeholderId,
        ...held,
        frame,
        ...(held.kind === 'key_number' ? { label: name } : { title: name }),
    } as TurnWidget;
};

type Shown = {
    widgets: TurnWidget[];
    messages: ChatMessage[];
    activity?: ActivityEntry[];
};

/** `shown` without what came from the `withdrawn` data: its cards keep their
 *  title and reference, and the answers of the turns that drew them or asked
 *  about them read ANSWER_WITHHELD. */
export const withholdWithdrawn = <T extends Shown>(
    shown: T,
    withdrawn: ReadonlySet<string>,
): { shown: T; cardIds: string[] } => {
    const gone = shown.widgets.filter((widget) => {
        const href = checkHref(widget);

        return href !== null && withdrawn.has(href);
    });

    if (gone.length === 0) return { shown, cardIds: [] };

    const ids = new Set(gone.map((widget) => widget.id));
    const turns = messageTurns(shown.messages, shown.activity ?? []);
    const goneTurns = new Set([
        ...gone.flatMap((widget) => [widget.turn, ...(widget.changedIn ?? [])]),
        ...shown.messages.flatMap((message, at) =>
            message.role === 'user' && message.cardId && ids.has(message.cardId) ? [turns[at]] : [],
        ),
    ]);

    return {
        cardIds: [...ids],
        shown: {
            ...shown,
            widgets: shown.widgets.map((widget) =>
                ids.has(widget.id) && widget.kind !== 'text' ? withheldCard(widget) : widget,
            ),
            messages: shown.messages.map((message, at) =>
                message.role === 'bot' && message.text && goneTurns.has(turns[at])
                    ? { ...message, text: ANSWER_WITHHELD }
                    : message,
            ),
            activity: shown.activity?.map((entry) =>
                goneTurns.has(entry.turn)
                    ? {
                          ...entry,
                          tools: entry.tools.map((tool) => ({ ...tool, summary: undefined })),
                      }
                    : entry,
            ),
        },
    };
};
