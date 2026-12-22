import { failureText, quotesValues } from './failure.ts';

// The methods the consoles of Node and of the edge runtime format a value
// with, by registered name, so this module loads in both.
const NODE_INSPECT = Symbol.for('nodejs.util.inspect.custom');
const EDGE_INSPECT = Symbol.for('edge-runtime.inspect.custom');

type Inspect = (this: Error, ...args: unknown[]) => unknown;

/**
 * Makes the console print an error that can quote a stored value (a database,
 * query or parser error, or one with such a cause) as failureText has it,
 * wherever the error sits in what is logged. That covers the errors Next.js
 * and the libraries log. Every other error prints as it did.
 *
 * It cannot see an error's text once it is part of a string. Take that text
 * from failureLine or messageOrFailure.
 */
export const hideQuotedValues = (): void => {
    const methods = Error.prototype as unknown as Partial<Record<symbol, Inspect>>;

    for (const name of [NODE_INSPECT, EDGE_INSPECT]) {
        // Next.js sets a method of its own under each name.
        const before = methods[name];

        if (name === EDGE_INSPECT && !before) {
            continue;
        }

        Object.defineProperty(Error.prototype, name, {
            configurable: true,
            writable: true,
            value(this: Error, ...args: unknown[]) {
                if (quotesValues(this)) {
                    return failureText(this);
                }

                // Node gives an error that answers itself its own format.
                return before ? before.apply(this, args) : this;
            },
        });
    }
};
