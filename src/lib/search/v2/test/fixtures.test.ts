import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';

import type {
    Action,
    AlternativeAlternate,
    AlternativeEdit,
    AlternativeMeasure,
    AlternativeNearest,
    AlternativeRelated,
    AlternativeRelation,
    AlternativeScope,
    Answer,
    AnswerBaseRequest,
    AnswerContext,
    AnswerEntityRequest,
    AnswerEventName,
    AnswerPartRequest,
    AnswerPartsRequest,
    AnswerQuantity,
    AnswerQuestionRequest,
    AnswerRequest,
    AnswerSourceRequest,
    AnswerStatus,
    AnswerStep,
    Assumption,
    Candidate,
    CarriedEntry,
    CodeName,
    Component,
    ComponentCreateRequest,
    ComponentItemRequest,
    ComponentShownRequest,
    ComponentStored,
    ItemProblem,
    ComponentDrawnOn,
    ComponentKind,
    ComponentLinks,
    ComponentSource,
    ComponentSourceRequest,
    ConversionPrices,
    Coverage,
    DatasetRef,
    DefinitionShapeMeasure,
    DefinitionSet,
    DefinitionUnit,
    DefinitionWindow,
    Departure,
    Edit,
    EditWhole,
    FileDigest,
    FileLink,
    FileState,
    Files,
    FrameRow,
    HeldBackRun,
    JobFailed,
    JobOther,
    JobProgress,
    JobQueued,
    JobResult,
    JobRunning,
    JobSucceeded,
    LabelledNode,
    Licence,
    Members,
    NameOrigin,
    NextRequest,
    NodeKind,
    NodeName,
    EntityAxis,
    OpenAxis,
    OpenAxisValue,
    OpenRole,
    OptionBaseYear,
    OptionCoverage,
    OptionCurrency,
    OptionEntity,
    OptionFacet,
    OptionKind,
    OptionPage,
    OptionSlot,
    PartCandidates,
    PartDefinite,
    PartNoData,
    PartPreview,
    PartStatus,
    PartUnsupported,
    PartyTotals,
    Problem,
    Refusal,
    Retention,
    Route,
    RowPage,
    RuleAxis,
    ScopeOptionRef,
    SettledBy,
    SseAccepted,
    SseInterpretation,
    Token,
    TokenSegment,
    VersionPage,
    VersionRef,
    Warning,
} from '../types.ts';
import { generatedAnswers } from './fixtureTypes.ts';
import { type RecordedExchange, recordedExchanges } from './recordedJourney.ts';

/**
 * The generated v2 fixtures (fixtures/generated) against the v2 contract
 * (fixtures/contract-openapi.json, a copy of dfo-apis's
 * `src/dfo_apis/v2/openapi.json`), and the hand-written types in
 * ../types.ts against the same contract. Bodies are validated against the
 * contract's closed form (fixtures/contract-openapi.strict.json, a copy of
 * dfo-apis's `contract/v2/openapi.strict.json` at the same commit), which
 * refuses a member or value the open form would let through.
 *
 * dfo-apis's `scripts/project_consumer_fixtures.py --consumer website`
 * writes the fixtures and their manifest from the v1 fixtures in
 * src/lib/search/test/fixtures; rerun it after a v1 fixture changes. Every
 * manifest row must be valid, every answer must pass the contract's Answer
 * schema here too, and each row's v1 hash must match the v1 fixture it was
 * projected from, so a stale projection fails. The member and value sets
 * below are typed as complete records of the hand types, so tsc fails when
 * a type gains or loses a member, and the tests fail when the contract's
 * set differs.
 */

const HERE = path.dirname(new URL(import.meta.url).pathname);
const GENERATED = path.join(HERE, 'fixtures', 'generated');
const REPO_ROOT = path.resolve(HERE, '../../../../..');

type JsonObject = Record<string, unknown>;
type ManifestRow = {
    source: string;
    pointer: string;
    v1_sha256?: string;
    status: string;
    v2?: string;
};

const readJson = (file: string): unknown => JSON.parse(readFileSync(file, 'utf8'));

const contract = readJson(path.join(HERE, 'fixtures', 'contract-openapi.json')) as {
    components: { schemas: Record<string, JsonObject> };
    paths: Record<string, Record<string, JsonObject>>;
};
const schemas = contract.components.schemas;
const strictContract = readJson(path.join(HERE, 'fixtures', 'contract-openapi.strict.json')) as {
    info: JsonObject;
    components: { schemas: Record<string, JsonObject> };
};
const manifest = readJson(path.join(GENERATED, 'manifest.json')) as {
    consumer: string;
    contract_sha256: string;
    apis_commit?: string;
    outputs?: Record<string, string>;
    rows: ManifestRow[];
};

const sha256Of = (file: string): string =>
    createHash('sha256').update(readFileSync(file)).digest('hex');

// Formats are checked, as the generator checks them; the contract's `x-*`
// and `discriminator` keywords are annotations Ajv need not know.
const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
ajv.addSchema(strictContract, 'contract');

const validator = (name: string) => {
    const validate = ajv.getSchema(`contract#/components/schemas/${name}`);
    assert.ok(validate, `the contract has no schema ${name}`);
    return validate;
};

const errorsOf = (validate: ReturnType<typeof validator>): string =>
    (validate.errors ?? []).map((error) => `${error.instancePath} ${error.message}`).join('; ');

test("v2 fixtures: the manifest is the website's, and every row projected to a valid answer", () => {
    assert.equal(manifest.consumer, 'website');
    assert.ok(manifest.rows.length > 0);

    for (const row of manifest.rows) {
        assert.equal(row.status, 'valid', `${row.source} ${row.pointer}`);
    }

    const files = readdirSync(GENERATED).filter(
        (name) => name !== 'manifest.json' && name !== 'equality.json',
    );

    assert.deepEqual(files.toSorted(), manifest.rows.map((row) => row.v2).toSorted());
});

