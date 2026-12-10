import assert from 'node:assert/strict';
import test from 'node:test';

import {
    buildDatasetEntries,
    candidatePickEntry,
    type DatasetEntriesOverride,
    editsPostable,
    identityEdit,
    sharedRefEntry,
} from '../datasetEntries.ts';
import { withEntityEdit, withFacetEdit, withResolvedSlotEdit } from '../promote.ts';
import { restorePlaceholderParts } from '../searchClient.ts';
import {
    type Assumption,
    type BaseIdentity,
    type DatasetCandidatesEntry,
    type DatasetIdentityEntry,
    type DatasetParsedEntry,
    type DatasetPlaceholderEntry,
    type DatasetResubmitEntry,
    type HydratedPart,
    knownPart,
    type Part,
    type PartAsked,
    type PartOrigin,
    type Resolution,
    type Spec,
} from '../types.ts';
import { readable, resolution } from './fixtures/resolution.ts';
import { fixtures, type FixtureName } from './fixtures/index.ts';
import { withOwnEntry } from './fixtures/partEntry.ts';

/** The fixture's normalized parts as a settled run holds them. */
function hydratedParts(name: FixtureName): HydratedPart[] {
    const parts: Part[] = resolution(fixtures[name]).parts;

    return parts.map((part, index) => {
        const known = knownPart(part);

        return {
            index,
            variableText: part.variable_text ?? null,
            part,
            hydratedSpec: known?.status === 'definite' ? known.spec : null,
            observationsPending: false,
            phase: 'done',
            editError: null,
        };
    });
}

/** `part` at `index`, carrying `members` as the API sends them. */
function withMembers(part: HydratedPart, index: number, members: object): HydratedPart {
    return { ...part, index, part: { ...part.part!, ...members } as Part };
}

/** The specs of a candidates part. */
function candidateSpecs(part: HydratedPart): Spec[] {
    const known = knownPart(part.part);

    assert.ok(known?.status === 'candidates');
    return known.candidates.specs.map(readable);
}

const everyPlace: Assumption = {
    kind: 'place_scope',
    binding_ref: 'where:',
    refs: [],
    text: 'every place',
};
const everyProvider: Assumption = {
    kind: 'open_role',
    binding_ref: 'origin:',
    refs: [],
    text: 'every provider',
};

// What the aid question asked: a latest year, two measure values, a dataset
// its source mention excluded, an organisation left out as a source, and a
// mention that removed nothing.
const asked: PartAsked = {
    measure: [
        { axis: 'financialFlowType', value: 'Disbursement', kind: 'elected' },
        { axis: 'nettingBasis', value: 'Net', kind: 'named' },
    ],
    window: 'latest',
    excluded_datasets: ['dataset/IATI'],
    exclusions: [
        {
            phrase: 'excluding the World Bank',
            organisations: [{ name: 'World Bank', parties: ['IDA', 'IBRD'] }],
        },
        { phrase: 'excluding the IMF', organisations: [], idle_spec_id: 'spec_aidcrs' },
    ],
};

/** The aid part (served-multi part 0) after a switch to another source, with
 *  the entry the API gives it: its identity with the question's latest
 *  window, its groups, operations and assumptions, the origin it was
 *  switched from with that origin's offers, the question's asked and the
 *  provenances its sources exclude. */
function aidPart(): { part: HydratedPart; entry: DatasetIdentityEntry } {
    const [part] = hydratedParts('served-multi');
    const identity = part.hydratedSpec!.identity!;
    const origin: PartOrigin = {
        identity: {
            ...identity,
            facets: {
                provenance: { state: 'value', ref: 'provenance/OECDCreditorReportingSystem' },
            },
        },
        entity_groups: null,
        assumptions: [everyPlace],
        asked,
        publishers: [
            {
                ref: 'provenance/OECDCreditorReportingSystem',
                label: 'OECD Creditor Reporting System',
            },
        ],
        offers: ['spec_aiddac1', 'spec_aidiati'],
    };
    const entry: DatasetIdentityEntry = {
        entry_kind: 'identity',
        variable_text: part.variableText ?? 'aid',
        identity: { ...identity, requested_window: { kind: 'latest' } },
        entity_groups: { origin: { ref: null, label: 'G7 countries' } },
        operations: [{ verb: 'rank', phrase: 'top 5 donors', over: 'origin' }],
        assumptions: [everyProvider, everyPlace],
        origin,
        asked,
        excluded_sources: ['provenance/OECDCreditorReportingSystem'],
    };

    return { part: withMembers(part, 0, { entry, asked, origin }), entry };
}

