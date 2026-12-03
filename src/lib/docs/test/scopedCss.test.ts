/**
 * The docs layout's scoped base sheets (scripts/scope-docs-css.mts): the
 * committed files match what the installed tailwindcss and fumadocs-ui give,
 * and no rule in them reaches a page without [data-docs-scope].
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

test('every preflight selector and every Fumadocs base selector needs [data-docs-scope]', () => {
    const [preflight, base] = sheets.map((sheet) => postcss.parse(sheet.css));
    const unscoped: string[] = [];
    const check = (selector: string) => {
        if (!selector.includes('[data-docs-scope]')) {
            unscoped.push(selector);
        }
    };

    preflight!.walkRules((rule) => rule.selectors.forEach(check));
    base!.walkAtRules('layer', (layer) => {
        if (layer.params === 'base') {
            layer.walkRules((rule) => rule.selectors.forEach(check));
        }
    });

    assert.deepEqual(unscoped, []);
});