test('v2 fixtures: every generated file has the bytes the manifest records for it', () => {
    const files = readdirSync(GENERATED).filter((name) => name !== 'manifest.json');

    assert.deepEqual(Object.keys(manifest.outputs ?? {}).toSorted(), files.toSorted());
    for (const name of files) {
        assert.equal(
            sha256Of(path.join(GENERATED, name)),
            manifest.outputs?.[name],
            `${name} changed since it was generated; rerun the generator`,
        );
    }
});

test('v2 fixtures: the contract copy is the one the apis commit the manifest names generated them against', () => {
    assert.match(manifest.apis_commit ?? '', /^[0-9a-f]{40}$/);
    assert.equal(
        sha256Of(path.join(HERE, 'fixtures', 'contract-openapi.json')),
        manifest.contract_sha256,
        "contract-openapi.json is not the contract the fixtures were generated against; copy it from the manifest's apis_commit",
    );
});

test('v2 fixtures: the closed contract copy is the closed form of the same contract', () => {
    // The closed form adds an open twin of each schema another one extends.
    const extended = Object.keys(strictContract.components.schemas).filter((name) =>
        name.endsWith('Extensible'),
    );

    for (const name of extended) assert.ok(name.replace(/Extensible$/, '') in schemas, name);
    assert.deepEqual(
        Object.keys(strictContract.components.schemas)
            .filter((name) => !extended.includes(name))
            .toSorted(),
        Object.keys(schemas).toSorted(),
    );
    assert.equal(
        strictContract.info.version,
        (contract as unknown as { info: JsonObject }).info.version,
    );
});

test('v2 fixtures: fixtureTypes.ts types every generated answer', () => {
    assert.deepEqual(
        Object.keys(generatedAnswers).toSorted(),
        manifest.rows.map((row) => row.v2).toSorted(),
    );
});

test('v2 fixtures: every answer, and every part as a stream event, passes the contract', () => {
    const answer = validator('Answer');
    const part = validator('Part');

    for (const row of manifest.rows) {
        const body = readJson(path.join(GENERATED, row.v2 ?? '')) as Answer;

        assert.ok(answer(body), `${row.v2}: ${errorsOf(answer)}`);
        for (const each of body.parts) {
            assert.ok(part(each), `${row.v2} part ${each.index}: ${errorsOf(part)}`);
        }
    }
});

/** JSON with sorted keys at every depth and no spaces, as the manifest's
 *  `v1_sha256` hashes it. */
const canonical = (value: unknown): string => {
    if (Array.isArray(value)) {
        return `[${value.map(canonical).join(',')}]`;
    }
    if (value !== null && typeof value === 'object') {
        const entries = Object.entries(value)
            .filter(([, member]) => member !== undefined)
            .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

        return `{${entries.map(([key, member]) => `${JSON.stringify(key)}:${canonical(member)}`).join(',')}}`;
    }
    return JSON.stringify(value);
};

const atPointer = (document: unknown, pointer: string): unknown =>
    pointer
        .split('/')
        .slice(1)
        .map((segment) => segment.replaceAll('~1', '/').replaceAll('~0', '~'))
        .reduce<unknown>((value, key) => (value as JsonObject | undefined)?.[key], document);

test('v2 fixtures: each row was projected from the v1 fixture as it is now', async () => {
    const modules = new Map<string, unknown>();

    for (const row of manifest.rows) {
        if (!modules.has(row.source)) {
            const url = pathToFileURL(path.join(REPO_ROOT, row.source)).href;
            modules.set(row.source, { ...(await import(url)) });
        }

        const envelope = atPointer(modules.get(row.source), row.pointer);
        const hash = createHash('sha256').update(canonical(envelope), 'utf8').digest('hex');

        assert.equal(
            hash,
            row.v1_sha256,
            `${row.source} ${row.pointer} changed since its projection; rerun the generator`,
        );
    }
});

/** The member names of an object schema. */
/** The members of an object schema and of the schemas its `allOf` names. */
const membersOf = (schema: JsonObject): string[] => {
    const parts = ((schema.allOf ?? []) as JsonObject[]).flatMap((part) =>
        typeof part.$ref === 'string' ? membersOf(schemas[refName(part)]) : [],
    );
    const own = Object.keys((schema.properties ?? {}) as JsonObject);

    return [...new Set([...own, ...parts])].toSorted();
};

const schemaAt = (name: string, ...walk: (string | number)[]): JsonObject =>
    walk.reduce<JsonObject>((schema, key) => (schema as never)[key] as JsonObject, schemas[name]);

/** A member of the stored definition's schema, which the edit set and the
 *  member schemas below point at. */
const definitionMember = (name: string): JsonObject =>
    (schemas.DefinitionBase.properties as Record<string, JsonObject>)[name];

type MemberSet<T> = Record<keyof T, true>;

