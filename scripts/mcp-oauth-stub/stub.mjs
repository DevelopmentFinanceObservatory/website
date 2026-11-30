// Stub MCP server for checking how MCP clients handle sign-in (issue #352).
// It answers anonymously, then challenges with a 401 (or ChatGPT's tool-result
// form), and runs a minimal OAuth authorization server that approves anything.
// It is test tooling for docs/design/mcp-oauth.md and is not part of the site.
import { createHash, randomBytes } from 'node:crypto';
import { appendFileSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname } from 'node:path';
import { parseArgs } from 'node:util';

const { values: opts } = parseArgs({
    options: {
        port: { type: 'string', default: '8788' },
        'base-url': { type: 'string' },
        'gate-after': { type: 'string', default: '3' },
        'gate-all': { type: 'boolean', default: false },
        challenge: { type: 'string', default: '401' },
        dcr: { type: 'boolean', default: false },
        'no-metadata': { type: 'boolean', default: false },
        'auto-approve': { type: 'boolean', default: false },
        log: { type: 'string' },
    },
});

const PORT = Number(opts.port);
const GATE_AFTER = Number(opts['gate-after']);
const CHALLENGE = opts.challenge;
if (!['401', 'chatgpt'].includes(CHALLENGE)) {
    throw new Error('--challenge must be 401 or chatgpt');
}
const LOG_PATH =
    opts.log ?? `.tmp/mcp-stub-${new Date().toISOString().replace(/[:.]/g, '-')}.jsonl`;
mkdirSync(dirname(LOG_PATH), { recursive: true });

const state = {
    anonymousCalls: 0,
    codes: new Map(),
    accessTokens: new Map(),
    refreshTokens: new Map(),
};

function log(entry) {
    const line = JSON.stringify({ t: new Date().toISOString(), ...entry });
    console.log(line);
    appendFileSync(LOG_PATH, `${line}\n`);
}

function token(prefix) {
    return `${prefix}-${randomBytes(18).toString('base64url')}`;
}

function baseUrl(req) {
    if (opts['base-url']) return opts['base-url'].replace(/\/$/, '');
    const proto = String(req.headers['x-forwarded-proto'] ?? 'http')
        .split(',')[0]
        .trim();
    return `${proto}://${req.headers.host}`;
}

function readBody(req) {
    return new Promise((resolve) => {
        const chunks = [];
        req.on('data', (chunk) => chunks.push(chunk));
        req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    });
}

function parseBody(raw, contentType) {
    if (!raw) return {};
    try {
        if (String(contentType).includes('application/json')) return JSON.parse(raw);
        return Object.fromEntries(new URLSearchParams(raw));
    } catch {
        return {};
    }
}

const CORS = {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': '*',
    'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
    'access-control-expose-headers': 'WWW-Authenticate, Mcp-Session-Id',
};

function send(res, status, body, headers = {}) {
    const isString = typeof body === 'string';
    res.writeHead(status, {
        ...CORS,
        ...(body === undefined
            ? {}
            : { 'content-type': isString ? 'text/html; charset=utf-8' : 'application/json' }),
        ...headers,
    });
    res.end(body === undefined ? undefined : isString ? body : JSON.stringify(body));
}

function resourceMetadataUrl(base) {
    return `${base}/.well-known/oauth-protected-resource/mcp`;
}

function challengeHeader(base, description) {
    const error = description ? `error="invalid_token", error_description="${description}", ` : '';
    return `Bearer ${error}resource_metadata="${resourceMetadataUrl(base)}", scope="mcp"`;
}

const SIGN_IN_TEXT = 'Free calls used up for today. Sign in with a DFO account to keep going.';

function describeTools(chatgpt) {
    const schemes = chatgpt
        ? { securitySchemes: [{ type: 'noauth' }, { type: 'oauth2', scopes: ['mcp'] }] }
        : {};
    return [
        {
            name: 'ping',
            description: 'Return pong.',
            inputSchema: { type: 'object', properties: {} },
            ...schemes,
        },
        {
            name: 'whoami',
            description: 'Say whether the call is anonymous or signed in.',
            inputSchema: { type: 'object', properties: {} },
            ...schemes,
        },
    ];
}

