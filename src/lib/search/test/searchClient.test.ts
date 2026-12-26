import assert from 'node:assert/strict';
import test from 'node:test';
import {
    applyDoneEvent,
    artifactHref,
    buildRequest,
    createSearchShare,
    entityOptions,
    fetchDatasetOptions,
    fetchDefinitionMembers,
    fetchSnapshotObservations,
    fetchVersionLink,
    flattenSpec,
    mergeLateWarnings,
    mintDataset,
    normalizeResponse,
    pinDownloadedVersion,
    placeOptionValues,
    resolveStream,
    type SearchEvent,
    type SearchInput,
} from '../searchClient.ts';
import { THIS_VERSION_WITHDRAWN, WITHDRAWN_TEXT } from '../withdrawn.ts';
import type { SlotOption, Spec as WireSpec } from '@developmentfinance/client/wire';

import type { Part, SpecIdentity, Warning } from '../types.ts';
import { definite, readable, resolution } from './fixtures/resolution.ts';
import { fixtures } from './fixtures/index.ts';
import {
    currentEntityDcid,
    entitySlotOptions,
    isLevelScopedOptions,
    partitionLevelOptions,
    placeEditorScopes,
    primaryStatVarLabel,
    statVarsUnreadable,
} from '../view.ts';

/** The smallest identity the options door and a definition take. */
const OPTIONS_IDENTITY: SpecIdentity = {
    identity_version: 'spec1',
    shape: { kind: 'statvar_schema' },
    slots: [],
    requested_window: { kind: 'all' },
};

// A minimal but wire-shaped WireSpec: the definition/resolved split contract
// v1 requires, carrying `statVars` as its `stat_vars`. The tests pass broken
// values here on purpose, which is the one place a body leaves the type.
function wireSpec(statVars: unknown): WireSpec {
    return {
        spec_id: 'spec-1',
        definition: {
            schema_version: 1,
            spec_id: 'spec-1',
            identity: OPTIONS_IDENTITY,
        },
        resolved: {
            shape: {
                shape_id: 'shape-1',
                label: 'Development finance',
                slot_keys: [],
                member_count: 1,
            },
            slots: [],
            stat_vars: statVars as WireSpec['resolved']['stat_vars'],
            entities: [],
            coverage: { kind: 'bare', has_data: true },
            trace: { resolved_entities: [], resolved_sources: [], slot_filters: [] },
        },
    };
}

test('flattenSpec reads a well-formed stat_vars, with the counts as the wire sends them', () => {
    const flat = readable(
        flattenSpec(wireSpec({ member_count: 42, member_count_exact: true, served_count: 3 })),
    );

    assert.equal(flat.stat_vars.member_count, 42);
    assert.equal(flat.stat_vars.served_count, 3);

    const codes = [{ provenance: 'dc/base/WorldBankIDS', code: 'DT.TDS.DEGG.CD', exact: true }];

    assert.deepEqual(
        readable(
            flattenSpec(
                wireSpec({ member_count: 1, member_count_exact: true, source_codes: codes }),
            ),
        ).stat_vars.source_codes,
        codes,
    );
    assert.equal(
        statVarsUnreadable(
            flattenSpec(
                wireSpec({ member_count: 42, member_count_exact: false, served_count: null }),
            ),
        ),
        false,
        'a null served_count is an unsettled membership, not a broken shape',
    );
});

for (const [name, statVars] of [
    ['missing member_count', { member_count_exact: true, served_count: 1 }],
    ['missing member_count_exact', { member_count: 1, served_count: 1 }],
    [
        'a served_count that is not a number',
        { member_count: 1, member_count_exact: true, served_count: '1' },
    ],
    [
        'a data_date_range that is not an object',
        { member_count: 1, member_count_exact: true, served_count: 1, data_date_range: '2020' },
    ],
    [
        'a source code with no code',
        { member_count: 1, member_count_exact: true, source_codes: [{ provenance: 'dc/base/X' }] },
    ],
] as const) {
    test(`flattenSpec flags a stat_vars ${name} as unreadable`, () => {
        assert.equal(statVarsUnreadable(flattenSpec(wireSpec(statVars))), true);
    });
}

test('primaryStatVarLabel names the measure, then the shape', () => {
    const flat = flattenSpec(wireSpec({ member_count: 1, member_count_exact: true }));

    assert.equal(primaryStatVarLabel(flat), 'Development finance');
    assert.equal(primaryStatVarLabel({ ...flat, measure_label: 'GDP (nominal)' }), 'GDP (nominal)');
});

test('flattenSpec flags a flat pre-v1-shaped stat_vars array as unreadable', () => {
    const flat = flattenSpec(wireSpec(['dcid/GdpNominal', 'dcid/GdpPerCapita']));

    assert.equal(statVarsUnreadable(flat), true);
});

test('flattenSpec flags a null stat_vars as unreadable', () => {
    const flat = flattenSpec(wireSpec(null));

    assert.equal(statVarsUnreadable(flat), true);
});

test('flattenSpec flags a spec missing the definition/resolved split as unreadable, rather than passing it through as a flat pre-v1 body', () => {
    // A flat pre-v1 body, which the wire type rules out.
    const preV1 = { spec_id: 'spec-1', stat_vars: ['dcid/GdpNominal'] };
    const flat = flattenSpec(preV1 as unknown as WireSpec);

    assert.equal(statVarsUnreadable(flat), true);
});

test('entityOptions posts no resolved_stat_var_dcids and asks for include_coverage', async (t) => {
    const fetchMock = t.mock.method(
        globalThis,
        'fetch',
        async () =>
            new Response(JSON.stringify({ options: { items: [], truncated: false } }), {
                status: 200,
                headers: { 'content-type': 'application/json' },
            }),
    );

    await entityOptions({
        identity: OPTIONS_IDENTITY,
        scope: 'peers',
    });

    const [, init] = fetchMock.mock.calls[0].arguments as [unknown, RequestInit];
    const sentBody = JSON.parse(String(init.body)) as Record<string, unknown>;

    assert.equal('resolved_stat_var_dcids' in sentBody, false);
    assert.equal(sentBody.include_coverage, true);
});

