import { asRecord } from '../asRecord.ts';

/**
 * The cards of a share that dfo-apis refuses, and why, as the site's refusal carries them.
 *
 * No server or path-alias dependency, so the Share dialog and `node --test` import it.
 */

/** The problem code of a share dfo-apis refuses for some of its cards, whose `cards` lists them. */
export const CARDS_REFUSED_CODE = 'share_cards_refused';

const CAUSES = ['unavailable', 'changed', 'rows', 'no_rows', 'refused'] as const;

/** Why a card cannot be shared. `unavailable`: its component or its data was withdrawn or is not
 *  public. `changed`: the component has another revision than the canvas shows. `rows`: it draws
 *  more rows than a component takes. `no_rows`: it draws none. `refused`: any other refusal of
 *  the card. */
export type RefusedCause = (typeof CAUSES)[number];

/** A refused card by its id on the canvas. */
export type RefusedCard = { cause: RefusedCause; id: string };

/** A refused card as the refusal carries it, with the title the card's owner sees. */
export type NamedRefusal = { cause: RefusedCause; title: string };

/** The cards a refusal's `cards` member names. */
export const readRefusedCards = (value: unknown): NamedRefusal[] =>
    (Array.isArray(value) ? value : []).flatMap((entry): NamedRefusal[] => {
        const { cause, title } = asRecord(entry) ?? {};

        return typeof title === 'string'
            ? [{ cause: CAUSES.find((known) => known === cause) ?? 'refused', title }]
            : [];
    });

const REASONS: Record<RefusedCause, string> = {
    unavailable: 'is no longer available.',
    changed: 'has changed since this page loaded it. Reload the page and share again.',
    rows: 'has too many rows to share.',
    no_rows: 'has no data to show.',
    refused: 'cannot be shared as it stands.',
};

/** A sentence for each refused card. */
export const refusedCardsText = (cards: readonly NamedRefusal[]): string =>
    cards.map(({ cause, title }) => `"${title}" ${REASONS[cause]}`).join(' ');