/** The multi-candidate part at index 1 with its candidates entry and the
 *  ready entry that picks each reading, both carrying the question's asked
 *  and excluded sources. */
function candidatesPart(): {
    part: HydratedPart;
    entry: DatasetCandidatesEntry;
    picks: Record<string, DatasetIdentityEntry>;
} {
    const [part] = hydratedParts('multi-candidate');
    const specs = candidateSpecs(part);
    const readingAssumptions = (i: number) =>
        i === 0 ? [everyProvider, everyPlace] : [everyPlace];
    const entry: DatasetCandidatesEntry = {
        entry_kind: 'candidates',
        variable_text: part.variableText ?? 'aid',
        ordering: 'broadest_first',
        truncated: false,
        candidates: specs.map((spec, i) => ({
            identity: spec.identity!,
            assumptions: readingAssumptions(i),
            asked,
        })),
        excluded_sources: ['provenance/IATI'],
    };
    const picks = Object.fromEntries(
        specs.map((spec, i): [string, DatasetIdentityEntry] => [
            spec.spec_id,
            {
                entry_kind: 'identity',
                variable_text: entry.variable_text,
                identity: spec.identity!,
                assumptions: readingAssumptions(i),
                asked,
                excluded_sources: ['provenance/IATI'],
            },
        ]),
    );

    return { part: withMembers(part, 1, { entry, reading_entries: picks }), entry, picks };
}

/** A no_data part at index 2 whose entry restates it as a placeholder with
 *  its origin and excluded sources. */
function noDataPart(): { part: HydratedPart; entry: DatasetPlaceholderEntry } {
    const [part] = hydratedParts('entity-ambiguous');
    const { entry: aid } = aidPart();
    const entry: DatasetPlaceholderEntry = {
        entry_kind: 'placeholder',
        variable_text: part.variableText ?? 'aid',
        status: 'no_data',
        reason: 'no_observations',
        origin: aid.origin,
        excluded_sources: ['provenance/IATI'],
    };

    assert.equal(part.part?.status, 'no_data');
    return { part: withMembers(part, 2, { entry }), entry };
}

/** The three parts and the entry the API put on each. */
function apiParts() {
    const aid = aidPart();
    const candidates = candidatesPart();
    const noData = noDataPart();

    return {
        parts: [aid.part, candidates.part, noData.part],
        entries: [aid.entry, candidates.entry, noData.entry] as DatasetResubmitEntry[],
        aid: aid.entry,
        picks: candidates.picks,
    };
}

test('with no edit every part posts the entry the API put on it, unchanged', () => {
    const { parts, entries } = apiParts();

    assert.deepEqual(buildDatasetEntries(parts), entries);
});

// Each edit the sentence offers, built as useSearchRun builds it, and the
// identity it should post: the entry's own identity with only the edited
// member changed.
const identityEdits: {
    kind: string;
    edit: (identity: BaseIdentity, spec: Spec) => BaseIdentity;
    expected: (identity: BaseIdentity) => BaseIdentity;
}[] = [
    {
        kind: 'date',
        edit: (identity) => ({
            ...identity,
            requested_window: { kind: 'range', start_year: 2015, end_year: 2020 },
        }),
        expected: (identity) => ({
            ...identity,
            requested_window: { kind: 'range', start_year: 2015, end_year: 2020 },
        }),
    },
    {
        kind: 'place',
        edit: (identity) => withEntityEdit(identity, 'origin', ['country/DEU']),
        expected: (identity) => ({
            ...identity,
            entities: { ...identity.entities, origin: ['country/DEU'] },
        }),
    },
    {
        kind: 'place removed',
        edit: (identity) => withEntityEdit(identity, 'origin', null),
        expected: (identity) => {
            const entities = { ...identity.entities };

            delete entities.origin;
            return { ...identity, entities };
        },
    },
    {
        kind: 'breakdown',
        edit: (identity, spec) =>
            withResolvedSlotEdit({ identity, slots: spec.slots }, 1, {
                kind: 'value',
                value: { value_kind: 'code', ref: { ref: 'CRSPurpose12220', label: 'Health' } },
            }),
        expected: (identity) => ({
            ...identity,
            slots: identity.slots.map((slot) =>
                slot.property === 'crsPurpose'
                    ? { ...slot, binding: { state: 'value', ref: 'CRSPurpose12220' } }
                    : slot,
            ),
        }),
    },
    {
        kind: 'unit',
        edit: (identity) =>
            withFacetEdit(identity, 'unit', {
                state: 'value',
                request: { currency: 'EUR', prices: 'current' },
            }),
        expected: (identity) => ({
            ...identity,
            facets: {
                ...identity.facets,
                unit: { state: 'value', request: { currency: 'EUR', prices: 'current' } },
            },
        }),
    },
    {
        kind: 'method',
        edit: (identity) =>
            withFacetEdit(identity, 'measurementMethod', {
                state: 'value',
                ref: 'OECDGrantEquivalent',
            }),
        expected: (identity) => ({
            ...identity,
            facets: {
                ...identity.facets,
                measurementMethod: { state: 'value', ref: 'OECDGrantEquivalent' },
            },
        }),
    },
];

