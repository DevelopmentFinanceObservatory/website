/**
 * The checks on a figure's SVG file before a page inlines it.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { prepareSvg, refuseUnsafeSvg } from '../source/svg.ts';

const SAFE =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><rect width="4" height="4"/></svg>';

test('a file that can run script is refused by name', () => {
    refuseUnsafeSvg('safe.svg', SAFE);
    refuseUnsafeSvg('safe.svg', '<svg><a href="https://example.org/"><text>one</text></a></svg>');

    for (const hostile of [
        '<svg><script>alert(1)</script></svg>',
        '<svg><SCRIPT src="x.js"/></svg>',
        '<svg><foreignObject><p>hi</p></foreignObject></svg>',
        '<svg onload="alert(1)"/>',
        '<svg><rect\nonclick = "x()"/></svg>',
        '<svg><a href="javascript:alert(1)"><text>x</text></a></svg>',
        '<svg><a xlink:href="&#106;avascript:alert(1)"><text>x</text></a></svg>',
    ]) {
        assert.throws(() => refuseUnsafeSvg('hostile.svg', hostile), /hostile\.svg/, hostile);
    }
});

test('an inlined file takes the class, role and alt text of its place', () => {
    const prepared = prepareSvg(
        'a.svg',
        `<?xml version="1.0"?>\n<!-- drawn by hand -->\n<svg class="old" role="presentation" aria-labelledby="t" viewBox="0 0 4 4"><title id="t">T</title></svg>`,
        'docs-figure-svg',
        'A "quoted" <drawing>.',
    );

    assert.equal(
        prepared,
        '<svg class="docs-figure-svg" role="img" aria-label="A &quot;quoted&quot; &lt;drawing>." viewBox="0 0 4 4"><title id="t">T</title></svg>',
    );
    assert.throws(() => prepareSvg('b.svg', '<p>no</p>', 'x', 'y'), /b\.svg/);
});
