# Deploy

GitHub Actions builds the `dfo-website` image and swaps it onto Cloud Run services and Jobs that exist. `infra` owns those, with their accounts, scaling, secrets, settings, and schedules.

| Workflow          | Runs on                                                                                                      | Environment  |
| ----------------- | ------------------------------------------------------------------------------------------------------------ | ------------ |
| `deploy.yml`      | A push to `dev` that changes a file outside `prototypes/` and `deploy-prototypes.yml`, after `ci.yml` passes | `dev`        |
| `deploy-prod.yml` | A push to `main` with the same exception, after approval by the `release` reviewers                          | `production` |
| `deploy-v2.yml`   | A push to `v2` ([v2 environment](#v2-environment))                                                           | `v2`         |

The first two can also be started by hand. All three call `build-migrate-deploy.yml`, which builds the image, runs the migration Job on it, moves the service, and then moves the other Jobs. A failed step stops the rest, so a failed migration leaves the service on its image.

## Image build

The image is `${REGION}-docker.pkg.dev/${PROJECT_ID}/${AR_REPO}/dfo-website:<commit SHA>`. The Jobs and the service are pointed at its digest, because a tag can move.

Build from the repository root (`just docker-build`, then `just run-local`). Both stages pin `node:26-slim` to its multi-arch index digest. Take a new one from the `Digest` line of `docker buildx imagetools inspect node:26-slim`. A digest from `docker images --digests` names one platform's image and fails on the other.

## Migration ordering

The migration Job (`MIGRATE_JOB_WEBSITE`) runs `node dist/migrate.cjs` to its end before the service moves. So the new image never meets a schema it does not expect. The old image has no such protection: it serves during the Job, and afterwards if the service update fails. Nothing in the workflow can tell an additive migration from a destructive one.

Whoever writes a migration therefore spreads a change that removes or narrows something over separate deploys:

1. Add the new column, table, or default.
2. Ship the code that uses it, once every running revision has the addition.
3. Remove what the old code used, once no running image needs it.

## Event export

In production the hourly Job `dfo-prod-website-export` (`EXPORT_JOB_WEBSITE`, `node dist/export-events.cjs`) copies usage data into the BigQuery dataset `website_export`. `docs/analytics.md` says what each table is for.

The Job reads as its IAM user, a member of the NOLOGIN role `website_export_reader`, which can read the `event` table and the export's views and nothing else. `infra` creates the role, so its apply must land before the first deploy whose migration grants it something.

| Setting                                                  | What it is                                                                  |
| -------------------------------------------------------- | --------------------------------------------------------------------------- |
| `WEBSITE_DB_INSTANCE_CONNECTION_NAME`, `WEBSITE_DB_NAME` | The database, or `DATABASE_URL` locally                                     |
| `WEBSITE_DB_USER`                                        | The exporter's IAM database user                                            |
| `EXPORT_BQ_PROJECT`, `EXPORT_BQ_DATASET`                 | The BigQuery project and dataset                                            |
| `EXPORT_BQ_LOCATION`                                     | The dataset's location (`EU`). Unset, the Job asks BigQuery                 |
| `EXPORT_ID_HMAC_KEY`                                     | The key of the visitor, user, and share digests. The site uses the same one |

Each run replaces the days from the latest loaded one minus one through today. It also replaces every earlier day whose row count differs from Postgres, or whose rows were made under other rules or another key. So a missed or failed day mends itself, and a change of `EXPORT_ID_HMAC_KEY` or the rules reloads every day.

When the Job fails, its error line names each phase, day, and table with the reason:

- **A day is short** (Postgres has fewer rows than the partition). Nothing deletes `event` rows, so this means a wrong database, an emptied table, or a lagging replica. The partition is kept, and every run fails until the counts match.
- **`kept` or `unknown`** says what a failed load left: the old rows, or a state that BigQuery did not confirm.
- **A query reached the 1 GB billing cap** (`maximumBytesBilled`). The day count reaches it at about 13.5 million events. Raise `MAX_BYTES_BILLED` in `db/bounded.ts`.
- **The run was stopped** at 28 minutes, 2 minutes before the task timeout. Yesterday and today load first, and the next run takes the days that were not started.

What a change to the export has to respect:

- A new event name needs an entry in `PROP_RULES` (`db/event-export.ts`), or the typecheck fails. It lists the props that leave Postgres, each checked, since browsers post them. Query text, refused terms, and nested values stay.
- A change to how a row is built needs a higher `ROW_SHAPE_VERSION`. A test fails without it.
- A new column is `NULLABLE`, since a load cannot add a `REQUIRED` one.

`event` has one partition for each UTC day of `created_at`:

| Column                      | Type                     | Value                                                                                          |
| --------------------------- | ------------------------ | ---------------------------------------------------------------------------------------------- |
| `id`, `created_at`, `name`  | INT64, TIMESTAMP, STRING | As stored                                                                                      |
| `page`                      | STRING                   | The path, with a share id as `:id`, since the id opens its share. Null when it is no site path |
| `signed_in`                 | BOOL                     | Whether `user_id` is set                                                                       |
| `visitor_hash`, `user_hash` | STRING                   | HMAC-SHA-256 hex of the id under `EXPORT_ID_HMAC_KEY`                                          |
| `props`                     | JSON                     | The props that `PROP_RULES` allows, with `shareId` as its HMAC                                 |
| `export_rules`              | STRING                   | The digest of the rules and the key                                                            |
| `day_visitor`               | STRING                   | The daily visitor key, as stored                                                               |

### Accounts

The same run replaces three tables whole. All leave out accounts that are being deleted, and none has an email address or a user id.

| Table                  | One row for each         | Columns                                                                                                        |
| ---------------------- | ------------------------ | -------------------------------------------------------------------------------------------------------------- |
| `account_daily`        | UTC day and organisation | `day`, `organisation`, `accounts`. It ends yesterday. A day without new accounts has a null organisation and 0 |
| `account_organisation` | account                  | `user_hash`, `organisation`                                                                                    |
| `conversation`         | saved conversation       | `id_sha256`, `agent_session_sha256`, `user_hash`, `created_at`                                                 |

`organisation` is `Personal email` for a webmail domain, the domain once it has at least 3 accounts, and `Other organisations` below that. `db/migrate.ts` fills the webmail list from the `free-email-domains` package on every deploy. While the list is empty the run fails and leaves the first two tables as they were, since webmail domains would show by name.

The conversation and session ids leave only as unkeyed SHA-256, because the session id is a bearer credential for the agent. A query joins a Langfuse session with `to_hex(sha256(session_id)) = agent_session_sha256`.

### Studio examples

The run also keeps `studio_examples`, one row for each question the Studio has offered as a pick, with `kind` (`example` or `availability`), `text`, `first_seen_at`, and `last_seen_at`. A text that a later build drops keeps its row.

## Library share check

The Job `LIBRARY_SHARE_CHECK_JOB_WEBSITE` (`dfo-dev-website-staging-library-share-check`, `dfo-prod-website-library-share-check`) runs `node dist/check-library-shares.cjs` daily. `docs/development.md` ("Library share check") says what its lines mean. Its command is `node`, so an execution with other `--args` runs any bundle of the image with the site's account and database: the collector of identity references and share owners, the card citation backfill, and the erasure of the old shares.

## Conversation erasure

The Job `CONVERSATION_ERASE_JOB_WEBSITE` runs `node dist/erase-conversations.cjs` daily (`docs/development.md`, "Conversation erasure"). `infra` gives it `--apply` only where erasing is approved. It needs a harness that serves `POST /api/studio/erase`, so deploy `ai` first.

## Shares left for cleanup

When the site cannot take down a signed-in owner's share, it writes the share to `share_cleanup` and logs `share_cleanup_recorded` at error level. This happens in an account deletion whose write token dfo-apis refuses, in the withdrawal of a Library artifact, and when a new share's token could not be stored. The share stays public until an operator takes it down. The alert matches `share_cleanup_recorded`, so keep that text. `share_cleanup_not_recorded` means that the row could not be written either, and its share id needs the same take-down.

1. List the rows in the website database:

    ```sql
    select share_id, user_id, reason, recorded_at from share_cleanup order by recorded_at;
    ```

2. Take each share down with the maintenance command of dfo-apis:

    ```bash
    datasets-maintenance take-down-share <share_id>
    ```

3. Delete its row:

    ```sql
    delete from share_cleanup where share_id = '<share_id>';
    ```

## v2 environment

`deploy-v2.yml` deploys each push to `v2` to the project `v2-fin-observatory`. It has no manual trigger.

- **The switch.** It deploys only while the repository variable `DEPLOY_V2` is `true`. Otherwise the run ends green without a deploy.
- **CI.** `ci.yml` is skipped when it passed on the same tree in the merged pull request within seven days. To gain that, bring the pull request level with `v2` and let its checks pass before merging. The contract copies check always runs.
- **Only the tip deploys.** An older commit ends green with a notice. To retry a deploy, use "Re-run all jobs", since "Re-run failed jobs" keeps the earlier answer about the tip and skips.

To go back, send the traffic to the previous revision:

```bash
gcloud run services update-traffic "$SERVICE_WEBSITE" --region "$REGION" --project "$PROJECT_ID" --to-revisions <previous-revision>=100
```

Later deploys then serve nothing until you run the same command with `--to-latest` in place of `--to-revisions`. The database keeps its newest migrations.

### Account deletion and older images

This applies in every environment. An account's component pages are public, so a `user` row may go only after the API has deleted them. The server adds the one row of `component_accounts_served` when it starts. While that row exists, a trigger refuses to delete a `user` row until `components_deleted_at` is set. Migration `0036_component_accounts_served` must have run before an account can create components.

**Before you roll back**, check for the row, since an older image does not add it. Add it if it is missing, or an account deleted meanwhile leaves its pages public:

```sql
insert into component_accounts_served default values on conflict do nothing;
```

While an image serves that does not write `components_deleted_at`, no account deletion finishes. It removes the account's share links, sessions, and linked providers, and then the database refuses. The person sees "Something went wrong." and is signed out.

- With component accounts on (`component_accounts_enabled` in `infra`), that image also has the API delete the account's components. The pages are withdrawn, and the account can never make another component, charts included.
- With them off, it asks for nothing. The pages are public again when component pages are served, until the deletion is finished.

Once the newer image serves, the person has to sign in and delete the account again. This query finds the accounts, and any deletion running at that moment:

```sql
select id, deleting_at from "user"
where deleting_at is not null and components_deleted_at is null
order by deleting_at;
```

An email code always opens the same account. A provider does so only when it reports the address as verified and the account's address is verified. Otherwise the sign-in is refused with `account_not_linked`. A provider whose address has changed opens a new, empty account. Someone who cannot read mail at the address and has no such provider needs an operator. The account can make no new v1 share link for 15 minutes after the refusal.

## GitHub vars and secrets

Each GitHub Environment (`dev`, `production`, `v2`) has the same names, all provided by `infra`. The deploy checks them before it signs in, and names what is missing.

| Name                              | Kind   | Example value                                                                              |
| --------------------------------- | ------ | ------------------------------------------------------------------------------------------ |
| `WIF_PROVIDER`                    | secret | `projects/<number>/locations/global/workloadIdentityPools/github/providers/github-actions` |
| `WIF_SA`                          | secret | `dfo-website-staging-deployer@dev-fin-observatory.iam.gserviceaccount.com`                 |
| `REGION`                          | var    | `northamerica-northeast1` (dev), `europe-west1` (production)                               |
| `PROJECT_ID`                      | var    | `dev-fin-observatory`                                                                      |
| `AR_REPO`                         | var    | `dfo-website-staging`                                                                      |
| `SERVICE_WEBSITE`                 | var    | `dfo-dev-website-staging`                                                                  |
| `MIGRATE_JOB_WEBSITE`             | var    | `dfo-dev-website-staging-migrate`                                                          |
| `LIBRARY_SHARE_CHECK_JOB_WEBSITE` | var    | `dfo-dev-website-staging-library-share-check`, unset in v2                                 |
| `CONVERSATION_ERASE_JOB_WEBSITE`  | var    | `dfo-dev-website-staging-conversation-erase`, unset in v2                                  |
| `EXPORT_JOB_WEBSITE`              | var    | `dfo-prod-website-export`, set in production alone                                         |

`just set-dev-deploy-vars` sets `REGION`, `PROJECT_ID`, and `AR_REPO` on `dev`. The deployer account needs `roles/run.developer`, `roles/artifactregistry.writer`, and `roles/iam.serviceAccountUser` on the runtime accounts. Each environment admits its branch alone.

## Runtime settings

`.env.example` explains each setting, and `infra` sets it on the service. PostHog's are in `docs/analytics.md`. A deployed service reads these in place of `DATABASE_URL`: `WEBSITE_DB_INSTANCE_CONNECTION_NAME`, `WEBSITE_DB_USER`, and `WEBSITE_DB_NAME`.

**A production server refuses to start without:**

- `SEARCH_API_BASE`, a database it can reach with its migrations applied, and `DOCS_BUCKET` or `DOCS_CORPUS_DIR`
- `DFO_TOKEN_SIGNING_KEY`, with a key that can sign, and `DFO_TOKEN_ISSUER`
- `API_KEY_TAG_SECRETS`, `API_KEY_INTROSPECTION_ACCOUNTS`, and `API_KEY_INTROSPECTION_AUDIENCE`, while `API_KEYS_ENABLED` is on
- `CALLER_HMAC_KEY`, while `VISITOR_LIMITS_ENABLED` is on
- `DFO_CALLER_PRINCIPAL` and `CALLER_HMAC_KEY`, while `APIS_PUBLIC_ADDRESS` is `true`
- both of `APIS_ACCESS_CLIENT_ID` and `APIS_ACCESS_CLIENT_SECRET`, when one is set
- a well-formed `TRUSTED_PROXY_HOPS`, if it is set

**These must match another service:**

| Setting                          | Must equal                                                |
| -------------------------------- | --------------------------------------------------------- |
| `CALLER_HMAC_KEY`                | `DFO_CALLER_HMAC_KEY` of dfo-apis                         |
| `DFO_CALLER_PRINCIPAL`           | `DFO_CALLER_PRINCIPAL` of dfo-apis                        |
| `DFO_TOKEN_SIGNING_KEY`          | The private half of a key whose public half dfo-apis has  |
| `API_KEY_INTROSPECTION_AUDIENCE` | `DFO_API_KEY_ISSUER_URL` of dfo-apis, which is set first  |
| `MCP_API_TOKEN`                  | The harness's own secret (`dfo-dev-mcp-api-token` in dev) |
| `STUDIO_TOKEN`                   | The harness's bearer token                                |
| `EXPORT_ID_HMAC_KEY`             | The export Job's key                                      |

`TRUSTED_PROXY_HOPS` is 0 on Cloud Run. Add one for each load balancer in front of the service, or the limits count every client at the wrong address.

### What the proxy sends

- **To `/mcp`.** The public address is `/mcp`. The harness gets `content-type`, `accept`, and every `mcp-*` header. `authorization` is the site's token when `MCP_API_TOKEN` is set, and the client's otherwise.
- **To dfo-apis.** `x-dfo-caller` names the caller (`ip:` or `user:` with a digest) beside `x-dfo-caller-principal`, or neither goes out. `x-dfo-surface` says `website` for a fetch from the site's pages and `api` otherwise, for counting alone.
- **To the Studio harness.** Turn and interrupt calls carry `x-dfo-caller`, and `x-dfo-account` for a signed-in user.

A client's `x-dfo-client` passes through. The proxy drops its value of `x-dfo-caller`, `x-dfo-caller-principal`, `x-dfo-surface`, and `x-dfo-account`. The caller digest folds an IPv6 address to its /64, as dfo-apis does for a direct caller, so that both count on one allowance.

## Order across repositories

Nothing in code enforces these orders:

- **A new form of caller name.** Deploy the dfo-apis release that accepts it first, in the same environment. A dfo-apis that does not know `user:` callers answers each keyed call with 400. Until it does, set `API_KEYS_ENABLED=false`.
- **`STUDIO_PROMPT_ENABLED`.** On after the harness that accepts `hold_removals`, and off before that harness is rolled back.
- **`STUDIO_ROUTING_ENABLED`.** On after the search API that serves `studio_routing`, and off before that API is rolled back.
- **New search catalogue fields.** Merge the reader after the dfo-apis change that serves them is live.
