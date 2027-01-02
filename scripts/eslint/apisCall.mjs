/**
 * `dfo/apis-call`: a module that reads dfo-apis receives each reply through `apisCall`
 * (src/lib/apis/call.ts), where a test run checks it against the contract.
 *
 * The rule refuses a direct call of any fetch: the global, a parameter, a property or an import,
 * whatever its name. It reads the callee's type, so it needs type information. A fetch is a
 * function that takes a string URL first and promises an object with `status`, `ok` and `json`.
 * A function the same file defines is no fetch of its own, since the calls in its body are
 * checked, and neither is an imported one that takes a URL and no request options. A call whose
 * address starts with `/api/`, alone or after a leading base, reaches no contract path and passes.
 *
 * It covers the .ts and .tsx modules of src, db and scripts, tests aside, less the ones
 * eslint.config.mjs names. It cannot see:
 *
 * - a call in one of those named modules, a .mjs script, motion-kit or prototypes;
 * - a call through a value typed `any`, or through `.call`, `.apply` or `Reflect.apply`;
 * - a fetch that takes a `URL` alone, or whose reply type lacks `ok`, `status` or `json`, as
 *   undici's `request` does;
 * - an imported helper that takes a URL and no request options, where the module that defines it
 *   is not linted.
 */
import ts from 'typescript';

const REPLY_MEMBERS = ['status', 'ok', 'json'];

const isFetch = (checker, type) =>
    checker
        .getNonNullableType(type)
        .getCallSignatures()
        .some((signature) => {
            const [url] = signature.getParameters();
            const promised = signature.getReturnType();
            const reply = checker.getAwaitedType(promised);

            return (
                url !== undefined &&
                checker.isTypeAssignableTo(checker.getStringType(), checker.getTypeOfSymbol(url)) &&
                reply !== undefined &&
                reply !== promised &&
                REPLY_MEMBERS.every((name) => reply.getProperty(name) !== undefined)
            );
        });

const isFunction = (node) =>
    node !== undefined &&
    (ts.isFunctionDeclaration(node) || ts.isArrowFunction(node) || ts.isFunctionExpression(node));

// Whether the callee names a function of the project that is no fetch: one this file defines,
// whose own calls are checked, or an imported one that takes no request options.
const isOwnFunction = (checker, callee) => {
    if (!ts.isIdentifier(callee)) return false;

    let symbol = checker.getSymbolAtLocation(callee);

    if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);

    const declaration = symbol?.valueDeclaration;
    const body =
        declaration && ts.isVariableDeclaration(declaration)
            ? declaration.initializer
            : declaration;

    return (
        isFunction(body) &&
        (declaration.getSourceFile() === callee.getSourceFile() || body.parameters.length < 2)
    );
};

// Whether the call names one of the site's own `/api/` routes or a v1 route on its face: a string
// or template that starts with `/api/`, or a template with it after a leading base.
const namesApiRoute = ([url]) => {
    if (url?.type === 'Literal') return String(url.value).startsWith('/api/');
    if (url?.type !== 'TemplateLiteral') return false;

    const [head, next] = url.quasis.map(({ value }) => value.cooked);

    return (head || next || '').startsWith('/api/');
};

const apisCall = {
    meta: {
        type: 'problem',
        messages: {
            direct: 'Call this fetch through apisCall (src/lib/apis/call.ts), so a test run checks the reply against the contract.',
        },
        schema: [],
    },
    create(context) {
        const { program, esTreeNodeToTSNodeMap } = context.sourceCode.parserServices ?? {};

        if (!program) throw new Error('dfo/apis-call needs type information (projectService).');

        const checker = program.getTypeChecker();

        return {
            CallExpression(node) {
                const callee = esTreeNodeToTSNodeMap.get(node.callee);

                if (
                    !namesApiRoute(node.arguments) &&
                    isFetch(checker, checker.getTypeAtLocation(callee)) &&
                    !isOwnFunction(checker, callee)
                ) {
                    context.report({ node: node.callee, messageId: 'direct' });
                }
            },
        };
    },
};

export const dfoPlugin = { rules: { 'apis-call': apisCall } };