test('fetchDatasetOptions posts the definition to the options door, and reads its output_options and coverage', async (t) => {
    const outputOptions = { formats: [{ name: 'csv', state: 'available' }] };
    const coverage = {
        dimensions: [{ label: 'financingRecipient', count: 4, axis: 'destination' }],
    };
    const fetchMock = t.mock.method(
        globalThis,
        'fetch',
        async () =>
            new Response(JSON.stringify({ output_options: outputOptions, coverage }), {
                status: 200,
                headers: { 'content-type': 'application/json' },
            }),
    );
    const definition = { schema_version: 1, spec_id: 'spec_1', identity: { shape_id: 'x' } };

    const options = await fetchDatasetOptions({ spec_id: 'spec_1', definition });

    const [url, init] = fetchMock.mock.calls[0].arguments as [string, RequestInit];

    assert.deepEqual(options, { output_options: outputOptions, coverage });
    assert.match(url, /\/api\/legacy-search\/datasets\/spec_1\/options$/);
    assert.equal(init.method, 'POST');
    assert.deepEqual(JSON.parse(String(init.body)), { schema_version: 1, definition });
});

test('fetchDefinitionMembers posts the definition to the members door and reads the served members', async (t) => {
    const members = [
        {
            ref: 'dcid:Count_Person_Female',
            label: 'Female population',
            roles: [],
            constraints: { gender: 'Female' },
        },
        { ref: 'dcid:Count_Person_Male', label: null, roles: [], constraints: { gender: 'Male' } },
    ];
    const fetchMock = t.mock.method(
        globalThis,
        'fetch',
        async () =>
            new Response(
                JSON.stringify({
                    schema_version: 1,
                    spec_id: 'spec_1',
                    members,
                    served_count: 2,
                    family_member_count: 2,
                    family_member_digest: 'sha256:ab',
                }),
                { status: 200, headers: { 'content-type': 'application/json' } },
            ),
    );
    const definition = { schema_version: 1, spec_id: 'spec_1', identity: { shape_id: 'x' } };

    const answer = await fetchDefinitionMembers({ spec_id: 'spec_1', definition });
    const [url, init] = fetchMock.mock.calls[0].arguments as [string, RequestInit];

    assert.match(url, /\/api\/legacy-search\/datasets\/spec_1\/members$/);
    assert.equal(init.method, 'POST');
    assert.deepEqual(JSON.parse(String(init.body)), { schema_version: 1, definition });
    assert.deepEqual(answer.members, members);
    assert.equal(answer.served_count, 2);
});

test('fetchDefinitionMembers throws the door refusal with its code', async (t) => {
    t.mock.method(
        globalThis,
        'fetch',
        async () =>
            new Response(JSON.stringify({ code: 'scope_too_broad', detail: 'too broad' }), {
                status: 422,
                headers: { 'content-type': 'application/problem+json' },
            }),
    );

    await assert.rejects(fetchDefinitionMembers({ spec_id: 'spec_1' }), {
        code: 'scope_too_broad',
    });
});

test('fetchDatasetOptions without a definition reads the registered spec through a GET', async (t) => {
    const outputOptions = { formats: [{ name: 'parquet', state: 'available' }] };
    const fetchMock = t.mock.method(
        globalThis,
        'fetch',
        async () => new Response(JSON.stringify({ output_options: outputOptions })),
    );

    const options = await fetchDatasetOptions({ spec_id: 'spec_1' });
    const [url, init] = fetchMock.mock.calls[0].arguments as [string, RequestInit];

    assert.ok(options && options !== 'withdrawn');
    assert.deepEqual(options.output_options, outputOptions);
    assert.match(url, /\/api\/legacy-search\/datasets\/spec_1\/options$/);
    assert.equal(init.method, undefined);
    assert.equal(init.body, undefined);
});

test('entityOptions sends observationAbout in for.role when role is omitted (a non-directional anchor)', async (t) => {
    const fetchMock = t.mock.method(
        globalThis,
        'fetch',
        async () =>
            new Response(JSON.stringify({ options: { items: [], truncated: false } }), {
                status: 200,
                headers: { 'content-type': 'application/json' },
            }),
    );

    await entityOptions({
        identity: OPTIONS_IDENTITY,
        scope: 'peers',
    });

    const [, init] = fetchMock.mock.calls[0].arguments as [unknown, RequestInit];
    const sentBody = JSON.parse(String(init.body)) as { for: { role: string } };

    assert.equal(sentBody.for.role, 'observationAbout');
});

test('entityOptions sends a directional role verbatim in for.role: origin', async (t) => {
    const fetchMock = t.mock.method(
        globalThis,
        'fetch',
        async () =>
            new Response(JSON.stringify({ options: { items: [], truncated: false } }), {
                status: 200,
                headers: { 'content-type': 'application/json' },
            }),
    );

    await entityOptions({
        identity: OPTIONS_IDENTITY,
        scope: 'peers',
        role: 'origin',
    });

    const [, init] = fetchMock.mock.calls[0].arguments as [unknown, RequestInit];
    const sentBody = JSON.parse(String(init.body)) as { for: { role: string } };

    assert.equal(sentBody.for.role, 'origin');
});

test('entityOptions sends a directional role verbatim in for.role: destination (the CRS recipient role the door was refusing as observationAbout)', async (t) => {
    const fetchMock = t.mock.method(
        globalThis,
        'fetch',
        async () =>
            new Response(JSON.stringify({ options: { items: [], truncated: false } }), {
                status: 200,
                headers: { 'content-type': 'application/json' },
            }),
    );

    await entityOptions({
        identity: OPTIONS_IDENTITY,
        scope: 'children',
        role: 'destination',
    });

    const [, init] = fetchMock.mock.calls[0].arguments as [unknown, RequestInit];
    const sentBody = JSON.parse(String(init.body)) as { for: { role: string } };

    assert.equal(sentBody.for.role, 'destination');
});

