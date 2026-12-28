// Stores the definitions of refs.json files with DFO, for `pnpm register` (register.mts), apart
// from the file walk so a test can feed it definitions.
import type { Client } from '@developmentfinance/client';

import type { Ref } from '../lib/liveRead.ts';

/** The definitions to store, each dataset once, with every dataset a derived definition names as
 *  an input before it. DFO refuses a derived definition whose inputs it does not hold. */
export const inOrder = (refs: readonly Ref[]): Ref[] => {
    const byId = new Map(refs.map((ref) => [ref.dataset, ref]));
    const ordered = new Map<string, Ref>();

    const add = (ref: Ref) => {
        const { inputs } = ref.definition;

        for (const input of Object.values(inputs ?? {})) {
            const held = byId.get(String(input));

            if (held !== undefined && !ordered.has(held.dataset)) {
                add(held);
            }
        }

        ordered.set(ref.dataset, ref);
    };

    refs.forEach(add);

    return [...ordered.values()];
};

/** What `register` did: how many definitions DFO stored, and how many it held already. */
export type Registered = { stored: number; held: number };

/**
 * Posts each definition of `refs` with its id to `POST /v2/datasets`, one at a time. DFO stores a
 * definition whose canonical bytes hash to the id and answers 200 for one it holds, so a run again
 * changes nothing.
 *
 * @throws The refusal of the first definition DFO does not take, as the client raises it, or an
 *  answer that names another dataset.
 */
export const register = async (
    client: Pick<Client, 'request'>,
    refs: readonly Ref[],
): Promise<Registered> => {
    const count: Registered = { stored: 0, held: 0 };

    for (const { dataset, definition } of inOrder(refs)) {
        const response = await client.request('POST', '/datasets', {
            json: { id: dataset, definition },
        });
        const body: unknown = response.json();
        const id = typeof body === 'object' && body !== null && 'id' in body ? body.id : undefined;

        if (![200, 201].includes(response.status) || id !== dataset) {
            throw new Error(
                `DFO answered ${response.status} for ${dataset}, naming ${String(id)}.`,
            );
        }

        count[response.status === 201 ? 'stored' : 'held'] += 1;
    }

    return count;
};
