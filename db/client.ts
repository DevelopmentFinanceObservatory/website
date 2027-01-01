import pg from 'pg';

// The fields that never quote the refused row, as the message, `detail`, `where` and hint can.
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

// Postgres names a missing object only in its message. The name is no stored value when Postgres
// points at it in the statement (`position`) or refuses an object it has found (`aclcheck_error`).
// Otherwise it can be a param, as in `select $1::regclass`.
const namesObject = ({ code, position, routine }: pg.DatabaseError): boolean =>
    code === '42P01' || code === '42703'
        ? position !== undefined
        : code === '42501' && /^aclcheck_error/.test(routine ?? '');

const NAMES = ['schema', 'table', 'column', 'constraint'] as const;

// The drizzle-orm patch puts this message in its error, so it must have no value in it.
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
 * The driver emits `errorMessage` before any callback, promise or `error` listener, so an error has
 * lost its values before anything can log or store it.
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

export class Pool extends pg.Pool {
    constructor(config?: pg.PoolConfig) {
        super({ ...config, Client });
    }
}
