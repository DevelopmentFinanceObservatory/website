# Development

Next.js 16 (App Router, Turbopack), TypeScript, and SCSS modules.

## Run locally

You need Node 22.18 or newer, since the database scripts and the tests run `.ts` files directly. CI and the container use Node 26. `just doctor` checks the versions, and `just --list` describes every recipe.

```bash
just setup   # pnpm install, and .env.local from .env.example
just dev     # http://localhost:3000
```

`.env.example` explains each setting. The static pages run without any. The rest needs:

- **Data search and graph pages:** `SEARCH_API_BASE`, which the sample points at the proxy in [Reach the dev APIs](#reach-the-dev-apis).
- **Studio:** a harness at `STUDIO_API_BASE` and a `STUDIO_TOKEN`.
- **Accounts:** `DATABASE_URL` and `BETTER_AUTH_SECRET`. Email sign-in also needs a mail transport, `AUTH_EMAIL_FROM`, and the two Turnstile keys.
- **A phone or tablet on the same network:** the machine's LAN IP in `DEV_ORIGINS`.

The Studio has two layouts, `classic` and `prompt`. `/studio?studio=prompt` or `?studio=classic` picks one in a session cookie, and a page with no cookie draws `prompt`. Shares and gallery items always draw `classic`. `prompt` is drawn only while `STUDIO_PROMPT_ENABLED` is `true`, `1`, `on`, or `yes`. Its requests carry `hold_removals`, which an older harness refuses. Turn the switch on after the harness that accepts `hold_removals` is deployed, and off before that harness is rolled back. A tab opened while the switch was on keeps sending the field until it reloads.

### Reach the dev APIs

The dev apis service (`dfo-dev-apis`) admits only callers with `roles/run.invoker`, held directly or through a group. `gcloud run services proxy` signs each call with your login:

```bash
gcloud auth login
gcloud run services proxy dfo-dev-apis --region northamerica-northeast1 \
  --project dev-fin-observatory --port 8083
```

Leave it running and set `SEARCH_API_BASE=http://localhost:8083`. Without the role the proxy answers 403. If calls answer 401 or 403 later in a session, restart it.

The proxy gives access to the service alone. The `/internal/*` routes (the catalogue, stored shares, saved Studio cards, the Graph Explorer, and account deletion) also ask for the site's proof, a Google ID token of the site's service account in `X-DFO-Service-Token`. Without it they answer 401, while search, datasets, and downloads on `/v2` work. To send one from a laptop, impersonate a development service account:

1. Get `roles/iam.serviceAccountOpenIdTokenCreator` on the account. The API must list the account in `DATASETS_PRINCIPAL_ACCOUNTS` with the site's grants.
2. Run `gcloud auth application-default login`.
3. Set `APIS_IMPERSONATE_SERVICE_ACCOUNT` to the account's email, and `APIS_ID_TOKEN_AUDIENCE` to the service's Cloud Run origin, since `SEARCH_API_BASE` is the local proxy.

A local API that takes no proof answers 401 on those routes.

### Run the whole stack

`just stack` runs the dev apis proxy (8083), the Studio harness (8080), Mailpit, and the dev server in one terminal. Run `gcloud auth login` first, since the proxy cannot prompt for it. Postgres runs apart (see [Database](#database)).

The harness comes from an `ai` checkout at `../ai`, or at `AI_DIR=<path>`. Set that checkout up first (`just setup` and `just env` there), and run `uv sync --all-packages` in it after each pull. If the harness starts with a warning that the apis release is unavailable, restart it once the proxy answers, because it loads its presentation tools only at startup.

### Local email

`just stack` starts [Mailpit](https://mailpit.axllent.org) when it is installed (`brew install mailpit`) and port 1025 is free. Its inbox is at <http://localhost:8025>. Set `SMTP_HOST=localhost` and `SMTP_PORT=1025` in `.env.local`.

The SMTP transport requires STARTTLS and checks the certificate. `just mail-cert` (which `stack` runs) makes a certificate for localhost, and `just dev` adds it to those Node trusts. To run Mailpit by hand, bind it to 127.0.0.1, since its inbox holds sign-in codes:

```bash
just mail-cert
mailpit --smtp 127.0.0.1:1025 --listen 127.0.0.1:8025 \
  --smtp-tls-cert .mailpit/cert.pem --smtp-tls-key .mailpit/key.pem --smtp-require-starttls
```

## Database

Accounts and saved conversations live in Postgres 18.

```bash
just db-up       # a local container on port 5433
just db-migrate  # creates the migrator and runtime roles and applies the migrations
```

The `DATABASE_URL` in `.env.example` connects as the `website_runtime` role that `db-migrate` creates. If 5433 is taken, set `PGPORT` for `just db-reset`, `just db-migrate`, and `pnpm test`, and change the port in `DATABASE_URL`. `db-up` keeps the port a container was created with, so a change of port needs `just db-reset`.

To change the schema:

1. Edit `db/schema.ts`.
2. Run `just db-generate`, and review the SQL it writes to `db/migrations`.
3. Run `just db-migrate`.
4. Commit the migration with the schema change.

Never run `drizzle-kit push`, `drizzle-kit migrate`, or `better-auth migrate`. Only `db/apply-migrations.ts` fills in the role names in migration `0000` and takes the advisory lock that keeps two runs apart. Never edit a migration that has been applied, even locally. Write another one. A migration must also suit the image that still serves while it runs (`deploy/README.md`, "Migration ordering").

### Use a Postgres you already run

Point `PGHOST`, `PGPORT`, `PGUSER`, and `PGPASSWORD` at a superuser on your server, for example in a gitignored `.envrc`, and change the port in `DATABASE_URL`. It should be version 18, which CI runs. For Homebrew's `postgresql@18`:

```bash
export PGHOST=localhost
export PGPORT=5432
export PGUSER="$USER"   # Homebrew's superuser is your login name
export PGPASSWORD=      # empty under Homebrew's default trust auth
```

Then run `just db-up && just db-migrate`. `db-up` checks the server and starts no container. `db-migrate` creates a `website` database and the cluster-wide roles `website_migrator`, `website_runtime`, and `website_export_reader`, which stay after the database is dropped. `just db-reset` refuses to touch a server it did not create, and prints the command that starts the database over.

### Database errors

Postgres quotes the refused row in an error and drizzle quotes the query's parameters, so both are removed where the error is made, and it can then be logged. Every connection uses the `Client` or `Pool` of `db/client.ts`, and ESLint refuses those of `pg`. A migration that alters or drops a missing table prints `42P01` without the table's name, because Postgres points at nothing for most DDL.

`patches/drizzle-orm@0.45.2.patch` removes the parameters. An install with another version of `drizzle-orm` fails until the patch is made again with `pnpm patch drizzle-orm`.

### Card reference backfill

`scripts/backfill-card-refs.ts` gives Studio cards saved without a component reference their `ref` and `frame`, which a card needs to be shared live. It writes a card only when exactly one revision of its component gives the same title and values.

```bash
node scripts/backfill-card-refs.ts              # dry run
node scripts/backfill-card-refs.ts --validate   # counts and validation only
node scripts/backfill-card-refs.ts --write      # write matched cards
```

Set `DATABASE_URL` or the `WEBSITE_DB_*` variables, `SEARCH_API_BASE`, and the impersonation settings in [Reach the dev APIs](#reach-the-dev-apis) on the command line, since Node does not load `.env.local`. `--write` is refused unless the match, tried on cards whose revision is known, has no wrong answer over at least 300 cards. `--override-validation` writes anyway.

## Conventions the pipeline relies on

Change one of these only together with the workflows and `deploy/Dockerfile`:

- pnpm, with a committed `pnpm-lock.yaml` and a `packageManager` field, from which CI and the image read the version.
- The scripts `lint`, `lint:css`, `typecheck`, `test`, and `build`, and the `build:*` script of each `db/` bundle.
- `output: 'standalone'` in `next.config.ts`.
- The job name `ci` in `ci.yml`. It passes only when every other job does, and the `dev` ruleset requires it.

`ci.yml` runs on every ready pull request. `deploy.yml` runs it on each push to `dev`. `deploy-v2.yml` runs it on a push to `v2` unless it passed on the same tree (`deploy/README.md`, "v2 environment").

## Branches and releases

`dev` is the default branch. Branch from it and open the pull request into it. The `ci` check has to pass, and force-pushes are blocked. Each merge that changes a file outside `prototypes/` and `deploy-prototypes.yml` deploys to the dev service.

`main` is production. To release:

1. Confirm that the `dev` commit is deployed and validated on the dev service.
2. Open a pull request from `dev` into `main`. It needs one approval, given after the last push. No rule requires `ci` on `main`, so check that it is green on the head.
3. Merge it with a merge commit, the only method allowed. `deploy-prod.yml` deploys the commit once the release reviewers approve the `production` environment.
4. Tag it: `git tag prod-YYYY-MM-DD <sha> && git push origin prod-YYYY-MM-DD`.

Some releases have to follow one of another repository (`deploy/README.md`, "Order across repositories").

## Deployed services

`infra` owns the Cloud Run services and Jobs with their settings, secrets, and schedules. This repository only swaps images onto them. The dev service runs in the project `dev-fin-observatory`, region `northamerica-northeast1`. `just deployed` prints its URL, revision, and image, and `just logs` prints its recent log lines. `apis` and `ai` serve Swagger UI at `/docs` and 404 at the root. `deploy/README.md` covers deployment.

### Library switch

`LIBRARY_ENABLED` set to exactly `true` opens the Library to everyone. Any other value keeps it to the admins on `ADMIN_EMAILS`, who can publish and edit as usual, and answers everyone else with a 404. The setting is read per request, so it needs no rebuild.

A publish makes an unlisted share, which anyone with its `/s/` link can open while the Library is off. So publish as a preview only what is cleared for public access.

Withdrawing an artifact (Delete in its Edit dialog) takes its share down, or records it in `share_cleanup` for an operator (`deploy/README.md`, "Shares left for cleanup"). A database trigger then erases the artifact's text. Its slug stays taken, so a cited URL says that the artifact was withdrawn and when. If neither succeeds, the route answers 502, nothing changes, and a second Delete tries again.

### Library share check

`db/check-library-shares.ts` runs as a daily Cloud Run Job and reads every published artifact's share, slot cards, and rows as its page does. After 30 seconds it repeats each failed read that may pass the second time. It exits 1 when an artifact still fails, when one is unfinished at the 57 minute deadline, or when the run cannot run.

Each failed read logs one line with `event` `library_share_check_failed`, which names the artifact by `artifact` and `slug`. The alert matches that name, so keep it. No line has a share id, since an id opens its share. The last line, `library_share_check_summary`, counts the run. The `class` of a failure says what to look at:

| `class`             | Meaning                                                                                                                    |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `share_gone`        | The share answers 404, so the page shows nothing                                                                           |
| `empty_slot`        | The page draws a card from a slot that has none, or names no slot                                                          |
| `undrawable`        | The slot's card resolves nothing that the page can draw                                                                    |
| `frame_unavailable` | The API cannot draw the slot's frame, or withdrew its data                                                                 |
| `no_rows`           | A live slot answers 200 with no rows                                                                                       |
| `refused`           | Any other refusal or unreadable answer, a slot that answers another card or frame, or another share mode (`mode_mismatch`) |
| `transient`         | A 5xx, a 429, a timeout, or an answer that stopped early                                                                   |
| `unfinished`        | The deadline came before a verdict (code `run_deadline`)                                                                   |
| `check_failed`      | The run itself failed, for want of a setting or the database                                                               |

To run it locally, set `DATABASE_URL`, `SEARCH_API_BASE`, and the impersonation settings in [Reach the dev APIs](#reach-the-dev-apis), then `pnpm build:check-library-shares && node dist/check-library-shares.cjs`.

### Conversation erasure

The harness keeps a copy of every Studio conversation. `db/erase-conversations.ts`, a daily Cloud Run Job, has it erase those that nobody can open: those of a deleted account, and those whose owner has no saved conversation naming them on two runs a day apart. It never sends a guest's conversation, which has no owner row.

Without `--apply` the run writes nothing and counts what it would erase. With `--apply` the erasure is permanent. A conversation with a turn running waits for the next run.

The last line, `conversation_erase_summary`, has `apply`, the conversations sent (`due`), the unsaved ones whose owner is still recorded (`unsaved`), and the harness's answers (`erased`, `absent`, `busy`, `failed`). A run that stops, or in which one failed, logs `conversation_erase_failed` and exits 1. The next run sends what is left. To run it locally, set `DATABASE_URL`, `STUDIO_API_BASE`, and `STUDIO_TOKEN`, then `pnpm build:erase-conversations && node dist/erase-conversations.cjs`.

### Card citation backfill

`db/backfill-card-cites.ts` gives each citation of a Library artifact published before citations named their cards the id of its card. Run it dry, then with `--write`, as an execution of the Library share check Job, which has the settings and the account it needs:

```bash
gcloud run jobs execute <library share check job> --region <region> --project <project> --wait \
  --args=dist/backfill-card-cites.cjs          # then --args=dist/backfill-card-cites.cjs,--write
```

It exits 1 when it left an artifact unnamed for a fault that an operator can act on: `unreadable`, `count_mismatch`, `duplicate_ids`, or `changed`. The outcomes `share_gone` and `mixed` are permanent.

### Identity reference collector

`db/collect-identity-references.ts` writes the website's part of an identity snapshot, a JSON Lines file with every dataset (`spec_`) and computed frame (`ops_`) id that the database stores. `apis` joins it with the other services' parts (its `deploy/README.md` has the whole procedure). Run it as an execution of the Library share check Job, whose account must be allowed to create objects in the bucket:

```bash
gcloud run jobs execute <library share check job> --region <region> --project <project> --wait \
  --args=dist/collect-identity-references.cjs,--release,<release>,--out,gs://<bucket>/<object>
```

Locally, set `DATABASE_URL`, run `pnpm build:collect-identity-references`, and give `--out` a path. It exits 1 with nothing written when its two counts of the references differ, when the output exists, or when a migration added a column that no source reads. For such a column, add a source or declare it in `UNREAD` with a reason (`db/identity-references.ts`).

With `--share-owners` in place of `--release`, it writes the owner of each share made while signed in ([share-export.md](share-export.md), "Reconcile owners during the v2 transition").

### Evergreen check

The text of a live Library artifact says what the data measures and leaves the figures to the data, which refreshes while the text stays. Each publish and text edit sends every sentence to TypeSafe's Jev model (`src/lib/library/evergreen.ts`, `evergreenRule.ts`):

- A sentence that a data refresh would make false is refused with 400 `not_evergreen`. A doubtful one passes with a warning.
- A title or heading that names a data year is refused in code, unless every card's period is fixed. A year that is a base, a start, or a target passes.
- A snapshot's text is not checked, since its data stays as published.

The check fails closed. Without `TYPESAFE_API_KEY`, or while TypeSafe does not answer, a publish or text edit answers 503 `evergreen_check_unavailable` and logs `library_evergreen_unavailable` with the cause. The rest of the site does not use the key.

The thresholds are fitted on the labelled sentences in `src/lib/library/test/evergreen/`. Two held-out sets check them, and no fit reads those. A change to `MODEL`, the questions, the sentence splitting, or the thresholds fails the replay tests until the sets are recorded again with `TYPESAFE_API_KEY=<dev key> node scripts/fit-evergreen.mjs`, then with `--holdout` and `--holdout2`. `--sweep` prints the errors with no call. The lists of known errors in the tests (`KNOWN` and `known`) change with them.

### Prototypes

`prototypes/` lives on the `prototypes` branch, and `deploy-prototypes.yml` publishes it at `developmentfinance.org/prototypes*`. Branch from `prototypes` to work on one, and read its `prototypes/README.md`. `prototypes-sync.yml` merges every push to `dev` into that branch. When the merge conflicts or touches `.github/workflows/`, it opens a pull request for a person to finish with a merge commit.

## Docs corpus

The site serves `/docs`, the Markdown twins, the llms files, docs search, and the Roadmap page from one corpus, which the `dfo-docs` repository builds (its `docs/contracts/docs-corpus.md` has the layout). Two settings say where it is, and the first wins:

- `DOCS_BUCKET`: the bucket the publisher writes, as a name or `gs://<name>` on Cloud Run, or a `file://` URL or absolute path laid out the same way. The site serves the version that `current.json` names.
- `DOCS_CORPUS_DIR`: a corpus directory, read once per process. For a local run, the absolute path of `src/lib/docs/test/fixtures/corpus`.

With neither, the docs routes answer 503, and a production server refuses to start. A `gs://` bucket works only on Cloud Run, since the site reads it with the metadata server's token. To serve your own corpus locally:

```bash
# in dfo-docs
uv run dfo-docs-publish --site-out <corpus dir> --bucket /tmp/docs-bucket
# in the website
DOCS_BUCKET=file:///tmp/docs-bucket just start
```

The server checks the pointer at most every 60 s, when a docs request comes, and answers from the live version meanwhile. It opens and compiles every page of a new version before it serves it. What the log says:

- `docs_corpus_loaded`: the site moved to a version. With `fallback: true` it refused the pointer's version at startup and serves the `previous` one.
- `docs_corpus_refused` (ERROR): the pointer cannot be read or the new version fails a check, and the site keeps the live version. A refused version is not tried again while the pointer names it, so the line and its alert repeat until the pointer names another version.
- `roadmap_missing` (ERROR): the version has no roadmap. The docs work, the Roadmap page says that the roadmap is unavailable, and votes answer 503.
- `docs_home_pages_missing`: the docs home links to a page that the version lacks, and leaves the link out.

When no version loads, docs requests answer 500, and the site tries again after 60 s.

An uptime check calls `GET /api/docs/corpus`. It answers 200 when the site serves the version that `current.json` names, and 503 when it serves a fallback or nothing.

A page that the site links to from outside `/docs` is listed in `src/lib/docs/nav.ts`, and one that the docs home links to in `src/lib/docs/layout/home.ts`. Add its path to `required-pages.yaml` in `dfo-docs` first (`used_by: docs home` for the home), since the publisher refuses a corpus without a required page. The lists are fixed so that a corpus outage costs only the docs and the Roadmap page.

`pnpm test:docs` checks a running site against the fixture corpus's URLs. `node e2e/docs/local.ts` starts the production build on that corpus and runs it, as CI does.

## Docs layout

- The area tabs come from the `tabs` list in the corpus's root `meta.json` (`src/lib/docs/layout/tabs.ts`).
- The API reference at `/docs/reference/api` is served only while `DOCS_API_REFERENCE` is `on`. Otherwise its pages and its Try-it proxy answer 404, and the site never reads the API's OpenAPI document.
- The Technical blog (`tech-blog`) is hidden until the corpus has a page with `template: essay` and no `status: draft`. Publishing that page shows it, with no website release.

## Docs search

`GET /api/docs/search?query=<text>&limit=<n>` feeds the docs search box. It takes no API key. Each address gets `RATE_LIMIT_DOCS_SEARCH` calls per window on a counter of its own, high because one address can have many readers.

## Studio replay test

`pnpm test:studio-replay` plays the recorded conversations in `e2e/studio-replay/fixtures/` on both layouts, in headless Chromium against the production build, with no model or harness. Run it after `pnpm build`, or use `just studio-replay`, which builds first. It needs the same Postgres as `pnpm test`, and the browser once: `pnpm exec playwright-core install --only-shell chromium`. `STUDIO_REPLAY_SHARD=i/n` runs one of `n` parts.

### Record or edit a scenario

Run `just stack`, send the question from Studio, and save each response body of `/api/studio/turn` and `/api/studio/interrupt`. Then:

```sh
node e2e/studio-replay/fromStream.ts <name> "<question>" turn.sse [interrupt.sse ...] > e2e/studio-replay/fixtures/<name>.json
```

Add a `description`, and to each later segment `act` (how the test answers the pause) and `expect` (what the request must contain), as the other fixtures do. Add the name to `SCENARIOS` in `e2e/studio-replay/scenario.ts`. Keep every other value as the harness sent it.

The repository is public. Before committing a fixture, reword any question that a person typed, and search it for credentials, tokens, email addresses, internal hostnames, and session links.

## Visual checks

`pnpm test:visual` compares the pixels of the same routes on two running servers, so a styling change needs no committed baseline. Build and start the base and the head revision on two ports with the same environment, then:

```sh
pnpm test:visual --base http://localhost:3201 --head http://localhost:3202
```

The routes are in `e2e/visual/routes.ts`. `--max-pixels <n>` allows a difference (default 0), and the report goes to `visual-report/` or `--out <dir>`. Put `data-visual-noise` on an element that animates or draws at random, and the check paints over it.

## Contract copies

The site imports no DFO client package. It declares the bodies it reads, and three files are copied from the apis repository and formatted with Prettier:

| Copy                                                          | File in apis                            |
| ------------------------------------------------------------- | --------------------------------------- |
| `src/lib/proxy/proxy-codes.json`                              | `contract/client/proxy-codes.json`      |
| `src/lib/proxy/route-tombstones.json`                         | `contract/client/route-tombstones.json` |
| `src/lib/search/v2/test/fixtures/runtime-openapi.strict.json` | `contract/v2/openapi.strict.json`       |

To update them, copy all three from one commit on apis' `v2`, run Prettier on them, and write the commit's full hash in `src/lib/proxy/contract-source.json`. At a commit without `contract/client/`, the first two are in `packages/client-contract/src/dfo_client_contract/`.

`just check-contract-copies` checks only the form of the hash. CI runs `pnpm check:contract-copies --upstream v2`, or `--upstream main` for a pull request into `main`. It fails unless that branch has the commit, each copy equals its file there, and the proxy codes equal the branch's latest. So a proxy code changed in apis fails CI here until the copies are updated.

## Conventions

- **Styles.** The partials in `src/styles` are on the Sass load path (`@use "variables" as *;`). The root font size scales with the viewport, so write every design px value as `rem(x)`, or with `@include font-size()`. Breakpoints are `@include breakpoint(phone)` (under 660 px) and `@include breakpoint(tablet)` (660 to 1023 px).
- **Tailwind.** Only `src/app/(site)/docs` and `src/components/organisms/DocsShell` use it.
    - Next keeps a route's stylesheet after a client navigation, so key every rule in `docs.css` to `[data-docs-scope]` or a Fumadocs id.
    - Use the `fd-*` colours or a site token by name (`bg-(--color-sage)`). Tailwind's palette is off, because its names are site tokens.
    - Unlayered site rules beat every utility, so size a site component such as `Icon` inside the docs with an unlayered rule in `docs.css`.
    - After upgrading `tailwindcss` or `fumadocs-ui`, run `node scripts/scope-docs-css.mts`. A test fails until you do.
- **Colours and fonts.** Components use `var(--color-*)` and `var(--font-*)`, so that a section can re-theme its parts. Add a colour to both `_variables.scss` and `_root.scss`. Use SCSS variables only for breakpoints, sizes, and `rem()` maths.
- **Icons.** Put the SVG in `src/assets/svg/`, use `stroke="currentColor"`, run `just optimize-svg`, and register it in the `icons` map of `src/components/atoms/Icon/Icon.tsx`. Static image imports are off, so refer to bitmaps in `public/` by URL.
- **Buttons.** Use the `Button` atom for every button, and add variants there. Pass `icon="name"`, and give an icon-only button an `aria-label`. `data-button-zone` on a card makes the whole card trigger its button's hover. The timings are set in `Button.tsx` alone. Put hover styles behind `@media (hover: hover)`, so touch screens do not keep them.
- **Motion.**
    - Reveals: call `useReveal()` once per section, and mark elements with `data-reveal`, `data-reveal="text"` for text, `data-reveal-group` for a card, or `data-reveal-group="trigger"`. Stagger with `style={revealIndex(n)}`.
    - Text fill on scroll: `SectionHeading`, or the `TextFill` atom for other text.
    - Scroll work: `useScrollFrame(callback)`, with the progress formulas in `utils/scroll.ts`, `useInView(ref)` for visibility, and `usePrefersReducedMotion()` to turn motion off.
- **Safe areas.** The viewport is `viewport-fit: cover`, so each fixed piece (header, footer, Studio, drawers) pads by `env(safe-area-inset-*)` itself.

## The v2 API

The site reads dfo-apis through `/v2`, the citation links `/v/{cv}` and `/v/{cv}/data`, and the first-party `/internal/*` routes. It has no setting that turns a part of this off.

- **The site's proof.** Every `/internal/*` call carries a Google ID token of the site's service account (`src/lib/apisAuth.ts`). dfo-apis must read it (`DATASETS_PRINCIPAL_SOURCE=account`) and give the account the `refresh` and `component_accounts` grants in `DATASETS_PRINCIPAL_ACCOUNTS`. A visitor's `/v2` call goes without the token, so that it cannot gain those grants. The exception is the API's public address (`APIS_PUBLIC_ADDRESS`), where dfo-apis counts the call as the caller it names.
- **Visitor tokens.** `DFO_TOKEN_SIGNING_KEY` and `DFO_TOKEN_ISSUER` sign the token that names a signed-in user or a guest on a `/v2` call. A guest registers through `POST /api/guest`, which needs the two Turnstile keys and `CALLER_HMAC_KEY`. Without them Studio asks a signed-out visitor to sign in.
- **API keys.** dfo-apis counts keyed `/v2` calls, one total for each account, and the account panel and the admin page read the usage from it. The site counts the few keyed calls it answers elsewhere. [API keys](design/api-keys.md) has the rules.
- **Accounts and their components.** A sign-in moves a guest's pages to the account. It records the move in `guest_move` before it clears the guest's cookie, and a move that fails is made at the account's next session read. An account deletion makes the pending moves first, then asks the API to delete the account's components, because they are public. If either call fails, the deletion answers 503 and the account is kept. The database has the same rule: once a server has started, the `user_components_deleted` trigger refuses to delete a `user` row until the API has confirmed (`deploy/README.md`, "Account deletion and older images"). So in a local database that a server has started on, an account can be deleted only while the API accepts the site's proof.

## Going back from v2

Going back means serving the website's previous image with the settings it ran with, beside an API image that has the `/api` routes. This build has no v1 search page. The database needs no change.

1. Restore an API image that has the `/api` routes, with its v2 settings on, `DFO_V2_IDENTITY` and `DFO_V2_MOUNT_COMPONENTS` included. "Switch the readers back to v1" in dfo-apis' `deploy/README.md` gives the checks. Such an image gives out version 1 definitions on `/api` and version 2 on `/v2`.
2. To take the assistant back too, follow the rollback section of its deployment guide. `STUDIO_PROMPT_ENABLED` can stay on if the older assistant accepts `hold_removals`.
3. On the website, restore that image's `V2_*` settings and its `LIVE_REFRESH_PRINCIPAL` secret in the same revision that serves it, so keep a record of them until going back is ruled out. That image proves itself with the secret, so the API must accept it (`DATASETS_PRINCIPAL_SOURCE=secret`), which the restored API image does. That image's copy of this section names the settings that return its readers to v1. Keep on the ones that serve component pages, their files, the citation links, and account deletion.
4. Keep later deploys off the restored image. A push to the environment's branch deploys that branch's commit.

Conversations, datasets, shares, component pages with their embeds and files, and `/v/{cv}` links survive and open, and data made on v2 goes on refreshing. These things stop until this build serves again:

- Studio and the Library make no new component pages. Owners can edit and withdraw the ones they have.
- With the older assistant, a canvas that has a card made on v2 cannot get a new live link, and such a card cannot get a new link of its own. A snapshot link to the whole canvas works.
- With the older assistant, a card made on v2 has no menu to change its unit.

To return, restore the v2 assistant, then serve this build. An image older than the v2 release is no way back: it cannot read component pages, and "Account deletion and older images" in `deploy/README.md` says what it does to an account deletion.

## Legacy API retirement

The site mirrors no v1 route, and keeps old addresses working:

- Each `/api/v1` address in `src/lib/proxy/route-tombstones.json` answers a plain read that has a successor with a 308 to it, and anything else with `410 route_removed` and a `next` request (`src/lib/proxy/retiredRoutes.ts`). Any other `/api/v1` address answers 404.
- The addresses of data files that people cite or embed answer first, with the file that the API stored (`src/lib/proxy/citedFiles.ts`). Withdrawn data answers `410 version_withdrawn`. A missing or withdrawn file is never replaced with a fresh build.
- The v2 viewer opens old shares and dataset links, and `/api/search-restore` opens edited permalinks. Keep `src/lib/search/storedSearchShare.ts` while any share link of the legacy store is in use.

`V1_ROUTE_NOTICES` maps a route group to an explicit UTC `deprecated_at` and an optional `sunset_at`, which its answers carry as headers.
