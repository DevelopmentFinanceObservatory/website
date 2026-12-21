/**
 * The reply check: every reply a test serves for a `/v2`, `/v` or `/internal`
 * path the contract declares, or any path under `/v2` and
 * `/internal/presentation`, is checked against the pinned strict contract
 * (src/lib/search/v2/test/fixtures/contract-openapi.strict.json) by operation
 * and status.
 *
 * `check` finds the operation by path template (the template with the most
 * literal segments wins), then checks the status against the operation's
 * declared responses, the content type against that status's `content`, a
 * JSON body (`application/json` or any `+json` type) against its schema under
 * JSON Schema 2020-12, and the declared response headers: present when the
 * contract marks them `required`, and matching their schema when present. A
 * `default` response covers statuses of 400 and above only. A path in scope
 * that no template matches is a violation at any status.
 *
 * It leaves unchecked the query string, bodies of other media types, a body
 * whose read fails, and every event of an event stream, `POST
 * /v2/search/resolve`'s answers among them: the contract gives
 * `text/event-stream` no schema but a string. It checks nothing of
 * `/internal/components/*` or of any other path out of scope.
 *
 * The check runs where the code under test receives a reply. `apisCall`
 * (src/lib/apis/call.ts) hands every reply of the modules that read dfo-apis
 * to `observeReply`, which replyCheck.ts installs in each test process, so a
 * double needs no wrapping. `checkedServer(handler)` wraps a node:http handler
 * whose caller runs in another process: the built site of e2e/studio-replay.
 * `contractExempt(reply, why)` marks one reply that breaks the contract on
 * purpose.
 *
 * `DFO_V2_REPLY_CHECK` picks the mode: `enforce` (unset) rejects the call and
 * fails the test file, `report` appends each violation as a JSON line to
 * `DFO_V2_REPLY_REPORT`, and `off` checks nothing. In `enforce` a violation
 * the code under test swallows still sets the file's exit code. With
 * `DFO_V2_REPLY_AUDIT=1`, `report` checks exempt replies too and names each
 * one's reason, and a reply that breaks nothing under its exemption is
 * reported as `needless_exemption`.
 */
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { appendFileSync, readFileSync } from 'node:fs';
import type { IncomingMessage, RequestListener, ServerResponse } from 'node:http';
import { createRequire } from 'node:module';
import { after } from 'node:test';

import type { Ajv2020, ValidateFunction } from 'ajv/dist/2020.js';

import type { CallObserver } from '../apis/call.ts';

type Json = Record<string, unknown>;

export type Violation = {
    operation: string;
    method: string;
    path: string;
    status: number;
    kind: string;
    detail: string;
};

const STRICT = new URL('../search/v2/test/fixtures/contract-openapi.strict.json', import.meta.url);
// A path under one of these that matches no template is itself a violation.
const SCOPES = ['/v2', '/internal/presentation'];
const METHODS = new Set(['get', 'put', 'post', 'delete', 'patch', 'head', 'options']);
const MAX_BODY_ERRORS = 5;

// Headers the site reads or passes back. A reply leaves one out only where its operation does not
// declare it, though the contract marks none required.
const READ_HEADERS = new Set([
    'cache-control',
    'location',
    'www-authenticate',
    'retry-after',
    'accept-post',
    'accept-patch',
    'vary',
    'deprecation',
    'sunset',
]);