function handleRpc(message, identity) {
    const { id, method, params } = message;
    const result = (value) => ({ jsonrpc: '2.0', id, result: value });
    switch (method) {
        case 'initialize':
            return result({
                protocolVersion: params?.protocolVersion ?? '2025-06-18',
                capabilities: { tools: {} },
                serverInfo: { name: 'dfo-oauth-stub', version: '0.0.0' },
            });
        case 'server/discover':
            return result({
                supportedVersions: ['2026-07-28', '2025-06-18'],
                capabilities: { tools: {} },
                serverInfo: { name: 'dfo-oauth-stub', version: '0.0.0' },
            });
        case 'ping':
            return result({});
        case 'tools/list':
            return result({ tools: describeTools(CHALLENGE === 'chatgpt') });
        case 'tools/call': {
            const text =
                params?.name === 'whoami'
                    ? identity.kind === 'signed-in'
                        ? `signed in as client ${identity.clientId}`
                        : `anonymous, ${state.anonymousCalls} of ${GATE_AFTER} free calls used`
                    : 'pong';
            return result({ content: [{ type: 'text', text }] });
        }
        default:
            if (id === undefined) return undefined;
            return {
                jsonrpc: '2.0',
                id,
                error: { code: -32601, message: `Method not found: ${method}` },
            };
    }
}

function sendRpc(res, req, payload, headers = {}) {
    const accept = String(req.headers.accept ?? '');
    if (accept.includes('text/event-stream') && !accept.includes('application/json')) {
        res.writeHead(200, { ...CORS, 'content-type': 'text/event-stream', ...headers });
        res.end(`event: message\ndata: ${JSON.stringify(payload)}\n\n`);
        return;
    }
    send(res, 200, payload, headers);
}

async function handleMcp(req, res, base) {
    const raw = await readBody(req);
    const bearer = /^Bearer (.+)$/i.exec(String(req.headers.authorization ?? ''))?.[1];
    const meta = {
        http: req.method,
        path: '/mcp',
        ua: req.headers['user-agent'],
        accept: req.headers.accept,
        protocol: req.headers['mcp-protocol-version'],
        mcpMethod: req.headers['mcp-method'],
        mcpName: req.headers['mcp-name'],
        origin: req.headers.origin,
        forwardedFor: req.headers['x-forwarded-for'],
        bearer: bearer ? `${bearer.slice(0, 12)}…` : null,
    };

    if (req.method === 'GET') {
        log({ ...meta, decision: 'method-not-allowed' });
        return send(res, 405, undefined, { allow: 'POST' });
    }
    if (req.method === 'DELETE') {
        log({ ...meta, decision: 'delete' });
        return send(res, 200);
    }

    let parsed;
    try {
        parsed = JSON.parse(raw);
    } catch {
        log({ ...meta, decision: 'bad-json' });
        return send(res, 400, {
            jsonrpc: '2.0',
            id: null,
            error: { code: -32700, message: 'Parse error' },
        });
    }
    const messages = Array.isArray(parsed) ? parsed : [parsed];
    const methods = messages.map((message) => message.method);
    const clientInfo = messages.find((message) => message.method === 'initialize')?.params
        ?.clientInfo;
    const toolCalls = messages.filter((message) => message.method === 'tools/call');
    Object.assign(meta, { methods, clientInfo, tool: toolCalls[0]?.params?.name });

    let identity = { kind: 'anonymous' };
    if (bearer) {
        const known = state.accessTokens.get(bearer);
        if (!known) {
            log({ ...meta, decision: '401-invalid-token' });
            return send(
                res,
                401,
                { error: 'invalid_token' },
                {
                    'www-authenticate': challengeHeader(base, 'The access token is not valid.'),
                },
            );
        }
        identity = { kind: 'signed-in', clientId: known.clientId };
    } else if (opts['gate-all']) {
        log({ ...meta, decision: '401-gate-all' });
        return send(
            res,
            401,
            {
                jsonrpc: '2.0',
                id: messages[0]?.id ?? null,
                error: { code: -32001, message: SIGN_IN_TEXT },
            },
            {
                'www-authenticate': challengeHeader(base),
            },
        );
    } else if (toolCalls.length > 0) {
        if (state.anonymousCalls >= GATE_AFTER) {
            if (CHALLENGE === 'chatgpt') {
                log({ ...meta, decision: 'challenge-chatgpt-meta' });
                const refusal = {
                    jsonrpc: '2.0',
                    id: toolCalls[0].id,
                    result: {
                        isError: true,
                        content: [{ type: 'text', text: SIGN_IN_TEXT }],
                        _meta: { 'mcp/www_authenticate': [challengeHeader(base)] },
                    },
                };
                return sendRpc(res, req, refusal);
            }
            log({ ...meta, decision: '401-allowance-used' });
            return send(
                res,
                401,
                {
                    jsonrpc: '2.0',
                    id: toolCalls[0].id,
                    error: { code: -32001, message: SIGN_IN_TEXT },
                },
                {
                    'www-authenticate': challengeHeader(base, 'Free calls used up for today.'),
                },
            );
        }
        state.anonymousCalls += toolCalls.length;
    }

    const replies = messages.map((message) => handleRpc(message, identity)).filter(Boolean);
    log({ ...meta, decision: identity.kind, anonymousCalls: state.anonymousCalls });
    if (replies.length === 0) return send(res, 202);
    return sendRpc(res, req, Array.isArray(parsed) ? replies : replies[0]);
}

