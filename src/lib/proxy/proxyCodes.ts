/**
 * The codes the website proxy raises itself, which the API's registry lacks, so
 * src/app/codes/[code]/route.ts answers here before it forwards. The body has the shape of the
 * API's code registry entry.
 *
 * `proxy-codes.json` is the client contract's file of the same name, copied from apis at the commit
 * in `contract-source.json`.
 *
 * Kept apart from the route so `node --test` can load it.
 */
import { TITLES } from './problem.ts';
import contract from './proxy-codes.json' with { type: 'json' };

type CodeRegistryEntry = {
    code: string;
    classification: 'refusal';
    definition: string;
    mappings: [];
    title: string;
    detail: null;
};

const isProblemStatus = (status: number): status is keyof typeof TITLES => status in TITLES;

const entry = ({ code, status, condition }: (typeof contract.codes)[number]): CodeRegistryEntry => {
    if (!isProblemStatus(status)) {
        throw new Error(`proxy-codes.json gives ${code} the status ${status}, which has no title`);
    }

    return {
        code,
        classification: 'refusal',
        definition: condition,
        mappings: [],
        title: TITLES[status],
        detail: null,
    };
};

const ENTRIES: ReadonlyMap<string, CodeRegistryEntry> = new Map(
    contract.codes.map((proxyCode) => [proxyCode.code, entry(proxyCode)]),
);

export const proxyCodeEntry = (code: string): CodeRegistryEntry | undefined => ENTRIES.get(code);
