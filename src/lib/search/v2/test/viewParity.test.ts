/**
 * The v2 view against the v1 view: for each recorded fixture part, the keys
 * each of the four surfaces apis's `equality.json` names for this site offers
 * in v2, read from the functions that render it, against the keys the v1 view
 * offers for the v1 envelope the manifest names:
 *
 * - measure_menu: `measure:<dataset id>` of measureMenu's other measures
 * - also_available: `related:<dataset id>` of alsoAvailable's related
 *   measures
 * - no_data_callout: `refusal:<code>`, then `nearest:<id>` and
 *   `alternate:<id>` of noDataCallout's readings
 * - why_panel: `node:<dcid>` of whyRows' named nodes, `assumption:<code>`
 *   and `departure:<code>` of its lines, and `source:<node>` of the source
 *   options scopeOptions lists
 *
 * Every key one side offers and the other does not must be one
 * `equality.json`'s `may_differ` licenses for that fixture, part, surface
 * and side. Hand-written fixtures (`recorded: false` in the manifest) are
 * not judged.
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- the v1 side reads the flat spec shape normalizeResponse returns, as v1 view.ts does */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

import { measureAlternatives, relatedMeasures } from '../../measureMenu.ts';
import { normalizeResponse } from '../../searchClient.ts';
import { partSourceRows } from '../../sources.ts';
import type { Answer, Part } from '../types.ts';
import {
    alsoAvailable,
    measureMenu,
    noDataCallout,
    scopeOptions,
    whyRows,
    type ViewEntry,
} from '../view.ts';
import { generatedAnswers } from './fixtureTypes.ts';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const REPO_ROOT = path.resolve(HERE, '../../../../..');

const manifest = JSON.parse(
    readFileSync(path.join(HERE, 'fixtures', 'generated', 'manifest.json'), 'utf8'),
) as {
    rows: { source: string; pointer: string; status: string; v2?: string; recorded?: boolean }[];
};

type Licence = { v1_only: Record<string, string>; v2_only: Record<string, string> };

const equality = JSON.parse(
    readFileSync(path.join(HERE, 'fixtures', 'generated', 'equality.json'), 'utf8'),
) as {
    format: number;
    consumer: string;
    entries: Record<string, string>;
    may_differ: Record<string, Partial<Record<string, Licence>>[]>;
};

const answers = generatedAnswers as Record<string, Answer>;

const SURFACES = ['measure_menu', 'also_available', 'no_data_callout', 'why_panel'] as const;

type Surface = (typeof SURFACES)[number];
type Offered = Record<Surface, string[]>;

const datasetKey = (kind: string, id: string | undefined) => (id ? [`${kind}:${id}`] : []);

/** An entry's key as `<relation>:<dataset id>`, for an entry that picks a
 *  dataset. */
const entryKey = (entry: ViewEntry): string[] =>
    entry.action.kind === 'dataset' && entry.relation
        ? [`${entry.relation}:${entry.action.dataset}`]
        : [];

/** The keys each surface offers for a v2 part, read from what the page
 *  renders: the measure menu's other measures (measureMenu), the related
 *  measures under Also available (alsoAvailable), the no-data callout's
 *  refusal and readings (noDataCallout), and the Why panel's named nodes and
 *  assumption and departure codes (whyRows) with the source options the
 *  source menu lists (scopeOptions). */
const v2Offered = (part: Part): Offered => {
    const callout = noDataCallout(part);
    const sources = scopeOptions(part).find(({ axis }) => axis === 'source')?.options ?? [];
    const rows = whyRows(part);

    return {
        measure_menu: measureMenu(part).measures.flatMap(entryKey),
        also_available: alsoAvailable(part)
            .filter((entry) => entry.relation === 'related')
            .flatMap(entryKey),
        no_data_callout: callout
            ? [`refusal:${callout.code}`, ...callout.readings.flatMap(entryKey)]
            : [],
        why_panel: [
            ...rows.flatMap((line) => line.nodes.map((node) => `node:${node}`)),
            ...rows
                .filter((line) => line.kind === 'assumption' || line.kind === 'departure')
                .map((line) => `${line.kind}:${line.code}`),
            ...sources.flatMap((option) => (option.node ? [`source:${option.node}`] : [])),
        ],
    };
};

