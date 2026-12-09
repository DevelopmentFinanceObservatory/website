/**
 * The figure SVG sanitiser: what it writes back for a page, and which files
 * it accepts and refuses. The accept and refuse cases sit in
 * fixtures/svg-cases.json, which the docs repository runs through its own
 * port of the sanitiser.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { sanitiseSvg } from '../source/svg.ts';

const sanitise = (svg: string, name = 'a.svg') =>
    sanitiseSvg({
        name,
        svg,
        idPrefix: 'p-',
        className: 'docs-figure-svg',
        alt: 'A "quoted" <drawing>.',
    });

type SvgCase = { name: string; svg: string; expect: 'ok' | 'refused' };

const cases = JSON.parse(
    readFileSync(new URL('fixtures/svg-cases.json', import.meta.url), 'utf8'),
) as SvgCase[];

test('a figure file is written back with its root labelled, its ids prefixed and its rules scoped', () => {
    const svg = [
        '<?xml version="1.0"?>',
        '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">',
        '<!-- drawn by hand -->',
        '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" class="old" role="presentation" aria-labelledby="t" aria-hidden="true" viewBox="0 0 4 4">',
        '<title id="t">T &amp; U</title>',
        '<style>#c, svg[data-at="1"] [data-step="1"] > .x { fill: #484842; clip-path: url( "#c" ); }',
        'body, :is(p, [data-x="#c,"]) { animation: spin 1s, other 2s; } @keyframes spin { to { opacity: 0; } }',
        '@media (prefers-reduced-motion: no-preference) { svg[data-live] [data-step] { transition: opacity 0.3s cubic-bezier(0.1, 0.8, 0.4, 1); } }</style>',
        '<clipPath id="c"><rect width="4" height="4"/></clipPath>',
        '<g clip-path="url(#c)" style="fill: url(\'#c\')" data-step="1"><use xlink:href="#c"/><use href="#c"/></g>',
        '</svg>',
    ].join('\n');

    assert.equal(
        sanitise(svg),
        [
            '<svg id="p--root" class="docs-figure-svg" role="img" aria-label="A &quot;quoted&quot; &lt;drawing&gt;." viewBox="0 0 4 4">',
            '<title id="p-t">T &amp; U</title>',
            '<style>#p--root #p-c, svg#p--root[data-at="1"] [data-step="1"] &gt; .x { fill: #484842; clip-path: url(#p-c); }',
            '#p--root body, #p--root :is(p, [data-x="#c,"]) { animation: p-spin 1s, other 2s; } @keyframes p-spin { to { opacity: 0; } }',
            '@media (prefers-reduced-motion: no-preference) { svg#p--root[data-live] [data-step] { transition: opacity 0.3s cubic-bezier(0.1, 0.8, 0.4, 1); } }</style>',
            '<clipPath id="p-c"><rect width="4" height="4"></rect></clipPath>',
            '<g clip-path="url(#p-c)" style="fill: url(#p-c)" data-step="1"><use xlink:href="#p-c"></use><use href="#p-c"></use></g>',
            '</svg>',
        ].join('\n'),
    );
});

for (const { name, svg, expect } of cases) {
    test(`svg case ${name}: ${expect}`, () => {
        if (expect === 'ok') {
            assert.match(sanitise(svg, 'case.svg'), /^<svg /);
        } else {
            assert.throws(
                () => sanitise(svg, 'case.svg'),
                (error: Error) => error.message.startsWith('the figure file case.svg '),
            );
        }
    });
}
