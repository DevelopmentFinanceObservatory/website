# API keys

An API key is for programmatic use of the DFO API, directly or through the Python and TypeScript SDKs. It is optional. It raises the caller's limits, and its calls are counted per account. The user documentation is the docs page `build/keys-and-limits`.

## Where a key counts

| Surface                                          | With a key                                                               | Without a key                                  |
| ------------------------------------------------ | ------------------------------------------------------------------------ | ---------------------------------------------- |
| `/v2/*`                                          | The site checks the key and passes it to dfo-apis, which counts the call | dfo-apis counts the visitor, guest, or address |
| `/openapi.json`, `/codes`, and Studio card files | The site counts the call at the same limits                              | [The visitor tier](#the-visitor-tier)          |
| `/mcp`                                           | The key is removed and ignored                                           | 300 calls a minute for an address              |
| Studio turns and state                           | The key is removed and ignored                                           | The Studio's daily prompt allowance            |

## The proxy check

On the API the site takes these steps before the rate limit (`src/lib/proxy/access.ts`):

1. Read the key from `Authorization: Bearer dfo_…` or `X-API-Key`. A value that does not start with `dfo_` is no key. Two different keys in one call get 400.
2. Check the key's signed tag. A made-up key gets 401 with no database read and no count.
3. Look up the SHA-256 hash, in a cache of about 60 seconds and then in the `apikey` table. A deleted key gets 401. Where the site counts the call, it counts against the address.
4. Count the call, except on `/v2/*`, where dfo-apis counts it. The count is against the account's per-minute limit, then the key's daily cap if it has one, then the account's daily quota. A refusal stops the count, so one capped key cannot lock out the account's other keys. A valid key is never charged to its address.

## Limits

- **Per minute:** `user.api_rate_limit`, or `RATE_LIMIT_KEYED` (600) when it is empty.
- **Per UTC day:** `user.api_daily_limit`, or `API_KEY_DAILY_LIMIT` (10,000) when it is empty. A spent quota answers 429 `allowance_exhausted`, not retryable, with `Retry-After` to 00:00 UTC, so a client stops for the day.
- **Cap of one key:** `apikey.daily_limit`, empty by default.

An admin (`ADMIN_EMAILS`) sets all three at `/admin/api-keys`, and can create a key for a user, delete any key, and reset an account's usage for the day. A change or a deletion applies within `API_KEY_CACHE_S` (60 seconds).

Cloudflare also limits each address, to 600 calls a minute on the data API and 60 on the Studio, and blocks the address for 10 minutes. It cannot tell a real key from a made-up one, so it only stops floods. Before an account gets more than 600 calls a minute, raise the edge limit or skip it for calls with a key header.

### The visitor tier

Anonymous calls that the site counts on the API are counted by the reader's `dfo_v` cookie, so that readers behind one office address do not share an allowance:

| The call has                | Counted against                | A minute                        | A UTC day                                   |
| --------------------------- | ------------------------------ | ------------------------------- | ------------------------------------------- |
| A valid `dfo_v` token       | The visitor                    | 120 (`RATE_LIMIT_API`)          | 1,000 (`RATE_LIMIT_ANON_DAILY_API`)         |
| No token, or an invalid one | The address's cookieless count | 20 (`RATE_LIMIT_API_ANON`)      | 1,000                                       |
| Either, in addition         | The address                    | 240 (`RATE_LIMIT_API_BACKSTOP`) | 5,000 (`RATE_LIMIT_ANON_DAILY_ADDRESS_API`) |

Any client can load a page and get a token, so a token proves nothing about the caller. The address's count is therefore the most that one address gets, however many tokens it makes. It is read first and debited last, so a refused call writes nothing to it.

`src/proxy.ts` sets the cookie on page requests. It is HttpOnly, lasts 24 hours, and is signed with a key derived from `CALLER_HMAC_KEY`. No event or log line has its id.

## Decisions

- **Limits belong to the account.** More keys, or a key deleted and made again, buy no more calls. So creating a key needs no throttle, and the cap of 5 keys (`API_KEYS_MAX_PER_ACCOUNT`) is housekeeping.
- **The format is fixed:** `dfo_k_`, 32 random letters, an 8-character signed tag, and a 6-character checksum. Partners hold keys in it, and the SDKs check it. The checksum catches a mistyped key. The tag proves that the key was made here, which the checksum cannot, since this repository is public.
- **The key is shown once.** Only its hash is stored. Neither the key nor the hash is logged, and request headers stay off Sentry events.
- **A refusal does not say whether a key ever existed.** Unknown, deleted, and made-up keys get the same 401.
- **No key in a query string,** because it leaks into access logs, browser history, and referrers.
- **Revoking deletes the key.** Better Auth's API key plugin lets an owner switch a disabled key back on, so disabling is no revocation. There is no rotate action: create a key, then delete the old one.
- **The check fails open.** While the key store cannot be reached, a key in the cache works until its entry expires, and any other call goes through as anonymous. Availability matters more than one account's limits during an outage.
- **The plugin makes and stores keys, and the site's code checks them.** `verifyApiKey` writes to the row on every call and reports a database outage as an invalid key. The check reads the plugin's table directly, so run its tests on each upgrade of the plugin.
- **The plugin's HTTP endpoints stay closed,** since a user could make a key with any prefix and expiry through them. Keep `enableSessionForAPIKeys` off: with it a key acts as its owner on every `/api/auth/*` endpoint, account deletion included.
- **The account panel uses route handlers,** because the prototypes app's static export includes it and cannot contain server actions. Next.js checks no `Origin` for a route handler, so each mutating route does (`src/lib/apiKeys/sameOrigin.ts`).
- **An answer to a call with an `Authorization` or `X-API-Key` header is never cached,** whatever the value, so no cache hands it to a call that skips the check.
- **dfo-apis knows an account only as `user:` and a keyed digest,** so no account id leaves the site.
- **Keys do not work on `/mcp` or the Studio.** Connecting an assistant needs no setup, and MCP defines sign-in as OAuth.
- **A partner's keys belong to a role mailbox account,** so that they do not leave with a person.

Keys have no permissions of their own, no expiry date, and no approval step. Nobody is told when a limit is hit, apart from the 429 itself and the usage bar. How a user asks for a higher limit is undecided.

## Runbook

**Stop one key.** Delete it at `/admin/api-keys`. To hold all of an account's keys to one call a minute, set its per-minute limit to 1.

**Turn all keyed access off.** This is for a faulty key path, so it works while Postgres is down. Keys are then removed, and every call the site counts is anonymous. dfo-apis refuses a key sent straight to it within 60 seconds. While the website cannot answer, dfo-apis accepts a key for 10 minutes from its last confirmation, revoked or not.

```bash
gcloud run services update <service> --region <region> --update-env-vars API_KEYS_ENABLED=false
```

**Turn visitor limits off.** Set `VISITOR_LIMITS_ENABLED=false` in the same way. No cookie is set, and each anonymous call counts against its address at 120 a minute. The daily caps still apply, and 0 turns one off.

**Void every visitor cookie.** Rotate `CALLER_HMAC_KEY` in step with `DFO_CALLER_HMAC_KEY` of dfo-apis. Readers get a new cookie with their next page.

**Rotate the key tag secret.** `API_KEY_TAG_SECRETS` is a comma-separated list, one for each environment, never derived from `BETTER_AUTH_SECRET`. The first entry signs, and every entry verifies. Add the new secret at the end in one revision, and move it to the front in the next, so that no instance meets a key it cannot check. Removing a secret voids every key that it signed, and keys do not expire, so remove it only after those keys are replaced. With keys off, a server starts without the list, and keys can be made only once it is set.