const MEMBERS: [string, JsonObject, Record<string, true>][] = [
    [
        'Answer',
        schemas.Answer,
        {
            release: true,
            question: true,
            status: true,
            sentence: true,
            parts: true,
            refusal: true,
            warnings: true,
            guides: true,
            next: true,
            as_of: true,
            route: true,
        } satisfies MemberSet<Answer>,
    ],
    [
        'PartDefinite',
        schemas.PartDefinite,
        {
            index: true,
            status: true,
            question: true,
            dataset: true,
            sentence: true,
            tokens: true,
            names: true,
            steps: true,
            assumptions: true,
            departures: true,
            coverage: true,
            members: true,
            preview: true,
            warnings: true,
            partial: true,
            alternatives: true,
            alternatives_truncated: true,
            open_axes: true,
            entity_axes: true,
            licence: true,
            guides: true,
        } satisfies MemberSet<PartDefinite>,
    ],
    [
        'PartCandidates',
        schemas.PartCandidates,
        {
            index: true,
            status: true,
            question: true,
            sentence: true,
            tokens: true,
            names: true,
            steps: true,
            assumptions: true,
            departures: true,
            coverage: true,
            members: true,
            candidates: true,
            candidates_total: true,
            preview: true,
            warnings: true,
            partial: true,
            alternatives: true,
            alternatives_truncated: true,
        } satisfies MemberSet<PartCandidates>,
    ],
    [
        'PartNoData',
        schemas.PartNoData,
        {
            index: true,
            status: true,
            question: true,
            sentence: true,
            tokens: true,
            names: true,
            steps: true,
            assumptions: true,
            departures: true,
            coverage: true,
            members: true,
            preview: true,
            dataset: true,
            refusal: true,
            warnings: true,
            partial: true,
            alternatives: true,
            alternatives_truncated: true,
            guides: true,
        } satisfies MemberSet<PartNoData>,
    ],
    [
        'PartUnsupported',
        schemas.PartUnsupported,
        {
            index: true,
            status: true,
            question: true,
            sentence: true,
            tokens: true,
            names: true,
            steps: true,
            assumptions: true,
            departures: true,
            coverage: true,
            members: true,
            preview: true,
            refusal: true,
            warnings: true,
            partial: true,
            alternatives: true,
            alternatives_truncated: true,
        } satisfies MemberSet<PartUnsupported>,
    ],
    [
        'AlternativeMeasure',
        schemas.AlternativeMeasure,
        {
            relation: true,
            label: true,
            axis: true,
            about: true,
            dataset: true,
            rows: true,
            rows_exact: true,
        } satisfies MemberSet<AlternativeMeasure>,
    ],
    [
        'AlternativeRelated',
        schemas.AlternativeRelated,
        {
            relation: true,
            label: true,
            reason: true,
            about: true,
            dataset: true,
        } satisfies MemberSet<AlternativeRelated>,
    ],
    [
        'AlternativeNearest',
        schemas.AlternativeNearest,
        {
            relation: true,
            label: true,
            sentence: true,
            axis: true,
            dataset: true,
        } satisfies MemberSet<AlternativeNearest>,
    ],
    [
        'AlternativeAlternate',
        schemas.AlternativeAlternate,
        {
            relation: true,
            label: true,
            sentence: true,
            reason: true,
            dataset: true,
        } satisfies MemberSet<AlternativeAlternate>,
    ],
    [
        'AlternativeScope',
        schemas.AlternativeScope,
        {
            relation: true,
            axis: true,
            label: true,
            id: true,
            node: true,
            active: true,
            settled_by: true,
            concept: true,
            available: true,
            reason: true,
            params: true,
            years: true,
            about: true,
            caveats: true,
            edit: true,
            dataset: true,
            years_without_rate: true,
        } satisfies MemberSet<AlternativeScope>,
    ],
    [
        'AlternativeEdit',
        schemas.AlternativeEdit,
        {
            relation: true,
            label: true,
            node: true,
            edit: true,
            ask: true,
        } satisfies MemberSet<AlternativeEdit>,
    ],
    [
        'Token',
        schemas.Token,
        {
            kind: true,
            text: true,
            node: true,
            origin: true,
            about: true,
            segment: true,
        } satisfies MemberSet<Token>,
    ],
    [
        'Name (node)',
        schemaAt('Name', 'oneOf', 0),
        {
            kind: true,
            node: true,
            label: true,
            origin: true,
            about: true,
            member_of: true,
            total_of: true,
        } satisfies MemberSet<NodeName>,
    ],
    [
        'Name (code)',
        schemaAt('Name', 'oneOf', 1),
        { kind: true, text: true, exact: true } satisfies MemberSet<CodeName>,
    ],
    [
        'Warning',
        schemas.Warning,
        {
            code: true,
            severity: true,
            detail: true,
            params: true,
            dataset: true,
            inputs: true,
        } satisfies MemberSet<Warning>,
    ],
    [
        'Assumption',
        schemas.Assumption,
        {
            code: true,
            about: true,
            value: true,
            detail: true,
            edit: true,
        } satisfies MemberSet<Assumption>,
    ],
    [
        'Departure',
        schemas.Departure,
        {
            code: true,
            about: true,
            asked: true,
            served: true,
            detail: true,
            edit: true,
        } satisfies MemberSet<Departure>,
    ],
    [
        'Refusal',
        schemas.Refusal,
        {
            code: true,
            action: true,
            detail: true,
            pointer: true,
            retry_after: true,
            params: true,
            alternatives: true,
            next: true,
        } satisfies MemberSet<Refusal>,
    ],
    [
        'Edit',
        schemas.Edit,
        {
            base: true,
            whole: true,
            options: true,
            set: true,
            clear: true,
        } satisfies MemberSet<Edit>,
    ],
    ['EditWhole', schemas.EditWhole, { axis: true, option: true } satisfies MemberSet<EditWhole>],
    [
        'ScopeOptionRef',
        schemas.ScopeOptionRef,
        { id: true, label: true } satisfies MemberSet<ScopeOptionRef>,
    ],
    [
        'DefinitionSet',
        schemas.DefinitionSet,
        {
            shape: true,
            slots: true,
            roles: true,
            open_roles: true,
            window: true,
            unit: true,
            facets: true,
            party_totals: true,
        } satisfies MemberSet<DefinitionSet>,
    ],
    [
        'DefinitionWindow',
        definitionMember('window'),
        {
            kind: true,
            from: true,
            to: true,
            include: true,
        } satisfies MemberSet<DefinitionWindow>,
    ],
    [
        'DefinitionUnit',
        definitionMember('unit'),
        {
            currency: true,
            prices: true,
            base_year: true,
        } satisfies MemberSet<DefinitionUnit>,
    ],
    [
        'DefinitionShape (measure)',
        (definitionMember('shape').oneOf as JsonObject[])[1],
        {
            measure: true,
            population_type: true,
            stat_type: true,
            measurement_qualifier: true,
            measurement_denominator: true,
            slots: true,
        } satisfies MemberSet<DefinitionShapeMeasure>,
    ],
    [
        'DefinitionShape (variable)',
        (definitionMember('shape').oneOf as JsonObject[])[0],
        {
            variable: true,
        } satisfies MemberSet<{ variable: unknown }>,
    ],
    [
        'PartPreview',
        schemas.PartPreview,
        {
            label: true,
            period: true,
            value: true,
            unit: true,
        } satisfies MemberSet<PartPreview>,
    ],
    [
        'Candidate',
        schemas.Candidate,
        {
            dataset: true,
            sentence: true,
            reason: true,
            assumptions: true,
            warnings: true,
        } satisfies MemberSet<Candidate>,
    ],
    [
        'Coverage',
        schemas.Coverage,
        {
            kind: true,
            places: true,
            from: true,
            to: true,
            series: true,
            rows: true,
            rows_exact: true,
            held_back: true,
            held_back_runs: true,
            gaps_known: true,
            years_with_data: true,
            recent_years: true,
        } satisfies MemberSet<Coverage>,
    ],
    [
        'Coverage held-back run',
        schemaAt('Coverage', 'properties', 'held_back_runs', 'items'),
        {
            start_year: true,
            end_year: true,
            partial: true,
            served: true,
            source: true,
            source_name: true,
            reported_share: true,
        } satisfies MemberSet<HeldBackRun>,
    ],
    [
        'Members',
        schemas.Members,
        {
            count: true,
            items: true,
            exact: true,
            served: true,
            digest: true,
        } satisfies MemberSet<Members>,
    ],
    [
        'LabelledNode',
        schemas.LabelledNode,
        { id: true, label: true } satisfies MemberSet<LabelledNode>,
    ],
    ['Licence', schemas.Licence, { label: true, url: true } satisfies MemberSet<Licence>],
    [
        'NextRequest',
        schemas.NextRequest,
        {
            method: true,
            href: true,
            body: true,
            body_schema: true,
        } satisfies MemberSet<NextRequest>,
    ],
    [
        'OpenAxis',
        schemas.OpenAxis,
        {
            axis: true,
            values: true,
            distinct: true,
            unstated: true,
            summable: true,
            bound: true,
        } satisfies MemberSet<OpenAxis>,
    ],
    [
        'EntityAxis',
        schemas.EntityAxis,
        { role: true, members: true } satisfies MemberSet<EntityAxis>,
    ],
    [
        'OpenAxisValue',
        schemas.OpenAxisValue,
        {
            value: true,
            count: true,
        } satisfies MemberSet<OpenAxisValue>,
    ],
    ['DatasetRef', schemas.DatasetRef, { id: true, href: true } satisfies MemberSet<DatasetRef>],
    ['Route', schemas.Route, { mode: true, probability: true } satisfies MemberSet<Route>],
    [
        'AnswerStep',
        schemas.AnswerStep,
        {
            verb: true,
            phrase: true,
            over: true,
            period: true,
        } satisfies MemberSet<AnswerStep>,
    ],
    [
        'AnswerRequest (question)',
        schemaAt('AnswerRequest', 'oneOf', 0),
        {
            question: true,
            route: true,
            skip_cache: true,
        } satisfies MemberSet<AnswerQuestionRequest>,
    ],
    [
        'AnswerRequest (parts)',
        schemaAt('AnswerRequest', 'oneOf', 1),
        {
            parts: true,
            context: true,
            skip_cache: true,
        } satisfies MemberSet<AnswerPartsRequest>,
    ],
    [
        'AnswerContext',
        schemas.AnswerContext,
        { user_message: true, carried_entries: true } satisfies MemberSet<AnswerContext>,
    ],
    [
        'CarriedEntry',
        schemas.CarriedEntry,
        {
            axis: true,
            option_id: true,
            provenance: true,
            concept: true,
            origin: true,
        } satisfies MemberSet<CarriedEntry>,
    ],
    [
        'AnswerRequest (base)',
        schemaAt('AnswerRequest', 'oneOf', 2),
        {
            base: true,
            skip_cache: true,
        } satisfies MemberSet<AnswerBaseRequest>,
    ],
    [
        'AnswerPartRequest',
        schemas.AnswerPartRequest,
        {
            text: true,
            separate: true,
            open_roles: true,
            entities: true,
            time: true,
            unit: true,
            sources: true,
            code: true,
            steps: true,
            qualifiers: true,
            breakdowns: true,
            purpose_codes: true,
            quantity: true,
        } satisfies MemberSet<AnswerPartRequest>,
    ],
    [
        'AnswerPartRequest quantity',
        schemaAt('AnswerPartRequest', 'properties', 'quantity'),
        { form: true, base: true, scale: true } satisfies MemberSet<AnswerQuantity>,
    ],
    [
        'AnswerPartRequest entity',
        schemaAt('AnswerPartRequest', 'properties', 'entities', 'items'),
        {
            text: true,
            node: true,
            name: true,
            role: true,
            members: true,
            exclude: true,
        } satisfies MemberSet<AnswerEntityRequest>,
    ],
    [
        'AnswerPartRequest source',
        schemaAt('AnswerPartRequest', 'properties', 'sources', 'items'),
        {
            text: true,
            node: true,
            exclude: true,
        } satisfies MemberSet<AnswerSourceRequest>,
    ],
    [
        'Problem',
        schemas.Problem,
        {
            type: true,
            title: true,
            status: true,
            detail: true,
            code: true,
            action: true,
            retry_after: true,
            cause: true,
            pointer: true,
            parameter: true,
            params: true,
            alternatives: true,
            next: true,
            current: true,
            trace_id: true,
        } satisfies MemberSet<Problem>,
    ],
    [
        'ItemProblem',
        schemas.ItemProblem,
        {
            pointer: true,
            code: true,
            action: true,
            cause: true,
            detail: true,
            params: true,
            next: true,
        } satisfies MemberSet<ItemProblem>,
    ],
    [
        'SseAccepted',
        schemas.SseAccepted,
        {
            release: true,
            trace_id: true,
        } satisfies MemberSet<SseAccepted>,
    ],
    [
        'SseInterpretation',
        schemas.SseInterpretation,
        {
            parts: true,
            route: true,
        } satisfies MemberSet<SseInterpretation>,
    ],
    [
        'SseInterpretation part',
        schemaAt('SseInterpretation', 'properties', 'parts', 'items'),
        {
            index: true,
            question: true,
        } satisfies MemberSet<SseInterpretation['parts'][number]>,
    ],
    [
        'OptionEntity',
        schemas.OptionEntity,
        {
            kind: true,
            id: true,
            label: true,
            coverage: true,
            rows: true,
            rows_exact: true,
            party_kind: true,
            edits: true,
        } satisfies MemberSet<OptionEntity>,
    ],
    [
        'OptionFacet',
        schemas.OptionFacet,
        {
            kind: true,
            id: true,
            label: true,
            coverage: true,
            rows: true,
            rows_exact: true,
            edits: true,
        } satisfies MemberSet<OptionFacet>,
    ],
    [
        'OptionSlot',
        schemas.OptionSlot,
        {
            kind: true,
            id: true,
            label: true,
            rows: true,
            rows_exact: true,
            parent: true,
            edits: true,
        } satisfies MemberSet<OptionSlot>,
    ],
    [
        'OptionCurrency',
        schemas.OptionCurrency,
        {
            kind: true,
            id: true,
            label: true,
            roles: true,
            current: true,
            constant: true,
            edits: true,
        } satisfies MemberSet<OptionCurrency>,
    ],
    [
        'OptionBaseYear',
        schemas.OptionBaseYear,
        {
            kind: true,
            id: true,
            label: true,
            edits: true,
            active: true,
        } satisfies MemberSet<OptionBaseYear>,
    ],
    [
        'ConversionPrices',
        schemas.ConversionPrices,
        {
            coverage: true,
            base_years: true,
            base_year: true,
            active: true,
            years_without_rate: true,
        } satisfies MemberSet<ConversionPrices>,
    ],
    [
        'OptionCoverage',
        schemas.OptionCoverage,
        { from: true, to: true } satisfies MemberSet<OptionCoverage>,
    ],
    [
        'OptionPage',
        schemas.OptionPage,
        {
            items: true,
            partial: true,
            next_page_token: true,
            clear: true,
            warnings: true,
        } satisfies MemberSet<OptionPage>,
    ],
    [
        'VersionRef',
        schemas.VersionRef,
        {
            id: true,
            built_at: true,
            data_built_at: true,
            release: true,
            stale: true,
            retention: true,
            expires_at: true,
            href: true,
        } satisfies MemberSet<VersionRef>,
    ],
    [
        'VersionPage',
        schemas.VersionPage,
        { items: true, next_page_token: true } satisfies MemberSet<VersionPage>,
    ],
    [
        'FileDigest',
        schemas.FileDigest,
        {
            href: true,
            bytes: true,
            sha256: true,
            state: true,
            ready_in: true,
        } satisfies MemberSet<FileDigest>,
    ],
    [
        'FileLink',
        schemas.FileLink,
        { href: true, state: true, ready_in: true } satisfies MemberSet<FileLink>,
    ],
    [
        'Files',
        schemas.Files,
        {
            csv: true,
            parquet: true,
            xlsx: true,
            bundle: true,
            frame: true,
        } satisfies MemberSet<Files>,
    ],
    [
        'JobResult',
        schemas.JobResult,
        {
            kind: true,
            version: true,
            href: true,
            files: true,
            requested: true,
            rows_changed: true,
            changed: true,
        } satisfies MemberSet<JobResult>,
    ],
    ...(
        [
            ['JobQueued', { status: true, done: true } satisfies Partial<MemberSet<JobQueued>>],
            ['JobRunning', { status: true, done: true } satisfies Partial<MemberSet<JobRunning>>],
            [
                'JobSucceeded',
                { status: true, done: true, result: true } satisfies Partial<
                    MemberSet<JobSucceeded>
                >,
            ],
            [
                'JobFailed',
                { status: true, done: true, problem: true } satisfies Partial<MemberSet<JobFailed>>,
            ],
            [
                'JobOther',
                {
                    status: true,
                    done: true,
                    result: true,
                    problem: true,
                } satisfies Partial<MemberSet<JobOther>>,
            ],
        ] as const
    ).map(([name, own]): [string, JsonObject, Record<string, true>] => [
        name,
        schemas[name],
        {
            id: true,
            kind: true,
            dataset: true,
            progress: true,
            created_at: true,
            ...own,
        },
    ]),
    [
        'Job progress',
        schemaAt('JobQueued', 'properties', 'progress'),
        { rows_written: true, rows_estimated: true } satisfies MemberSet<JobProgress>,
    ],
    [
        'FrameRow',
        schemas.FrameRow,
        {
            stat_var: true,
            stat_var_label: true,
            time_period: true,
            value: true,
            part_value: true,
            whole_value: true,
            unit: true,
            unit_label: true,
            currency: true,
            price_basis: true,
            base_year: true,
            measurementMethod: true,
            measurementMethod_label: true,
            provenance: true,
            provenance_label: true,
            status: true,
        } satisfies Partial<MemberSet<FrameRow>>,
    ],
    [
        'RowPage',
        schemas.RowPage,
        { items: true, next_page_token: true } satisfies MemberSet<RowPage>,
    ],
    [
        'Component',
        schemas.Component,
        {
            id: true,
            kind: true,
            share_code: true,
            revision: true,
            view: true,
            title: true,
            text: true,
            source: true,
            select: true,
            items: true,
            problems: true,
            layout: true,
            live: true,
            drawn_on: true,
            history: true,
            revisions: true,
            published: true,
            listed: true,
            created_at: true,
            warnings: true,
            payload: true,
            description: true,
            cite_as: true,
            citation: true,
            links: true,
        } satisfies MemberSet<Component>,
    ],
    [
        'ComponentStored',
        schemas.ComponentStored,
        {
            id: true,
            kind: true,
            share_code: true,
            revision: true,
            view: true,
            title: true,
            text: true,
            source: true,
            select: true,
            items: true,
            layout: true,
            live: true,
            revisions: true,
            published: true,
            listed: true,
            drawn_on: true,
            withdrawn: true,
            created_at: true,
        } satisfies MemberSet<ComponentStored>,
    ],
    [
        'Component drawn_on',
        schemaAt('Component', 'properties', 'drawn_on'),
        {
            version: true,
            retention: true,
            expires_at: true,
            since: true,
            stale: true,
            stale_reason: true,
            fallback: true,
        } satisfies MemberSet<ComponentDrawnOn>,
    ],
    [
        'Component links',
        schemaAt('Component', 'properties', 'links'),
        {
            version_data: true,
            version: true,
            rows: true,
            image: true,
        } satisfies MemberSet<ComponentLinks>,
    ],
    [
        'Component payload',
        schemaAt('Component', 'properties', 'payload'),
        { rows: true, ordinal: true, change: true } satisfies MemberSet<
            NonNullable<Component['payload']>
        >,
    ],
    [
        'ComponentSource',
        schemas.ComponentSource,
        { dataset: true, version: true } satisfies MemberSet<ComponentSource>,
    ],
    [
        'ComponentSourceRequest',
        schemas.ComponentSourceRequest,
        { dataset: true, version: true } satisfies MemberSet<ComponentSourceRequest>,
    ],
    [
        'ComponentShownRequest',
        schemas.ComponentShownRequest,
        {
            from: true,
            revision: true,
            saved: true,
            live: true,
            title: true,
            text: true,
            note: true,
            view: true,
        } satisfies MemberSet<ComponentShownRequest>,
    ],
    [
        'ComponentItemRequest',
        schemas.ComponentItemRequest,
        {
            kind: true,
            saved: true,
            title: true,
            text: true,
            source: true,
            select: true,
            view: true,
            published: true,
        } satisfies MemberSet<ComponentItemRequest>,
    ],
    [
        'ComponentCreateRequest',
        schemas.ComponentCreateRequest,
        {
            kind: true,
            title: true,
            text: true,
            source: true,
            select: true,
            items: true,
            view: true,
            layout: true,
            published: true,
            listed: true,
        } satisfies MemberSet<ComponentCreateRequest>,
    ],
];

