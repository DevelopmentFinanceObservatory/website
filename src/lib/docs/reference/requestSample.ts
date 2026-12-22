/**
 * The request body the API reference's Try-it box (DocsTryIt) starts from: a
 * skeleton of the operation's request schema. An object carries its required
 * properties; a value takes its `const`, then its `default`, then its first
 * `enum` value, then an empty value of its type ("" for a string, 0 for a
 * number, false for a boolean, [] for an array). A union (`oneOf` or
 * `anyOf`) takes its first branch that is not `null`, and a discriminated
 * union also sets the discriminator property to that branch's tag, since the
 * API refuses a body without it. `allOf` merges its parts. `$ref` nodes go
 * through `resolve`. Nesting stops at MAX_DEPTH, where a cycle would loop.
 *
 * The skeleton is the fallback: requestExample and requestTarget take the
 * document's own examples first, for the box and the code samples alike.
 *
 * No Next.js or React imports, so `node --test` loads it.
 */

type Schema = Record<string, unknown>;

/** Resolves one `$ref` node to the schema it names; other nodes come back as given. */
export type SchemaResolver = (node: unknown) => unknown;

const MAX_DEPTH = 12;

const isSchema = (value: unknown): value is Schema =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const resolved = (node: unknown, resolve: SchemaResolver): Schema | undefined => {
    let current = node;

    for (let hops = 0; hops < MAX_DEPTH && isSchema(current) && '$ref' in current; hops++) {
        current = resolve(current);
    }

    return isSchema(current) ? current : undefined;
};

const isNull = (schema: Schema | undefined): boolean =>
    schema?.type === 'null' || ('const' in (schema ?? {}) && schema?.const === null);

// The tag of `branch` in a discriminated union: the mapping key that names the
// branch's $ref, else the branch's own `const` or `default` for the property.
const tagOf = (
    discriminator: Schema,
    branch: unknown,
    branchSchema: Schema,
): { property: string; tag: unknown } | undefined => {
    const property = discriminator.propertyName;

    if (typeof property !== 'string') {
        return undefined;
    }

    const ref = isSchema(branch) ? branch.$ref : undefined;
    const mapping = isSchema(discriminator.mapping) ? discriminator.mapping : {};
    const mapped = Object.entries(mapping).find(([, target]) => target === ref)?.[0];

    if (mapped !== undefined) {
        return { property, tag: mapped };
    }

    const own = isSchema(branchSchema.properties) ? branchSchema.properties[property] : undefined;

    if (isSchema(own) && ('const' in own || 'default' in own)) {
        return { property, tag: own.const ?? own.default };
    }

    return undefined;
};

const typeOf = (schema: Schema): string | undefined => {
    const { type } = schema;

    if (Array.isArray(type)) {
        return type.find((item): item is string => typeof item === 'string' && item !== 'null');
    }

    if (typeof type === 'string') {
        return type;
    }

    return isSchema(schema.properties) ? 'object' : undefined;
};

const sampleOf = (node: unknown, resolve: SchemaResolver, depth: number): unknown => {
    const schema = resolved(node, resolve);

    if (!schema || depth > MAX_DEPTH) {
        return null;
    }

    if ('const' in schema) {
        return schema.const;
    }

    if ('default' in schema) {
        return schema.default;
    }

    if (Array.isArray(schema.enum) && schema.enum.length > 0) {
        return schema.enum[0];
    }

    const union = Array.isArray(schema.oneOf)
        ? schema.oneOf
        : Array.isArray(schema.anyOf)
          ? schema.anyOf
          : undefined;

    if (union) {
        const branch = union.find((item) => !isNull(resolved(item, resolve))) ?? union[0];
        const branchSchema = resolved(branch, resolve) ?? {};
        const value = sampleOf(branch, resolve, depth + 1);
        const tag = isSchema(schema.discriminator)
            ? tagOf(schema.discriminator, branch, branchSchema)
            : undefined;

        return tag && isSchema(value) ? { [tag.property]: tag.tag, ...value } : value;
    }

    if (Array.isArray(schema.allOf)) {
        return Object.assign(
            {},
            ...schema.allOf
                .map((part) => sampleOf(part, resolve, depth + 1))
                .filter((part) => isSchema(part)),
        );
    }

    switch (typeOf(schema)) {
        case 'object': {
            const properties = isSchema(schema.properties) ? schema.properties : {};
            const required = Array.isArray(schema.required) ? schema.required : [];

            return Object.fromEntries(
                required
                    .filter((name): name is string => typeof name === 'string')
                    .map((name) => [name, sampleOf(properties[name], resolve, depth + 1)]),
            );
        }
        case 'array':
            return typeof schema.minItems === 'number' && schema.minItems > 0
                ? [sampleOf(schema.items, resolve, depth + 1)]
                : [];
        case 'string':
            return '';
        case 'number':
        case 'integer':
            return 0;
        case 'boolean':
            return false;
        default:
            return null;
    }
};

