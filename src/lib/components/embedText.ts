import { embedTextOf } from '../share/embedText.ts';
import { sourceLineOf } from '../share/cardFacts.ts';
import type { EmbedFallback } from '../studio/embedSnippet.ts';
import type { Component } from './client.ts';
import { sharedComponentCsvHref } from './paths.ts';
import { drawingUnread } from './shareChart.ts';

const SOURCED_KINDS: ReadonlySet<string> = new Set(['line', 'bar', 'table', 'key_number']);

/**
 * The text after the embed frame of component `share`, cited by `citeAs`. A data card is credited
 * by the source its drawing names. A page that shows one with no drawing has no source line,
 * since the line names every publisher or none. The text is not `complete` while a drawing is
 * unread, so the dialog asks again.
 */
export const componentEmbedText = (share: Component, citeAs: string): EmbedFallback => {
    const shown = share.kind === 'page' ? share.items : [share];
    const cards = shown.filter(
        (card): card is Component => typeof card !== 'string' && SOURCED_KINDS.has(card.kind),
    );
    const sources = cards.map(({ chart }) => chart?.source).filter((name) => !!name);
    const credits =
        sources.length === cards.length ? sources.map((name) => ({ name: String(name) })) : [];
    const live =
        share.kind === 'page' ? share.live === true : !!share.dataset && !share.sourceVersion;
    const version = share.drawnVersion ?? share.sourceVersion;
    const csvHref =
        share.kind !== 'page' && version && share.rows.length && !share.droppedRows
            ? sharedComponentCsvHref(share, share, version)
            : null;

    return embedTextOf([{ lead: null, sourceLine: sourceLineOf(credits), credits, csvHref }], {
        kind: share.kind === 'page' ? 'canvas' : 'card',
        mode: live ? 'live' : 'snapshot',
        citeAs,
        complete: !cards.some(drawingUnread),
    });
};
