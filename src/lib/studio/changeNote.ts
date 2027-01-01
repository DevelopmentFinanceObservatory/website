/** The note under a reply whose card a card change redrew: the reply's text describes the card as
 *  it drew it, and the note says what the card shows since. It is built from the rows saved with
 *  the card (`before` and `after`), so it needs no live offer, and a row changed back to where it
 *  started drops out. */

import type { Widget } from '../chat/widgets.ts';
import { changeOffers, offerText } from './cardChange.ts';
import type { CardHistory } from './cardReplace';

type NoteCard = Widget & { turn: number } & CardHistory;

export const rowValues = (widget: Widget & { turn: number }): Record<string, string> =>
    Object.fromEntries(changeOffers(widget).map((offer) => [offer.id, offerText(offer)]));

const order = (id: string): number => (id.startsWith('shows:') ? 0 : id === 'years' ? 1 : 2);

// A unit reads in lower case inside the sentence ("constant 2023 US dollars"). Places and years
// keep their own case.
const inSentence = (id: string, text: string): string =>
    id === 'unit' ? `${text.charAt(0).toLowerCase()}${text.slice(1)}` : text;

const changedRows = ({ before, after }: NoteCard): string[] => {
    if (!before || !after) return [];

    return Object.entries(after)
        .filter(([id, text]) => id in before && before[id] !== text)
        .toSorted(([a], [b]) => order(a) - order(b))
        .map(([id, text]) => inSentence(id, text));
};

/** Null when no card shows anything else than the reply drew. A reply with one card says "This
 *  card", and one with several names each changed card by its title. */
export const changeNote = (
    cards: readonly NoteCard[],
    titleOf: (card: NoteCard) => string,
): string | null => {
    const several = cards.filter((card) => card.kind !== 'text').length > 1;
    const sentences = cards.flatMap((card) => {
        const rows = changedRows(card);

        if (rows.length === 0) return [];

        const subject = several ? `“${titleOf(card)}”` : 'This card';

        return [`${subject} now shows ${rows.join(', ')}.`];
    });

    return sentences.length > 0 ? sentences.join(' ') : null;
};