test('v2 types: every object type has the members its contract schema has', () => {
    for (const [name, schema, members] of MEMBERS) {
        assert.ok(schema, `the contract has no schema for ${name}`);
        assert.deepEqual(Object.keys(members).toSorted(), membersOf(schema), name);
    }
});

const refName = (schema: JsonObject): string => String(schema.$ref).split('/').at(-1) ?? '';

/** The contract's values of an `enum`; of an open enumeration, `anyOf` its
 *  closed form and any string, the closed form's; or of the `const` that
 *  tells each `oneOf` alternative apart. */
const valuesOf = (schema: JsonObject): string[] => {
    if (typeof schema.$ref === 'string') {
        return valuesOf(schemas[refName(schema)]);
    }
    if (Array.isArray(schema.enum)) {
        return (schema.enum as string[]).toSorted();
    }
    if (Array.isArray(schema.anyOf)) {
        const [closed, ...rest] = schema.anyOf as JsonObject[];
        assert.deepEqual(
            rest,
            [{ type: 'string' }],
            'an open enumeration is its values or a string',
        );
        return valuesOf(closed);
    }
    return (schema.oneOf as JsonObject[])
        .map((each) => {
            const members = schemas[refName(each)].properties as Record<string, JsonObject>;
            return String((members.relation ?? members.status ?? members.kind).const);
        })
        .toSorted();
};

