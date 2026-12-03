import assert from 'node:assert/strict';
import test from 'node:test';

import {
    outcomeFromDocument,
    parseVersionLink,
    retentionText,
    statVarHeading,
    statVarParts,
    storedDownload,
    versionLinkHref,
    type VersionLinkDocument,
    type VersionLinkOutcome,
} from '../versionLink.ts';
import type { SpecObservations } from '../types.ts';
import { artifact, definition } from './fixtures/dataset-documents.ts';

const params = (query: string) => new URLSearchParams(query);

test('parseVersionLink reads a version link and a latest-data link', () => {
    assert.deepEqual(parseVersionLink(params('spec=spec_24e7ab&v=cv_5c9dfd')), {
        specId: 'spec_24e7ab',
        contentVersion: 'cv_5c9dfd',
    });
    assert.deepEqual(parseVersionLink(params('spec=spec_24e7ab')), {
        specId: 'spec_24e7ab',
        contentVersion: null,
    });
});

for (const query of [
    'q=aid',
    'spec=col_3e9084&v=cv_5c9dfd',
    'spec=spec_24e7ab&v=op_1',
    'spec=../x',
]) {
    test(`parseVersionLink refuses ${query}`, () => {
        assert.equal(parseVersionLink(params(query)), null);
    });
}

test('versionLinkHref round-trips through parseVersionLink', () => {
    for (const link of [
        { specId: 'spec_a1', contentVersion: 'cv_b2' },
        { specId: 'spec_a1', contentVersion: null },
    ]) {
        const href = versionLinkHref(link);

        assert.deepEqual(parseVersionLink(new URL(href, 'https://site').searchParams), link);
    }
});

const identity = { identity_version: 'spec1', shape: { kind: 'statvar_schema' } };

const sharedOf = (outcome: VersionLinkOutcome | null) =>
    outcome?.kind === 'opened' ? outcome.shared : null;

test('outcomeFromDocument opens a version as a snapshot share dated by its earliest artifact', () => {
    const link = { specId: 'spec_a1', contentVersion: 'cv_b2' };
    const outcome = outcomeFromDocument(link, {
        content_version: 'cv_b2',
        definition: definition(identity),
        citation: {
            text: '',
            sources: [
                { ref: 'dcid:oecd', label: 'OECD CRS' },
                { ref: 'dcid:imf', label: 'IMF WEO' },
            ],
        },
        artifacts: [
            artifact({ created_at: '2026-10-03T12:00:00Z', rendering: {} }),
            artifact({ created_at: '2026-10-02T09:00:00Z', rendering: {} }),
        ],
    });

    assert.deepEqual(outcome, {
        kind: 'opened',
        shared: {
            id: 'spec_a1',
            mode: 'snapshot',
            query: '',
            createdAt: '2026-10-02T09:00:00Z',
            refs: [
                {
                    partIndex: 0,
                    variableText: 'OECD CRS, IMF WEO',
                    specId: 'spec_a1',
                    identity,
                    entityGroups: null,
                    operations: [],
                    assumptions: null,
                    contentVersion: 'cv_b2',
                },
            ],
            link,
        },
        retention: null,
    });
});

test('outcomeFromDocument opens a latest-data link live', () => {
    const shared = sharedOf(
        outcomeFromDocument(
            { specId: 'spec_a1', contentVersion: null },
            { content_version: 'cv_b2', definition: definition(identity) },
        ),
    );

    assert.equal(shared?.mode, 'live');
    assert.equal(shared?.refs[0]?.variableText, 'Dataset');
    assert.equal(shared?.refs[0]?.contentVersion, null);
});

test('outcomeFromDocument refuses a document without a definition identity', () => {
    const link = { specId: 'spec_a1', contentVersion: 'cv_b2' };

    for (const body of [{ definition: { spec_id: 'spec_a1' } }, { definition: null }]) {
        assert.equal(outcomeFromDocument(link, body as unknown as VersionLinkDocument), null);
    }
});

const pinned = { identity_version: 'spec1', shape: { kind: 'stat_var' } };
const stored = [
    artifact({
        artifact_digest: 'sha256:s0',
        rendering: { statistics: 'series' },
    }),
    artifact({
        artifact_digest: 'sha256:f1',
        rendering: { format: 'csv', bundle: false },
    }),
    artifact({
        artifact_digest: 'sha256:b1',
        rendering: { format: 'csv', bundle: true },
    }),
];
const frame = artifact({
    artifact_digest: 'sha256:fr',
    media_type: 'application/vnd.apache.parquet',
    rendering: { format: 'frame' },
});

for (const [name, retention, expected] of [
    ['a pinned version as kept for good', { pinned: true }, { pinned: true }],
    [
        'an unpinned version as held until its date',
        { pinned: false, held_until: '2027-01-02T21:42:34Z' },
        { pinned: false, heldUntil: '2027-01-02T21:42:34Z' },
    ],
    ['an unpinned version with no date as unknown', { pinned: false }, null],
] as const) {
    test(`outcomeFromDocument states the retention of ${name}`, () => {
        for (const shape of [identity, pinned]) {
            const outcome = outcomeFromDocument(
                { specId: 'spec_a1', contentVersion: 'cv_b2' },
                {
                    content_version: 'cv_b2',
                    definition: definition(shape),
                    artifacts: stored,
                    retention,
                },
            );
            const stated =
                outcome?.kind === 'opened'
                    ? outcome.retention
                    : outcome?.kind === 'stored'
                      ? outcome.version.retention
                      : undefined;

            assert.deepEqual(stated, expected);
        }
    });
}

