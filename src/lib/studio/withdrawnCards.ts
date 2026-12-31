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

/** What stands in place of a note written in the same turn. */
export const NOTE_WITHHELD = 'This note is hidden because data it used was withdrawn.';

const CHECK_TIMEOUT_MS = 15_000;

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
                    const response = await apisCall(fetchImpl, href, {
                        cache: 'no-cache',
                        signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
                    });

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

type DataCard = Exclude<TurnWidget, { kind: 'text' }>;

/** `widget` with its title, reference, periods and series names, and none of
 *  its figures. The periods and names keep the card's view and its width. */
const withheldCard = (widget: DataCard): TurnWidget => {
    const { turn, madeIn, replaced, changedIn, placeholderId, frame } = widget;
    const held = heldDataCard(widget, widget.ref);
    const kept = { turn, madeIn, replaced, changedIn, placeholderId, frame };
    const name = widgetTitle(widget);

    if (held.kind === 'key_number') return { ...held, ...kept, label: name };
    if (held.kind !== 'chart' || widget.kind !== 'chart') return { ...held, ...kept, title: name };

    return {
        ...held,
        ...kept,
        title: name,
        categories: widget.categories,
        series: widget.series.map(({ label, values }) => ({
            label,
            values: values.map(() => null),
        })),
    };
};

type Shown = {
    widgets: TurnWidget[];
    messages: ChatMessage[];
    activity?: ActivityEntry[];
};

/** What a reopened conversation leaves out: the cards on the data at `hrefs`,
 *  and what `turns` said. */
export type Withheld = { hrefs: ReadonlySet<string>; turns: ReadonlySet<number> };

export const NOTHING_WITHHELD: Withheld = { hrefs: new Set(), turns: new Set() };

const onWithdrawn = (widget: TurnWidget, { hrefs }: Withheld): widget is DataCard => {
    const href = checkHref(widget);

    return href !== null && hrefs.has(href);
};

/** `withheld` with the turns that drew, changed or asked about a card on
 *  withdrawn data. A turn stays in once found, since a card redrawn on current
 *  data leaves the old answer behind. Questions from turn `askedFrom` on were
 *  asked after the conversation reopened, so their answers are new. */
export const withTurnsBehind = (
    { widgets, messages, activity }: Shown,
    withheld: Withheld,
    askedFrom: number,
): Withheld => {
    const gone = widgets.filter((widget) => onWithdrawn(widget, withheld));

    if (gone.length === 0) return withheld;

    const ids = new Set(gone.flatMap(({ id, replaced }) => [id, ...(replaced ?? [])]));
    const turnAt = messageTurns(messages, activity ?? []);
    const found = [
        ...(activity ?? []).map(({ turn, tools }) =>
            tools.some(({ widgetId }) => widgetId !== undefined && ids.has(widgetId))
                ? turn
                : undefined,
        ),
        ...gone.flatMap(({ turn, madeIn, changedIn }) => [turn, madeIn, ...(changedIn ?? [])]),
        ...messages.map((message, at) =>
            message.role === 'user' &&
            message.cardId !== undefined &&
            ids.has(message.cardId) &&
            turnAt[at]! < askedFrom
                ? turnAt[at]
                : undefined,
        ),
    ].filter((turn) => turn !== undefined && !withheld.turns.has(turn)) as number[];

    return found.length === 0
        ? withheld
        : { ...withheld, turns: new Set([...withheld.turns, ...found]) };
};

// Its suggestions can quote the figure as well.
const withheldAnswer = (message: Extract<ChatMessage, { role: 'bot' }>): ChatMessage => ({
    ...message,
    text: ANSWER_WITHHELD,
    followups: undefined,
    chips: undefined,
    newQuestion: undefined,
});

/** `shown` without what `withheld` names. A data card keeps its title and
 *  reference. An answer, and a note the assistant wrote, give way to a line
 *  that says why. */
export const withholdWithdrawn = <T extends Shown>(shown: T, withheld: Withheld): T => {
    const { hrefs, turns } = withheld;

    if (hrefs.size === 0 && turns.size === 0) return shown;

    const turnAt = messageTurns(shown.messages, shown.activity ?? []);

    return {
        ...shown,
        widgets: shown.widgets.map((widget) => {
            if (onWithdrawn(widget, withheld)) return withheldCard(widget);

            return widget.kind === 'text' && turns.has(widget.turn)
                ? { ...widget, body: NOTE_WITHHELD }
                : widget;
        }),
        messages: shown.messages.map((message, at) =>
            message.role === 'bot' && message.text && turns.has(turnAt[at]!)
                ? withheldAnswer(message)
                : message,
        ),
        activity: shown.activity?.map((entry) =>
            turns.has(entry.turn)
                ? { ...entry, tools: entry.tools.map((tool) => ({ ...tool, summary: undefined })) }
                : entry,
        ),
    };
};

/** The ids of the cards of `widgets` on withdrawn data. */
export const withheldCardIds = (widgets: readonly TurnWidget[], withheld: Withheld): string[] =>
    widgets.filter((widget) => onWithdrawn(widget, withheld)).map(({ id }) => id);