/** The literals of `T`, less the any-other-string of an open enumeration. */
type Known<T> = T extends string ? (string extends T ? never : T) : never;

type Values<T> = Record<Known<T>, true>;

const VALUES: [string, JsonObject, Record<string, true>][] = [
    [
        'Answer status',
        schemaAt('Answer', 'properties', 'status'),
        {
            definite: true,
            candidates: true,
            no_data: true,
            unsupported: true,
            mixed: true,
            declined: true,
        } satisfies Values<AnswerStatus>,
    ],
    [
        'Part status',
        schemas.Part,
        {
            definite: true,
            candidates: true,
            no_data: true,
            unsupported: true,
        } satisfies Values<PartStatus>,
    ],
    [
        'Alternative relation',
        schemas.Alternative,
        {
            measure: true,
            related: true,
            nearest: true,
            alternate: true,
            scope: true,
            edit: true,
        } satisfies Values<AlternativeRelation>,
    ],
    ['Action', schemas.Action, { retry: true, fix: true, stop: true } satisfies Values<Action>],
    [
        'Token segment',
        schemaAt('Token', 'properties', 'segment'),
        {
            heading: true,
            byline: true,
            coverage: true,
            departure: true,
            assumption: true,
        } satisfies Values<TokenSegment>,
    ],
    [
        'Token origin',
        schemaAt('Token', 'properties', 'origin'),
        {
            asked: true,
            assumed: true,
            provider_reported: true,
        } satisfies Values<NonNullable<Token['origin']>>,
    ],
    [
        'Name origin',
        schemaAt('Name', 'oneOf', 0, 'properties', 'origin'),
        {
            asked: true,
            served: true,
            assumed: true,
            excluded: true,
            provider_reported: true,
        } satisfies Values<NameOrigin>,
    ],
    [
        'Option kind',
        schemas.OptionItem,
        {
            entity: true,
            facet: true,
            slot: true,
            currency: true,
            base_year: true,
        } satisfies Values<OptionKind>,
    ],
    [
        'Retention',
        schemas.Retention,
        { temporary: true, kept: true, permanent: true } satisfies Values<Retention>,
    ],
    ['FileState', schemas.FileState, { stored: true, pending: true } satisfies Values<FileState>],
    [
        'NodeKind',
        schemas.NodeKind,
        {
            place: true,
            group: true,
            organisation: true,
            indicator: true,
            source: true,
            code: true,
            class: true,
            property: true,
            other: true,
        } satisfies Values<NodeKind>,
    ],
    [
        'Component kind',
        schemas.ComponentKind,
        {
            line: true,
            bar: true,
            key_number: true,
            table: true,
            note: true,
            source: true,
            page: true,
            citation: true,
        } satisfies Values<ComponentKind>,
    ],
    [
        'Scope settled by',
        schemaAt('AlternativeScope', 'properties', 'settled_by'),
        {
            asked: true,
            carried: true,
            assumed: true,
            held: true,
        } satisfies Values<SettledBy>,
    ],
    [
        'Scope option id axis',
        schemaAt('CarriedEntry', 'properties', 'axis'),
        {
            sector: true,
            region: true,
            measure_basis: true,
            flow_scope: true,
            donor: true,
            recipient: true,
        } satisfies Values<RuleAxis>,
    ],
    [
        'Edit whole axis',
        schemaAt('EditWhole', 'properties', 'axis'),
        { flow_scope: true, donor: true, recipient: true } satisfies Values<EditWhole['axis']>,
    ],
    [
        'Warning severity',
        schemaAt('Warning', 'properties', 'severity'),
        {
            info: true,
            warn: true,
            degraded: true,
        } satisfies Values<Warning['severity']>,
    ],
    [
        'Route mode',
        schemaAt('Route', 'properties', 'mode'),
        {
            auto: true,
            offer: true,
        } satisfies Values<Route['mode']>,
    ],
    [
        'NextRequest methods with a body',
        schemaAt('NextRequest', 'allOf', 0, 'if', 'properties', 'method'),
        { POST: true, PATCH: true } satisfies Values<
            Extract<NextRequest, { body_schema: string }>['method']
        >,
    ],
    [
        'DefinitionWindow kind',
        (definitionMember('window').properties as Record<string, JsonObject>).kind,
        {
            all: true,
            latest: true,
            range: true,
        } satisfies Values<DefinitionWindow['kind']>,
    ],
    [
        'DefinitionUnit prices',
        (definitionMember('unit').properties as Record<string, JsonObject>).prices,
        {
            current: true,
            constant: true,
        } satisfies Values<NonNullable<DefinitionUnit['prices']>>,
    ],
    [
        'Coverage kind',
        schemaAt('Coverage', 'properties', 'kind'),
        {
            exact: true,
            breadth: true,
            bare: true,
        } satisfies Values<NonNullable<Coverage['kind']>>,
    ],
    [
        'PartyTotals',
        definitionMember('party_totals'),
        {
            kept: true,
            left_out: true,
        } satisfies Values<PartyTotals>,
    ],
    [
        'part open role',
        schemaAt('AnswerPartRequest', 'properties', 'open_roles', 'items'),
        {
            provider: true,
            recipient: true,
            creditor: true,
            debtor: true,
        } satisfies Values<OpenRole>,
    ],
    [
        'quantity form',
        schemaAt('AnswerPartRequest', 'properties', 'quantity', 'properties', 'form'),
        {
            per_person: true,
            per_head_base: true,
            per_area: true,
            rate: true,
            share: true,
        } satisfies Values<AnswerQuantity['form']>,
    ],
    [
        'entity role',
        schemaAt('AnswerPartRequest', 'properties', 'entities', 'items', 'properties', 'role'),
        {
            provider: true,
            recipient: true,
            place: true,
            creditor: true,
            debtor: true,
        } satisfies Values<NonNullable<AnswerEntityRequest['role']>>,
    ],
];

