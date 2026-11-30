import assert from 'node:assert/strict';
import test from 'node:test';

import {
    asksAgain,
    type EmbedFallback,
    embedFallbackOf,
    embedSnippet,
    embedTextNotice,
} from '../embedSnippet.ts';

const ORIGIN = 'https://developmentfinance.org';
const FRAME_START = `<iframe src="${ORIGIN}/embed/Ab3dEf7h" width="100%" height="640" style="border:0" title=`;
const SCRIPT = `<script async src="${ORIGIN}/embed.js" data-origin="${ORIGIN}"></script>`;

test('the bare code is the frame, with every special character in the title escaped once, then the host script', () => {
    assert.equal(
        embedSnippet({ origin: ORIGIN, id: 'Ab3dEf7h', title: 'Aid & "debt" <2023> it\'s' }),
        `${FRAME_START}"Aid &amp; &quot;debt&quot; &lt;2023&gt; it&#39;s"></iframe>\n${SCRIPT}`,
    );
    assert.equal(
        embedSnippet({ origin: ORIGIN, id: 'Ab3dEf7h', title: 'Aid', height: 467.6 }),
        `<iframe src="${ORIGIN}/embed/Ab3dEf7h" width="100%" height="468" style="border:0" title="Aid"></iframe>\n${SCRIPT}`,
    );
});

// The frame is served from the host the code was copied on, here a preview
// deployment, and the links name the production page that host stands for.
const PREVIEW = 'https://dfo-website-preview.example.run.app';

test('the full code puts each line and the links, escaped and on the production site, between the frame and the host script', () => {
    const code = embedSnippet({
        origin: PREVIEW,
        id: 'Ab3dEf7h',
        title: 'Aid',
        fallback: {
            lines: ['Aid was US$1 <billion> & rising in 2023.', 'Source: "OECD" CRS (CC BY 4.0).'],
            links: [
                { label: 'Data and sources', href: '/s/Ab3dEf7h' },
                { label: 'CSV', href: '/s/Ab3dEf7h/data.csv?slot=2&x="1"' },
            ],
            complete: true,
        },
    });

    assert.deepEqual(code.split('\n'), [
        `<iframe src="${PREVIEW}/embed/Ab3dEf7h" width="100%" height="640" style="border:0" title="Aid"></iframe>`,
        '<p>Aid was US$1 &lt;billion&gt; &amp; rising in 2023.</p>',
        '<p>Source: &quot;OECD&quot; CRS (CC BY 4.0).</p>',
        `<p><a href="${ORIGIN}/s/Ab3dEf7h">Data and sources</a> &middot; <a href="${ORIGIN}/s/Ab3dEf7h/data.csv?slot=2&amp;x=%221%22">CSV</a></p>`,
        `<script async src="${PREVIEW}/embed.js" data-origin="${PREVIEW}"></script>`,
    ]);
});

test('a fallback with no lines and no links leaves the frame and the host script alone', () => {
    assert.equal(
        embedSnippet({
            origin: ORIGIN,
            id: 'Ab3dEf7h',
            title: 'Aid',
            fallback: { lines: [], links: [], complete: true },
        }),
        `${FRAME_START}"Aid"></iframe>\n${SCRIPT}`,
    );
});

for (const [label, body, expected] of [
    [
        'a well-formed answer',
        {
            lines: ['Source: CRS.'],
            links: [{ label: 'CSV', href: '/s/x/data.csv?slot=1' }],
            complete: false,
        },
        {
            lines: ['Source: CRS.'],
            links: [{ label: 'CSV', href: '/s/x/data.csv?slot=1' }],
            complete: false,
        },
    ],
    ['a problem document', { code: 'not_found' }, null],
    ['an answer without complete', { lines: [], links: [] }, null],
    ['a line that is not text', { lines: [3], links: [], complete: true }, null],
    ['a link without an href', { lines: [], links: [{ label: 'CSV' }], complete: true }, null],
    [
        'a link off the site',
        {
            lines: [],
            links: [{ label: 'CSV', href: 'https://elsewhere.example/x' }],
            complete: true,
        },
        null,
    ],
    [
        'a protocol-relative link',
        { lines: [], links: [{ label: 'CSV', href: '//elsewhere.example' }], complete: true },
        null,
    ],
    [
        'a backslash link',
        { lines: [], links: [{ label: 'CSV', href: '/\\elsewhere.example' }], complete: true },
        null,
    ],
    [
        'a link with a tab after its slash',
        { lines: [], links: [{ label: 'CSV', href: '/\t/elsewhere.example' }], complete: true },
        null,
    ],
    [
        'a link with a newline after its slash',
        { lines: [], links: [{ label: 'CSV', href: '/\n/elsewhere.example' }], complete: true },
        null,
    ],
    [
        'a link that is not a path',
        { lines: [], links: [{ label: 'CSV', href: 'http://[' }], complete: true },
        null,
    ],
    ['null', null, null],
] as const) {
    test(`embedFallbackOf reads ${label}`, () => {
        assert.deepEqual(embedFallbackOf(body), expected);
    });
}

for (const [label, fallback, again] of [
    ['a failed ask', null, true],
    ['an answer a card was missing from', { lines: [], links: [], complete: false }, true],
    [
        "a note card share's answer, complete with no lines",
        { lines: [], links: [], complete: true },
        false,
    ],
] satisfies [string, EmbedFallback | null, boolean][]) {
    test(`the dialog asks again after ${label}: ${again}`, () => {
        assert.equal(asksAgain(fallback), again);
    });
}

const SHORT = { lines: [], links: [], complete: false };

for (const [label, shown, ask, notice] of [
    ['short text before its first ask starts', SHORT, { asking: false, settled: false }, 'asking'],
    ['short text while an ask is in flight', SHORT, { asking: true, settled: false }, 'asking'],
    ['short text after an ask ended', SHORT, { asking: false, settled: true }, 'unread'],
    ['short text while a retry is in flight', SHORT, { asking: true, settled: true }, 'asking'],
    ['complete text', { ...SHORT, complete: true }, { asking: false, settled: false }, null],
] satisfies [
    string,
    EmbedFallback,
    { asking: boolean; settled: boolean },
    'asking' | 'unread' | null,
][]) {
    test(`the Embed panel's notice for ${label}: ${notice}`, () => {
        assert.equal(embedTextNotice(shown, ask), notice);
    });
}