test('placeEditorScopes asks for peers only on a directional role (the door ignores for.scope there, dfo-apis#879)', () => {
    assert.deepEqual(placeEditorScopes('origin'), ['peers']);
    assert.deepEqual(placeEditorScopes('destination'), ['peers']);
});

test('placeEditorScopes asks for both peers and children on the observationAbout path with one place bound', () => {
    assert.deepEqual(placeEditorScopes('observationAbout'), ['peers', 'children']);
    assert.deepEqual(placeEditorScopes(undefined), ['peers', 'children']);
});

test('placeEditorScopes drops children once more than one place is bound (children_anchor_ambiguous)', () => {
    assert.deepEqual(placeEditorScopes(undefined, 2), ['peers']);
    assert.deepEqual(placeEditorScopes('observationAbout', 2), ['peers']);
});

test("entityOptions reports the door's own truncated flag from the response", async (t) => {
    t.mock.method(
        globalThis,
        'fetch',
        async () =>
            new Response(JSON.stringify({ options: { items: [], truncated: true } }), {
                status: 200,
                headers: { 'content-type': 'application/json' },
            }),
    );

    const result = await entityOptions({
        identity: OPTIONS_IDENTITY,
        scope: 'peers',
    });

    assert.equal(result.truncated, true);
});

// --- placeOptionValues (the place_options SSE event's own "parse" step) --

// A place_options frame for "Population of Kenya" carries Kenya's peers as
// wire SlotOptions, coverage populated (the event always sets
// include_coverage true).
const capturedPlaceOptionsEvent: { options: SlotOption[]; truncated: boolean } = {
    options: [
        {
            value: { ref: { ref: 'country/GHA', label: 'Ghana' }, value_kind: 'entity' },
            coverage: { kind: 'exact', has_data: true, observation_count: 40 },
        },
        {
            value: { ref: { ref: 'country/NGA', label: 'Nigeria' }, value_kind: 'entity' },
            coverage: { kind: 'exact', has_data: true, observation_count: 12 },
        },
        // A dcid the label lookup failed for: SlotOptions.options' own
        // contract drops these server-side, but a client-side defensive
        // filter should too, matching entityOptions()'s own behaviour.
        { value: { ref: { ref: 'country/ZZZ', label: '' }, value_kind: 'entity' } },
    ],
    truncated: false,
};

test("placeOptionValues reshapes a captured place_options event's wire SlotOption[] to the flat EntityOption client shape", () => {
    const options = placeOptionValues(capturedPlaceOptionsEvent.options);

    assert.deepEqual(options, [
        {
            dcid: 'country/GHA',
            label: 'Ghana',
            coverage: { kind: 'exact', has_data: true, observation_count: 40 },
        },
        {
            dcid: 'country/NGA',
            label: 'Nigeria',
            coverage: { kind: 'exact', has_data: true, observation_count: 12 },
        },
    ]);
});

test('placeOptionValues drops an item missing a dcid or label rather than showing it half-filled', () => {
    const options = placeOptionValues([
        { value: { ref: { ref: 'country/ZZZ', label: '' }, value_kind: 'entity' } },
        { value: { ref: null, value_kind: 'entity' } },
    ]);

    assert.deepEqual(options, []);
});

test('placeOptionValues returns an empty list for an empty/absent items array', () => {
    assert.deepEqual(placeOptionValues([]), []);
});

test('flattenSpec reads a SlotOptions payload carrying truncated (post-drift-correction shape)', () => {
    const wire = wireSpec({ member_count: 1, member_count_exact: true, served_count: 1 });

    wire.resolved.slot_options = [
        {
            key: {
                axis: 'how',
                property: { ref: 'crsPurpose', label: 'purpose' },
                label: 'purpose',
            },
            options: [{ value: { value_kind: 'enum_value' } }],
            truncated: false,
            source: 'seed',
        },
    ];

    const [options] = flattenSpec(wire).slot_options ?? [];

    assert.equal(options?.truncated, false);
    assert.ok(options && !('complete' in options));
});

test('isLevelScopedOptions is true once relation is populated on the list', () => {
    assert.equal(
        isLevelScopedOptions([
            {
                value: { value_kind: 'enum_value', ref: { ref: 'x', label: 'X' } },
                relation: 'root',
            },
        ]),
        true,
    );
});

test('isLevelScopedOptions is false for a flat/seed option list (relation absent)', () => {
    assert.equal(
        isLevelScopedOptions([
            { value: { value_kind: 'enum_value', ref: { ref: 'x', label: 'X' } } },
        ]),
        false,
    );
});

test('isLevelScopedOptions is false for an empty option list', () => {
    assert.equal(isLevelScopedOptions([]), false);
});

test("partitionLevelOptions splits a bound node's neighbours into one parent and its children", () => {
    const parent: SlotOption = {
        value: {
            value_kind: 'enum_value',
            ref: { ref: 'infectious', label: 'Infectious disease control' },
        },
        relation: 'parent',
        member_count: 1204,
    };
    const child: SlotOption = {
        value: { value_kind: 'enum_value', ref: { ref: 'tb', label: 'Tuberculosis control' } },
        relation: 'child',
        member_count: 88,
    };

    const partition = partitionLevelOptions([parent, child]);

    assert.equal(partition.parent, parent);
    assert.deepEqual(partition.children, [child]);
    assert.deepEqual(partition.roots, []);
});

test('partitionLevelOptions reads every entry as a root when the slot is unbound or its code system is flat', () => {
    const roots: SlotOption[] = [
        {
            value: { value_kind: 'enum_value', ref: { ref: 'a', label: 'A' } },
            relation: 'root',
            member_count: 5,
        },
        {
            value: { value_kind: 'enum_value', ref: { ref: 'b', label: 'B' } },
            relation: 'root',
            member_count: 2,
        },
    ];

    const partition = partitionLevelOptions(roots);

    assert.equal(partition.parent, null);
    assert.deepEqual(partition.children, []);
    assert.deepEqual(partition.roots, roots);
});

