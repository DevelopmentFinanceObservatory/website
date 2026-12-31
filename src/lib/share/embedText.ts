/**
 * The text that follows a share's embed frame, which a host page keeps in
 * its own HTML (src/lib/studio/embedSnippet.ts). `GET
 * /api/share/<id>/embed-fallback` (src/lib/studio/embedFallback.ts) answers
 * it to the Studio Share dialog and to a Library artifact's Embed.
 *
 * Every link starts with the page the share is cited by (`citeAs`, from
 * `citableAddressOf`): the Library page when a published artifact holds the
 * share, else `/s/<id>`. It reads "Data and sources" for a snapshot, or
 * a live share nothing updates any more, and "Latest data" for any other. A card share's card gives its lead sentence
 * (a snapshot only, since a live share's lead states one frame's values under
 * a frame that moves on) and its source line, then the page link and its CSV
 * link where it has one. A canvas or conversation share gets one source line
 * for all its cards and the page link alone, since one sentence cannot stand
 * for a canvas. That line names each source once by its name, with the first
 * licence any card states for it, and credits a card that credits nothing of
 * its own by its stored citation (`storedCreditsOf`). A card share whose card
 * discloses nothing, such as a note, gets the page link alone, so an embed
 * always links to its page. While a card the embed draws is unread
 * (`complete` false) the text is the page link alone, since the cards read so
 * far would credit only some of the sources, with a card share's CSV link
 * beside it where the caller gives one.
 *
 * Pure, so `node --test` can load it.
 */

import type { ShareKind } from '../chat/sharePrune.ts';
import type { ShareMode } from '../chat/shareMode.ts';
import { sourceName } from '../library/publish.ts';
import { type EmbedFallback, embedPageLink } from '../studio/embedSnippet.ts';
import { sourceLineOf } from './cardFacts.ts';
import type { CardDisclosure } from './cardDisclosure.ts';
import type { EmbedCredit } from './storedCredits.ts';

/** What the text reads of one card the embed draws (`cardDisclosureOf`),
 *  with the CSV link the caller gives it. A canvas card that credits nothing
 *  of its own carries its stored credits (`storedCreditsOf`). */
export type EmbedTextCard = Pick<CardDisclosure, 'lead' | 'sourceLine' | 'csvHref'> & {
    credits: EmbedCredit[];
};

const isText = (line: string | null): line is string => !!line;

// `credits` with each source once by its name as the Library keeps it
// (`sourceName`), so a stored credit's cut name matches its drawn one, and
// two sources documented under one key with different names stay apart, as
// the card face keeps them. A source takes the name of its first drawn entry
// (a stored entry's name is the cut one), else of its first entry, and the
// licence of the first entry that states one.
const merged = (credits: readonly EmbedCredit[]): EmbedCredit[] => {
    const kept = new Map<string, EmbedCredit>();

    for (const credit of credits) {
        const id = sourceName(credit.name);
        const entry = kept.get(id);

        if (!entry) {
            kept.set(id, credit);
            continue;
        }

        const named = entry.stored && !credit.stored ? credit : entry;
        const license = entry.license ?? credit.license;

        kept.set(id, license === undefined ? named : { ...named, license });
    }

    return [...kept.values()];
};

/** The text after the embed frame of a share of `kind` and `mode`, cited by
 *  `citeAs` (absolute), from `cards`, the cards its embed draws that disclose
 *  something, in page order, whether every card the embed draws was read
 *  (`complete`), and whether nothing updates the ones drawn (`ended`). */
export const embedTextOf = (
    cards: readonly EmbedTextCard[],
    {
        kind,
        mode,
        citeAs,
        complete,
        ended = false,
    }: {
        kind: Exclude<ShareKind, 'search'>;
        mode: ShareMode;
        citeAs: string;
        complete: boolean;
        ended?: boolean;
    },
): EmbedFallback => {
    const snapshot = mode === 'snapshot';
    const page = embedPageLink(mode, new URL(citeAs).pathname, ended);
    const [card] = cards;
    const csv = card?.csvHref ? [{ label: 'CSV', href: card.csvHref }] : [];

    if (!complete) {
        return { lines: [], links: kind === 'card' ? [page, ...csv] : [page], complete };
    }

    if (kind !== 'card') {
        const line = sourceLineOf(merged(cards.flatMap(({ credits }) => credits)));

        return { lines: line ? [line] : [], links: [page], complete };
    }

    if (!card) {
        return { lines: [], links: [page], complete };
    }

    return {
        lines: [snapshot ? card.lead : null, card.sourceLine].filter(isText),
        links: [page, ...csv],
        complete,
    };
};
