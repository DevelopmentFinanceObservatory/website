import { Connector } from '@google-cloud/cloud-sql-connector';
import { BigQuery, Table } from '@google-cloud/bigquery';
import { Client, DatabaseError } from 'pg';

/**
 * Preloaded (`node --import`) into a job's process by job-errors.test.ts, in
 * place of its database, BigQuery and dfo-apis. Every statement and query
 * fails with an error that quotes FAULT_MARKER as Postgres quotes a row it
 * refused. With FAULT_UNCAUGHT set they never answer, and the error is
 * thrown where nothing catches it.
 */
const marker = process.env.FAULT_MARKER ?? '';

const fault = (): Error =>
    Object.assign(
        new DatabaseError(
            `invalid input syntax for type json: "${marker}"\n    at ${marker}`,
            1,
            'error',
        ),
        {
            severity: 'ERROR',
            code: '23505',
            detail: `Key (email)=(${marker}) already exists.`,
            hint: marker,
            where: `JSON data, line 1: ${marker}`,
            schema: 'public',
            table: 'fault_table',
            column: 'fault_column',
            constraint: 'fault_constraint',
        },
    );

let thrown = false;

const fail = (): Promise<never> => {
    if (!process.env.FAULT_UNCAUGHT) {
        return Promise.reject(fault());
    }

    if (!thrown) {
        thrown = true;
        setTimeout(() => {
            throw fault();
        });
    }

    return new Promise(() => {});
};

type Callback = (error: Error | null) => void;

const answers =
    (work: () => Promise<unknown>) =>
    (...args: unknown[]): unknown => {
        const callback = args.at(-1);

        if (typeof callback !== 'function') {
            return work();
        }

        void work().then(() => (callback as Callback)(null), callback as Callback);
    };

Object.assign(Client.prototype, {
    connect: answers(async () => {}),
    query: answers(fail),
    end: answers(async () => {}),
});
Object.assign(Connector.prototype, { getOptions: async () => ({ stream: () => null }) });
Object.assign(Table.prototype, { exists: fail, getMetadata: fail });
Object.assign(BigQuery.prototype, { query: fail });

// dfo-apis' answers to the card creation the local round trip starts with.
globalThis.fetch = async () =>
    Response.json({
        definition: { identity: { shape: { id: 'sv' } } },
        component_id: 'cmp_1',
        revision: 1,
    });