// TODO(pin move): delete REMOVED_MEMBERS and removedMembers once the strict copy closes Component
// and Node. At the current pin both are open where a response names them, so the members dfo-apis
// removed still validate. `payload.chart` stays on the /internal/presentation drawings.
const REMOVED_MEMBERS: Record<string, { items: 'self' | 'items'; members: string[][] }> = {
    createComponent: { items: 'self', members: [['cite'], ['payload', 'chart']] },
    getComponent: { items: 'self', members: [['cite'], ['payload', 'chart']] },
    reviseComponent: { items: 'self', members: [['cite'], ['payload', 'chart']] },
    listComponents: { items: 'items', members: [['cite'], ['payload', 'chart']] },
    getNodes: { items: 'items', members: [['detail']] },
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

/** The removed members `body` of operation `id` still carries, as JSON pointers. */
const removedMembers = (id: string, body: unknown): string[] => {
    const rule = REMOVED_MEMBERS[id];

    if (!rule || !isRecord(body)) return [];

    const items = Array.isArray(body.items) ? body.items : [];
    const holders: [string, unknown][] =
        rule.items === 'self'
            ? [
                  ['', body],
                  ...items.map((item, index): [string, unknown] => [`/items/${index}`, item]),
              ]
            : items.map((item, index): [string, unknown] => [`/items/${index}`, item]);
    const found: string[] = [];

    for (const [at, holder] of holders) {
        for (const member of rule.members) {
            let current: unknown = holder;

            for (const step of member) current = isRecord(current) ? current[step] : undefined;
            if (current !== undefined) found.push(`${at}/${member.join('/')}`);
        }
    }

    return found;
};

type Template = { template: string; regex: RegExp; literal: number; length: number };

const templatesOf = (paths: Record<string, Json>): Template[] =>
    Object.keys(paths)
        .map((template) => {
            const segments = template.split('/').filter(Boolean);
            const pattern = template
                .split('/')
                .map((part) =>
                    /^\{[^/]+\}$/.test(part)
                        ? '[^/]+'
                        : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
                )
                .join('/');

            return {
                template,
                regex: new RegExp(`^${pattern}$`),
                literal: segments.filter((part) => !part.startsWith('{')).length,
                length: segments.length,
            };
        })
        .toSorted((a, b) => b.literal - a.literal || b.length - a.length);

type Contract = {
    document: { paths: Record<string, Json>; components: Json };
    ajv: Ajv2020;
    templates: Template[];
    commonCodes: string[];
};

let held: Contract | undefined;

// Read at the first reply that could be in scope: the setup loads this module in every test file,
// and most of them read no contract path.
const contract = (): Contract => {
    if (held) return held;

    const load = createRequire(import.meta.url);
    const { Ajv2020: Ajv } = load('ajv/dist/2020.js') as { Ajv2020: typeof Ajv2020 };
    const addFormats = load('ajv-formats') as (ajv: Ajv2020) => void;
    const document = JSON.parse(readFileSync(STRICT, 'utf8')) as Contract['document'] & {
        'x-common-problem-codes'?: { codes?: string[] };
    };
    const ajv = new Ajv({ strict: false, allErrors: true });

    addFormats(ajv);
    ajv.addSchema(document, 'contract');
    held = {
        document,
        ajv,
        templates: templatesOf(document.paths),
        commonCodes: document['x-common-problem-codes']?.codes ?? [],
    };

    return held;
};

const escapePointer = (part: string): string => part.replace(/~/g, '~0').replace(/\//g, '~1');

const matchTemplate = (path: string): string | null =>
    contract().templates.find(({ regex }) => regex.test(path))?.template ?? null;

/** Whether a reply to `path` is checked: it matches a template of the
 *  contract (`/v2`, `/v` and `/internal` paths) or sits under `SCOPES`. */
export const inScope = (path: string): boolean =>
    /^\/(?:v2|v|internal)(?:\/|$)/.test(path) &&
    (matchTemplate(path) !== null ||
        SCOPES.some((scope) => path === scope || path.startsWith(`${scope}/`)));

// A node and the JSON pointer it sits at, following local $refs.
const resolve = (node: Json, pointer: string): { node: Json; pointer: string } => {
    let current = node;
    let at = pointer;

    while (typeof current.$ref === 'string' && current.$ref.startsWith('#/')) {
        at = current.$ref;
        current = current.$ref
            .slice(2)
            .split('/')
            .reduce<Json>(
                (target, part) => target[part.replace(/~1/g, '/').replace(/~0/g, '~')] as Json,
                contract().document as unknown as Json,
            );
    }

    return { node: current, pointer: at };
};

const validators = new Map<string, ValidateFunction>();

const validatorAt = (pointer: string): ValidateFunction => {
    let found = validators.get(pointer);

    if (!found) {
        found = contract().ajv.compile({ $ref: `contract${pointer}` });
        validators.set(pointer, found);
    }

    return found;
};

const mediaOf = (headers: Headers): string | null =>
    headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() ?? null;

const isJson = (media: string): boolean => media === 'application/json' || media.endsWith('+json');

const explain = (validate: ValidateFunction): string[] =>
    (validate.errors ?? [])
        .slice(0, MAX_BODY_ERRORS)
        .map((error) => `${error.instancePath || '/'} ${error.message ?? error.keyword}`);

/**
 * Every way a reply of `status`, `headers` and `body` (null when unread) to
 * `method path` breaks the strict contract.
 */
export const check = (
    method: string,
    path: string,
    status: number,
    headers: Headers,
    body: string | null,
): Violation[] => {
    const verb = method.toLowerCase();
    const found = (operation: string, kind: string, detail: string): Violation => ({
        operation,
        method: verb.toUpperCase(),
        path,
        status,
        kind,
        detail,
    });
    const template = matchTemplate(path);

    if (template === null) {
        return inScope(path) ? [found('', 'undeclared_path', `no template matches ${path}`)] : [];
    }

    const item = contract().document.paths[template] as Json;
    const operation = (item[verb] ?? (verb === 'head' ? item.get : undefined)) as Json | undefined;

    if (!operation || !METHODS.has(verb)) {
        return status === 405 ? [] : [found(template, 'undeclared_method', verb.toUpperCase())];
    }

    const id = String(operation.operationId ?? template);
    const responses = operation.responses as Json;
    const key =
        String(status) in responses
            ? String(status)
            : `${String(status)[0]}XX` in responses
              ? `${String(status)[0]}XX`
              : status >= 400 && 'default' in responses
                ? 'default'
                : null;

    if (key === null) {
        return [found(id, 'undeclared_status', `declared: ${Object.keys(responses).join(', ')}`)];
    }

    const violations: Violation[] = [];

    if (key === 'default') {
        violations.push(
            found(
                id,
                'undeclared_status',
                `only default matches; declared: ${Object.keys(responses).join(', ')}`,
            ),
        );
    }

    const methodKey = item[verb] ? verb : 'get';
    const entry = resolve(
        responses[key] as Json,
        `#/paths/${escapePointer(template)}/${methodKey}/responses/${escapePointer(key)}`,
    );

    for (const [name, raw] of Object.entries((entry.node.headers ?? {}) as Json)) {
        const spec = resolve(raw as Json, `${entry.pointer}/headers/${escapePointer(name)}`);
        const value = headers.get(name);

        if (value === null) {
            if (spec.node.required || READ_HEADERS.has(name.toLowerCase())) {
                violations.push(found(id, 'missing_header', name));
            }
            continue;
        }

        if (!spec.node.schema) continue;

        const schema = resolve(spec.node.schema as Json, `${spec.pointer}/schema`);
        const instance =
            schema.node.type === 'integer' && /^-?\d+$/.test(value) ? Number(value) : value;
        const validate = validatorAt(schema.pointer);

        if (!validate(instance)) {
            violations.push(
                found(
                    id,
                    'header_value',
                    `${name}: ${value} fails ${explain(validate).join('; ')}`,
                ),
            );
        }
    }

    const content = (entry.node.content ?? {}) as Json;
    const media = mediaOf(headers);

    if (Object.keys(content).length === 0) {
        if (body) {
            violations.push(
                found(
                    id,
                    'undeclared_content',
                    `${media ?? 'no content type'}, ${body.length} bytes`,
                ),
            );
        }

        return violations;
    }

    // A HEAD carries no body. On any other method a declared body must come.
    if (verb === 'head') return violations;

    if (body === '' || media === null) {
        violations.push(
            found(
                id,
                body === '' ? 'empty_body' : 'content_type',
                `none sent; declared: ${Object.keys(content).join(', ')}`,
            ),
        );

        return violations;
    }

    const declaredMedia =
        media in content
            ? media
            : `${media.split('/')[0]}/*` in content
              ? `${media.split('/')[0]}/*`
              : '*/*' in content
                ? '*/*'
                : null;

    if (declaredMedia === null) {
        violations.push(
            found(id, 'content_type', `${media}; declared: ${Object.keys(content).join(', ')}`),
        );

        return violations;
    }

    const declared = content[declaredMedia] as Json;

    if (body === null || !isJson(media) || !declared.schema) return violations;

    let instance: unknown;

    try {
        instance = JSON.parse(body);
    } catch (error) {
        violations.push(found(id, 'body_not_json', String(error)));

        return violations;
    }

    const validate = validatorAt(`${entry.pointer}/content/${escapePointer(declaredMedia)}/schema`);

    if (!validate(instance)) {
        for (const detail of explain(validate)) violations.push(found(id, 'body_schema', detail));
    }

    for (const pointer of removedMembers(id, instance)) {
        violations.push(found(id, 'removed_member', pointer));
    }

    if (status >= 400 && isRecord(instance)) {
        const codes = new Set([
            ...((operation['x-problem-codes'] as string[]) ?? []),
            ...contract().commonCodes,
        ]);

        if (typeof instance.code === 'string' && !codes.has(instance.code)) {
            violations.push(
                found(id, 'problem_code', `${instance.code} is not one of the codes ${id} raises`),
            );
        }

        if (instance.status !== status) {
            violations.push(found(id, 'problem_status', `body says ${String(instance.status)}`));
        }
    }

    return violations;
};

// The replies a test marked as deliberate breaks, with their reasons.
const exempt = new WeakMap<object, string>();

// Carries a server double's exemption over the socket, since the client receives another object.
// `apisCall` sees the reply before the site picks the headers it passes on.
const EXEMPT_HEADER = 'x-dfo-reply-exempt';

/** Marks `reply` as one the check skips: an unknown status, a malformed body, a reply another
 *  service would send. `reason` says which. A server double marks its ServerResponse before it
 *  writes the head. */
export const contractExempt = <T extends Response | ServerResponse>(
    reply: T,
    reason: string,
): T => {
    assert.ok(reason.trim().length > 0, 'an exempt reply names its reason');
    exempt.set(reply, reason);

    if (!(reply instanceof Response)) {
        assert.ok(!reply.headersSent, 'a server double is marked before its head is written');
        reply.setHeader(EXEMPT_HEADER, encodeURIComponent(reason));
    }

    return reply;
};

const reasonOf = (reply: Response): string | undefined => {
    const sent = reply.headers.get(EXEMPT_HEADER);

    return exempt.get(reply) ?? (sent === null ? undefined : decodeURIComponent(sent));
};

type Mode = 'off' | 'report' | 'enforce';

const mode = (): Mode => {
    const value = process.env.DFO_V2_REPLY_CHECK ?? 'enforce';

    assert.ok(
        value === 'off' || value === 'report' || value === 'enforce',
        `DFO_V2_REPLY_CHECK must be off, report or enforce, not ${value}`,
    );

    return value;
};

const testFile = (): string =>
    process.argv.find((arg) => /\.test\.[cm]?ts$/.test(arg))?.replace(`${process.cwd()}/`, '') ??
    'unknown';

const unreported: Violation[] = [];

/** The violations `enforce` holds for the end of the file, cleared:
 *  for the check's own tests, which break the contract on purpose. */
export const drainViolations = (): Violation[] => unreported.splice(0);

// A violation the code under test caught and swallowed still fails the file. This sets the exit
// code in place of throwing, since a throwing root hook skips the hooks after it, which close the
// servers a test file opened, and the file then never exits.
const failFile = (): void => {
    if (unreported.length === 0) return;

    console.error(
        'replies a test served break the v2 contract:',
        JSON.stringify(drainViolations()),
    );
    process.exitCode = 1;
};

// The runner's own process loads the setup too, and holds no tests.
if (!process.execArgv.includes('--test')) {
    after(failFile);
    // A body read off a socket can settle after the hook.
    process.on('exit', failFile);
}

// Records `found` as the mode says, and throws in `enforce`. `reason` is the exemption of the
// reply, set in an audit alone.
const settle = (found: Violation[], reason?: string): void => {
    if (found.length === 0) return;

    if (mode() === 'enforce') {
        unreported.push(...found);
        throw new assert.AssertionError({
            message: `the reply breaks the v2 contract: ${JSON.stringify(found)}`,
        });
    }

    const target = process.env.DFO_V2_REPLY_REPORT;

    assert.ok(target, 'report mode needs DFO_V2_REPLY_REPORT, the file to append to');

    for (const violation of found) {
        const line = { file: testFile(), ...violation, ...(reason ? { exempt: reason } : {}) };

        appendFileSync(target, `${JSON.stringify(line)}\n`);
    }
};

const pathOf = (url: string): string => new URL(url, 'http://test.invalid').pathname;

// Whether to check a reply exempt for `reason`: never, except in an audit.
const covers = (reason: string | undefined): boolean => {
    if (mode() === 'off') return false;

    const audit = process.env.DFO_V2_REPLY_AUDIT === '1';

    assert.ok(!audit || mode() === 'report', 'DFO_V2_REPLY_AUDIT needs DFO_V2_REPLY_CHECK=report');

    return reason === undefined || audit;
};

// `check`, plus a line for an exemption that hides nothing.
const judge = (
    [method, path, status, headers, body]: Parameters<typeof check>,
    reason: string | undefined,
): Violation[] => {
    const found = check(method, path, status, headers, body);

    return reason !== undefined && found.length === 0
        ? [{ operation: '', method, path, status, kind: 'needless_exemption', detail: reason }]
        : found;
};

// The body of `reply` from a clone, or null for an event stream, which stays unread, and for a
// body whose read fails, which the code under test meets itself.
const bodyOf = async (reply: Response): Promise<string | null> => {
    if (reply.body === null) return '';
    if (mediaOf(reply.headers) === 'text/event-stream') return null;

    return reply
        .clone()
        .text()
        .catch(() => null);
};

/** Checks one `reply` to `method url`. A reply off a socket is checked for all but its body before
 *  the caller gets it, and for its body when that has come, so the check holds back no reply whose
 *  body is slow. */
const checkReply = async (method: string, url: string, reply: Response): Promise<void> => {
    const path = pathOf(url);
    const reason = reasonOf(reply);

    if (!covers(reason) || !inScope(path)) return;

    const { status, headers } = reply;

    if (reply.bodyUsed) {
        const detail = 'the body was read before the call that receives it, so it goes unchecked';

        settle([{ operation: '', method, path, status, kind: 'body_used', detail }], reason);

        return;
    }

    // `fetch` names the URL of a reply it made; a constructed Response has none.
    if (reply.url === '') {
        settle(judge([method, path, status, headers, await bodyOf(reply)], reason), reason);

        return;
    }

    const head = check(method, path, status, headers, null);
    const body = bodyOf(reply);

    void body
        .then((text) =>
            settle(judge([method, path, status, headers, text], reason).slice(head.length), reason),
        )
        .catch(() => {
            // Recorded: `failFile` reports it.
        });
    settle(head, reason);
};

// The replies checked within the call being made. A wrapper's last reply reaches its caller's
// `apisCall` as well, whose arguments may name another path than the one that answered, so the
// innermost call's check stands for the calls around it, and for no other call.
const nested = new AsyncLocalStorage<Set<unknown>>();

/** The observer replyCheck.ts installs in `apisCall`: `checkReply` on a call's arguments and its
 *  reply, unless a call made inside it checked that reply. */
export const observeReply: CallObserver = async ([input, init], send) => {
    const request = input instanceof Request ? input : null;
    const url = request?.url ?? String(input);
    const method = (init as RequestInit | undefined)?.method ?? request?.method ?? 'GET';
    const around = nested.getStore();
    const within = new Set<unknown>();
    const reply = await nested.run(within, send);

    around?.add(reply);

    if (within.has(reply)) return reply;

    if (reply instanceof Response) {
        await checkReply(method, url, reply);
    } else if (mode() !== 'off' && inScope(pathOf(url))) {
        settle([
            {
                operation: '',
                method,
                path: pathOf(url),
                status: 0,
                kind: 'not_a_response',
                detail: 'the double is no Response, so nothing of it can be checked',
            },
        ]);
    }

    return reply;
};

/** `handler` with every reply it writes to a v2 path checked when it ends, for a server whose
 *  caller runs in another process. A violation in `enforce` fails the file. */
export const checkedServer =
    (handler: RequestListener): RequestListener =>
    (req: IncomingMessage, res: ServerResponse) => {
        const chunks: Buffer[] = [];
        const written = new Headers();
        const writeHead = res.writeHead.bind(res) as (...args: unknown[]) => ServerResponse;
        const write = res.write.bind(res) as (...args: unknown[]) => boolean;
        const end = res.end.bind(res) as (...args: unknown[]) => ServerResponse;
        const keep = (chunk: unknown) => {
            if (typeof chunk === 'string' || chunk instanceof Uint8Array) {
                chunks.push(Buffer.from(chunk));
            }
        };

        res.writeHead = ((status: number, ...rest: unknown[]) => {
            const given = rest.find((arg) => typeof arg === 'object' && arg !== null);

            for (const [name, value] of Object.entries((given ?? {}) as Record<string, unknown>)) {
                if (value !== undefined) written.set(name, String(value));
            }

            return writeHead(status, ...rest);
        }) as typeof res.writeHead;
        res.write = ((chunk: unknown, ...rest: unknown[]) => {
            keep(chunk);

            return write(chunk, ...rest);
        }) as typeof res.write;
        res.end = ((chunk?: unknown, ...rest: unknown[]) => {
            if (typeof chunk !== 'function') keep(chunk);

            const path = pathOf(req.url ?? '/');

            const reason = exempt.get(res);

            if (covers(reason) && inScope(path)) {
                const headers = new Headers(written);

                for (const [name, value] of Object.entries(res.getHeaders())) {
                    if (value !== undefined) headers.set(name, String(value));
                }

                try {
                    settle(
                        judge(
                            [
                                req.method ?? 'GET',
                                path,
                                res.statusCode,
                                headers,
                                Buffer.concat(chunks).toString('utf8'),
                            ],
                            reason,
                        ),
                        reason,
                    );
                } catch {
                    // Recorded: `failFile` reports it, and the reply still goes out.
                }
            }

            return end(chunk, ...rest);
        }) as typeof res.end;

        return handler(req, res);
    };