test('v2 types: every enumeration typed open is open in the contract', () => {
    const open: [string, JsonObject][] = [
        ['Answer status', schemaAt('Answer', 'properties', 'status')],
        ['Warning severity', schemaAt('Warning', 'properties', 'severity')],
        ['Retention', schemas.Retention],
        ['FileState', schemas.FileState],
        ['NodeKind', schemas.NodeKind],
        ['Component kind', schemaAt('ComponentBase', 'properties', 'kind')],
    ];

    for (const [name, schema] of open) {
        assert.deepEqual((schema.anyOf as JsonObject[]).at(-1), { type: 'string' }, name);
    }
});

test('v2 types: every value set matches its contract enum', () => {
    for (const [name, schema, values] of VALUES) {
        assert.deepEqual(Object.keys(values).toSorted(), valuesOf(schema), name);
    }
});

test('v2 types: the stream events are the five the contract names, each with its schema', () => {
    const events = contract.paths['/v2/search/resolve'].post['x-sse-events'] as Record<
        string,
        unknown
    >;
    const names = {
        accepted: 'SseAccepted',
        interpretation: 'SseInterpretation',
        part: 'Part',
        result: 'Answer',
        error: 'Problem',
    } satisfies Record<AnswerEventName, string>;

    const declared = Object.entries(events)
        .filter(([, schema]) => typeof schema === 'object' && schema !== null)
        .map(([event, schema]) => [
            event,
            String((schema as JsonObject).$ref)
                .split('/')
                .at(-1),
        ]);

    assert.deepEqual(Object.fromEntries(declared), names);
});

