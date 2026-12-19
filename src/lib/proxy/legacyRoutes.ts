import contract from './route-tombstones.json' with { type: 'json' };

const segments = {
    dataset: /^(?:spec|ops)_[a-f0-9]{32}$/,
    version: /^(?:cv|ocv)_[a-f0-9]{32}$/,
    ops: /^ops_[a-f0-9]{32}$/,
    ocv: /^ocv_[a-f0-9]{32}$/,
    revision: /^[0-9]+$/,
    id: /^[A-Za-z0-9_.-]+$/,
    id2: /^[A-Za-z0-9_.-]+$/,
    digest: /^(?:sha256:)?[a-f0-9]{64}$/,
    ref: /^[A-Za-z0-9_.-]+$/,
};
type Capture = keyof typeof segments;
type Row = (typeof contract.routes)[number];

const capture = /^\{(dataset|version|ops|ocv|revision|id2?|digest|ref)(\+)?\}$/;

type Pattern = { row: Row; pattern: string[] };

const patternsOf = (routes: readonly Row[]): Pattern[] =>
    routes.map((row) => ({ row, pattern: row.path.slice('/api/'.length).split('/') }));

const rows = patternsOf(contract.routes);

const pathParts = (path: string): string[] | null => {
    const prefix = path.startsWith('/api/v1/') ? '/api/v1/' : '/api/';

    if (!path.startsWith(prefix)) return null;

    try {
        const parts = path.slice(prefix.length).split('/').map(decodeURIComponent);

        return parts.some((part) => !part || part === '.' || part === '..' || /[/\\]/.test(part))
            ? null
            : parts;
    } catch {
        return null;
    }
};

const matches = (pattern: string[], parts: string[]): ReadonlyMap<string, string> | null => {
    const wide = pattern.indexOf('{ref+}');
    const extra = parts.length - pattern.length;

    if (extra < 0 || (extra > 0 && wide < 0)) return null;

    const captures = new Map<string, string>();
    let at = 0;

    for (const token of pattern) {
        const positions = token === '{ref+}' ? extra + 1 : 1;
        const values = parts.slice(at, at + positions);
        const parameter = capture.exec(token)?.[1];

        if (parameter && Object.hasOwn(segments, parameter)) {
            const accepts = segments[parameter as Capture];

            if (!values.every((part) => accepts.test(part))) return null;

            captures.set(parameter, values.join('/'));
        } else if (values[0] !== token) {
            return null;
        }

        at += positions;
    }

    return captures;
};

export type LegacyRoute = { row: Row; captures: ReadonlyMap<string, string> };

/** The tombstone row of `routes` that `method` and `pathname` match, as
 *  legacyRoute matches the contract's own table. */
export const tombstoneMatch = (
    routes: readonly Row[],
    method: string,
    pathname: string,
): LegacyRoute | null => match(patternsOf(routes), method, pathname);

export function legacyRoute(method: string, pathname: string): LegacyRoute | null {
    return match(rows, method, pathname);
}

function match(patterns: readonly Pattern[], method: string, pathname: string): LegacyRoute | null {
    const parts = pathParts(pathname);

    if (parts === null) return null;

    const verb = method === 'HEAD' ? 'GET' : method;

    for (const { row, pattern } of patterns) {
        if (!row.methods.includes(verb) || row.except_last?.includes(parts.at(-1) ?? '')) {
            continue;
        }

        const captures = matches(pattern, parts);

        if (captures !== null) return { row, captures };
    }

    return null;
}
