/**
 * The sources a published card credits by the citation its Library artifact
 * stored for it at publish (`cardCites`, written by `keyedCites` in
 * src/lib/library/publish.ts), for the embed text's source line when the
 * card itself credits nothing: a card dfo-apis refuses for good, or one
 * that draws no credits.
 *
 * Pure, so `node --test` can load it.
 */

import type { LibraryCardCite } from '../library/artifact.ts';
import { licenceOf } from '../structuredData.ts';
import type { CardCredit } from './cardDisclosure.ts';

/** A source a card credits, as `CardCredit`. `stored` marks a credit read
 *  from a stored citation (`storedCreditsOf`), whose name the Library cut
 *  (`sourceName`). */
export type EmbedCredit = CardCredit & { stored?: true };

// The citation stored for the data card `id`, at place `place` among the
// data cards the share's page shows (`shownDataCardIds`): the one naming
// `id` when every stored citation names its card (`keyedCites`), else the
// one at `place`, as a row published before citations named their cards
// holds them in page order.
const storedCiteOf = (
    cardCites: readonly LibraryCardCite[],
    id: string,
    place: number,
): LibraryCardCite | undefined =>
    cardCites.length && cardCites.every(({ card }) => card !== undefined)
        ? cardCites.find(({ card }) => card === id)
        : cardCites[place];

/**
 * The sources the data card `id`, at place `place` among those the share's
 * page shows, credits by its stored citation (`storedCiteOf`): those its
 * drawn copy credited at publish, with "DFO calculation" for a computed card
 * that credited none, as `cardDisclosureOf` gives it. A card with no
 * citation, in an artifact published before `cardCites`, and a citation
 * stored before `credits` credit none, so the line names the other cards'
 * sources.
 */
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
