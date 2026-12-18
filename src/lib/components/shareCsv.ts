import { toCsv } from '../graphExplorer/sheet.ts';
import { missingProblem, problem } from '../proxy/problem.ts';
import { ComponentError, readComponent, type ComponentBackend } from './client.ts';
import { COMPONENT_ID } from './paths.ts';

const positive = (value: string | null): number | undefined =>
    value && /^[1-9][0-9]{0,9}$/.test(value) ? Number(value) : undefined;

const cell = (value: unknown): string => {
    if (value === undefined || value === null) return '';
    if (typeof value === 'string') return /^'*[=+\-@\t\r]/.test(value) ? `'${value}` : value;
    if (typeof value === 'boolean') return value ? 'True' : 'False';

    return JSON.stringify(value);
};

const rowsCsv = (rows: readonly Record<string, unknown>[]): string => {
    const columns = [...new Set(rows.flatMap(Object.keys))];
    const lines = [columns, ...rows.map((row) => columns.map((column) => cell(row[column])))];

    return (
        lines
            .map((line) =>
                line.length === 1 && line[0] === '' ? '""' : toCsv([line], { verbatim: true }),
            )
            .join('\r\n') + '\r\n'
    );
};

export const componentShareCsv = async (
    backend: ComponentBackend,
    id: string,
    query: URLSearchParams,
    citeAs: () => Promise<string>,
): Promise<Response> => {
    const missing = () => missingProblem('This share does not show the requested drawing.');
    const revision = positive(query.get('page_revision'));
    const item = query.get('component_id');
    const itemRevision = positive(query.get('revision'));
    const version = query.get('content_version');
    const slot = positive(query.get('slot'));

    if (
        !COMPONENT_ID.test(id) ||
        !revision ||
        !item ||
        !COMPONENT_ID.test(item) ||
        !itemRevision ||
        !version ||
        !/^(?:cv|ocv)_[a-z0-9]{1,128}$/.test(version) ||
        (query.has('slot') && (slot === undefined || slot > 24)) ||
        query.size !== (slot === undefined ? 4 : 5)
    ) {
        return missing();
    }

    try {
        const read = await readComponent(backend, id, { revision, expand: slot !== undefined });
        const page = read?.component;

        if (!page?.published || page.revision !== revision) return missing();
        if ((page.kind === 'page') !== (slot !== undefined)) return missing();

        const card = slot === undefined ? page : page.items[slot - 1];

        if (
            !card ||
            typeof card === 'string' ||
            !card.published ||
            card.id !== item ||
            card.revision !== itemRevision ||
            (card.drawnVersion ?? card.sourceVersion) !== version ||
            !card.rows.some((row) => Object.keys(row).length)
        ) {
            return missing();
        }

        return new Response(rowsCsv(card.rows), {
            headers: {
                'Cache-Control': 'no-store',
                'Content-Type': 'text/csv; charset=utf-8',
                'Content-Disposition': `attachment; filename="${card.id}-r${card.revision}.csv"`,
                Link: `<${await citeAs()}>; rel="cite-as"`,
            },
        });
    } catch (error) {
        if (!(error instanceof ComponentError)) throw error;

        return problem({
            status: 502,
            code: 'transient_unavailable',
            detail: 'The component drawing is unreachable.',
            retryable: true,
        });
    }
};
