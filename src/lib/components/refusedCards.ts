import { asRecord } from '../asRecord.ts';

/**
 * The cards of a share that dfo-apis refuses, and why, as the site's refusal carries them.
 *
 * No server or path-alias dependency, so the Share dialog and `node --test` import it.
 */

/** The problem code of a share dfo-apis refuses for some of its cards, whose `cards` lists them.
 *  Its `dataWithdrawn` is true when withdrawn data outside those cards refuses the share too. */
export const CARDS_REFUSED_CODE = 'share_cards_refused';

/** The problem code of a share dfo-apis refuses for withdrawn data it ties to no stored card. */
export const DATA_WITHDRAWN_CODE = 'share_data_withdrawn';

/** What the site says of that refusal, for a chat with its canvas or for the canvas or a card. A
 *  chat can name the data in an answer or an earlier card that the canvas does not hold. */
export const dataWithdrawnText = (chat: boolean): string =>
    chat
        ? 'Data behind this chat was withdrawn, so it cannot be shared. Try sharing the canvas alone.'
        : 'Data behind this page was withdrawn, so it cannot be shared.';

const CAUSES = ['unavailable', 'changed', 'copy_changed', 'rows', 'refused'] as const;

/** Why a card cannot be shared. `unavailable`: its component or its data was withdrawn or is not
 *  public. `changed`: the component has another revision than the canvas shows. `copy_changed`: so
 *  has the component of a card the canvas copied from a share, which a reload keeps as it is.
 *  `rows`: it draws more rows than a component takes. `refused`: any other refusal of the card. */
export type RefusedCause = (typeof CAUSES)[number];

/** A refused card by its id on the canvas. */
export type RefusedCard = { cause: RefusedCause; id: string };

/** A refused card as the refusal carries it, with the title the card's owner sees. `offCanvas` is a
 *  card of a shared chat that its owner took off the canvas. */
export type NamedRefusal = { cause: RefusedCause; title: string; offCanvas?: true };

/** The cards a refusal's `cards` member names. */
export const readRefusedCards = (value: unknown): NamedRefusal[] =>
    (Array.isArray(value) ? value : []).flatMap((entry): NamedRefusal[] => {
        const { cause, title, offCanvas } = asRecord(entry) ?? {};

        return typeof title === 'string'
            ? [
                  {
                      cause: CAUSES.find((known) => known === cause) ?? 'refused',
                      title,
                      ...(offCanvas === true && { offCanvas }),
                  },
              ]
            : [];
    });

const REASONS: Record<RefusedCause, string> = {
    unavailable: 'is not available to share.',
    changed: 'has changed since this page loaded it. Reload the page and share again.',
    copy_changed: 'was revised after this copy of it was made, so it cannot be shared this way.',
    rows: 'has too many rows to share.',
    refused: 'cannot be shared as it stands.',
};

const OFF_CANVAS =
    'It is off the canvas but still part of the chat. Share the canvas alone to leave it out.';

/** The cards of a refusal. `dataWithdrawn` says that withdrawn data outside them refuses the share
 *  too, so a share without them would be refused as well. */
export type CardsRefusal = { cards: NamedRefusal[]; dataWithdrawn?: true };

/** What the refusal says of each refused card, and of the withdrawn data outside them. `chat` is a
 *  share of a chat with its canvas. */
export const refusedCardsText = ({ cards, dataWithdrawn }: CardsRefusal, chat: boolean): string => {
    const named = cards.map(
        ({ cause, title, offCanvas }) =>
            `"${title}" ${REASONS[cause]}${offCanvas ? ` ${OFF_CANVAS}` : ''}`,
    );
    const rest = `Other data behind this ${chat ? 'chat' : 'page'} was withdrawn too, so leaving cards out is not enough.${chat ? ' Try sharing the canvas alone.' : ''}`;

    return [...named, ...(dataWithdrawn ? [rest] : [])].join(' ');
};
