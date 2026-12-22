type Fields = Record<string, unknown>;

const isObject = (value: unknown): value is Fields =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The fields of `from` that `into` lacks, keyed by their patch path. A field
 * holding null counts as held, since `setIfMissing` leaves it as it is.
 */
export const missing = (from: Fields, into: Fields, prefix = ''): Fields =>
    Object.entries(from).reduce<Fields>((fields, [field, value]) => {
        const path = `${prefix}${field}`;
        const held = into[field];

        if (field.startsWith('_')) {
            return fields;
        }

        if (held === undefined) {
            return { ...fields, [path]: value };
        }

        return isObject(value) && isObject(held)
            ? { ...fields, ...missing(value, held, `${path}.`) }
            : fields;
    }, {});

/** The fields of document `id` that one of `names` (`<id>.<path>`) covers. */
export const named = (fields: Fields, id: string, names: string[]): Fields =>
    Object.fromEntries(
        Object.entries(fields).filter(([path]) =>
            names.some(
                (name) => `${id}.${path}` === name || `${id}.${path}`.startsWith(`${name}.`),
            ),
        ),
    );