test('entitySlotOptions reads the requested directional axis rather than assuming origin', () => {
    const options = [
        { value: { value_kind: 'entity' as const, ref: { ref: 'donor-1', label: 'Donor' } } },
    ];
    const kenya = [
        { value: { value_kind: 'entity' as const, ref: { ref: 'country/KEN', label: 'Kenya' } } },
    ];
    const entries = {
        'spec-1': [
            { role: 'origin' as const, options, truncated: false },
            { role: 'destination' as const, options: kenya, truncated: true },
        ],
    };

    assert.deepEqual(entitySlotOptions({ spec_id: 'spec-1' }, entries, 'origin'), options);
    assert.deepEqual(entitySlotOptions({ spec_id: 'spec-1' }, entries, 'destination'), kenya);
});

test('entitySlotOptions returns nothing when the requested directional axis is absent', () => {
    assert.deepEqual(
        entitySlotOptions(
            { spec_id: 'spec-1' },
            {
                'spec-1': [
                    {
                        role: 'destination',
                        options: [],
                        truncated: false,
                    },
                ],
            },
            'origin',
        ),
        [],
    );
});

test("currentEntityDcid reads a ResolvedEntity's flat role string and bare-string ref", () => {
    assert.equal(
        currentEntityDcid({ entities: [{ ref: 'country/FRA', role: 'origin' }] }, 'origin'),
        'country/FRA',
    );
});

test('currentEntityDcid is undefined with no entity in the requested role', () => {
    assert.equal(
        currentEntityDcid(
            { entities: [{ ref: 'country/USA', role: 'observationAbout' }] },
            'origin',
        ),
        undefined,
    );
});

test('mergeLateWarnings attaches a done event warning to the definite part carrying its spec_id', () => {
    const response = resolution(fixtures['definite-single']);
    const specId = definite(response.parts[0]).spec.spec_id;

    const merged = mergeLateWarnings(response, [
        {
            code: 'observations_timed_out',
            severity: 'warn',
            message: 'observations deadline exceeded',
            spec_id: specId,
        },
    ]);

    assert.deepEqual(merged.parts[0].warnings, [
        {
            code: 'observations_timed_out',
            severity: 'warn',
            message: 'observations deadline exceeded',
            spec_id: specId,
        },
    ]);
    // The source response a late event merges onto is never mutated. A
    // stale closure over the pre-merge object must still see no warnings.
    assert.deepEqual(response.parts[0].warnings, []);
});

test('mergeLateWarnings attaches a late warning to a definite part whose warnings key is missing', () => {
    const response = resolution(fixtures['definite-single']);
    const specId = definite(response.parts[0]).spec.spec_id;
    // Part.warnings is typed as required, but the wire can leave the key off a
    // definite part. Deleting the key exercises that path. An empty array
    // would not.
    delete (response.parts[0] as Partial<Part>).warnings;
    const warning = {
        code: 'observations_timed_out',
        severity: 'warn' as const,
        message: 'observations deadline exceeded',
        spec_id: specId,
    };

    const merged = mergeLateWarnings(response, [warning]);

    assert.deepEqual(merged.parts[0].warnings, [warning]);
});

test("mergeLateWarnings keeps a part's existing warnings and appends the late one to them", () => {
    const response = resolution(fixtures['broad-truncated']);
    const specId = definite(response.parts[0]).spec.spec_id;
    const before = response.parts[0].warnings.length;

    const merged = mergeLateWarnings(response, [
        { code: 'observations_timed_out', severity: 'warn', message: 'late', spec_id: specId },
    ]);

    assert.equal(merged.parts[0].warnings.length, before + 1);
    assert.ok(
        merged.parts[0].warnings.some(
            (warning) => warning.code === 'observations_series_truncated',
        ),
        'the warning already on the part survives the merge',
    );
    assert.ok(
        merged.parts[0].warnings.some((warning) => warning.code === 'observations_timed_out'),
        'the late warning is appended',
    );
});

test('mergeLateWarnings dedupes a done warning identical (code + message + spec_id) to one the part already carries', () => {
    const response = resolution(fixtures['broad-truncated']);
    const specId = definite(response.parts[0]).spec.spec_id;
    const before: Warning[] = response.parts[0].warnings;
    const shipped = before.find((warning) => warning.code === 'observations_series_truncated');

    assert.ok(shipped, 'the part ships an observations_series_truncated warning');

    const merged = mergeLateWarnings(response, [{ ...shipped, spec_id: specId }]);

    assert.equal(merged.parts[0].warnings.length, before.length);
    assert.deepEqual(merged.parts[0].warnings, before);
});

test('mergeLateWarnings still appends a done warning sharing a code with one already on the part, when its message differs', () => {
    const response = resolution(fixtures['broad-truncated']);
    const specId = definite(response.parts[0]).spec.spec_id;
    const before = response.parts[0].warnings.length;

    const merged = mergeLateWarnings(response, [
        {
            code: 'observations_series_truncated',
            severity: 'warn',
            message: 'a distinct observations_series_truncated warning for a different reason',
            spec_id: specId,
        },
    ]);

    assert.equal(merged.parts[0].warnings.length, before + 1);
    assert.ok(
        merged.parts[0].warnings.some(
            (warning) =>
                warning.code === 'observations_series_truncated' &&
                warning.message ===
                    'a distinct observations_series_truncated warning for a different reason',
        ),
    );
});

test('mergeLateWarnings drops a warning naming a spec_id no definite part carries (a candidates part, here)', () => {
    const response = resolution(fixtures['multi-candidate']);

    const merged = mergeLateWarnings(response, [
        {
            code: 'observations_timed_out',
            severity: 'warn',
            message: 'late',
            spec_id: 'spec_no_such_definite_part',
        },
    ]);

    assert.deepEqual(merged, response);
});

test('mergeLateWarnings dedupes two structurally identical warnings arriving in the same done batch', () => {
    const response = resolution(fixtures['definite-single']);
    const specId = definite(response.parts[0]).spec.spec_id;
    const warning = {
        code: 'observations_timed_out',
        severity: 'warn' as const,
        message: 'observations deadline exceeded',
        spec_id: specId,
    };

    const merged = mergeLateWarnings(response, [warning, { ...warning }]);

    assert.deepEqual(merged.parts[0].warnings, [warning]);
});

