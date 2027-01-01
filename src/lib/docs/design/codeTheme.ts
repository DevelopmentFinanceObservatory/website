import type { ThemeRegistration } from 'shiki';

/**
 * Shiki inlines each colour as written, so a `var(--color-*)` follows the site's tokens. Every hue
 * but the comment grey (3.4:1) has at least 4.5:1 contrast on the page colour.
 */

const TEXT = 'var(--color-charcoal)';
const KEYWORD = 'var(--color-mint-dark)';
const STRING = 'var(--color-select)';
const MUTED = 'var(--color-gray-1800)';
const QUIET = 'var(--color-gray-2600)';

export const dfoCodeTheme: ThemeRegistration = {
    name: 'dfo-light',
    type: 'light',
    colors: {
        'editor.background': 'var(--color-bg)',
        'editor.foreground': TEXT,
    },
    fg: TEXT,
    bg: 'var(--color-bg)',
    tokenColors: [
        {
            scope: ['comment', 'punctuation.definition.comment'],
            settings: { foreground: MUTED, fontStyle: 'italic' },
        },
        {
            scope: [
                'keyword',
                'storage',
                'storage.type',
                'keyword.operator.new',
                'support.function.builtin',
                'entity.name.function',
                'support.function',
                'entity.name.command',
                'constant.numeric',
                'constant.language',
            ],
            settings: { foreground: KEYWORD },
        },
        {
            scope: ['string', 'string.quoted', 'punctuation.definition.string', 'string.unquoted'],
            settings: { foreground: STRING },
        },
        {
            scope: [
                'support.type.property-name',
                'meta.object-literal.key',
                'entity.name.tag',
                'variable.other.property',
            ],
            settings: { foreground: TEXT },
        },
        {
            scope: [
                'variable',
                'variable.other',
                'variable.parameter',
                'punctuation.definition.variable',
            ],
            settings: { foreground: QUIET },
        },
        {
            scope: ['constant.other.option', 'variable.parameter.option'],
            settings: { foreground: QUIET },
        },
        {
            scope: ['punctuation', 'meta.brace', 'keyword.operator'],
            settings: { foreground: QUIET },
        },
    ],
};
