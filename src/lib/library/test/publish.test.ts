import assert from 'node:assert/strict';
import test from 'node:test';

import type { CardInfo } from '../../chat/widgets.ts';
import { cardCreditsOf } from '../../share/cardFacts.ts';
import type { PanelView } from '../../studio/descriptionBlocks.ts';
import {
    createIfCardsMatch,
    freeSlug,
    keyedCites,
    LIMITS,
    publishKeySlot,
    publishedCite,
    publishedFacts,
    publishedKind,
    readArtifactText,
    readEdit,
    readPublish,
    readReplacement,
    sameCardIds,
    slugOf,
} from '../publish.ts';

const KEY = '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e';

const body = (patch: Record<string, unknown> = {}) => ({
    publishKey: KEY,
    share: { kind: 'card', cardId: 'w1', mode: 'live', conversation: { id: 'c', widgets: [] } },
    title: '  Health ODA   to Ethiopia ',
    description: 'Annual disbursements.',
    topics: ['Health', 'Health', ' ODA '],
    ...patch,
});

test('a publish body is narrowed to its text, its key and its share', () => {
    const read = readPublish(
        body({
            description: '  First line.\n\nSecond   line. ',
            contentTitle: 'Findings',
            content: ' One.\n\nTwo. ',
        }),
    );

    assert.ok(read.ok);
    assert.equal(read.value.text.title, 'Health ODA to Ethiopia');
    assert.equal(read.value.text.description, 'First line.\n\nSecond   line.');
    assert.deepEqual(read.value.text.topics, ['Health', 'ODA']);
    assert.equal(read.value.text.content, 'One.\n\nTwo.');
    assert.equal(read.value.text.contentTitle, 'Findings');
    assert.equal(read.value.publishKey, KEY);
    assert.equal(read.value.share.kind, 'card');
    assert.equal(read.value.share.cardId, 'w1');
    assert.equal(read.value.slug, null);
});

test('a content title with no content is dropped', () => {
    const read = readPublish(body({ contentTitle: 'Findings', content: '  ' }));

    assert.ok(read.ok);
    assert.equal(read.value.text.contentTitle, null);
    assert.equal(read.value.text.content, null);
});

test('a publish body is refused at the first field at fault', () => {
    const cases: [Record<string, unknown>, string][] = [
        [{ title: '   ' }, '/title'],
        [{ title: 'x'.repeat(141) }, '/title'],
        [{ description: 7 }, '/description'],
        [{ description: ' \n ' }, '/description'],
        [{ description: 'x'.repeat(601) }, '/description'],
        [{ content: 'x'.repeat(8001) }, '/content'],
        [{ topics: 'Health' }, '/topics'],
        [{ topics: [''] }, '/topics'],
        [{ topics: ['Aid | Debt'] }, '/topics'],
        [{ publishKey: undefined }, '/publishKey'],
        [{ publishKey: 'not-a-key' }, '/publishKey'],
        [{ slug: '' }, '/slug'],
        [{ slug: 7 }, '/slug'],
        [{ slug: 'Health-ODA' }, '/slug'],
        [{ slug: 'health--oda' }, '/slug'],
        [{ slug: 'health-' }, '/slug'],
        [{ slug: 'x'.repeat(81) }, '/slug'],
        [{ share: undefined }, '/share/kind'],
        [
            { share: { kind: 'conversation', conversation: { id: 'c', widgets: [] } } },
            '/share/kind',
        ],
    ];

    for (const [patch, pointer] of cases) {
        const read = readPublish(body(patch));

        assert.equal(read.ok, false, JSON.stringify(patch));
        assert.equal(!read.ok && read.pointer, pointer, JSON.stringify(patch));
    }

    assert.equal(readPublish(null).ok, false);
    assert.equal(readPublish([]).ok, false);
});

test('the text alone is what an edit reads', () => {
    const read = readArtifactText(body());

    assert.ok(read.ok);
    assert.deepEqual(Object.keys(read.value).sort(), [
        'content',
        'contentTitle',
        'description',
        'title',
        'topics',
    ]);
});

test("a card artifact takes its card's kind, and a text card none", () => {
    assert.equal(publishedKind('canvas', [{ kind: 'text' }, { kind: 'chart' }]), 'canvas');
    assert.equal(publishedKind('card', [{ kind: 'chart' }]), 'chart');
    assert.equal(publishedKind('card', [{ kind: 'table' }]), 'table');
    assert.equal(publishedKind('card', [{ kind: 'key_number' }]), 'key_number');
    assert.equal(publishedKind('card', [{ kind: 'text' }]), null);
    assert.equal(publishedKind('card', []), null);
});