test('mergeLateWarnings is a no-op, returning the same response instance, when no warning carries a spec_id', () => {
    const response = resolution(fixtures['definite-single']);

    const merged = mergeLateWarnings(response, [
        { code: 'run_level_signal', severity: 'info', message: 'no spec_id here' },
    ]);

    assert.equal(merged, response);
});

test('mergeLateWarnings keeps two warnings distinct whose code/message boundary would collide under a space separator', () => {
    const response = resolution(fixtures['definite-single']);
    const specId = definite(response.parts[0]).spec.spec_id;
    // Under a single-space separator both identities would be "a b c <specId>":
    // first_pair = "a" + " " + "b c", second_pair = "a b" + " " + "c". The real
    // separator is `\u0000`, so the two stay distinct.
    const first = { code: 'a', severity: 'info' as const, message: 'b c', spec_id: specId };
    const second = { code: 'a b', severity: 'info' as const, message: 'c', spec_id: specId };

    const merged = mergeLateWarnings(response, [first, second]);

    assert.equal(merged.parts[0].warnings.length, 2);
    assert.deepEqual(merged.parts[0].warnings, [first, second]);
});

const modelledLate = {
    code: 'modelled_values' as const,
    binding_ref: null,
    text: 'Some of these values are modelled estimates.',
};

test('applyDoneEvent folds late warnings into the definite part carrying the spec_id and sets its late departures', () => {
    const response = resolution(fixtures['definite-single']);
    const specId = definite(response.parts[0]).spec.spec_id;
    const warning = {
        code: 'observations_timed_out',
        severity: 'warn' as const,
        message: 'observations deadline exceeded',
        spec_id: specId,
    };

    const merged = applyDoneEvent(response, {
        warnings: [warning],
        late_departures: [{ part_index: 0, spec_id: specId, departures: [modelledLate] }],
    });

    assert.deepEqual(merged.parts[0].departures, [modelledLate]);
    assert.deepEqual(merged.parts[0].warnings, [warning]);
    assert.deepEqual(response.parts[0].departures, []);
});

test('applyDoneEvent replaces the shipped departures with the late list, whole', () => {
    const single = resolution(fixtures['definite-single']);
    const specId = definite(single.parts[0]).spec.spec_id;
    const shipped = {
        code: 'entity_unavailable' as const,
        binding_ref: null,
        text: 'No data for one place.',
    };
    const response = { ...single, parts: [{ ...single.parts[0], departures: [shipped] }] };

    const merged = applyDoneEvent(response, {
        warnings: [],
        late_departures: [{ part_index: 0, spec_id: specId, departures: [modelledLate] }],
    });

    assert.deepEqual(merged.parts[0].departures, [modelledLate]);
    assert.deepEqual(response.parts[0].departures, [shipped]);
});

test('applyDoneEvent gives each part sharing a spec_id its own late list', () => {
    const single = resolution(fixtures['definite-single']);
    const response = { ...single, parts: [single.parts[0], { ...single.parts[0] }] };
    const specId = definite(single.parts[0]).spec.spec_id;
    const unavailable = {
        code: 'entity_unavailable' as const,
        binding_ref: null,
        text: 'No data for one place.',
    };

    const merged = applyDoneEvent(response, {
        warnings: [],
        late_departures: [
            { part_index: 0, spec_id: specId, departures: [modelledLate] },
            { part_index: 1, spec_id: specId, departures: [unavailable] },
        ],
    });

    assert.deepEqual(
        merged.parts.map((part) => part.departures),
        [[modelledLate], [unavailable]],
    );
});

test('applyDoneEvent touches only the part at part_index when parts share a spec_id', () => {
    const single = resolution(fixtures['definite-single']);
    const response = { ...single, parts: [single.parts[0], { ...single.parts[0] }] };

    const merged = applyDoneEvent(response, {
        warnings: [],
        late_departures: [
            {
                part_index: 1,
                spec_id: definite(single.parts[0]).spec.spec_id,
                departures: [modelledLate],
            },
        ],
    });

    assert.equal(merged.parts[0], response.parts[0]);
    assert.deepEqual(merged.parts[1].departures, [modelledLate]);
});

test('applyDoneEvent returns the same response when no late departure names a definite part', () => {
    const response = resolution(fixtures['definite-single']);

    assert.equal(applyDoneEvent(response, { warnings: [] }), response);
    assert.equal(
        applyDoneEvent(response, {
            warnings: [],
            late_departures: [
                { part_index: 0, spec_id: 'spec_elsewhere', departures: [modelledLate] },
                {
                    part_index: 5,
                    spec_id: definite(response.parts[0]).spec.spec_id,
                    departures: [modelledLate],
                },
            ],
        }),
        response,
    );
});

test('mintDataset returns the artifacts/manifest of a synchronous 200 unchanged', async (t) => {
    t.mock.method(
        globalThis,
        'fetch',
        async () =>
            new Response(
                JSON.stringify({
                    content_version: 'cv_sync',
                    artifacts: [{ url: 'https://x/sync' }],
                }),
                { status: 200, headers: { 'content-type': 'application/json' } },
            ),
    );

    const { artifacts, manifest } = await mintDataset({ spec_id: 'spec_1', format: 'csv' });

    assert.deepEqual(artifacts, [{ url: 'https://x/sync' }]);
    assert.equal(manifest?.content_version, 'cv_sync');
});

test('mintDataset repeats a mint the Datasets API refused as busy and retryable', async (t) => {
    const fetchMock = t.mock.method(globalThis, 'fetch', async () =>
        fetchMock.mock.callCount() === 0
            ? new Response(JSON.stringify({ code: 'service_unavailable', retryable: true }), {
                  status: 503,
                  headers: { 'content-type': 'application/problem+json', 'retry-after': '0' },
              })
            : new Response(JSON.stringify({ content_version: 'cv_sync', artifacts: [] }), {
                  status: 200,
                  headers: { 'content-type': 'application/json' },
              }),
    );

    const { manifest } = await mintDataset({ spec_id: 'spec_1', format: 'csv' });

    assert.equal(manifest?.content_version, 'cv_sync');
    assert.equal(fetchMock.mock.callCount(), 2);
});

