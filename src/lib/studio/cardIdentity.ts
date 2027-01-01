/**
 * A card's identity across its replacements. A card the harness redraws under a new id is the same
 * card, and `replaced` maps each replacement's id to the id it took the place of. Every path that
 * places a card, and every reader of a card's current id, goes through here.
 * A card drawn by a card change turn keeps the turn of the card it replaced, while a card a
 * question drew in another's place joins that question.
 */

/** The replacement map read forward. A map is replaced, never changed in place, so the index built
 *  once for it stays true. */
const indexes = new WeakMap<Readonly<Record<string, string>>, ReadonlyMap<string, string>>();

export const successorsOf = (
    replaced: Readonly<Record<string, string>>,
): ReadonlyMap<string, string> => {
    let index = indexes.get(replaced);

    if (!index) {
        index = new Map(Object.entries(replaced).map(([newer, older]) => [older, newer]));
        indexes.set(replaced, index);
    }

    return index;
};

/** The card itself, or the latest of its replacements on the canvas. Null once none of them is
 *  there. A loop in the map ends the walk. */
export const standingFor = (
    id: string,
    onCanvas: { has: (id: string) => boolean },
    replaced: Readonly<Record<string, string>>,
): string | null => {
    const successors = successorsOf(replaced);
    const seen = new Set<string>();
    let at: string | undefined = id;

    while (at !== undefined && !seen.has(at)) {
        if (onCanvas.has(at)) return at;

        seen.add(at);
        at = successors.get(at);
    }

    return null;
};

/** As `standingFor`, among the cards the conversation has. `onCanvas` is null while the page has no
 *  manifest, when every one of them counts. */
export const currentCard = <TCard extends { id: string }>(
    id: string,
    cards: readonly TCard[],
    replaced: Readonly<Record<string, string>>,
    onCanvas: ReadonlySet<string> | null,
): TCard | null => {
    const held = new Map(cards.map((card) => [card.id, card]));
    const standing = standingFor(
        id,
        { has: (other) => held.has(other) && (onCanvas === null || onCanvas.has(other)) },
        replaced,
    );

    return standing === null ? null : (held.get(standing) ?? null);
};

/** A card page needs the facts (`info`) it renders from. A note has none: one the reader added is
 *  on the canvas only, and a saved one has no `info`. */
export const cardPageStands = (
    id: string,
    held: readonly { id: string; info?: unknown }[],
    canvasIds: readonly string[],
    replaced: Readonly<Record<string, string>>,
): boolean => Boolean(currentCard(id, held, replaced, new Set(canvasIds))?.info);

type TurnMessage = { role: 'user' | 'bot'; turn?: number; edit?: unknown };

export const changeTurns = (messages: readonly TurnMessage[]): ReadonlySet<number> =>
    new Set(
        messages.flatMap((message) =>
            message.role === 'user' && message.edit && message.turn !== undefined
                ? [message.turn]
                : [],
        ),
    );

/** The `replaced` map that saved cards record of their chains, so a reopened conversation knows the
 *  cards its cards replaced. */
export const replacementsOf = (
    cards: readonly { id: string; replaced?: readonly string[] }[],
): Record<string, string> => {
    const map: Record<string, string> = {};

    for (const { id, replaced = [] } of cards) {
        [id, ...replaced].forEach((newer, index) => {
            const older = replaced[index];

            if (older !== undefined && map[newer] === undefined) map[newer] = older;
        });
    }

    return map;
};