test('a slug is the title in ASCII words, and a taken one gets a number', () => {
    assert.equal(slugOf('Health ODA to Éthiopie, 2016–2024!'), 'health-oda-to-ethiopie-2016-2024');
    assert.equal(slugOf('———'), 'artifact');
    assert.equal(slugOf('x'.repeat(200)).length, 80);
    assert.equal(freeSlug('a', new Set()), 'a');
    assert.equal(freeSlug('a', new Set(['a', 'a-2', 'ab'])), 'a-3');
});

test('a chosen slug is sent as it is, and typing keeps to the slug rules', () => {
    const read = readPublish(body({ slug: 'x'.repeat(80) }));

    assert.ok(read.ok);
    assert.equal(read.value.slug, 'x'.repeat(80));

    // A null slug is no choice, as an absent one is.
    const none = readPublish(body({ slug: null }));

    assert.ok(none.ok);
    assert.equal(none.value.slug, null);
});

const view = (sources: { name: string; url: string | null; page: string | null }[], steps = 0) =>
    ({
        kind: 'described',
        sources: sources.map((source) => ({
            key: source.name,
            meta: null,
            lookup: null,
            ...source,
        })),
        made: {
            steps: Array.from({ length: steps }, (_, index) => ({
                key: String(index),
                verb: index === 0 ? 'Get' : null,
                object: `thing ${index}`,
                detail: null,
                givesCard: false,
            })),
            notes: [],
            pages: [],
        },
    }) as unknown as PanelView;

test('a card gives its sources and steps, and a canvas each source once and no steps', () => {
    const one = view([{ name: 'A', url: null, page: 'oecd/crs' }], 2);
    const two = view([
        { name: 'A', url: 'https://a.example', page: null },
        { name: 'B', url: 'https://b.example', page: null },
    ]);

    assert.deepEqual(publishedFacts('chart', [one]), {
        sources: [{ name: 'A', url: '/data/sources/oecd/crs' }],
        steps: [
            { title: 'Get thing 0', verb: 'Get', object: 'thing 0', detail: null },
            { title: 'thing 1', verb: null, object: 'thing 1', detail: null },
        ],
    });
    assert.deepEqual(publishedFacts('canvas', [one]).steps, []);
    assert.deepEqual(publishedFacts('canvas', [one, two]), {
        sources: [
            { name: 'A', url: '/data/sources/oecd/crs' },
            { name: 'B', url: 'https://b.example' },
        ],
        steps: [],
    });
});

test("a card's facts are cut to the Library's limits", () => {
    const facts = publishedFacts('chart', [
        view(
            [
                { name: 'Plain | bar', url: 'http://plain.example', page: null },
                { name: 'n'.repeat(400), url: 'https://long.example', page: null },
                { name: 'Script', url: 'javascript:alert(1)', page: null },
                { name: 'Off site', url: null, page: '/evil.example' },
            ],
            1,
        ),
    ]);

    assert.deepEqual(facts.sources[0], { name: 'Plain / bar', url: null });
    assert.equal(facts.sources[1].name.length, 300);
    assert.deepEqual(facts.sources.slice(2), [
        { name: 'Script', url: null },
        { name: 'Off site', url: null },
    ]);
});

