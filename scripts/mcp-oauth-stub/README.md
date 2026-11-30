# MCP sign-in stub

`stub.mjs` is a throwaway MCP server for checking how MCP clients handle sign-in before the real work in [#176][issue] starts. It is test tooling for `docs/design/mcp-oauth.md` ("Verification before the build") and is not part of the site.

It answers anonymously until a set number of `tools/call` requests, then challenges. It also runs a minimal OAuth authorization server that approves any client and logs everything a client sends, so one run shows how a client registers, which redirect URI and scope it asks for, whether it sends `resource`, and what it does after a 401.

## Run it

```sh
node scripts/mcp-oauth-stub/stub.mjs --gate-after 3
```

| Flag                  | Effect                                                                                                                                                       |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `--port <n>`          | Listening port. Default 8788.                                                                                                                                |
| `--gate-after <n>`    | Anonymous `tools/call` requests allowed before the challenge. Default 3.                                                                                     |
| `--gate-all`          | Challenge every request without a token, `initialize` included (a connect-time 401).                                                                         |
| `--challenge chatgpt` | Past the allowance, return a 200 tool result with `_meta["mcp/www_authenticate"]` and `securitySchemes` on each tool, which is ChatGPT's documented trigger. |
| `--dcr`               | Serve a `/register` endpoint and advertise it (Dynamic Client Registration).                                                                                 |
| `--no-metadata`       | Answer 404 on every `/.well-known/` path.                                                                                                                    |
| `--auto-approve`      | Skip the Approve page and redirect straight back to the client.                                                                                              |
| `--base-url <url>`    | Public URL to advertise. Without it the stub builds the URL from `Host` and `X-Forwarded-Proto`, which suits a tunnel.                                       |
| `--log <path>`        | JSON lines log. Default `.tmp/mcp-stub-<time>.jsonl`.                                                                                                        |

The stub has two tools, `ping` and `whoami`. `POST /_reset` clears the anonymous count and issued tokens, and `GET /_state` shows the count.

## Run it for the cloud clients

claude.ai, Claude Desktop, ChatGPT and Le Chat call the server from the vendor's network, so the stub needs a public https URL:

```sh
node scripts/mcp-oauth-stub/stub.mjs --gate-after 3 &
cloudflared tunnel --url http://localhost:8788
```

If `~/.cloudflared/config.yml` exists, a quick tunnel applies its ingress rules and answers 404 for every request. Pass `--config` with the path of an empty file to avoid that: `cloudflared tunnel --config /path/to/empty.yml --url http://localhost:8788`. The stub builds the URLs it advertises from `Host` and `X-Forwarded-Proto`, so the tunnel's https URL needs no flag, and the 401 with its `WWW-Authenticate` header crosses the tunnel intact.

`cloudflared` prints a `https://….trycloudflare.com` URL. Add `<that URL>/mcp` as a custom connector with no sign-in (claude.ai: Settings, Connectors, Add custom connector; ChatGPT: developer mode connector; Le Chat: Connectors, Add MCP connector). claude.ai also offers "Sign in when needed" and "Sign in now", and reports disagree on which of them shows the sign-in card and repeats the call after a 401 ([claude-ai-mcp#1064][cai-1064], [claude-ai-mcp#1210][cai-1210]), so run it once in "No sign-in" and once in "Sign in when needed", with `POST /_reset` between. Stop the tunnel when the run ends.

For each client, ask it to call `ping` until the allowance is spent, then note in the log:

- whether the client fetched the discovery documents before any 401 (a `metadata-*` line before the first `401-allowance-used`);
- what it sent after the 401: a `/register` call (`--dcr` only), a `client_id` that is a URL (CIMD), or nothing;
- the `/authorize` line: `clientId`, `redirect`, `resource`, `scope`;
- whether the call that got the 401 was repeated with a `bearer` after sign-in, or the user had to ask again;
- what the client showed the user at the 401.

Run it once with `--challenge chatgpt` for ChatGPT, and once with `--gate-all` to see connect-time behaviour. Use `POST /_reset` between runs.

## Run it for the command-line clients

The command-line clients open a browser for sign-in. `approve.mjs` takes the `/authorize` URL, clicks Approve in headless Chromium and prints the callback URL, so no browser window opens.

- **Claude Code.** `claude mcp add --transport http stub http://localhost:8788/mcp` from a scratch directory, then `claude -p` calls past the allowance. For sign-in, run `/mcp`, choose the server, then Authenticate, with a directory holding an executable named `open` first on `PATH` that runs `node approve.mjs "${@: -1}"`.
- **Gemini CLI.** `gemini mcp add --transport http stub <url>` in a scratch directory with `GEMINI_CLI_TRUST_WORKSPACE=true`, then `/mcp auth stub`. Without `--dcr` it fails until `oauth.clientId` is set in `.gemini/settings.json`.
- **Codex.** `CODEX_HOME=<scratch> codex mcp login stub --no-browser`, run `approve.mjs` on the printed URL, and paste the printed callback URL back. Use a scratch `CODEX_HOME` with `mcp_oauth_credentials_store = "file"` so nothing reaches the real config or keychain.

Remove the test server afterwards: `claude mcp remove stub`, and delete the scratch directories.

[issue]: https://github.com/DevelopmentFinanceObservatory/website/issues/176
[cai-1064]: https://github.com/anthropics/claude-ai-mcp/issues/1064
[cai-1210]: https://github.com/anthropics/claude-ai-mcp/issues/1210