test('outcomeFromDocument opens a pinned-StatVar version as its stored rows, without Search', () => {
    assert.deepEqual(
        outcomeFromDocument(
            { specId: 'spec_a1', contentVersion: 'cv_b2' },
            {
                content_version: 'cv_b2',
                definition: definition(pinned, 'spec_c3'),
                citation: { text: '', sources: [{ ref: 'dcid:wdi', label: 'WDI' }] },
                artifacts: [
                    artifact({ created_at: '2026-10-03T12:00:00Z', rendering: {} }),
                    ...stored,
                ],
                retention: { pinned: true },
            },
        ),
        {
            kind: 'stored',
            version: {
                link: { specId: 'spec_c3', contentVersion: 'cv_b2' },
                createdAt: '2026-10-01T00:00:00Z',
                sources: ['WDI'],
                download: { href: '/api/version-download/spec_a1/cv_b2', format: 'zip' },
                retention: { pinned: true },
            },
        },
    );
});

for (const [name, artifacts, download] of [
    ['a data file when it has no bundle', stored.slice(0, 2), 'csv'],
    ['no file when it has only statistics', stored.slice(0, 1), null],
    ['no file when it has only the canonical frame and statistics', [frame, stored[0]], null],
] as const) {
    test(`outcomeFromDocument offers a pinned-StatVar version ${name}`, () => {
        const outcome = outcomeFromDocument(
            { specId: 'spec_a1', contentVersion: 'cv_b2' },
            {
                content_version: 'cv_b2',
                definition: definition(pinned),
                artifacts: [...artifacts],
            },
        );

        assert.equal(outcome?.kind, 'stored');
        assert.deepEqual(
            outcome?.kind === 'stored' ? outcome.version.download : undefined,
            download && { href: '/api/version-download/spec_a1/cv_b2', format: download },
        );
    });
}

test('outcomeFromDocument cannot open the latest data of a pinned-StatVar definition', () => {
    assert.deepEqual(
        outcomeFromDocument(
            { specId: 'spec_a1', contentVersion: null },
            { content_version: 'cv_b2', definition: definition(pinned) },
        ),
        { kind: 'unreplayable' },
    );
});

test('storedDownload picks the bundle, else the first data file, by its stable link', () => {
    assert.deepEqual(storedDownload({ artifacts: stored }), {
        url: '/api/datasets/spec_a1/cv_b2/files/sha256:b1',
        format: 'zip',
        digest: 'sha256:b1',
    });
    assert.deepEqual(storedDownload({ artifacts: stored.slice(0, 2) }), {
        url: '/api/datasets/spec_a1/cv_b2/files/sha256:f1',
        format: 'csv',
        digest: 'sha256:f1',
    });
    assert.equal(storedDownload({ artifacts: stored.slice(0, 1) }), null);
});

test('storedDownload skips the canonical frame', () => {
    assert.equal(storedDownload({ artifacts: [frame, stored[0]] }), null);
    assert.deepEqual(storedDownload({ artifacts: [stored[1], frame, stored[0]] }), {
        url: '/api/datasets/spec_a1/cv_b2/files/sha256:f1',
        format: 'csv',
        digest: 'sha256:f1',
    });
});

const NOW = new Date(2026, 11, 3, 12);

for (const [name, retention, expected] of [
    ['a pinned version', { pinned: true }, 'Kept indefinitely'],
    [
        'a future date',
        { pinned: false, heldUntil: new Date(2027, 0, 2, 12).toISOString() },
        'Kept until 2 Jan 2027',
    ],
    [
        'a past date',
        { pinned: false, heldUntil: new Date(2026, 11, 2, 12).toISOString() },
        'Past its keep date',
    ],
    ['an unparseable date', { pinned: false, heldUntil: 'soon' }, null],
] as const) {
    test(`retentionText reads ${name}`, () => {
        assert.equal(retentionText(retention, NOW), expected);
    });
}

test('a stored version without a dated artifact has no createdAt', () => {
    const outcome = outcomeFromDocument(
        { specId: 'spec_a1', contentVersion: 'cv_b2' },
        { content_version: 'cv_b2', definition: definition(pinned), artifacts: [] },
    );

    assert.equal(outcome?.kind === 'stored' ? outcome.version.createdAt : undefined, null);
});

const seriesOf = (ref: string, label: string | null, total_obs: number) =>
    ({
        stat_var: { ref, label },
        entities: [],
        points: [],
        total_obs,
    }) as SpecObservations['series'][number];

test('statVarParts makes one labelled part per distinct StatVar and splits the count', () => {
    const parts = statVarParts('spec_a1', {
        series: [seriesOf('sv1', 'Aid', 2), seriesOf('sv2', null, 5), seriesOf('sv1', 'Aid', 3)],
        total_obs: 10,
        truncated: false,
    });

    assert.deepEqual(
        parts.map((part) => [
            part.index,
            part.variableText,
            part.spec.observations.series.length,
            part.spec.observations.total_obs,
        ]),
        [
            [0, 'Aid', 2, 5],
            [1, 'sv2', 1, 5],
        ],
    );
});

for (const [labels, expected] of [
    [['A'], 'A'],
    [['A', 'B'], 'A and B'],
    [['A', 'B', 'C'], 'A, B, and C'],
    [['A', 'B', 'C', 'D', 'E'], 'A, B, C, and 2 more'],
] as const) {
    test(`statVarHeading joins ${labels.length} labels`, () => {
        assert.equal(statVarHeading([...labels]), expected);
    });
}
