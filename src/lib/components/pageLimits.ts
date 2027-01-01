import { asRecord } from '../asRecord.ts';

/**
 * What a component page can hold, and the parts of a canvas past it, such as a theme or a table
 * switched to a chart.
 *
 * No server or path-alias dependency, so the Share dialog and `node --test` import it.
 */

export const PAGE_MAX_CARDS = 24;
export const TITLE_MAX_CHARS = 120;
export const TEXT_MAX_CHARS = 1000;

export const PAGE_LIMITS_CODE = 'share_page_limits';

const CANVAS_CAUSES = ['count', 'theme'] as const;
const CARD_CAUSES = ['title', 'note', 'note_and_text', 'text', 'view'] as const;

type CanvasCause = (typeof CANVAS_CAUSES)[number];
export type CardCause = (typeof CARD_CAUSES)[number];

export type PageLimit = { cause: CanvasCause } | { cause: CardCause; id: string };

export type NamedLimit = { cause: CanvasCause } | { cause: CardCause; title: string };

export const readLimits = (value: unknown): NamedLimit[] =>
    (Array.isArray(value) ? value : []).flatMap((entry): NamedLimit[] => {
        const { cause, title } = asRecord(entry) ?? {};
        const canvas = CANVAS_CAUSES.find((known) => known === cause);
        const card = CARD_CAUSES.find((known) => known === cause);

        if (canvas) return [{ cause: canvas }];

        return card && typeof title === 'string' ? [{ cause: card, title }] : [];
    });

const NAME_MAX_CHARS = 60;

const named = (title: string): string => {
    const chars = Array.from(title);

    return chars.length <= NAME_MAX_CHARS
        ? `"${title}"`
        : `"${chars
              .slice(0, NAME_MAX_CHARS - 1)
              .join('')
              .trimEnd()}…"`;
};

const limitText = (limit: NamedLimit): string => {
    switch (limit.cause) {
        case 'count':
            return `This canvas has more than ${PAGE_MAX_CARDS} cards.`;
        case 'theme':
            return 'This canvas has its own theme.';
        case 'title':
            return `The title of ${named(limit.title)} is over ${TITLE_MAX_CHARS} characters.`;
        case 'note':
            return `The note on ${named(limit.title)} is over ${TEXT_MAX_CHARS} characters.`;
        case 'note_and_text':
            return `The note on ${named(limit.title)} and the card's own text come to over ${TEXT_MAX_CHARS} characters.`;
        case 'text':
            return `The text card ${named(limit.title)} is over ${TEXT_MAX_CHARS} characters.`;
        case 'view':
            return `${named(limit.title)} is a table switched to a chart.`;
    }
};

export const limitsText = (limits: readonly NamedLimit[]): string =>
    limits.map(limitText).join(' ');