test('recorded slot journey: it was recorded against the contract the generated fixtures pin', () => {
    const { source } = readJson(
        path.join(HERE, 'fixtures', 'recorded', 'slot-edit-journey.json'),
    ) as { source: { contract_sha256?: string } };

    assert.equal(
        source.contract_sha256,
        manifest.contract_sha256,
        'slot-edit-journey.json was recorded against another contract; rerecord it',
    );
});

test('recorded slot journey: every request and response passes its contract schema', () => {
    const schemasOf = (exchange: RecordedExchange): [string | null, string] => {
        if (exchange.path === '/v2/search/resolve') return ['AnswerRequest', 'Answer'];
        if (exchange.path.endsWith('/options')) return [null, 'OptionPage'];
        if (exchange.method === 'POST' && exchange.path === '/v2/datasets') {
            return ['DatasetCreateRequest', 'Dataset'];
        }
        throw new Error(`no schema for ${exchange.method} ${exchange.path}`);
    };
    const entries = Object.entries(recordedExchanges);

    assert.ok(entries.length > 0);
    for (const [name, exchange] of entries) {
        const [request, response] = schemasOf(exchange);

        if (request) {
            const validate = validator(request);
            assert.ok(validate(exchange.body), `${name} request: ${errorsOf(validate)}`);
        }
        const validate = validator(response);
        assert.ok(validate(exchange.response), `${name} response: ${errorsOf(validate)}`);
    }
});