test("a card is cited as its source asks, or by its own sources and title, within the Library's limits", () => {
    // The citation keeps each name its view lists once; the credits keep
    // each source the card credits once by its key, as its drawn copy names
    // it, cut as the Library cuts a name.
    const sources = view([
        { name: 'OECD | CRS', url: null, page: null },
        { name: 'OECD | CRS', url: null, page: null },
        { name: 'World Bank WDI', url: null, page: 'dc/base/WDI' },
    ]);
    const credited = {
        sources: [
            { key: 'OECD | CRS', name: 'OECD | CRS', licence: null },
            { key: 'OECD | CRS', name: 'OECD / CRS', licence: null },
            { key: 'OECD | CRS', name: 'OECD CRS', licence: null },
            { key: 'dc/base/WDI', name: 'World Bank WDI', licence: 'CC BY 4.0' },
        ],
        computed: false,
    };
    // One key under two names, as two datasets documented under one source
    // page, keeps both, as the card face credits both.
    const credits = [
        { key: 'OECD | CRS', name: 'OECD / CRS' },
        { key: 'OECD | CRS', name: 'OECD CRS' },
        { key: 'dc/base/WDI', name: 'World Bank WDI', licence: 'CC BY 4.0' },
    ];
    const long = { text: `${'t'.repeat(400)}  x`, title: 'd'.repeat(400) };
    const clipped = publishedCite('Chart', sources, long, credited);

    assert.ok('text' in clipped);
    assert.deepEqual([clipped.text.length, clipped.title.length], [300, 300]);
    assert.deepEqual(clipped.credits, credits);
    assert.ok(!('sources' in clipped));
    assert.deepEqual(publishedCite('Health   ODA', sources, null, credited), {
        sources: ['OECD / CRS', 'World Bank WDI'],
        title: 'Health ODA',
        credits,
    });
    // The day the data was read stays with the citation that states it.
    assert.deepEqual(
        publishedCite('Chart', null, { text: 'OECD', title: 'CRS', retrieved: '2026-09-28' }, null),
        { text: 'OECD', title: 'CRS', retrieved: '2026-09-28', credits: [] },
    );
    // A citation with no text cites the card by its sources instead, and a
    // computed card that credits none is marked computed.
    assert.deepEqual(
        publishedCite(
            'Notes',
            null,
            { text: ' ', title: 'Dataset' },
            { sources: [], computed: true },
        ),
        { sources: [], title: 'Notes', credits: [], computed: true },
    );
    // The credits keep every source the card credits, past the citation's
    // cap on its listed names.
    const many = Array.from({ length: LIMITS.sources + 1 }, (_, index) => ({
        key: `source/${index}`,
        name: `Source ${index}`,
        licence: null,
    }));

    assert.equal(
        publishedCite('Chart', null, null, { sources: many, computed: false }).credits?.length,
        many.length,
    );
});

test('a card whose description the reader refuses stores the credits its drawn copy gives, its inputs left out', () => {
    const info = (names: string[], description: unknown): CardInfo => ({
        label: 'OECD CRS · 2 indicators',
        sourceId: null,
        sourceName: names[0] ?? null,
        sourceCount: names.length,
        indicatorCount: 2,
        years: null,
        unit: null,
        licence: null,
        dataThrough: null,
        lastRefreshed: null,
        sources: names.map((name) => ({
            id: name,
            name,
            licence: null,
            url: null,
            retrieved: null,
        })),
        description,
    });
    const refused = (kind: string, citeId: string, sources: string[], inputs: string[]) => ({
        describes: { kind },
        cite: { id: citeId },
        sources: [
            ...sources.map((label) => ({ ref: `provenance/${label}`, label, publisher: 'OECD' })),
            ...inputs.map((label) => ({ ref: 'spec_1', label, content_version: 'cv_1' })),
        ],
    });
    const citeOf = (card: CardInfo) => {
        const { credits, computed } = publishedCite('Chart', null, null, cardCreditsOf(card));

        return { credits, computed };
    };

    for (const [card, cite] of [
        [
            info(
                ['OECD CRS', 'Gross ODA'],
                refused('card_revision', 'spec_1', ['OECD CRS'], ['Gross ODA']),
            ),
            { credits: [{ key: 'OECD CRS', name: 'OECD CRS' }], computed: undefined },
        ],
        [
            info(
                ['Gross ODA', 'GNI'],
                refused('computed_version', 'ops_1', [], ['Gross ODA', 'GNI']),
            ),
            { credits: [], computed: true },
        ],
    ] as const) {
        assert.deepEqual(citeOf(card), cite);
    }
});

test('a retry keeps its publish key until the artifact, mode or chosen slug changes', () => {
    const slot = publishKeySlot('w1', 'live', 'aid-chart');

    assert.equal(publishKeySlot('w1', 'live', 'aid-chart'), slot);
    assert.notEqual(publishKeySlot('w1', 'live', 'aid-chart-2'), slot);
    assert.notEqual(publishKeySlot('w1', 'live', null), slot);
    assert.notEqual(publishKeySlot('w1', 'snapshot', 'aid-chart'), slot);
    assert.notEqual(publishKeySlot('canvas', 'live', 'aid-chart'), slot);
});

