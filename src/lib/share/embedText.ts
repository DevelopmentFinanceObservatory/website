/**
 * The text that follows a share's embed frame, which a host page keeps in its own HTML. It always
 * links to `citeAs`: the Library page when a published artifact has the share, else `/s/<id>`.
 * A live share's lead states one frame's values under a frame that moves on, so only a snapshot
 * card gives its lead. A canvas or conversation share gets one source line for all its cards, since
 * one sentence cannot stand for a canvas.
 * While a card the embed draws is unread (`complete` false) the text is links alone, since the
 * cards read so far would credit only some of the sources.
 * Pure, so `node --test` can load it.
 */

import type { ShareKind } from '../chat/sharePrune.ts';
import type { ShareMode } from '../chat/shareMode.ts';
import { sourceName } from '../library/publish.ts';
import { type EmbedFallback, embedPageLink } from '../studio/embedSnippet.ts';
import { sourceLineOf } from './cardFacts.ts';
import type { CardDisclosure } from './cardDisclosure.ts';
import type { EmbedCredit } from './storedCredits.ts';

/** `csvHref` is the link the caller gives. A canvas card that credits nothing of its own has its
 *  stored credits. */
export type EmbedTextCard = Pick<CardDisclosure, 'lead' | 'sourceLine' | 'csvHref'> & {
    credits: EmbedCredit[];
};

const isText = (line: string | null): line is string => !!line;

// Each source once by the name the Library keeps (`sourceName`), so a stored credit's cut name
// matches its drawn one, and two sources under one key with different names stay apart. A source
// takes the name of its first drawn entry, since a stored name is cut, and the licence of the first
// entry that states one.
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

/** `citeAs` is absolute. `cards` are those that disclose something, in page order. `ended` says
 *  that nothing updates the ones drawn. */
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