/** The node of an entity-like member: a bare ref, or an object's `ref`. */
const refOf = (value: any): string | undefined =>
    typeof value === 'string' ? value : (value?.ref ?? undefined);

/** The nodes apis's v1 panel names: sentence-plan refs, entities, groups,
 *  facets, the measured property, and the slots the sentence names. */
const v1Nodes = (raw: any): string[] => {
    const spec = raw?.spec ?? raw?.no_data?.flagged_match ?? {};
    const resolved = spec.resolved ?? {};
    const plan: any[] = resolved.sentence_plan ?? [];
    const nodes = new Set<string>();
    const slotKey = (slot: any) => `${slot.key?.axis}:${refOf(slot.key?.property) ?? ''}`;
    const named = new Set(plan.filter((token) => token.text).map((token) => token.binding_ref));

    for (const token of plan) for (const ref of token.entity_refs ?? []) nodes.add(ref);
    for (const entity of resolved.entities ?? []) if (entity.ref) nodes.add(entity.ref);
    for (const group of Object.values<any>(resolved.entity_groups ?? {})) {
        if (group?.ref) nodes.add(group.ref);
    }
    for (const facet of Object.values<any>(resolved.facets ?? {})) {
        if (facet?.ref) nodes.add(facet.ref);
    }
    const measured = refOf(resolved.shape?.measured_property);
    if (measured) nodes.add(measured);

    for (const slot of resolved.slots ?? []) {
        const binding = slot.binding ?? {};
        const node = binding.value?.ref ? refOf(binding.value.ref) : refOf(binding.set_ref);
        if (named.has(slotKey(slot)) && node) nodes.add(node);
    }

    return [...nodes].map((node) => `node:${node}`);
};

const v1Offered = (part: any, raw: any): Offered => {
    const spec = part.spec ?? {};
    const noData = part.no_data;
    const specId = (entry: any) => entry?.definition?.spec_id ?? entry?.spec_id;
    const sources = part.status === 'no_data' || part.status === 'definite' ? part : null;
    const code = noData?.reason ?? noData?.category ?? part.unsupported?.code;

    return {
        measure_menu: measureAlternatives(spec)
            .flatMap((a: any) => datasetKey('measure', specId(a)))
            .slice(0, 3),
        also_available: relatedMeasures(spec)
            .measures.flatMap((m: any) => datasetKey('related', specId(m)))
            .slice(0, 5),
        no_data_callout: [
            ...(code ? [`refusal:${code}`] : []),
            ...(noData?.nearest_real ?? [])
                .slice(0, 3)
                .flatMap((s: any) => datasetKey('nearest', specId(s))),
            ...datasetKey('alternate', specId(noData?.alternate_match)),
        ],
        why_panel: [
            ...v1Nodes(raw),
            ...(part.assumptions ?? []).map((a: any) => `assumption:${a.kind}`),
            ...(part.departures ?? []).map((d: any) => `departure:${d.code}`),
            ...(sources
                ? partSourceRows(sources).flatMap((row) => (row.key ? [`source:${row.key}`] : []))
                : []),
        ],
    };
};

const atPointer = (document: unknown, pointer: string): unknown =>
    pointer
        .split('/')
        .slice(1)
        .reduce<unknown>(
            (value, segment) => (value as Record<string, unknown> | undefined)?.[segment],
            document,
        );

/** The keys `surface` may offer on one side only for part `part` of
 *  `fixture`, as apis licensed them. */
const licensed = (fixture: string, part: number, surface: Surface) =>
    equality.may_differ[fixture]?.[part]?.[surface] ?? { v1_only: {}, v2_only: {} };

type Unlicensed = { fixture: string; part: number; surface: Surface; side: string; key: string };

