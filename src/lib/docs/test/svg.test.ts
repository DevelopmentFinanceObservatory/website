/**
 * The figure SVG sanitiser: what it writes back for a page, and what it
 * refuses.
 */
import assert from 'node:assert/strict';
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

test('a figure file is written back with its root labelled and its ids prefixed', () => {
    const svg = [
        '<?xml version="1.0"?>',
        '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">',
        '<!-- drawn by hand -->',
        '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" class="old" role="presentation" aria-labelledby="t" viewBox="0 0 4 4">',
        '<title id="t">T &amp; U</title>',
        '<style>#c, svg[data-at="1"] [data-step="1"] > .x { fill: #484842; clip-path: url( "#c" ); }',
        '@media (prefers-reduced-motion: no-preference) { svg[data-live] [data-step] { transition: opacity 0.3s cubic-bezier(0.1, 0.8, 0.4, 1); } }</style>',
        '<clipPath id="c"><rect width="4" height="4"/></clipPath>',
        '<g clip-path="url(#c)" style="fill: url(\'#c\')" data-step="1"><use xlink:href="#c"/><use href="#c"/></g>',
        '</svg>',
    ].join('\n');

    assert.equal(
        sanitise(svg),
        [
            '<svg class="docs-figure-svg" role="img" aria-label="A &quot;quoted&quot; &lt;drawing&gt;." viewBox="0 0 4 4">',
            '<title id="p-t">T &amp; U</title>',
            '<style>#p-c, svg[data-at="1"] [data-step="1"] &gt; .x { fill: #484842; clip-path: url(#p-c); }',
            '@media (prefers-reduced-motion: no-preference) { svg[data-live] [data-step] { transition: opacity 0.3s cubic-bezier(0.1, 0.8, 0.4, 1); } }</style>',
            '<clipPath id="p-c"><rect width="4" height="4"></rect></clipPath>',
            '<g clip-path="url(#p-c)" style="fill: url(#p-c)" data-step="1"><use xlink:href="#p-c"></use><use href="#p-c"></use></g>',
            '</svg>',
        ].join('\n'),
    );
});

test('a file outside the allowlist is refused by name', () => {
    for (const hostile of [
        '<svg><script>alert(1)</script></svg>',
        '<svg><SCRIPT src="x.js"/></svg>',
        '<svg><foreignObject><p>hi</p></foreignObject></svg>',
        '<svg><image href="https://example.org/a.png"/></svg>',
        '<svg><a href="https://example.org/"><text>x</text></a></svg>',
        '<svg><set attributeName="fill" to="red"/></svg>',
        '<svg onload="alert(1)"/>',
        '<svg><rect\nonclick = "x()"/></svg>',
        '<svg><rect tabindex="0"/></svg>',
        '<svg><use href="javascript:alert(1)"/></svg>',
        '<svg><use xlink:href="&#106;avascript:alert(1)"/></svg>',
        '<svg><use href="https://example.org/a.svg#x"/></svg>',
        '<svg><use href="#missing"/></svg>',
        '<svg><rect fill="url(https://example.org/a.svg#x)"/></svg>',
        '<svg><rect fill="url(#missing)"/></svg>',
        '<svg><rect style="background: image-set(\'a.png\' 1x)"/></svg>',
        '<svg><rect id="a"/><rect id="a"/></svg>',
        '<svg><rect id="a.b"/></svg>',
        '<svg xmlns:ev="http://www.w3.org/2001/xml-events"/>',
        '<svg><style>@import "x.css";</style></svg>',
        '<svg><style>@font-face { font-family: x; }</style></svg>',
        '<svg><style>rect { fill: url(https://example.org/x); }</style></svg>',
        '<svg><style>rect { fill: u\\72l(https://example.org/x); }</style></svg>',
        '<svg><style>rect { width: expression(alert(1)); }</style></svg>',
        '<svg><style>rect { behavior: x; }</style></svg>',
        '<svg><style>rect { -moz-binding: x; }</style></svg>',
        '<svg><style>rect { fill: red; </style></svg>',
        '<svg><style>rect { &amp; g { fill: red; } }</style></svg>',
        '<svg><style><rect/></style></svg>',
        '<svg/><svg/>',
        '<p>no</p>',
        'text<svg/>',
        '<svg>',
        '<svg>&nbsp;</svg>',
        '<!DOCTYPE svg [<!ENTITY a "x">]><svg>&a;</svg>',
        '<?xml-stylesheet href="x.css"?><svg/>',
    ]) {
        assert.throws(
            () => sanitise(hostile, 'hostile.svg'),
            (error: Error) => error.message.startsWith('the figure file hostile.svg '),
            hostile,
        );
    }
});
