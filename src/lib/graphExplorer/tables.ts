import { columnsByUse } from './lists.ts';
import type { Model, ScopedList } from './model.ts';
import { declarerWords, filterScopedList, GROUPS, membersHaveCodes, openColumns } from './model.ts';
import { patternGroups } from './sentence.ts';
import { csvFileName } from './sheet.ts';
import type { ProvenanceUsage } from './wire.ts';

/** Labels two columns share gain the datasets' origins, and within one origin their dcids. */
export function scopedListTable(
    model: Model,
    list: ScopedList,
    {
        filter = '',
        origin = () => null,
    }: { filter?: string; origin?: (dataset: ProvenanceUsage) => string | null } = {},
): readonly (readonly string[])[] {
    const groups = filterScopedList(model, list, filter);
    const columns = columnsByUse(model, list.columns);
    const repeated = (keys: readonly string[]) =>
        new Set(keys.filter((key, at) => keys.indexOf(key) !== at));
    const heads = columns.map(({ dataset }) => ({
        ref: dataset.ref,
        label: model.label(dataset.ref),
        words: declarerWords(origin(dataset) ?? 'dfo'),
    }));
    const shared = repeated(heads.map((head) => head.label));
    const sharedInOrigin = repeated(heads.map((head) => `${head.label}\n${head.words}`));
    const countHeads =
        list.columns.length === 0
            ? ['stat_vars']
            : heads.map(({ ref, label, words }) => {
                  if (!shared.has(label)) return label;
                  return sharedInOrigin.has(`${label}\n${words}`)
                      ? `${label} (${words}, ${ref})`
                      : `${label} (${words})`;
              });
    const rows = GROUPS.flatMap((group) =>
        groups[group].map((row) => [
            row.id,
            model.label(row.id),
            group,
            row.valueList?.lists.join(';') ?? '',
            ...(list.columns.length === 0
                ? [row.usage.total]
                : columns.map(({ index }) => row.counts[index] ?? 0)
            ).map(String),
        ]),
    );
    return [['dcid', 'label', 'group', 'value_list', ...countHeads], ...rows];
}

/** Broader members are those of the same list. */
export function valueListTable(model: Model, listId: string): readonly (readonly string[])[] {
    const members = model.members(listId);
    const inList = new Set(members);
    const { fields, cell } = openColumns(model, members);
    const codes = membersHaveCodes(model, model.members(listId));
    const rows = members.map((id) => [
        id,
        model.label(id),
        ...(codes ? [model.node(id)?.classification_code[0] ?? ''] : []),
        model
            .broader(id)
            .filter((broader) => inList.has(broader))
            .join(';'),
        ...fields.map((property) => cell(id, property)),
    ]);
    return [['dcid', 'label', ...(codes ? ['code'] : []), 'broader', ...fields], ...rows];
}

export const valueListFileName = (model: Model, listId: string): string =>
    csvFileName(model.label(listId), { partial: !model.membersComplete(listId) });

/** `split` has the constraint properties in the order the panel names them. */
export function patternTable(model: Model, datasetId: string): readonly (readonly string[])[] {
    const groups = patternGroups(model.dataset(datasetId)?.patterns ?? []);
    const rows = groups.flatMap((group, index) =>
        group.patterns.map((pattern) => [
            String(index + 1),
            group.split.join('; '),
            pattern.population_type ?? '',
            pattern.measured_property,
            pattern.stat_type ?? '',
            pattern.measurement_qualifier ?? '',
            pattern.measurement_denominator ?? '',
            String(pattern.measurement_denominator_unresolved ?? false),
            pattern.observation_properties.join(';'),
            pattern.constraint_properties.join(';'),
            String(pattern.stat_var_count),
            pattern.examples.join(';'),
        ]),
    );
    return [
        [
            'split_combination',
            'split',
            'population_type',
            'measured_property',
            'stat_type',
            'measurement_qualifier',
            'measurement_denominator',
            'measurement_denominator_unresolved',
            'observation_properties',
            'constraint_properties',
            'stat_vars',
            'examples',
        ],
        ...rows,
    ];
}

export const patternFileName = (model: Model, datasetId: string): string =>
    csvFileName(`${model.label(datasetId)} patterns`);
