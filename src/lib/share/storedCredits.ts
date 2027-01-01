/**
 * The sources a published card credits by the citation its Library artifact stored at publish, for
 * a card that credits nothing itself: one dfo-apis refuses for good, or one that draws no credits.
 * Pure, so `node --test` can load it.
 */

import type { LibraryCardCite } from '../library/artifact.ts';
import { licenceOf } from '../structuredData.ts';
import type { CardCredit } from './cardDisclosure.ts';

/** `stored` marks a credit whose name the Library cut (`sourceName`). */
export type EmbedCredit = CardCredit & { stored?: true };

// `place` is the card's place among the data cards the page shows. It is used when a row's
// citations do not all name their cards, since such a row has them in page order.
const storedCiteOf = (
    cardCites: readonly LibraryCardCite[],
    id: string,
    place: number,
): LibraryCardCite | undefined =>
    cardCites.length && cardCites.every(({ card }) => card !== undefined)
        ? cardCites.find(({ card }) => card === id)
        : cardCites[place];

/** Empty for a card with no citation, and for a citation stored without `credits`. */
export const storedCreditsOf = (
    cardCites: readonly LibraryCardCite[],
    id: string,
    place: number,
): EmbedCredit[] => {
    const cite = storedCiteOf(cardCites, id, place);

    if (!cite?.credits) {
        return [];
    }

    if (cite.credits.length === 0) {
        return cite.computed ? [{ name: 'DFO calculation' }] : [];
    }

    return cite.credits.map(({ key, name, licence }) => ({
        name,
        key,
        license: licenceOf(licence),
        stored: true,
    }));
};