// `pnpm typecheck` checks this test: each @ts-expect-error fails the build if
// the hand-written types stop refusing a body the contract refuses.
test('the request and alternative types refuse the bodies the contract refuses', () => {
    const SPEC = 'spec_c1dec554843efb3e7b51d23ed9edd644';
    const VERSION = 'cv_0123456789abcdef0123456789abcdef';
    const VERSION_REF = {
        id: VERSION,
        built_at: '2026-12-18T00:00:00Z',
        href: `/v2/datasets/${SPEC}/versions/${VERSION}`,
    };
    // @ts-expect-error -- a body is a question, parts or a base, never two
    const questionWithParts: AnswerRequest = { question: 'q', parts: [{ text: 'aid' }] };
    // @ts-expect-error -- only a question takes route
    const baseWithRoute: AnswerRequest = { base: SPEC, route: true };
    // @ts-expect-error -- an entity names a node or a name to look up, not both
    const both: AnswerEntityRequest = { text: 'Kenya', node: 'country/KEN', name: 'Kenya' };
    // @ts-expect-error -- a source needs its text or its node
    const neither: AnswerSourceRequest = { exclude: true };
    // @ts-expect-error -- an edit alternative carries an edit, an ask or both
    const bare: AlternativeEdit = { relation: 'edit', label: 'Euros' };
    // @ts-expect-error -- a POST carries a body or a body schema, not both
    const both_bodies: NextRequest = {
        method: 'POST',
        href: '/v2/datasets',
        body: {},
        body_schema: 'DatasetCreateRequest',
    };
    // @ts-expect-error -- a POST carries a body or a body schema
    const no_body: NextRequest = { method: 'POST', href: '/v2/datasets' };
    // The type lets this through: an unknown retention is any string, so
    // `temporary` with no expiry fits it. The contract refuses it.
    const no_expiry: VersionRef = { ...VERSION_REF, retention: 'temporary' };
    // @ts-expect-error -- only a temporary version has an expiry
    const kept_expiry: VersionRef = {
        ...VERSION_REF,
        retention: 'kept',
        expires_at: '2026-12-31T00:00:00Z',
    };
    // @ts-expect-error -- a citation names its source's version
    const unversioned: ComponentCreateRequest = { kind: 'citation', source: { dataset: SPEC } };
    const parts = (entity: object, source: object) => ({
        parts: [{ text: 'aid', entities: [entity], sources: [source] }],
    });
    const refused: [string, string, unknown][] = [
        ['AnswerRequest', 'question with parts', questionWithParts],
        ['AnswerRequest', 'base with route', baseWithRoute],
        ['AnswerRequest', 'entity with node and name', parts(both, { text: 'OECD' })],
        ['AnswerRequest', 'source with neither', parts({ text: 'Kenya' }, neither)],
        ['AlternativeEdit', 'edit with neither', bare],
        ['NextRequest', 'POST with a body and a body schema', both_bodies],
        ['NextRequest', 'POST with neither', no_body],
        ['VersionRef', 'temporary with no expiry', no_expiry],
        ['VersionRef', 'kept with an expiry', kept_expiry],
        ['ComponentCreateRequest', 'citation with no version', unversioned],
    ];

    const accepted: [string, string, unknown][] = [
        ['AnswerRequest', 'question', { question: 'q' }],
        ['AnswerRequest', 'base', { base: SPEC }],
        [
            'AnswerRequest',
            'entity by node',
            parts({ text: 'Kenya', node: 'country/KEN' }, { text: 'OECD' }),
        ],
        [
            'AnswerRequest',
            'source by node',
            parts({ text: 'Kenya' }, { node: 'dc/s/OECD', exclude: true }),
        ],
        [
            'AlternativeEdit',
            'edit with an ask',
            { relation: 'edit', label: 'Euros', ask: { question: 'q' } },
        ],
        [
            'NextRequest',
            'POST template',
            { method: 'POST', href: '/v2/datasets', body_schema: 'DatasetCreateRequest' },
        ],
        ['NextRequest', 'GET', { method: 'GET', href: '/v2/jobs/job_01' }],
        [
            'VersionRef',
            'temporary with its expiry',
            { ...VERSION_REF, retention: 'temporary', expires_at: '2026-12-31T00:00:00Z' },
        ],
        ['VersionRef', 'permanent', { ...VERSION_REF, retention: 'permanent' }],
        [
            'ComponentCreateRequest',
            'citation',
            { kind: 'citation', source: { dataset: SPEC, version: VERSION } },
        ],
    ];

    for (const [schema, name, body] of accepted) {
        assert.equal(validator(schema)(body), true, name);
    }
    for (const [schema, name, body] of refused) {
        assert.equal(validator(schema)(body), false, name);
    }
});
