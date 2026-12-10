import type { ThemeRegistration } from 'shiki';

/**
 * The docs code colours, drawn from the site's colour tokens
 * (src/styles/_root.scss). Shiki inlines each colour as written, so a
 * `var(--color-*)` follows the tokens.
 *
 * Three hues carry the meaning: charcoal for names, mint-dark for keywords,
 * commands and numbers, and the select indigo for strings. Variables and
 * punctuation are a quieter grey, and comments muted and italic. Every hue
 * holds at least 4.5:1 on the page colour (#f6f6e8) except the comment grey
 * (3.4:1), which readers skim.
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
