import { toCsv } from '../graphExplorer/sheet.ts';
import { missingProblem, problem } from '../proxy/problem.ts';
import { type Component, ComponentError, type ComponentBackend } from './client.ts';
import { readSharedDrawing, readSlotDrawing } from './shareDrawing.ts';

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

const shareCsv = async (
    backend: ComponentBackend,
    id: string,
    query: URLSearchParams,
    citeAs: (page: Component) => Promise<string>,
): Promise<Response> => {
    const missing = () => missingProblem('This share does not show the requested drawing.');
    try {
        const drawing =
            query.size === 1 && query.has('slot')
                ? await readSlotDrawing(backend, id, query)
                : await readSharedDrawing(backend, id, query);

        const card = drawing?.card;

        // A file short of rows would read as whole.
        if (card?.droppedRows) throw new ComponentError('backend_invalid');

        if (!drawing || !card || !card.rows.some((row) => Object.keys(row).length))
            return missing();

        return new Response(rowsCsv(card.rows), {
            headers: {
                'Cache-Control': 'no-store',
                'Content-Type': 'text/csv; charset=utf-8',
                'Content-Disposition': `attachment; filename="${card.id}-r${card.revision}.csv"`,
                Link: `<${await citeAs(drawing.page)}>; rel="cite-as"`,
            },
        });
    } catch (error) {
        if (!(error instanceof ComponentError)) throw error;
        if (error.status === 410) {
            return problem({
                status: 410,
                code: 'component_withdrawn',
                detail: 'The component page was withdrawn.',
                retryable: false,
                headers: { 'Cache-Control': 'no-store' },
            });
        }

        if (!error.retryable) {
            return problem({
                status: 502,
                code: error.code,
                detail: 'The component drawing cannot be read.',
                retryable: false,
                headers: { 'Cache-Control': 'no-store' },
            });
        }

        return problem({
            status: 502,
            code: 'transient_unavailable',
            detail: 'The component drawing is unreachable.',
            retryable: true,
        });
    }
};

/** The data of a published share, or the problem in its place, readable from any origin. */
export const componentShareCsv = async (
    ...read: Parameters<typeof shareCsv>
): Promise<Response> => {
    const answer = await shareCsv(...read);

    answer.headers.set('Access-Control-Allow-Origin', '*');
    answer.headers.set('Access-Control-Expose-Headers', 'Link, Retry-After');

    return answer;
};
