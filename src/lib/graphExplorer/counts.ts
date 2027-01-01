import type { ValuesUsed } from './model.ts';

export const count = (n: number): string => n.toLocaleString('en-GB');

export const plural = (n: number, one: string, many = `${one}s`): string =>
    `${count(n)} ${n === 1 ? one : many}`;

export const PARTIAL_LIST_LINE = 'Partial list: the graph holds more values.';

/** For a value list the graph has more members of than it lists. */
const PARTIAL = '(partial list)';

export const memberTotal = (n: number, complete: boolean): string =>
    complete ? count(n) : `${count(n)} listed ${PARTIAL}`;

export const valueCount = (n: number, complete: boolean): string =>
    complete ? plural(n, 'value') : `${plural(n, 'value')} listed ${PARTIAL}`;

const ofCount = ({ used, of, complete }: ValuesUsed, marked: boolean): string =>
    complete
        ? `${count(used)} of ${count(of)}`
        : `${count(used)} of the ${count(of)} listed${marked ? ` ${PARTIAL}` : ''}`;

export const ofMembers = (values: ValuesUsed): string => ofCount(values, true);

export const valueListLabel = (
    n: number,
    complete: boolean,
    use: { readonly user: string; readonly values: ValuesUsed } | null,
): string => {
    const size = valueCount(n, complete);
    return use === null ? size : `${size}, ${use.user} uses ${ofCount(use.values, complete)}`;
};