const unlicensed: Unlicensed[] = [];
// Every one-side key seen, as `fixture|part|surface|side|key`, so each
// license can be checked against a difference it covers.
const seen = new Set<string>();
const judged = new Set<string>();
const modules = new Map<string, Record<string, unknown>>();
let compared = 0;
let differing = 0;

for (const row of manifest.rows) {
    if (row.status !== 'valid' || !row.v2 || row.recorded === false) continue;

    if (!modules.has(row.source)) {
        modules.set(row.source, {
            ...(await import(pathToFileURL(path.join(REPO_ROOT, row.source)).href)),
        });
    }

    const raw = atPointer(modules.get(row.source), row.pointer) as any;
    const v1 = normalizeResponse(raw) as any;
    const v2 = answers[row.v2];

    assert.ok(v2, `${row.v2} is not in fixtureTypes.ts`);
    compared += 1;

    judged.add(row.v2);

    const v1Parts: any[] = v1.parts ?? [];
    const empty = Object.fromEntries(SURFACES.map((s) => [s, []])) as unknown as Offered;
    const count = Math.max(v1Parts.length, v2.parts.length);

    for (let index = 0; index < count; index += 1) {
        const v2Part = v2.parts[index];
        const theirs = v1Parts[index] ? v1Offered(v1Parts[index], raw.parts?.[index]) : empty;
        const ours = v2Part ? v2Offered(v2Part) : empty;

        for (const surface of SURFACES) {
            const a = new Set(theirs[surface]);
            const b = new Set(ours[surface]);
            const allowed = licensed(row.v2, index, surface);
            const sides = [
                ['v1_only', [...a].filter((key) => !b.has(key)), allowed.v1_only],
                ['v2_only', [...b].filter((key) => !a.has(key)), allowed.v2_only],
            ] as const;

            if (sides.some(([, keys]) => keys.length > 0)) differing += 1;

            for (const [side, keys, entries] of sides) {
                for (const key of keys) {
                    seen.add([row.v2, index, surface, side, key].join('|'));

                    if (!(key in entries)) {
                        unlicensed.push({ fixture: row.v2, part: index, surface, side, key });
                    }
                }
            }
        }
    }
}

test('every key a surface offers on one side only is one equality.json licenses there', (t) => {
    t.diagnostic(`${compared} fixtures compared, ${differing} part surfaces differ`);
    assert.ok(compared > 0);
    assert.deepEqual(unlicensed, []);
});

// The other direction of the check above: equality.json licenses only keys
// the surfaces differ on.
test('every key equality.json licenses is a difference the surfaces show', () => {
    const stale: string[] = [];

    for (const [fixture, parts] of Object.entries(equality.may_differ)) {
        if (!judged.has(fixture)) {
            stale.push(`${fixture}: not a compared fixture`);
            continue;
        }

        parts.forEach((surfaces, part) => {
            for (const [surface, sides] of Object.entries(surfaces)) {
                for (const side of ['v1_only', 'v2_only'] as const) {
                    for (const key of Object.keys(sides?.[side] ?? {})) {
                        const id = [fixture, part, surface, side, key].join('|');

                        if (!seen.has(id)) stale.push(id);
                    }
                }
            }
        });
    }

    assert.deepEqual(stale, []);
});

test("equality.json is the website's, and an entry licenses every key it lists", () => {
    assert.equal(equality.format, 3);
    assert.equal(equality.consumer, 'website');

    for (const [fixture, parts] of Object.entries(equality.may_differ)) {
        for (const surfaces of parts) {
            for (const [surface, sides] of Object.entries(surfaces)) {
                assert.ok((SURFACES as readonly string[]).includes(surface), surface);
                assert.ok(sides, `${fixture} ${surface}`);

                for (const entry of [
                    ...Object.values(sides.v1_only),
                    ...Object.values(sides.v2_only),
                ]) {
                    assert.ok(
                        entry in equality.entries,
                        `${fixture} ${surface}: no entry ${entry}`,
                    );
                }
            }
        }
    }
});
