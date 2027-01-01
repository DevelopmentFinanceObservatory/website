/** A dataset's patterns grouped by split combination, each group read as one sentence. */
import { count } from './counts.ts';
import { textFilter } from './lists.ts';
import type { Model } from './model.ts';
import type { SchemaPattern } from './wire.ts';

export type SentencePart =
    | { readonly kind: 'text'; readonly text: string }
    | { readonly kind: 'term'; readonly id: string; readonly label: string };

/** Patterns with one measurement qualifier and the same observation and constraint properties. */
export type PatternGroup = {
    readonly key: string;
    readonly qualifier: string | null;
    readonly between: readonly string[];
    readonly split: readonly string[];
    readonly statVarCount: number;
    readonly patterns: readonly SchemaPattern[];
    readonly measured: readonly string[];
    readonly populationTypes: readonly string[];
};

const byWeight = (weights: ReadonlyMap<string, number>): readonly string[] =>
    [...weights].sort((a, b) => b[1] - a[1]).map(([id]) => id);

export function patternGroups(patterns: readonly SchemaPattern[]): readonly PatternGroup[] {
    const grouped = new Map<string, [SchemaPattern, ...SchemaPattern[]]>();
    for (const pattern of patterns) {
        const key = JSON.stringify([
            pattern.measurement_qualifier,
            [...pattern.observation_properties].sort(),
            [...pattern.constraint_properties].sort(),
        ]);
        const members = grouped.get(key);
        if (members === undefined) grouped.set(key, [pattern]);
        else members.push(pattern);
    }
    const groups = [...grouped].map(([key, members]): PatternGroup => {
        const sorted = members.toSorted((a, b) => b.stat_var_count - a.stat_var_count);
        const measured = new Map<string, number>();
        const populations = new Map<string, number>();
        for (const pattern of sorted) {
            const n = pattern.stat_var_count;
            measured.set(
                pattern.measured_property,
                (measured.get(pattern.measured_property) ?? 0) + n,
            );
            if (pattern.population_type !== null) {
                const id = pattern.population_type;
                populations.set(id, (populations.get(id) ?? 0) + n);
            }
        }
        const largest = members.reduce((held, pattern) =>
            pattern.stat_var_count > held.stat_var_count ? pattern : held,
        );
        return Object.freeze({
            key,
            qualifier: largest.measurement_qualifier,
            between: largest.observation_properties,
            split: largest.constraint_properties,
            statVarCount: sorted.reduce((sum, pattern) => sum + pattern.stat_var_count, 0),
            patterns: sorted,
            measured: byWeight(measured),
            populationTypes: byWeight(populations),
        });
    });
    return Object.freeze(groups.toSorted((a, b) => b.statVarCount - a.statVarCount));
}

const series = (model: Model, ids: readonly string[], joiner = 'and'): SentencePart[] =>
    ids.flatMap((id, index): SentencePart[] => {
        const term: SentencePart = { kind: 'term', id, label: model.label(id) };
        if (index === 0) return [term];
        return [{ kind: 'text', text: index === ids.length - 1 ? ` ${joiner} ` : ', ' }, term];
    });

const SLOT_NAMES = 3;

const isClass = (model: Model, id: string): boolean => {
    const kind = model.kind(id);
    if (kind !== undefined) return kind === 'class' || kind === 'valueList';
    return model.term(id)?.types.includes('Class') ?? false;
};

/**
 * "The <measured property> of a <population type>, measured as <qualifier>, reported by <role> |
 * between <a> and <b>, split by <a>, <b> and <c>." Past three terms a slot gives their count: "of
 * 15 kinds of thing", "One of 2,734 measures". "of a" goes before Classes only. A clause with
 * nothing to say is left out.
 */
export function groupSentence(model: Model, group: PatternGroup): SentencePart[] {
    const text = (value: string): SentencePart => ({ kind: 'text', text: value });
    const term = (id: string): SentencePart => ({ kind: 'term', id, label: model.label(id) });

    const { measured, populationTypes } = group;
    const parts: SentencePart[] =
        measured.length > SLOT_NAMES
            ? [text(`One of ${count(measured.length)} measures`)]
            : [text('The '), ...series(model, measured, 'or')];
    if (populationTypes.length > SLOT_NAMES) {
        parts.push(text(` of ${count(populationTypes.length)} kinds of thing`));
    } else if (populationTypes.length > 0) {
        const article = populationTypes.every((id) => isClass(model, id)) ? 'a ' : '';
        parts.push(text(` of ${article}`), ...series(model, populationTypes, 'or'));
    }
    if (group.qualifier !== null) {
        parts.push(text(', measured as '), term(group.qualifier));
    }
    const { between, split } = group;
    if (between.length === 1) {
        parts.push(text(', reported by '), ...series(model, between));
    } else if (between.length > 1) {
        parts.push(text(', between '), ...series(model, between));
    }
    if (split.length > 0) parts.push(text(', split by '), ...series(model, split));
    parts.push(text('.'));
    return parts;
}

export function patternSentence(model: Model, pattern: SchemaPattern): SentencePart[] {
    const [group] = patternGroups([pattern]);
    return group === undefined ? [] : groupSentence(model, group);
}

/**
 * The fields that tell the group's patterns apart, and always the population type and denominator.
 */
export type PatternLine = {
    readonly populationType: string | null;
    readonly measured: string | null;
    readonly denominator: string | null;
    /** True when the StatVars' denominator names no value or only provisional nodes. */
    readonly unresolved: boolean;
    readonly statType: string | null;
    readonly statVarCount: number;
    readonly example: string | null;
};

export function patternLine(group: PatternGroup, pattern: SchemaPattern): PatternLine {
    const statTypes = new Set(group.patterns.map((member) => member.stat_type));
    return {
        populationType: pattern.population_type,
        measured: group.measured.length > 1 ? pattern.measured_property : null,
        denominator: pattern.measurement_denominator,
        unresolved: pattern.measurement_denominator_unresolved ?? false,
        statType: statTypes.size > 1 ? pattern.stat_type : null,
        statVarCount: pattern.stat_var_count,
        example: pattern.examples[0] ?? null,
    };
}

const groupTerms = (group: PatternGroup): readonly string[] => [
    ...group.measured,
    ...group.populationTypes,
    ...(group.qualifier === null ? [] : [group.qualifier]),
    ...group.between,
    ...group.split,
];

const withLabels = (model: Pick<Model, 'label'>, ids: readonly string[]): readonly string[] =>
    ids.flatMap((id) => [id, model.label(id)]);

export const groupFilter = (
    model: Pick<Model, 'label'>,
    text: string,
): ((group: PatternGroup) => boolean) | null =>
    textFilter(text, (group: PatternGroup) => withLabels(model, groupTerms(group)));

export const patternFilter = (
    model: Pick<Model, 'label'>,
    text: string,
): ((pattern: SchemaPattern) => boolean) | null =>
    textFilter(text, (pattern: SchemaPattern) =>
        withLabels(
            model,
            [
                pattern.population_type,
                pattern.measured_property,
                pattern.measurement_denominator,
            ].filter((id) => id !== null),
        ),
    );