function protectedResourceMetadata(base) {
    return {
        resource: `${base}/mcp`,
        authorization_servers: [base],
        scopes_supported: ['mcp'],
        bearer_methods_supported: ['header'],
    };
}

function authorizationServerMetadata(base) {
    return {
        issuer: base,
        authorization_endpoint: `${base}/authorize`,
        token_endpoint: `${base}/token`,
        ...(opts.dcr ? { registration_endpoint: `${base}/register` } : {}),
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none'],
        scopes_supported: ['mcp', 'offline_access'],
        client_id_metadata_document_supported: true,
        authorization_response_iss_parameter_supported: true,
    };
}

function redirectKind(redirectUri) {
    try {
        const { hostname, port, protocol } = new URL(redirectUri);
        if (['localhost', '127.0.0.1', '[::1]'].includes(hostname))
            return `loopback:${hostname}:${port || 'none'}`;
        return `${protocol}//${hostname}`;
    } catch {
        return 'invalid';
    }
}

function issueCode(params, base) {
    const code = token('code');
    state.codes.set(code, {
        clientId: params.client_id,
        redirectUri: params.redirect_uri,
        challenge: params.code_challenge,
        resource: params.resource,
    });
    const target = new URL(params.redirect_uri);
    target.searchParams.set('code', code);
    if (params.state) target.searchParams.set('state', params.state);
    target.searchParams.set('iss', base);
    return target.toString();
}

function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

async function handleAuthorize(req, res, url, base) {
    const params =
        req.method === 'POST'
            ? parseBody(await readBody(req), req.headers['content-type'])
            : Object.fromEntries(url.searchParams);
    const meta = {
        http: req.method,
        path: '/authorize',
        clientId: params.client_id,
        clientIdIsUrl: /^https?:\/\//.test(params.client_id ?? ''),
        redirect: redirectKind(params.redirect_uri ?? ''),
        redirectUri: params.redirect_uri,
        resource: params.resource ?? null,
        scope: params.scope ?? null,
        pkce: params.code_challenge_method ?? null,
        hasState: Boolean(params.state),
    };
    if (!params.redirect_uri || !params.client_id) {
        log({ ...meta, decision: 'authorize-bad-request' });
        return send(res, 400, { error: 'invalid_request' });
    }
    if (req.method === 'POST' || opts['auto-approve']) {
        log({ ...meta, decision: 'authorize-approved' });
        return send(res, 302, undefined, { location: issueCode(params, base) });
    }
    log({ ...meta, decision: 'authorize-page' });
    const hidden = Object.entries(params)
        .map(
            ([key, value]) =>
                `<input type="hidden" name="${escapeHtml(key)}" value="${escapeHtml(value)}">`,
        )
        .join('');
    return send(
        res,
        200,
        `<!doctype html><meta charset="utf-8"><title>Stub sign-in</title>` +
            `<h1>Stub sign-in</h1><p>Client <code>${escapeHtml(params.client_id)}</code> asks to use the stub server.</p>` +
            `<form method="post" action="/authorize">${hidden}<button type="submit" id="approve">Approve</button></form>`,
    );
}

function pkceMatches(verifier, challenge) {
    return (
        createHash('sha256')
            .update(verifier ?? '')
            .digest('base64url') === challenge
    );
}