test("an identity edit posts the part's own entry with only the edited member of its identity changed", () => {
    for (const { kind, edit, expected } of identityEdits) {
        const { parts, entries, aid } = apiParts();
        const spec = readable(parts[0].hydratedSpec!);
        const override = identityEdit(parts[0], (identity) => edit(identity, spec));

        assert.ok(override, kind);
        assert.deepEqual(
            buildDatasetEntries(parts, override),
            [{ ...aid, identity: expected(aid.identity) }, entries[1], entries[2]],
            kind,
        );
    }
});

test("a measure switch posts the part's own entry with the measure's identity in place", () => {
    const { parts, entries, aid } = apiParts();
    const measure: BaseIdentity = {
        ...aid.identity,
        slots: aid.identity.slots.map((slot) =>
            slot.property === 'financialFlowType'
                ? { ...slot, binding: { state: 'value', ref: 'Commitment' } }
                : slot,
        ),
    };
    const override = identityEdit(parts[0], () => measure);

    assert.ok(override);
    assert.deepEqual(buildDatasetEntries(parts, override), [
        { ...aid, identity: measure },
        entries[1],
        entries[2],
    ]);
});

test('a shared edit rewrites the identity of every identity entry and leaves the rest of each as given', () => {
    const { parts, entries, aid } = apiParts();
    const toGermany = (entry: DatasetResubmitEntry): DatasetResubmitEntry =>
        entry.entry_kind === 'identity'
            ? {
                  ...entry,
                  identity: {
                      ...entry.identity,
                      entities: { ...entry.identity.entities, origin: ['country/DEU'] },
                  },
              }
            : entry;

    assert.deepEqual(
        buildDatasetEntries([...parts, withMembers(parts[0], 3, {})], {
            rewriteIdentity: (identity) => withEntityEdit(identity, 'origin', ['country/DEU']),
        }),
        [...entries, aid].map(toGermany),
    );
});

test("a pick posts the reading's ready entry verbatim, and every other part its own entry", () => {
    const { parts, entries, picks } = apiParts();
    const specs = candidateSpecs(parts[1]);

    assert.equal(specs.length, Object.keys(picks).length);
    for (const spec of specs) {
        const entry = candidatePickEntry(parts[1], spec);

        assert.ok(entry);
        assert.equal(entry, picks[spec.spec_id]);
        assert.deepEqual(buildDatasetEntries(parts, { index: 1, entry }), [
            entries[0],
            picks[spec.spec_id],
            entries[2],
        ]);
    }
});

