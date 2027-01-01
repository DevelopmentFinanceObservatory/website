/**
 * `dfo/apis-call`: a module that reads dfo-apis receives each reply through `apisCall`
 * (src/lib/apis/call.ts), where a test run checks it against the contract. A fetch is any function
 * that takes a string URL first and promises an object with `status`, `ok` and `json`. A call whose
 * address starts with `/api/`, alone or after a leading base, passes. The rule cannot see:
 *
 * - a call in a module eslint.config.mjs names, a .mjs script, motion-kit or prototypes;
 * - a call through a value typed `any`, or through `.call`, `.apply` or `Reflect.apply`;
 * - a fetch that takes a `URL` alone, or whose reply type lacks one of the three members;
 * - an imported helper that takes a URL and no request options, if its module is not linted.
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

// One this file defines, whose calls are checked, or an import that takes no request options.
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