async function handleToken(req, res) {
    const params = parseBody(await readBody(req), req.headers['content-type']);
    const meta = {
        http: req.method,
        path: '/token',
        grant: params.grant_type,
        clientId: params.client_id,
        resource: params.resource ?? null,
        redirectUri: params.redirect_uri,
        hasSecret: Boolean(params.client_secret) || Boolean(req.headers.authorization),
        hasClientAssertion: Boolean(params.client_assertion),
    };
    const issue = (clientId, resource) => {
        const accessToken = token('stub-at');
        const refreshToken = token('stub-rt');
        state.accessTokens.set(accessToken, { clientId, resource });
        state.refreshTokens.set(refreshToken, { clientId, resource });
        return {
            access_token: accessToken,
            token_type: 'Bearer',
            expires_in: 900,
            refresh_token: refreshToken,
            scope: 'mcp',
        };
    };
    if (params.grant_type === 'authorization_code') {
        const entry = state.codes.get(params.code);
        state.codes.delete(params.code);
        if (!entry) {
            log({ ...meta, decision: 'token-bad-code' });
            return send(res, 400, { error: 'invalid_grant' });
        }
        const verified = pkceMatches(params.code_verifier, entry.challenge);
        const redirectMatches = entry.redirectUri === params.redirect_uri;
        if (!verified || !redirectMatches) {
            log({ ...meta, decision: 'token-rejected', pkceVerified: verified, redirectMatches });
            return send(res, 400, { error: 'invalid_grant' });
        }
        log({
            ...meta,
            decision: 'token-issued',
            pkceVerified: true,
            resourceAtAuthorize: entry.resource ?? null,
        });
        return send(res, 200, issue(entry.clientId, entry.resource ?? params.resource), {
            'cache-control': 'no-store',
        });
    }
    if (params.grant_type === 'refresh_token') {
        const entry = state.refreshTokens.get(params.refresh_token);
        state.refreshTokens.delete(params.refresh_token);
        if (!entry) {
            log({ ...meta, decision: 'refresh-rejected' });
            return send(res, 400, { error: 'invalid_grant' });
        }
        log({ ...meta, decision: 'refresh-issued' });
        return send(res, 200, issue(entry.clientId, entry.resource), {
            'cache-control': 'no-store',
        });
    }
    log({ ...meta, decision: 'token-unsupported-grant' });
    return send(res, 400, { error: 'unsupported_grant_type' });
}

async function handleRegister(req, res) {
    const params = parseBody(await readBody(req), 'application/json');
    const clientId = token('dcr');
    log({
        http: req.method,
        path: '/register',
        decision: 'dcr-registered',
        clientId,
        clientName: params.client_name,
        redirectUris: params.redirect_uris,
        authMethod: params.token_endpoint_auth_method,
        grantTypes: params.grant_types,
        applicationType: params.application_type,
    });
    return send(res, 201, {
        client_id: clientId,
        client_id_issued_at: Math.floor(Date.now() / 1000),
        redirect_uris: params.redirect_uris ?? [],
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
    });
}

const server = createServer(async (req, res) => {
    const base = baseUrl(req);
    const url = new URL(req.url, base);
    const { pathname } = url;
    try {
        if (req.method === 'OPTIONS') return send(res, 204);
        if (pathname === '/mcp' || pathname === '/mcp/') return await handleMcp(req, res, base);
        if (pathname === '/authorize') return await handleAuthorize(req, res, url, base);
        if (pathname === '/token' && req.method === 'POST') return await handleToken(req, res);
        if (pathname === '/register' && req.method === 'POST' && opts.dcr)
            return await handleRegister(req, res);
        if (pathname === '/_state')
            return send(res, 200, { anonymousCalls: state.anonymousCalls, options: opts });
        if (pathname === '/_reset' && req.method === 'POST') {
            state.anonymousCalls = 0;
            state.accessTokens.clear();
            state.refreshTokens.clear();
            log({ path: '/_reset', decision: 'reset' });
            return send(res, 200, { ok: true });
        }
        const wellKnown = pathname.startsWith('/.well-known/');
        if (wellKnown && !opts['no-metadata']) {
            if (pathname.startsWith('/.well-known/oauth-protected-resource')) {
                log({
                    http: req.method,
                    path: pathname,
                    decision: 'metadata-resource',
                    ua: req.headers['user-agent'],
                });
                return send(res, 200, protectedResourceMetadata(base));
            }
            if (
                pathname.startsWith('/.well-known/oauth-authorization-server') ||
                pathname.startsWith('/.well-known/openid-configuration')
            ) {
                log({
                    http: req.method,
                    path: pathname,
                    decision: 'metadata-server',
                    ua: req.headers['user-agent'],
                });
                return send(res, 200, authorizationServerMetadata(base));
            }
        }
        log({
            http: req.method,
            path: pathname,
            decision: 'not-found',
            ua: req.headers['user-agent'],
        });
        return send(res, 404, { error: 'not_found' });
    } catch (error) {
        log({ http: req.method, path: pathname, decision: 'error', message: String(error) });
        return send(res, 500, { error: 'server_error' });
    }
});

server.listen(PORT, () => {
    log({ decision: 'listening', port: PORT, logPath: LOG_PATH, options: opts });
});