test('a run with a part that has no entry offers no edit, and no list is built over it', () => {
    const { parts } = apiParts();
    const bare = withMembers(parts[0], 0, { entry: null });
    const unpicked = withMembers(parts[1], 1, { reading_entries: undefined });
    const restated = congoPick(hydratedParts('entity-ambiguous')[0], 'country/COD');
    const overrides: DatasetEntriesOverride[] = [
        { index: 0, entry: restated },
        { index: 1, entry: restated },
        { rewriteIdentity: (identity) => identity },
    ];

    assert.equal(editsPostable(parts), true);
    assert.equal(editsPostable([bare, parts[1], parts[2]]), false);
    // The predicate the page's controls read is the one the post reads: an
    // edit of any part, the one without an entry included, builds no list.
    for (const override of overrides) {
        assert.equal(buildDatasetEntries([bare, parts[1], parts[2]], override), null);
    }
    assert.equal(
        identityEdit(bare, (identity) => identity),
        null,
    );
    assert.equal(
        identityEdit(parts[1], (identity) => identity),
        null,
    );
    assert.equal(candidatePickEntry(unpicked, candidateSpecs(unpicked)[0]), null);
});

/** A `parsed` entry for `part`: its restatement with `dcid` pinned on the
 *  "Congo" wording, as an entity_ambiguous option posts it. */
function congoPick(part: HydratedPart, dcid: string): DatasetParsedEntry {
    const restatement = part.part?.restatement;

    assert.ok(restatement);

    const entities = (restatement.entities ?? []).map((entity) =>
        entity.text === 'Congo' ? { ...entity, dcid } : entity,
    );

    return { entry_kind: 'parsed', part: { ...restatement, entities } };
}

test('a parsed edit on part 1 of two keeps part 0 as the entry the API gave it', () => {
    const parts = hydratedParts('two-part-ambiguous');
    const { entry: aid } = aidPart();
    const first = withMembers(parts[0], 0, { entry: aid });
    const second = { ...parts[1], part: withOwnEntry(parts[1].part!) };
    const entry = congoPick(parts[1], 'country/COD');

    assert.deepEqual(buildDatasetEntries([first, second], { index: 1, entry }), [aid, entry]);
});

test("the pick's answer lands at part 1 and part 0 keeps its dataset", () => {
    const parts = hydratedParts('two-part-ambiguous');
    const [pick] = resolution(fixtures['definite-rank-operation']).parts;
    const answer: Resolution = resolution(fixtures['two-part-ambiguous']);
    // The door's answer: part 0 re-resolved from its identity entry, part 1
    // resolved from the pinned parsed entry.
    const posted: Resolution = { ...answer, parts: [answer.parts[0], pick] };

    const merged = restorePlaceholderParts(
        posted,
        parts.map((part) => part.part),
        2,
    );

    const first = knownPart(merged.parts[0]);
    const base = knownPart(parts[0].part);

    assert.equal(merged.parts.length, 2);
    assert.ok(first?.status === 'definite' && base?.status === 'definite');
    assert.equal(first.spec.spec_id, base.spec.spec_id);
    assert.equal(merged.parts[1], pick);
    assert.equal(merged.status, 'definite');
});

test("a stored share part replays its stored entry, which keeps the part's origin and asked", () => {
    const { entry: aid } = aidPart();
    const ref = {
        variableText: 'aid',
        identity: aid.origin!.identity,
        entityGroups: null,
        operations: [],
        assumptions: null,
    };

    assert.equal(sharedRefEntry({ ...ref, entry: aid }), aid);
});

test('a share stored before shares kept the entry replays its identity, groups, operations and assumptions', () => {
    const identity = hydratedParts('definite-single')[0].hydratedSpec!.identity;
    const groups = {
        origin: { ref: 'africa', label: 'Africa', entity_type: 'Continent' },
    };
    const ref = {
        variableText: 'aid',
        identity,
        entityGroups: groups,
        operations: [],
        assumptions: null,
    };
    const [operation] = hydratedParts('definite-rank-operation')[0].part!.operations!;

    assert.deepEqual(sharedRefEntry(ref), {
        entry_kind: 'identity',
        variable_text: 'aid',
        identity,
        entity_groups: groups,
    });
    assert.deepEqual(sharedRefEntry({ ...ref, variableText: null, entityGroups: null }), {
        entry_kind: 'identity',
        variable_text: '',
        identity,
    });
    assert.deepEqual(sharedRefEntry({ ...ref, operations: [operation] }).operations, [operation]);
    assert.deepEqual(sharedRefEntry({ ...ref, assumptions: [everyPlace] }).assumptions, [
        everyPlace,
    ]);
    assert.deepEqual(sharedRefEntry({ ...ref, assumptions: [] }).assumptions, []);
});