test("mintDataset polls an over-budget mint's 202 through to the done manifest, reporting progress along the way", async (t) => {
    const responses = [
        new Response(
            JSON.stringify({
                operation: {
                    operation_id: 'op_1',
                    status: 'running',
                    poll: '/api/datasets/operations/op_1',
                    retry_after_ms: 0,
                    progress: { rows_written: 0, estimate_rows: 2_500_000 },
                },
            }),
            { status: 202, headers: { 'content-type': 'application/json' } },
        ),
        new Response(
            JSON.stringify({
                operation: {
                    operation_id: 'op_1',
                    status: 'running',
                    poll: '/api/datasets/operations/op_1',
                    retry_after_ms: 0,
                    progress: { rows_written: 900_000, estimate_rows: 2_500_000 },
                },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
        ),
        new Response(
            JSON.stringify({
                operation: { operation_id: 'op_1', status: 'done' },
                manifest: { content_version: 'cv_async', artifacts: [{ url: 'https://x/async' }] },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    ];

    t.mock.method(globalThis, 'fetch', async () => responses.shift()!);

    const progress: unknown[] = [];
    const { artifacts, manifest } = await mintDataset(
        { spec_id: 'spec_1', format: 'parquet' },
        undefined,
        (p) => progress.push(p),
    );

    assert.deepEqual(artifacts, [{ url: 'https://x/async' }]);
    assert.equal((manifest as { content_version?: string }).content_version, 'cv_async');
    assert.deepEqual(progress, [
        { rows_written: 0, estimate_rows: 2_500_000 },
        { rows_written: 900_000, estimate_rows: 2_500_000 },
    ]);
});

test('mintDataset threads its own signal into the poll it starts for a 202 response', async (t) => {
    const controller = new AbortController();
    const seenSignals: (AbortSignal | undefined)[] = [];
    const responses = [
        new Response(
            JSON.stringify({
                operation: {
                    operation_id: 'op_thread',
                    status: 'running',
                    poll: '/api/datasets/operations/op_thread',
                    retry_after_ms: 0,
                },
            }),
            { status: 202, headers: { 'content-type': 'application/json' } },
        ),
        new Response(
            JSON.stringify({
                operation: { operation_id: 'op_thread', status: 'done' },
                manifest: {
                    content_version: 'cv_thread',
                    artifacts: [{ url: 'https://x/thread' }],
                },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    ];

    t.mock.method(globalThis, 'fetch', async (_url: string, init?: RequestInit) => {
        seenSignals.push(init?.signal ?? undefined);
        return responses.shift()!;
    });

    const { manifest } = await mintDataset({ spec_id: 'spec_1', format: 'csv' }, controller.signal);

    assert.equal((manifest as { content_version?: string }).content_version, 'cv_thread');
    // Both the mint POST and the poll it started for the 202 carry the same
    // signal — a caller that aborts mid-download stops the poll as well as
    // the initial request.
    assert.deepEqual(seenSignals, [controller.signal, controller.signal]);
});

test('normalizeResponse refuses a body with no kind, an unknown kind, or a resolution with no parts', () => {
    assert.throws(
        () => normalizeResponse({ schema_version: 1, parts: [] }),
        /answered with no kind, which this site does not read/,
    );
    assert.throws(
        () => normalizeResponse({ schema_version: 1, kind: 'clarify', scope: { place: null } }),
        /answered with kind "clarify", which this site does not read/,
    );
    assert.throws(
        () => normalizeResponse({ schema_version: 1, kind: 'resolution' }),
        /a resolution that has no parts/,
    );
});

/** Every event resolveStream emits for a stream of one `response` frame
 *  carrying `body`, then a `done` frame, in one chunk. `before` frames come
 *  first. */
async function streamEvents(body: unknown, before: SearchEvent[] = []): Promise<SearchEvent[]> {
    const realFetch = globalThis.fetch;
    const frames = [
        ...before.map((event) => `event: ${event.kind}\ndata: ${JSON.stringify(event)}\n\n`),
        `event: response\ndata: ${JSON.stringify({ kind: 'response', response: body })}\n\n`,
        `event: done\ndata: ${JSON.stringify({ kind: 'done', warnings: [] })}\n\n`,
    ].join('');
    globalThis.fetch = async () =>
        new Response(frames, { headers: { 'content-type': 'text/event-stream' } });
    try {
        const events: SearchEvent[] = [];
        await resolveStream({}, (event) => events.push(event));
        return events;
    } finally {
        globalThis.fetch = realFetch;
    }
}

test('resolveStream ends on the run error for a response with an unknown kind', async () => {
    const events = await streamEvents({
        schema_version: 1,
        kind: 'clarify',
        scope: { place: null },
    });

    assert.deepEqual(events, [
        {
            kind: 'error',
            detail: 'The search API answered with kind "clarify", which this site does not read.',
            code: 'UNREADABLE_RESPONSE',
        },
    ]);
});

test('resolveStream passes a known kind through as a response', async () => {
    const declined = fixtures['declined-out-of-scope'];
    const events = await streamEvents(declined);

    assert.deepEqual(events, [
        { kind: 'response', response: declined },
        { kind: 'done', warnings: [] },
    ]);
});

// The order the engine streams a partless answer in (`step(extract)`,
// `response`, `done`): useSearchRun appends the shared step, settles the
// answer on `response` and the phase on `done`, with no part to size.
for (const name of ['catalogue-kenya', 'declined-out-of-scope'] as const) {
    test(`resolveStream keeps the shared extract step before a partless ${name} answer`, async () => {
        const body = fixtures[name];
        const step: SearchEvent = {
            kind: 'step',
            variable_index: null,
            step: 'extract',
            ran: true,
            ms: 12,
        };
        const events = await streamEvents(body, [step]);

        assert.deepEqual(events, [
            step,
            { kind: 'response', response: body },
            { kind: 'done', warnings: [] },
        ]);
        assert.notEqual((events[1] as { response: { kind: string } }).response.kind, 'resolution');
    });
}

test('mintDataset posts the spec id and definition and no StatVar list', async (t) => {
    const spec = definite(resolution(fixtures['definite-single']).parts[0]).spec;
    const fetchMock = t.mock.method(
        globalThis,
        'fetch',
        async () =>
            new Response(JSON.stringify({ artifacts: [] }), {
                status: 200,
                headers: { 'content-type': 'application/json' },
            }),
    );

    await mintDataset({ spec_id: spec.spec_id, definition: spec.definition, format: 'csv' });

    const [, init] = fetchMock.mock.calls[0].arguments as [unknown, RequestInit];
    const sentBody = JSON.parse(String(init.body)) as { input: Record<string, unknown> };

    assert.deepEqual(sentBody.input, {
        kind: 'spec_id',
        spec_id: spec.spec_id,
        definition: spec.definition,
    });
});

const jsonResponse = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    });

test('fetchVersionLink reads a version from its manifest and the latest data from the options door', async (t) => {
    const urls: string[] = [];

    t.mock.method(globalThis, 'fetch', async (url: string) => {
        urls.push(url);

        return jsonResponse(200, {
            definition: { spec_id: 'spec_a1', identity: OPTIONS_IDENTITY },
        });
    });

    const version = await fetchVersionLink({ specId: 'spec_a1', contentVersion: 'cv_b2' });
    const latest = await fetchVersionLink({ specId: 'spec_a1', contentVersion: null });

    assert.deepEqual(urls, [
        '/api/legacy-search/datasets/spec_a1/cv_b2',
        '/api/legacy-search/datasets/spec_a1/options',
    ]);
    assert.equal(version.kind === 'opened' && version.shared.mode, 'snapshot');
    assert.equal(latest.kind === 'opened' && latest.shared.mode, 'live');
});

for (const [status, code, kind] of [
    [404, 'spec_not_found', 'gone'],
    [410, 'artifact_expired', 'gone'],
    [410, 'snapshot_revoked', 'withdrawn'],
    [500, 'internal_error', 'failed'],
] as const) {
    test(`fetchVersionLink answers ${kind} for a ${status} ${code}`, async (t) => {
        t.mock.method(globalThis, 'fetch', async () => jsonResponse(status, { code }));

        assert.deepEqual(await fetchVersionLink({ specId: 'spec_a1', contentVersion: 'cv_b2' }), {
            kind,
        });
    });
}

test('fetchSnapshotObservations tells a withdrawn version from one it cannot read', async (t) => {
    for (const [status, code, read] of [
        [410, 'snapshot_revoked', 'withdrawn'],
        [410, 'artifact_expired', null],
    ] as const) {
        t.mock.method(globalThis, 'fetch', async () => jsonResponse(status, { code }));

        assert.equal(await fetchSnapshotObservations('spec_a1', 'cv_b2'), read);
    }
});

for (const [name, answers, outcome, attempts, warnings] of [
    ['a 200 pins on the first attempt', [200], 'pinned', 1, 0],
    ['a 5xx then a 200 pins on the second attempt', [503, 200], 'pinned', 2, 0],
    ['a network error then a 200 pins on the second attempt', ['offline', 200], 'pinned', 2, 0],
    ['a 4xx is final and is not retried', [429], 'failed', 1, 1],
    ['a 5xx on every attempt gives up after three', [500, 502, 503], 'failed', 3, 1],
    ['a network error on every attempt gives up after three', ['a', 'b', 'c'], 'failed', 3, 1],
] as const) {
    test(`pinDownloadedVersion: ${name}`, async (t) => {
        const calls: { url: string; init: RequestInit }[] = [];
        const warn = t.mock.method(console, 'warn', () => {});
        const queue: (number | string)[] = [...answers];

        t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
            calls.push({ url, init });

            const next = queue.shift();

            if (typeof next === 'string') {
                throw new Error(next);
            }

            return jsonResponse(next ?? 500, {});
        });

        const req = {
            specId: 'spec_a1',
            contentVersion: 'cv_b2',
            definition: { spec_id: 'spec_a1' },
        };

        assert.equal(await pinDownloadedVersion(req, { retryDelaysMs: [0, 0] }), outcome);
        assert.equal(calls.length, attempts);
        assert.equal(warn.mock.callCount(), warnings);
        assert.equal(calls[0]!.url, '/api/download-pin');
        assert.equal(calls[0]!.init.method, 'POST');
        assert.deepEqual(JSON.parse(String(calls[0]!.init.body)), req);
    });
}

test('pinDownloadedVersion: withdrawn data fails the download, so its file link is not opened', async (t) => {
    t.mock.method(console, 'warn', () => {});

    for (const [detail, message] of [
        [THIS_VERSION_WITHDRAWN, THIS_VERSION_WITHDRAWN],
        ['spec_a1 was taken down', WITHDRAWN_TEXT],
    ] as const) {
        const fetchMock = t.mock.method(globalThis, 'fetch', async () =>
            jsonResponse(410, { code: 'version_withdrawn', detail }),
        );

        await assert.rejects(
            pinDownloadedVersion(
                { specId: 'spec_a1', contentVersion: 'cv_b2', definition: null },
                { retryDelaysMs: [0, 0] },
            ),
            { code: 'version_withdrawn', message },
        );
        assert.equal(fetchMock.mock.callCount(), 1);
    }
});

test('fetchDatasetOptions tells withdrawn data from any other refusal', async (t) => {
    for (const [code, answer] of [
        ['snapshot_revoked', 'withdrawn'],
        ['artifact_expired', null],
    ] as const) {
        t.mock.method(globalThis, 'fetch', async () => jsonResponse(410, { code }));

        assert.equal(await fetchDatasetOptions({ spec_id: 'spec_1' }), answer);
    }
});

test('pinDownloadedVersion: a timeout is final and is not retried', async (t) => {
    const warn = t.mock.method(console, 'warn', () => {});
    let calls = 0;

    t.mock.method(
        globalThis,
        'fetch',
        (_url: string, init: RequestInit) =>
            new Promise((_resolve, reject) => {
                calls += 1;
                init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
            }),
    );

    const outcome = await pinDownloadedVersion(
        { specId: 'spec_a1', contentVersion: 'cv_b2', definition: null },
        { retryDelaysMs: [0, 0], attemptTimeoutMs: 5 },
    );

    assert.equal(outcome, 'failed');
    assert.equal(calls, 1);
    assert.equal(warn.mock.callCount(), 1);
});

test('pinDownloadedVersion: an abort during a retry wait makes no further call', async (t) => {
    const warn = t.mock.method(console, 'warn', () => {});
    const controller = new AbortController();
    let calls = 0;

    t.mock.method(globalThis, 'fetch', async () => {
        calls += 1;
        setImmediate(() => controller.abort());

        return jsonResponse(503, {});
    });

    const outcome = await pinDownloadedVersion(
        { specId: 'spec_a1', contentVersion: 'cv_b2', definition: null },
        { signal: controller.signal, retryDelaysMs: [60_000, 60_000] },
    );

    assert.equal(outcome, 'failed');
    assert.equal(calls, 1);
    assert.equal(warn.mock.callCount(), 0);
});

for (const [name, status, document, refused] of [
    [
        'a platform_refused problem gives the platform code',
        502,
        {
            code: 'platform_refused',
            retryable: false,
            detail: 'The data platform refused.',
            platform_code: 'over_ceiling',
        },
        'over_ceiling',
    ],
    [
        'a request_invalid problem with a detail gives no code',
        400,
        { code: 'request_invalid', detail: 'The request is not a search share.' },
        null,
    ],
    [
        'a payload_too_large problem with a detail gives no code',
        413,
        { code: 'payload_too_large', detail: 'The request body is over 1 bytes.' },
        null,
    ],
    [
        'a platform_code on another code is not read',
        502,
        { code: 'transient_unavailable', retryable: true, platform_code: 'over_ceiling' },
        null,
    ],
] as const) {
    test(`createSearchShare: ${name}`, async (t) => {
        t.mock.method(
            globalThis,
            'fetch',
            async () =>
                new Response(JSON.stringify(document), {
                    status,
                    headers: { 'content-type': 'application/problem+json' },
                }),
        );

        assert.deepEqual(await createSearchShare({ mode: 'snapshot', query: 'q', parts: [] }), {
            refused,
            retryable: !('retryable' in document) || document.retryable,
            detail: 'detail' in document ? document.detail : null,
        });
    });
}

test('artifactHref prefixes the Datasets API origin onto a root-relative artifact link', () => {
    const url = '/api/datasets/spec_a1/cv_b2/files/sha256:abc';

    assert.equal(artifactHref(url), url);
    assert.equal(artifactHref(url, 'https://apis.example.org'), `https://apis.example.org${url}`);
});

// Only Get Data's raw-text submits opt in to the Studio router; a run that
// leaves the field out, and every dataset_resubmit post, gets no route.
test('buildRequest sends studio_routing only on an opted-in raw_text run', () => {
    const rawText: SearchInput = { kind: 'raw_text', query: 'Why is aid to Kenya falling?' };
    const resubmit: SearchInput = { kind: 'dataset_resubmit', entries: [] };
    const cases: [string, ReturnType<typeof buildRequest>, boolean][] = [
        ['raw_text, opted in', buildRequest(rawText, true, { studioRouting: true }), true],
        ['raw_text, not opted in', buildRequest(rawText, true), false],
        [
            'dataset_resubmit, opted in',
            buildRequest(resubmit, true, { studioRouting: true }),
            false,
        ],
    ];

    for (const [name, body, routed] of cases) {
        const input: Record<string, unknown> = body.input;

        assert.equal(input.studio_routing, routed ? true : undefined, name);
        assert.equal('studio_routing' in input, routed, name);
        assert.equal('studio_routing' in body, false, name);
    }
});

test('normalizeResponse keeps a readable route and drops one it cannot read', () => {
    const declined = fixtures['declined-out-of-scope'] as Record<string, unknown>;
    const route = { target: 'studio', mode: 'auto', probability: 0.94 };

    assert.deepEqual(normalizeResponse({ ...declined, route }).route, route);
    assert.equal('route' in normalizeResponse({ ...declined, route: null }), false);
    assert.equal(
        'route' in normalizeResponse({ ...declined, route: { target: 'studio', mode: 'later' } }),
        false,
    );
    assert.deepEqual(
        normalizeResponse({ ...resolution(fixtures['definite-single']), route }).route,
        route,
    );
});

/** Every event resolveStream emits for `frames`, sent as one event stream. */
async function rawStreamEvents(frames: string): Promise<SearchEvent[]> {
    const realFetch = globalThis.fetch;
    globalThis.fetch = async () =>
        new Response(frames, { headers: { 'content-type': 'text/event-stream' } });
    try {
        const events: SearchEvent[] = [];
        await resolveStream({}, (event) => events.push(event));
        return events;
    } finally {
        globalThis.fetch = realFetch;
    }
}

// The early frame's data is the route object itself, with no `kind`, and
// the run's trace id beside it.
test('resolveStream reads an early route frame by its event name and skips an unreadable one', async () => {
    const offer = { target: 'studio', mode: 'offer', probability: 0.71 };
    const events = await rawStreamEvents(
        `event: route\ndata: ${JSON.stringify({ ...offer, trace_id: 'trace-9' })}\n\n` +
            `event: route\ndata: ${JSON.stringify(offer)}\n\n` +
            `event: route\ndata: ${JSON.stringify({ ...offer, trace_id: 42 })}\n\n` +
            `event: route\ndata: ${JSON.stringify({ target: 'elsewhere', mode: 'offer' })}\n\n` +
            `event: done\ndata: ${JSON.stringify({ kind: 'done', warnings: [] })}\n\n`,
    );

    assert.deepEqual(events, [
        { kind: 'route', route: offer, traceId: 'trace-9' },
        { kind: 'route', route: offer, traceId: null },
        { kind: 'route', route: offer, traceId: null },
        { kind: 'done', warnings: [] },
    ]);
});
