import pg from 'pg';

// What a refused statement's error keeps. Postgres quotes the refused row in
// its message, `detail` and `where`, and a hint or an inner query can quote it.
const KEPT = [
    'name',
    'length',
    'severity',
    'code',
    'schema',
    'table',
    'column',
    'dataType',
    'constraint',
    'position',
    'file',
    'line',
    'routine',
];

// Postgres names a missing table or column, and what a role may not use, in its
// message alone. The name is no stored value when Postgres points at it in the
// statement (`position`) or refuses an object it has found (`aclcheck_error`).
// Without those it can be a param, as in `select $1::regclass`.
const namesObject = ({ code, position, routine }: pg.DatabaseError): boolean =>
    code === '42P01' || code === '42703'
        ? position !== undefined
        : code === '42501' && /^aclcheck_error/.test(routine ?? '');

const NAMES = ['schema', 'table', 'column', 'constraint'] as const;

// Rewrites `error` in place: its message becomes the code and the names, and
// every field that can quote a value goes. The drizzle-orm patch puts this
// message in its own error, so it must hold no value.
const dropValues = (error: pg.DatabaseError): void => {
    const { message } = error;

    for (const key of Object.getOwnPropertyNames(error)) {
        if (!KEPT.includes(key)) {
            Reflect.deleteProperty(error, key);
        }
    }

    Object.defineProperty(error, 'message', {
        configurable: true,
        writable: true,
        value: [
            `Postgres error ${error.code}`,
            ...(namesObject(error) ? [message] : []),
            ...NAMES.flatMap((name) => (error[name] ? [`${name} "${error[name]}"`] : [])),
        ].join(', '),
    });
    // The stack opens with the message.
    Error.captureStackTrace(error);
};

/**
 * The `pg` client every connection of the site uses. The driver hands each
 * error Postgres sends to the connection's `errorMessage` event before any
 * callback, promise or `error` listener, so the error has lost its values by
 * the time anything can log, store or report it.
 */
export class Client extends pg.Client {
    constructor(config?: string | pg.ClientConfig) {
        super(config);
        (this as unknown as { connection: NodeJS.EventEmitter }).connection.on(
            'errorMessage',
            dropValues,
        );
    }
}

/** A pool of those clients. */
export class Pool extends pg.Pool {
    constructor(config?: pg.PoolConfig) {
        super({ ...config, Client });
    }
}
