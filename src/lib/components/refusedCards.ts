import { asRecord } from '../asRecord.ts';
import { limitsText } from './pageLimits.ts';

/** No server or path-alias dependency, so the Share dialog and `node --test` import it. */

export const CARDS_REFUSED_CODE = 'share_cards_refused';

export const DATA_WITHDRAWN_CODE = 'share_data_withdrawn';

/** The data of a chat can be behind an answer, an earlier card or a card on the canvas. */
export const dataWithdrawnText = (chat: boolean): string =>
    chat
        ? 'Data behind this chat was withdrawn, so it cannot be shared. The canvas alone can be shared if none of its cards uses that data.'
        : 'Data behind this page was withdrawn, so it cannot be shared.';

const CAUSES = [
    'unavailable',
    'unpublished',
    'changed',
    'copy_changed',
    'rows',
    'note_and_text',
    'refused',
] as const;

/** `unavailable`: withdrawn or not public. `unpublished`: the owner's own and not published.
 *  `changed`: another revision than the canvas shows. `copy_changed`: the same for a card copied
 *  from a share, which a reload keeps as it is. `rows`: more rows than a component takes.
 *  `note_and_text`: the note and the card's text are together over the text limit. */
export type RefusedCause = (typeof CAUSES)[number];

export type RefusedCard = { cause: RefusedCause; id: string };

/** `offCanvas` is a card of a shared chat that its owner took off the canvas. */
export type NamedRefusal = { cause: RefusedCause; title: string; offCanvas?: true };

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

const REASONS: Record<Exclude<RefusedCause, 'note_and_text'>, string> = {
    unavailable: 'is not available to share.',
    unpublished: 'is not published. Publish it first, then share again.',
    changed: 'has changed since this page loaded it. Reload the page and share again.',
    copy_changed: 'was revised after this copy of it was made, so it cannot be shared this way.',
    rows: 'has too many rows to share.',
    refused: 'cannot be shared as it stands.',
};

const OFF_CANVAS =
    'It is off the canvas but still part of the chat. Share the canvas alone to leave it out.';

/** `dataWithdrawn` says that the share names withdrawn data outside its cards too, so a share
 *  without them would be refused as well. */
export type CardsRefusal = { cards: NamedRefusal[]; dataWithdrawn?: true };

export const refusedCardsText = ({ cards, dataWithdrawn }: CardsRefusal, chat: boolean): string => {
    const named = cards.map(
        ({ cause, title, offCanvas }) =>
            `${
                cause === 'note_and_text'
                    ? limitsText([{ cause, title }])
                    : `"${title}" ${REASONS[cause]}`
            }${offCanvas ? ` ${OFF_CANVAS}` : ''}`,
    );
    const rest = chat
        ? 'The chat itself draws on withdrawn data, so leaving cards out is not enough. Share the canvas alone, without the cards named here.'
        : 'Other data behind this page was withdrawn too, so leaving cards out is not enough.';

    return [...named, ...(dataWithdrawn ? [rest] : [])].join(' ');
};