/** The skeleton body for `schema`, with `$ref` nodes resolved through `resolve`. */
export const requestSample = (schema: unknown, resolve: SchemaResolver): unknown =>
    sampleOf(schema, resolve, 0);

// The value of an Example Object: `dataValue` (OpenAPI 3.2), else `value`.
const exampleValue = (node: unknown, resolve: SchemaResolver): unknown => {
    const example = resolved(node, resolve);

    return example?.dataValue ?? example?.value;
};

// The first entry of an `examples` record (an OpenAPI media or parameter).
const firstNamedExample = (examples: unknown, resolve: SchemaResolver): unknown => {
    const first = isSchema(examples) ? Object.values(examples)[0] : undefined;

    return first === undefined ? undefined : exampleValue(first, resolve);
};

// A JSON Schema's own example: the first of its `examples` array, else its `example`.
const schemaExample = (schema: Schema | undefined): unknown =>
    Array.isArray(schema?.examples) && schema.examples.length > 0
        ? schema.examples[0]
        : schema?.example;

/**
 * The request body for one media type object of a request body: its first
 * named example's value, else its `example`, else its schema's own example
 * (`examples[0]`, then `example`), else the skeleton of its schema
 * (requestSample). The Try-it box and the code samples both start from it.
 */
export const requestExample = (media: unknown, resolve: SchemaResolver): unknown => {
    const object = resolved(media, resolve);

    if (!object) {
        return undefined;
    }

    const schema = resolved(object.schema, resolve);

    return (
        firstNamedExample(object.examples, resolve) ??
        object.example ??
        schemaExample(schema) ??
        requestSample(object.schema, resolve)
    );
};

/**
 * One parameter's example value: its `example`, else its first named
 * example, else its schema's own example (`examples[0]`, then `example`).
 * `undefined` when it has none; an example of `null` counts as none.
 */
export const parameterExample = (parameter: unknown, resolve: SchemaResolver): unknown => {
    const object = resolved(parameter, resolve);

    if (!object) {
        return undefined;
    }

    return (
        object.example ??
        firstNamedExample(object.examples, resolve) ??
        schemaExample(resolved(object.schema, resolve))
    );
};

const asText = (value: unknown): string =>
    typeof value === 'object' && value !== null ? JSON.stringify(value) : String(value);

/**
 * The path and query a request starts from. A path parameter with a
 * non-empty example replaces its `{name}`; one without keeps the placeholder. The query carries
 * each required parameter and each optional one with an example, in order,
 * as `name=value` URL-encoded, with `name=` where a required one has no
 * example and one `name=value` per item of an array. A later parameter with
 * the same name and location replaces an earlier one, as an operation's
 * parameter replaces its path item's.
 */
export const requestTarget = (
    path: string,
    parameters: readonly unknown[],
    resolve: SchemaResolver,
): string => {
    const byKey = new Map<string, Schema>();

    for (const parameter of parameters) {
        const object = resolved(parameter, resolve);

        if (object && typeof object.name === 'string' && typeof object.in === 'string') {
            byKey.set(`${object.in}:${object.name}`, object);
        }
    }

    let target = path;
    const query: string[] = [];

    for (const parameter of byKey.values()) {
        const name = String(parameter.name);
        const value = parameterExample(parameter, resolve);

        if (parameter.in === 'path') {
            const text =
                value === undefined
                    ? ''
                    : Array.isArray(value)
                      ? value.map(asText).join(',')
                      : asText(value);

            if (text !== '') {
                target = target.replaceAll(`{${name}}`, encodeURIComponent(text));
            }
        } else if (parameter.in === 'query' && (value !== undefined || parameter.required)) {
            const values = value === undefined ? [''] : Array.isArray(value) ? value : [value];

            query.push(
                ...values.map(
                    (item) => `${encodeURIComponent(name)}=${encodeURIComponent(asText(item))}`,
                ),
            );
        }
    }

    return query.length > 0 ? `${target}?${query.join('&')}` : target;
};
