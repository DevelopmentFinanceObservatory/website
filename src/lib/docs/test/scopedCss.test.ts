/**
 * The docs layout's scoped base sheets (scripts/scope-docs-css.mts): the
 * committed files match what the installed tailwindcss and fumadocs-ui give,
 * and no rule in them matches an element outside [data-docs-scope] and
 * Fumadocs' search panel.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import postcss from 'postcss';

import { scopedDocsSheets } from '../../../../scripts/scope-docs-css.mts';

const sheets = scopedDocsSheets();

test('the committed scoped sheets match the installed packages', () => {
    for (const sheet of sheets) {
        assert.equal(
            readFileSync(sheet.file, 'utf8'),
            sheet.css,
            `${sheet.file} is stale: run node scripts/scope-docs-css.mts`,
        );
    }
});

// A selector stays inside the docs layout when it is the wrapper or the
// search panel itself, or when its subject is a descendant of either. A
// sibling combinator after them (`+`, `~`) reaches elements outside.
const insideScope = (selector: string): boolean =>
    selector === '[data-docs-scope]' ||
    selector === ':where(#fd-search-dialog-content)' ||
    /^:where\(\[data-docs-scope\], #fd-search-dialog-content\) (?![+~])/.test(selector);

test('every preflight and Fumadocs base selector matches only the docs wrapper, the search panel, and what they hold', () => {
    const [preflight, base] = sheets.map((sheet) => postcss.parse(sheet.css));
    const outside: string[] = [];
    const check = (selector: string) => {
        if (!insideScope(selector)) {
            outside.push(selector);
        }
    };

    preflight!.walkRules((rule) => rule.selectors.forEach(check));
    base!.walkAtRules('layer', (layer) => {
        if (layer.params === 'base') {
            layer.walkRules((rule) => rule.selectors.forEach(check));
        }
    });

    assert.deepEqual(outside, []);
});

// docs.css hides the drawer's close button and moves its overlay with
// selectors on fumadocs-ui's markup, which no prop or slot reaches. They
// follow this version; after an upgrade, check the phone drawer and update
// the version here and in the docs.css comment.
test('fumadocs-ui is the version the drawer selectors in docs.css follow', () => {
    const { version } = JSON.parse(
        readFileSync(
            new URL('../../../../node_modules/fumadocs-ui/package.json', import.meta.url),
            'utf8',
        ),
    ) as { version: string };

    assert.equal(version, '16.19.9');
});