test('a withdrawal names its replacement by id, or none', () => {
    const cases: [unknown, boolean, unknown][] = [
        [undefined, false, { ok: true, value: null }],
        [{}, false, { ok: true, value: null }],
        [{ replacedBy: null }, false, { ok: true, value: null }],
        [{ replacedBy: 'a1' }, false, { ok: true, value: 'a1' }],
        [{ replacedBy: '' }, false, { ok: false, pointer: '/replacedBy' }],
        [{ replacedBy: 7 }, false, { ok: false, pointer: '/replacedBy' }],
        [{ replacedBy: 'x'.repeat(65) }, false, { ok: false, pointer: '/replacedBy' }],
        [null, false, { ok: false, pointer: '' }],
        ['a1', false, { ok: false, pointer: '' }],
        // A later change must say what the replacement becomes.
        [undefined, true, { ok: false, pointer: '' }],
        [{}, true, { ok: false, pointer: '/replacedBy' }],
        [{ replacedBy: null }, true, { ok: true, value: null }],
        [{ replacedBy: 'a1' }, true, { ok: true, value: 'a1' }],
    ];

    for (const [input, required, expected] of cases) {
        const read = readReplacement(input, { required });

        assert.deepEqual(
            read.ok ? read : { ok: false, pointer: read.pointer },
            expected,
            JSON.stringify({ input, required }),
        );
    }
});

test('an edit names the revision its text was loaded at', () => {
    const text = { title: 'T', description: 'D', topics: [] };
    const cases: [unknown, unknown][] = [
        [
            { ...text, revision: 3 },
            { ok: true, revision: 3 },
        ],
        [
            { ...text, revision: 0 },
            { ok: true, revision: 0 },
        ],
        [text, { ok: false, pointer: '/revision' }],
        [
            { ...text, revision: -1 },
            { ok: false, pointer: '/revision' },
        ],
        [
            { ...text, revision: 1.5 },
            { ok: false, pointer: '/revision' },
        ],
        [
            { ...text, revision: '3' },
            { ok: false, pointer: '/revision' },
        ],
        [{ revision: 3 }, { ok: false, pointer: '/title' }],
    ];

    for (const [input, expected] of cases) {
        const read = readEdit(input);

        assert.deepEqual(
            read.ok
                ? { ok: true, revision: read.value.revision }
                : { ok: false, pointer: read.pointer },
            expected,
            JSON.stringify(input),
        );
    }
});

test("a publish names each card's citation by the card's id in the share, whatever order the publisher's cards come in", () => {
    // The share's page shows `debt` first; the publisher's cards list it last.
    const card = (id: string, source: string) => ({ id, title: id, source });
    const cites = keyedCites(
        ['debt', 'spend'],
        [card('spend', 'WDI'), card('debt', 'IDS')],
        (shown) =>
            publishedCite(shown.title, null, null, {
                sources: [{ key: shown.source, name: shown.source, licence: null }],
                computed: false,
            }),
    );

    assert.deepEqual(
        cites.map(({ card: id, credits }) => [id, credits]),
        [
            ['debt', [{ key: 'IDS', name: 'IDS' }]],
            ['spend', [{ key: 'WDI', name: 'WDI' }]],
        ],
    );
});

test("a publish's cards must be the share's shown data cards, one for one", () => {
    for (const [cardIds, same] of [
        [['debt', 'spend'], true],
        [['spend', 'debt'], true],
        [['debt'], false],
        [['debt', 'spend', 'gone'], false],
        [['debt', 'gone'], false],
        [['debt', 'debt'], false],
    ] satisfies [string[], boolean][]) {
        assert.equal(sameCardIds(['debt', 'spend'], cardIds), same, cardIds.join());
    }

    // A page that shows one id twice matches no cards.
    assert.equal(sameCardIds(['debt', 'debt'], ['debt', 'debt']), false);
});

test('a mismatched card set makes no share at the remote, a matching one does', async () => {
    const calls: string[] = [];
    const create = async () => {
        calls.push('create');

        return { id: 'Share001' };
    };

    assert.equal(await createIfCardsMatch(['debt', 'spend'], ['debt'], create), null);
    assert.equal(await createIfCardsMatch(['debt', 'spend'], ['debt', 'debt'], create), null);
    assert.deepEqual(calls, []);

    assert.deepEqual(await createIfCardsMatch(['debt', 'spend'], ['spend', 'debt'], create), {
        id: 'Share001',
    });
    assert.deepEqual(calls, ['create']);
});
