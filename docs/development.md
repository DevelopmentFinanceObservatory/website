# Development

Next.js 16 (App Router, Turbopack) + TypeScript + SCSS modules.

## Run locally

Needs Node 22.18 or newer (CI and the container use Node 26). The database
scripts and `pnpm test` run `.ts` files directly, which older Node
versions refuse. `just doctor` checks the version.

```bash
pnpm install
pnpm dev
```

Open [http://localhost:3000](http://localhost:3000).

Copy `.env.example` to `.env.local`. The static pages run without it. The
data search and graph pages need `SEARCH_API_BASE`, which the sample points
at the proxy in [Reach the dev APIs](#reach-the-dev-apis); the Studio needs a harness at
`STUDIO_API_BASE` and a `STUDIO_TOKEN`; accounts need `DATABASE_URL` and
`BETTER_AUTH_SECRET`. Email sign-in also needs a mail transport,
`AUTH_EMAIL_FROM` and the two Turnstile keys (`.env.example` has
Cloudflare's test keys for local use). Deployed, mail goes through the
Amazon SES API with `SES_ROLE_ARN`, `SES_REGION` and `SES_TOKEN_AUDIENCE`,
on temporary AWS credentials traded for the service account's Google ID
token minted for that audience. The role sends only as the address its
policy names, `studio@developmentfinance.org`, so `AUTH_EMAIL_FROM` and
`FEEDBACK_FROM` use that address in the same case, with or without a
display name. Locally, `SMTP_HOST` and the other SMTP settings point mail
at a mail catcher. To open the dev server from a
phone/tablet on the same network, put the machine's LAN IP in
`DEV_ORIGINS`.

The Studio has two layouts: `classic`, with the chat column, and `prompt`,
with the prompt box over the canvas. `/studio?studio=prompt` or
`?studio=classic` sets the `studio_variant` session cookie that picks one,
and a page with no cookie draws `prompt`. Shares and gallery items always
draw `classic`. A page draws `prompt` only while `STUDIO_PROMPT_ENABLED`
is `true`, `1`, `on` or `yes`. Unset or any other value draws `classic` on
every page. Every `prompt` request carries `hold_removals`, which an older
harness refuses, so turn the switch on after the harness that accepts
`hold_removals` is deployed, and off before that harness is rolled back.
A tab opened while the switch was on keeps sending `hold_removals` until it
reloads.

A live Studio share draws each card from dfo-apis' public slot card route
(`GET /api/presentation/shares/{id}/slots/{n}`), which checks for newer data
at most once per 15 minutes and takes no credential.

### Reach the dev APIs

The dev apis service (`dfo-dev-apis`) admits only callers that hold
`roles/run.invoker` on it. The deployed site proves its identity with an ID
token from the Cloud Run metadata server (`src/lib/apisAuth.ts`); off Cloud
Run the site sends no token. Local work goes through `gcloud run services
proxy`, which signs each call with your gcloud login:

```bash
gcloud auth login
gcloud run services proxy dfo-dev-apis --region northamerica-northeast1 \
  --project dev-fin-observatory --port 8083
```

Leave it running and set `SEARCH_API_BASE=http://localhost:8083`, as
`.env.example` does. Your account needs `roles/run.invoker` on the service,
directly or through a group; without it the proxy answers 403. Google does
not document whether the proxy renews its token after an hour, so if calls
start answering 401 or 403 later in a session, restart it.
The scripts below reach the APIs the same way.

### Run the whole stack

`just stack` runs the dev apis proxy (8083) and the Studio harness (8080)
from an `ai` checkout beside this one, Mailpit, and the dev server, in one
terminal. Each output line starts with its service's name (`apis`, `ai`,
`mail`, `web`), in its own colour on a terminal, with lines that look like
errors in red (`NO_COLOR=1` turns colour off). Ctrl-C stops them all:

```bash
gcloud auth login   # the proxy cannot prompt for it under `stack`
just stack
```

It looks for the `ai` checkout at `../ai`; pass `AI_DIR=<path>` for another
one. The harness needs `ai`'s own setup first (`just setup` and `just env`
there), and its environment synced after pulling (`uv sync --all-packages`
in `ai`). The harness waits briefly for the proxy to serve the presentation
release. If the release is unavailable, the harness starts with a warning.
Restart the harness once the proxy is ready to load its presentation tools.
A service that exits on its own leaves the others running. Postgres runs
outside `stack` (see [Database](#database)).

### Local email

Mailpit catches the site's mail locally (`brew install mailpit`); `just
stack` starts it when it is installed and port 1025 is free, and its inbox
is at <http://localhost:8025>. It listens on 127.0.0.1 only, since the
inbox holds sign-in codes that anyone on the network could otherwise read.
Point the site at it in `.env.local`:

```bash
SMTP_HOST=localhost
SMTP_PORT=1025
```

The SMTP transport requires STARTTLS and checks the server's certificate,
so a plain `mailpit` refuses the site's mail. `just mail-cert` (run by
`stack`) makes a self-signed certificate for localhost in `.mailpit/`, and
`just dev` adds it to Node's trusted certificates, keeping any certificates
already configured through `NODE_EXTRA_CA_CERTS`. To run Mailpit by hand,
generate the certificate and bind both listeners to loopback:

```bash
just mail-cert
mailpit --smtp 127.0.0.1:1025 --listen 127.0.0.1:8025 \
  --smtp-tls-cert .mailpit/cert.pem --smtp-tls-key .mailpit/key.pem --smtp-require-starttls
```

## just

The [justfile](../justfile) is the entry point for the commands below. It
wraps the pnpm scripts (listed under Scripts) plus the container and deploy
workflows. `just` with no arguments lists everything. Install it with
`brew install just` if you don't have it.

| Section               | Recipes                                                                                              |
| --------------------- | ---------------------------------------------------------------------------------------------------- |
| Setup & Configuration | `setup`, `env`                                                                                       |
| Development           | `dev`, `stack`, `mail-cert`, `start`, `optimize-svg`                                                 |
| Database              | `db-up`, `db-migrate`, `db-reset`, `db-generate`                                                     |
| Quality               | `lint`, `format`, `typecheck`, `test`, `build`, `studio-replay`, `bundles`, `workflow-lint`, `check` |
| Container             | `docker-build`, `run-local`, `clean`                                                                 |
| Diagnostics           | `status`, `doctor`, `logs`, `deployed`                                                               |
| Deploy config         | `set-dev-deploy-vars`                                                                                |

Run `just <recipe>` to see what each one does, or `just --list` for the
one-line descriptions.

## Database

Accounts and saved conversations live in Postgres, migrated by
`db/apply-migrations.ts`. `db/migrate.ts` runs it against Cloud SQL in
deployed environments, and `db/migrate-local.ts` runs it locally.

First-time setup:

```bash
just db-up       # start a local Postgres container (postgres:18.4, port 5433)
just db-migrate  # create the migrator/runtime roles and apply migrations
```

`.env.local`'s default `DATABASE_URL` (copied from `.env.example`) already
points at the `website_runtime` role `db-migrate` creates, so nothing else
to configure. Until `just db-up` and `just db-migrate` have run,
database-backed requests (sign-in, saved conversations) fail with a
connection error. The `pnpm dev` fallback that logs a warning and keeps
serving applies only when neither `DATABASE_URL` nor `WEBSITE_DB_*` is set.
A production start with no database fails outright.

The container uses port 5433 so it can run next to a Postgres installed on
the machine. If 5433 is taken too, set `PGPORT` to another port for
`just db-reset`, `just db-migrate` and `pnpm test`, and change the port in
`.env.local`'s `DATABASE_URL` to match. `db-up` keeps the port a container
was created with, so switching ports, including moving an older container
off 5432, needs `just db-reset`.

### Use a Postgres you already run

Instead of the container, the database can live on a Postgres you already
run, such as a Homebrew `postgresql@18` on 5432. Docker isn't needed for
that. It should be version 18, the version CI runs. `db-migrate` and the
tests read the superuser connection from `PGHOST`, `PGPORT`, `PGUSER` and
`PGPASSWORD`, which default to the container (`localhost`, `5433`,
`postgres`, `postgres`). Set them for your server, for example in a
gitignored `.envrc` if you use [direnv]:

```bash
export PGHOST=localhost
export PGPORT=5432
export PGUSER="$USER"   # Homebrew's superuser is your login name
export PGPASSWORD=      # empty under Homebrew's default trust auth
```

Change the port in `.env.local`'s `DATABASE_URL` to match, then run
`just db-up && just db-migrate` as usual. When something other than the
container answers at `PGHOST:PGPORT`, `db-up` starts no container. It checks
that `PGUSER` logs in as a superuser, warns if the server isn't version 18,
and leaves the rest to `db-migrate`.

On that server, `db-migrate` creates a `website` database and three roles:
`website_migrator`, `website_runtime` and the `NOLOGIN`
`website_export_reader`. Roles are cluster-wide, so they stay after the
database is dropped, and `db-migrate` resets the two passwords each run.
`pnpm test` creates randomly named databases and roles and drops them when
it finishes. `just db-reset` refuses to touch a server it didn't create. To start over
there, use the same connection defaults as `db-migrate`:

```bash
PGPASSWORD="${PGPASSWORD-postgres}" dropdb \
  -h "${PGHOST:-localhost}" -p "${PGPORT:-5433}" \
  -U "${PGUSER:-postgres}" website &&
  just db-migrate
```

[direnv]: https://direnv.net

Schema change workflow:

1. Edit `db/schema.ts`.
2. `just db-generate` generates a migration under `db/migrations` from
   the diff.
3. Review the generated SQL.
4. `just db-migrate` applies it to the local database.
5. Commit the migration alongside the schema change.

Never run `drizzle-kit push`, `drizzle-kit migrate`, or `better-auth
migrate` directly. Migrations apply only through
`db/apply-migrations.ts` (via `db-migrate`), which renders the
migrator/runtime role placeholders in migration `0000` and takes the
advisory lock that keeps concurrent runs from double-applying. The other
tools do neither. Never edit a migration that has already applied, even
locally. Write a follow-up migration.

In the dev environment, every deploy runs a migration Job against the same
image before the service rolls out.

### Database errors

Postgres quotes the row it refused in an error, and drizzle quotes a query's params, so an error loses both where it is made and can then be logged, stored or reported like any other. Every connection uses the `Client` or `Pool` of `db/client.ts`, and ESLint refuses the ones `pg` exports. They leave an error its code and the schema, table, column and constraint it names, and Postgres's own message where that points at a missing table or column in the statement or refuses permission on an object. Postgres points at nothing for most DDL, so a migration that alters or drops a missing table prints `42P01` without the table's name. `patches/drizzle-orm@0.45.2.patch` takes the params off `DrizzleQueryError` and adds the database error's message, so a stack names the code. The patch names one version, so an install with another version of drizzle-orm fails until the patch is made again (`pnpm patch drizzle-orm`). `db/test/error-values.test.ts` covers both.

A failed migration names its file and the statement's place in it (`0036_name.sql, statement 2 of 5`), and both files when two hold the statement.

### Card reference backfill

`scripts/backfill-card-refs.ts` gives Studio cards stored without a
component reference their `ref` and `frame`, in `conversation.data` and
`share.data`. A card needs both to be shared live. Cards saved before
3 October 2026 have neither and hold their values as `csv`.

```bash
node scripts/backfill-card-refs.ts              # dry run: report only
node scripts/backfill-card-refs.ts --validate   # counts and validation only
node scripts/backfill-card-refs.ts --write      # write matched cards
```

It reads the database from `DATABASE_URL`, or from the `WEBSITE_DB_*`
variables the runtime uses for Cloud SQL, and component revisions from
`SEARCH_API_BASE`. Node does not load `.env.local`, so set them on the
command line. Against dev, start the proxy from
[Reach the dev APIs](#reach-the-dev-apis) and pass
`SEARCH_API_BASE=http://localhost:8083`.

A card's `id` is its component id. The script reads every revision of that
component and takes the one revision that gives the card its title and its
values exactly (`src/lib/studio/cardRefMatch.ts`). A card that no revision
reproduces, or that more than one does, is left without `ref` and listed
with the reason. Text cards, cards that have `ref`, and search shares are
left as they are.

Every run prints the shares by kind and mode, the data cards with no
component reference, and the cards on a derived frame by week, for shares
and for conversations. It then validates the match on the cards saved with
their revision: it takes `ref` and `frame` off each, matches it, and reports
how many it recovered correctly, wrongly, and not at all. `--write` is
refused unless that run finds no wrong match over at least 300 cards, which
puts the wrong-match rate below 1% at 95% confidence.
`--override-validation` writes anyway.

A write changes one row per transaction and only the matched cards in it.
Running it again writes nothing.

## Conventions the pipeline relies on

Changing any of these is fine if the workflows and `deploy/Dockerfile` change in the same pull request.

- pnpm is the package manager, with a committed `pnpm-lock.yaml` and a `packageManager` field in `package.json`. The pnpm setup in `ci.yml` reads its version from that field and fails without it.
- TypeScript runs in strict mode on the Next.js App Router.
- `package.json` defines `lint`, `typecheck`, `test` and `build` scripts, which `ci.yml` runs.
- `ci.yml` runs on every ready pull request, `deploy.yml` calls it on every push to `dev`, and `deploy-v2.yml` calls it on a push to `v2` unless it already passed on the same tree on the merged pull request (`deploy/README.md`, v2 environment). It runs five jobs in parallel, each on its own checkout and install: `static` (client provenance, ESLint, Stylelint, typecheck), `test` (`pnpm test` against a Postgres service), `replay` (two shards, each building the site and playing half the Studio replay tests, with the first also checking the docs URLs), `bundles` (the five `db/` bundle builds and `scripts/check-bundles.sh`), and `workflow-lint` (actionlint and zizmor, offline, at the versions pinned in `ci.yml`, over `.github`). The `ci` job passes only when every other job succeeds, and it is the check the branch rulesets require. `just check` runs the same steps one after another, except the docs URL check.
- `deploy.yml` deploys to the dev service once `ci` passes, when the push changes a file outside `prototypes/` and `.github/workflows/deploy-prototypes.yml`. `deploy-v2.yml` deploys to the v2 environment once `ci` has passed on the pushed tree, when the client provenance check passes, the commit is still the tip of `v2` and the repository variable `DEPLOY_V2` is `true`.
- `next.config.ts` sets `output: 'standalone'`, so `deploy/Dockerfile` can copy the standalone server into the runtime image.

## Branches and releases

`dev` is the default branch. Contributors branch from it and open a pull request into it. The `ci` check has to pass before merge, and force-pushes are blocked. Each merge deploys to the dev service.

`main` is production. To release:

1. Confirm the `dev` commit you want is deployed and validated on the dev service.
2. Open a pull request from `dev` into `main`. `main` requires one approval and the `ci` check, and blocks force-pushes and deletion.
3. Merge it. `deploy-prod.yml` builds and deploys that commit once the release reviewers approve the `production` GitHub Environment.
4. Tag it: `git tag prod-YYYY-MM-DD <sha> && git push origin prod-YYYY-MM-DD`.

## Deployed services

The services run in the `dev-fin-observatory` GCP project, region `northamerica-northeast1`. GitHub Actions builds the `dfo-website` image and updates the Cloud Run dev service after `ci` passes on a push to `dev` that changes a file outside `prototypes/` and `.github/workflows/deploy-prototypes.yml`. `infra` owns the Cloud Run service definition (service account, scaling, secrets, environment variables). This repository's CI only swaps images onto the service `infra` defined. `just deployed` prints the live service's URL, revision and image, and `just logs` tails its logs.

The `apis`, `ai` and `dcp` repositories run their own dev services. `apis` and `ai` return 404 at the root and serve Swagger UI at `/docs`. `deploy/README.md` lists the GitHub variables, secrets and GCP prerequisites.

### Library switch

`LIBRARY_ENABLED` on the Cloud Run service decides who sees the Library. Exactly `true` opens it to everyone. Unset or any other value keeps `/library` and its artifact pages to the admins on `ADMIN_EMAILS`, who publish from the Studio and edit artifacts as usual while their Library pages say noindex, and answers everyone else with the site's 404. While it is off the footer leaves out its Library link and the sitemap leaves out every Library URL. `infra` sets the variable, and a new revision applies it with no rebuild: the Library pages and the sitemap render per request, and the footer asks `GET /api/library/enabled` in the browser, since a page prerendered at build time holds the build's environment.

A publish makes an unlisted share in dfo-apis, which anyone with its `/s/` link can open while the Library is off as well, so preview publishing is for material already cleared for public access.

Withdrawing an artifact (Delete in its Edit dialog) first takes its share down in dfo-apis, or records it in `share_cleanup` when dfo-apis cannot. Once one of those holds, one statement sets `withdrawn_at` and clears the share token, and the `library_artifact_erase_withdrawn` trigger (migration `0033`) erases the title, description, text section, sources, steps and topic links of any row written with `withdrawn_at` set. The row keeps its slug, kind, mode, dates, publisher reference, share id and publish key. The slug stays taken, so a cited URL keeps naming the artifact and says it was withdrawn and when. The publish key makes a retried publish answer `artifact_withdrawn`, and the share id names the share an operator looks up. When neither the take-down nor the record succeeds, `DELETE /api/library/artifacts/<id>` answers a retryable 502 `transient_unavailable` and changes nothing, so the artifact stays published and a second Delete tries again.

### Library share check

`db/check-library-shares.ts` (`node dist/check-library-shares.cjs` in the image, a daily Cloud Run Job) proves that every published Library artifact reads and draws as its page draws it. It lists the `library_artifact` rows with no `withdrawn_at` and reads each one's share from dfo-apis (`GET /api/presentation/shares/{id}`) with the runtime service account's ID token. The share's mode must be the artifact's. For each card the page shows from a slot (`shownPageCards` in `src/lib/studio/slotCards.ts`: the payload's held data cards among those the share shows through `shownCardsOf` in `src/lib/chat/canvas.ts`, the rule EmbedView and the Library page apply, which is every card its canvas shows and only the first for a card share, or every filled slot when the payload has none) it reads and draws the slot's card (`GET .../slots/{n}`) through the page's own read, `slotTargetOf` and `readSlotTarget` in `src/lib/share/cardLoad.ts`, uncached, which refuses a snapshot slot's answer on another frame or of another card. Then it reads each such slot's JSON rows (`GET .../slots/{n}/data`). A card the canvas hides, such as an older live card the latest turn replaced, holds no slot and is not read. It checks four artifacts at a time, each making its reads in turn. Each artifact's line names it by `artifact` (its id) and `slug`, with `result` (`ok`, `failed` or `unfinished`). No line carries a share id. Each failed read is one JSON log line with `event` `library_share_check_failed`, severity `ERROR`, and the read's `read` (`share`, `card` or `data`), `slot`, `widget`, `class`, `status`, dfo-apis' `code` and `retryable`. The classes are `share_gone` (the share answers 404, so the page shows nothing), `empty_slot` (the page draws a card from a slot that holds none, or names no slot), `undrawable` (a slot's card resolves nothing the page can draw), `frame_unavailable` (a slot's card or rows answer 404 `frame_unavailable`), `no_rows` (a live slot answers 200 with no rows; a snapshot keeps the rows it was published with), `refused` (any other refusal, a data card whose slot records no frame, a snapshot slot that answers another frame or card than its record pins, a share whose mode is not the artifact's, with code `mode_mismatch`, or an answer that arrives but cannot be read) and `transient` (a 5xx, a 429, a timeout, or an answer that never came or stopped before its end). The class names the fault, and `retryable` decides whether the read is made again: a read that met no answer, a 429, a 5xx with no problem document, or a refusal dfo-apis marks `retryable` (a `frame_unavailable` whose frame is expired or pending, a `service_unavailable`). An artifact whose failures are all final is logged as it finishes, as is one that reads (`library_share_check_ok`). After 30 seconds the run makes each retryable read again, alone, and logs its artifact. The run stops 57 minutes after the command starts (`RUN_DEADLINE_MS`), three minutes under the Job's 3600 s task timeout, which leaves time for the container's start, the log lines and the pool's close. The deadline aborts every read in flight and the wait before the second reads, and no read starts after it. Each artifact without a verdict by then logs a line for each failure its reads met before the deadline, then one `library_share_check_failed` line with class `unfinished`, code `run_deadline` and `read` null. A read the deadline cuts off is left out, and a second read it cuts off leaves the first one's failure. Opening the pool and listing the artifacts spend the same deadline, so a database that never answers ends the run with a `check_failed` line of code `run_deadline`. A share whose payload holds malformed canvas fields reads as a save without them, as the viewers read it, and a payload the check still cannot read fails that artifact alone, as `refused` with code `payload_invalid`. The run's last line, `library_share_check_summary`, counts the artifacts, the unfinished ones, the failures by class, the reads made again, and the requests, response bytes and milliseconds the run took. A run that cannot run at all, for want of a setting or the database, logs one `library_share_check_failed` line with class `check_failed` and the error's code. The job exits 1 when any artifact fails after the second read, any is unfinished, or the run cannot run, and 0 otherwise, including when no artifact is published. A log-based metric on `jsonPayload.event="library_share_check_failed"` is the alert hook, so keep that name unchanged. Run it locally with `DATABASE_URL` and `SEARCH_API_BASE` set, after `pnpm build:check-library-shares`.

### Conversation erasure

The harness (dfo-ai) keeps its own copy of every Studio conversation. `db/erase-conversations.ts` (`node dist/erase-conversations.cjs` in the image, a daily Cloud Run Job) has it erase the ones nobody can open: those whose account was deleted, which leaves `studio_session_owner.user_id` null, and those whose owner has no saved conversation naming them, which two runs a day apart must find. A guest's conversation has no owner row, so the job never sends it.

Without `--apply` the run writes nothing in either database and counts what it would erase. With `--apply` the erasure is permanent. The first run that finds a conversation unsaved sets its `unsaved_at`, which a save, a signed-in turn or an answer to its pause clears. The next takes the owner off, so the proxy refuses further turns, sets `queued_at`, and sends the id to `POST /api/studio/erase`. A row gets its `erased_at` when a later run hears that the harness holds nothing under the id. A conversation with a turn running is left for the next run.

The last line, `conversation_erase_summary`, counts the conversations sent (`due`), the unsaved ones whose owner is still on (`unsaved`, which only a dry run sends), and the harness's answers (`erased`, `absent`, `busy`, `failed`). A run that stops, or in which one failed, logs `conversation_erase_failed` and exits 1, and the next run sends what is left. No line carries an id. Run it locally with `DATABASE_URL`, `STUDIO_API_BASE` and `STUDIO_TOKEN` set, after `pnpm build:erase-conversations`.

### Card citation backfill

`db/backfill-card-cites.ts` (`node dist/backfill-card-cites.cjs` in the image) gives each stored citation of a published Library artifact the id of the card it cites (`LibraryCardCite.card`), so the page reads a card's citation by its id. An artifact published before citations named their cards holds them in its share's page order (`shownDataCardIds`), so the backfill reads each share from dfo-apis and names the citation at each place by the card at that place. It writes an artifact only when its share shows as many distinct data cards as it holds citations, and only while its citations equal the ones it read. Each artifact gets one `library_card_cites_backfill` log line with its `outcome`, and the run ends with a `library_card_cites_backfill_summary` line counting them. The run exits 1 when an artifact was left unnamed for a fault an operator can act on (`unreadable`, `count_mismatch`, `duplicate_ids` or `changed`), and 0 otherwise. `share_gone` and `mixed` are permanent states, logged and counted apart.

Run it dry first, which logs what a write would do and writes nothing, then with `--write`:

- On Cloud Run, as an execution of the Library share check Job, whose command is `node`, with its arguments overridden: `gcloud run jobs execute <library share check job> --region northamerica-northeast1 --wait --args=dist/backfill-card-cites.cjs`, then again with `--args=dist/backfill-card-cites.cjs,--write`. The Job holds the database settings and the service account that dfo-apis accepts.
- Locally, with `DATABASE_URL` and a `SEARCH_API_BASE` that reaches dfo-apis through an authenticated proxy: `pnpm build:backfill-card-cites`, then `node dist/backfill-card-cites.cjs` and `node dist/backfill-card-cites.cjs --write`.

### Identity reference collector

`db/collect-identity-references.ts` (`node dist/collect-identity-references.cjs` in the image) writes the website's part of an identity snapshot, the JSON Lines file `scripts/identity_assemble.py` in dfo-apis joins with the parts of the other two services. It names every dataset (`spec_`) and computed frame (`ops_`) id the database stores, with the content version beside it where one is stated. `db/identity-references.ts` holds the extraction.

- The references come from `share_ref`, `conversation.data` and `share.data`. A second query counts them by another route, and a difference stops the run.
- Every column must be read by a source, declared in `UNREAD` with a reason, or of a type that cannot hold an id. A migration that adds any other column stops the run by name until the column is declared.
- Each read and declared column is searched whole for ids and versions, in the database, and the part lists what no reference names, such as a link in a reply.

The part's first line is its header, which names the release and the time the run started. Each reference line after it is one stored pair:

- `key` is a random name for the line.
- `source` is the source the pair came from.
- `spec_id` is the dataset or computed frame id.
- `content_version` is the version stored with the id, left out when none is.
- `version_dropped` is true when the stored version does not fit the version grammar.
- `definition` is the stored `share_ref.identity`, present only when it reads as an identity document.

The last line is the trailer:

- `counts` is the number of references each source holds, from the second query.
- `collections` is how many of them name a collection (`col_`), per source.
- `other_ids` is how many of them name nothing the id grammar knows, per source.
- `schemas` lists the database schemas the run read.
- `columns` says how each column was treated (`read`, `unread`, `type` or `ungranted`) and why.
- `text_ids` gives, for each searched column, the distinct ids `found`, their `occurrences`, and in `unextracted` the ids no reference names.
- `unextracted_versions` lists each version no reference names together with its id, as `<id>@<version>` where the text shows the id and as the version alone elsewhere. A version that stands alone counts as named when any reference has that version, whatever its id.
- `version_columns` names, for each entry of `unextracted_versions`, the columns it was found in.
- `usage_log` gives, for `event.props` alone, the count of ids recorded (`references`) and the `ids` and `versions` no reference names, which open nothing and so do not stop the assembly.
- `definitions_withheld` lists the ids whose stored identity did not read as an identity document and was left out.
- `read_at` is when the run began and finished reading.

With `--share-owners` in place of `--release`, the command writes the owner of each share made while signed in ([share-export.md](share-export.md), "Reconcile owners during the v2 transition").

The run reads in one read-only transaction as the runtime role. It exits 0 when the part is written, and 1 when it is not, with nothing left at the output. An output that exists is refused. The log line names tables, columns, codes, counts and the ids of `definitions_withheld` alone.

- On Cloud Run, as an execution of the Library share check Job with its arguments overridden: `gcloud run jobs execute <library share check job> --region northamerica-northeast1 --wait --args=dist/collect-identity-references.cjs,--release,<release>,--out,gs://<bucket>/<object>`. The Job's service account must be allowed to create objects in the bucket.
- Locally, with `DATABASE_URL`: `pnpm build:collect-identity-references`, then `node dist/collect-identity-references.cjs --release <release> --out <path>`.

### Evergreen check

A publish and an edit of a live artifact's text hold the text to the evergreen rule. A snapshot's data stays as published, so its text is not checked. The text says what the data measures and how to read it, and leaves the figures to the data, which refreshes after publication while the text stays as written. `src/lib/library/evergreen.ts` splits the title, description, section heading and section text into sentences and sends each sentence to TypeSafe's Jev model (`MODEL` in `src/lib/library/evergreenRule.ts`, pinned to a release) in a request of its own, up to `REQUEST_CONCURRENCY` (8) at once. A line ending in a colon and the list items after it that carry no full stop, `!` or `?` make one sentence, since an item such as "Norway" says nothing without the line that introduces it. The request's state holds the sentence and its part (`title`, `description`, `section heading` or `section text`) and nothing else. Five Nouls ask about it. `stale` asks whether a data refresh could make the sentence false or out of date. `value`, `ranking`, `change` and `period` ask whether it states a figure, an order, a movement or a dated result, each with structured criteria and examples, and the highest of them names the claim's kind. The criteria count text that names the kind of view without stating the result, such as "Latest data", "Top 10 recipients" or "Trend in aid to agriculture", as evergreen.

`decide` refuses a sentence when its `stale` Noul is at least `T_HIGH` (0.8) and its highest kind Noul at least `T_KIND` (0.5). A title or section heading that names a range of years ("2013 to 2022", "2000–2023", "between 2016 and 2021") is refused in code whatever the answers, since the chart outgrows the range when new data arrive. So is one that names a single year as the data's period, as the object of "in", "for", "during", "as of" or "at end" ("Total ODA in 2023") or after a closing comma, colon or dash ("Bilateral giving by member, 2023"). A year after "since", "from", "compared with", "relative to", "before", "after", "base year" or "prices", or before "prices" or "dollars", is a base or a start, and one after "target", "goal", "agenda" or "deadline" dates a goal. Neither counts (`namesDataYear`). Both year rules apply only while some data card's periods can move. When any sentence of the text names a year from 1900 to 2099 (`namesYear`), the check reads each data card's `period_mode` from dfo-apis (`GET /api/presentation/components/{id}?revision={n}`, `allPeriodsFixed` in `src/lib/library/periods.ts`). The publish reads the cards it shares, and an edit reads the slots of the artifact's share. When every card is `fixed`, as with a chart pinned to 2023, the year rules spare the title and headings, and the `period` Noul names no claim, since a fixed period cannot go stale. A sentence then passes without a warning unless its `value`, `ranking` or `change` Noul is at least `T_KIND`, and with one that high it warns or is refused by its `stale` Noul as any sentence is. A missing or unknown `period_mode` (`mode_missing`, `mode_unknown`), a card with no revision (`no_revision`), no data card (`no_cards`), a refusal, or no answer within `PERIOD_DEADLINE_MS` (3 s) counts as rolling and is logged as `library_period_mode_unknown` with that `cause`. The reads run beside the TypeSafe requests, inside `CHECK_DEADLINE_MS`. Years in a description or section text are left to Jev. A refused sentence makes the route answer 400 `not_evergreen` with one entry per sentence in `errors`. Each entry holds `pointer` (the field, as `/content`), `start` and `end` (offsets into the field as the server stores it), `quote`, `kind` and `reason`. A sentence passes with a warning when its `stale` Noul is between `T_LOW` (0.3) and `T_HIGH`, or at least `T_HIGH` with no kind Noul at `T_KIND`. The publish's 201 or 200, the edit's 200 and the 400 all carry `warnings`, a list of `{ pointer, start, end, quote, kind }`. An edit checks only the fields it changes. Nothing is stored and no share is made until the text passes.

The check fails closed, and publishing stays closed until TypeSafe answers again. Without `TYPESAFE_API_KEY`, or when TypeSafe times out, rate-limits, fails, answers with another model or leaves a question unanswered, the route answers 503 `evergreen_check_unavailable` with `Retry-After: 5`. Each request gets one retry, which ignores a longer `Retry-After`, and the whole check stops after `CHECK_DEADLINE_MS` (12 s). When TypeSafe refuses the text itself, with a 400 or a 413, the route answers 502 `evergreen_check_refused`, which a retry would not mend. Any other 4xx answers 503. Text of more than `MAX_CANDIDATES` (160) sentences in all is refused before any call, with 400 `evergreen_too_long` at the field that passes the limit and the limit in `limit`. That is 20 rounds of 8 requests, which at the recorded 95th-percentile request time of 0.29 s take about 6 s. Only the publish and edit routes call TypeSafe, so the server starts and every page works without the key. The log lines carry no text. Each names the artifact by its id on an edit or its publish key on a publish. `library_evergreen_unavailable` and `library_evergreen_refused` give the cause (`missing_key` without the key) and status. `library_evergreen_not_evergreen` logs each refused sentence and `library_evergreen_doubt` each warned one, with the field, offsets, kind and all five Nouls in `nouls`, and the refusal also names its `rule` (`nouls`, `year_range` or `data_year`).

The thresholds are fitted on the dev set of 294 sentences, 219 of them evergreen. Of these, 73 come from `src/lib/library/test/evergreen/labelled.json`, sentences in the style of Studio text, less the 10 the criteria quote. The other 221 are the sentences of the 45 whole artifacts in `eval-candidates.json` and `eval-additions.json`, labelled in `eval-labelled.json` and `eval-additions-labelled.json` as the routes split them. Errors, as false blocks and misses, by threshold:

| `T_HIGH` | `T_KIND` 0 | 0.25 to 0.45 | 0.50  | 0.55  | 0.60  |
| -------- | ---------- | ------------ | ----- | ----- | ----- |
| 0.70     | 5 / 1      | 1 / 2        | 1 / 2 | 1 / 2 | 0 / 3 |
| 0.75     | 4 / 1      | 0 / 2        | 0 / 2 | 0 / 2 | 0 / 3 |
| 0.80     | 4 / 1      | 0 / 2        | 0 / 2 | 0 / 2 | 0 / 3 |
| 0.85     | 4 / 1      | 0 / 2        | 0 / 2 | 0 / 2 | 0 / 3 |
| 0.90     | 1 / 3      | 0 / 4        | 0 / 4 | 0 / 4 | 0 / 5 |

`T_HIGH` 0.8 and `T_KIND` 0.5 sit inside the flat region. `T_KIND` 0 is the refresh Noul alone. The two misses both warn: "The figure for 2024 is preliminary and may be revised." (`stale` 0.57) and "Adaptation finance is still far below what countries need." (`stale` 0.92, no kind Noul above 0.1). Every one of the 24 artifacts with a claim has a refused sentence, and none of the 21 evergreen artifacts does. Asked five times, no sentence's refusal changed. `stale` Nouls moved by up to 0.19, and 256 of 294 stayed within 0.05.

Two held-out sets, which no fit reads, check the rule on artifacts that share no sentence with the dev set or with each other, each labelled blind by a second model. The figures below replay their recordings through the check as it ships, at 0.8 and 0.5.

`holdout-candidates.json` holds 30 artifacts, labelled in `holdout-labelled.json`, covering definition lists, lists under a lead-in, years in titles, "latest" and "top" labels, and noun-phrase titles. Of their 128 sentences, 18 are not evergreen. The check refuses 2 of 110 evergreen sentences (1.8%), both descriptions that name a top list ("The recipients that took the most bilateral aid in one year."), and lets 1 of 18 claims through (6%), the heading "Recent rise", with a warning. Every one of the 18 artifacts with a claim is refused, and 1 of 12 evergreen artifacts is refused, on its description.

`holdout2-candidates.json` holds 21 artifacts, labelled in `holdout2-labelled.json`. Half name a year in a title or heading as the data's period, a base year, a range, the date of a method or an edition, or the latest year, and the rest are ordinary artifacts. Of their 87 sentences, 11 are not evergreen. The check refuses 1 of 76 evergreen sentences (1.3%), the heading "Why the line breaks in 2018", whose year dates a method and which `namesDataYear` reads as a period. It lets 1 of 11 claims through (9%), the title "Debt statistics, 2024 edition" (`stale` 0.52), with a warning. 9 of the 10 artifacts with a claim are refused, and the one that passes warns on its missed title. 1 of 11 evergreen artifacts is refused, on that heading.

`TYPESAFE_API_KEY=<dev key> node scripts/fit-evergreen.mjs` sends every dev sentence as the routes do, writes the answers and the model to `recorded.json` and `eval-recorded.json`, and prints the errors for each pair of thresholds. `node scripts/fit-evergreen.mjs --sweep` prints the same from the recordings with no call. `--holdout` and `--holdout2` send a held-out set, write `holdout-recorded.json` or `holdout2-recorded.json` and print the errors at `T_HIGH` and `T_KIND`, and with `--sweep` they reprint them with no call.

`src/lib/library/test/evergreenReplay.test.ts` and `src/lib/library/test/evergreenEvalReplay.test.ts` replay the four recordings in CI against the lists of sentences the rule is known to misjudge (`KNOWN` and `known`). A change to `MODEL`, to the questions, to the sentence splitting or to the thresholds changes the requests' digests or the decisions, and fails until the sets are recorded again or the lists updated.

### Prototypes

`prototypes/` lives on the `prototypes` branch and builds and deploys apart from the website. `deploy-prototypes.yml` publishes that branch to `developmentfinance.org/prototypes*` on each push to it and previews pull requests into it. `prototypes-sync.yml` merges every push to `dev` into `prototypes`, opening a pull request when the merge conflicts or touches `.github/workflows/`, and `prototypes-daily.yml` rebuilds it every morning so its figures follow DFO. `deploy.yml` and `deploy-prod.yml` ignore `prototypes/`. Branch from `prototypes` to work on a prototype; its `prototypes/README.md` covers adding one, building and previewing locally, and the deploy secrets.

## Docs corpus

The site serves `/docs`, the Markdown twins, the llms files and docs search from one corpus, in the layout of the docs corpus contract (`docs/contracts/docs-corpus.md` in the `dfo-docs` repository). Two settings choose where it comes from, read in this order:

- `DOCS_BUCKET` names the bucket the `dfo-docs` publisher writes: a bucket name or `gs://<name>` on Cloud Run, or a `file://` URL or absolute path for a directory laid out the same way. The site serves the version that `current.json` names.
- `DOCS_CORPUS_DIR` names a corpus directory, read once per process.

With neither set, the docs pages, Markdown twins, llms files, docs search and skill zips answer 503, the first such request logs a `docs_corpus_unconfigured` line, the Roadmap page fails and its vote writes answer 503, and the rest of the site works. A production server refuses to start without one of the two (`src/instrumentation.ts`). At startup the server loads the served corpus before it takes requests, waiting up to 8 s (`DOCS_LOAD_WAIT_MS` in `src/instrumentation.ts`, run by `awaitDocsWarmup` in `src/lib/docs/source/warmup.ts`), and logs a warning when the load fails or outlasts the wait. After a timeout the load keeps running and the first docs request waits for it. After a failure with `DOCS_BUCKET`, docs requests answer 500 until the pointer's 60 s check interval has passed, even when the bucket has recovered, and the first request after that loads the corpus again. After a failure with `DOCS_CORPUS_DIR`, the first docs request opens the directory again. Next opens the port before that wait ends and holds requests until it does, so Cloud Run's HTTP startup probe on `/robots.txt` keeps a new instance out of traffic, and on full CPU, until the corpus has loaded. For a local run without a published corpus, set `DOCS_CORPUS_DIR` to the absolute path of the fixture corpus, `src/lib/docs/test/fixtures/corpus`.

The Roadmap page (`/data/roadmap`) and `POST /api/roadmap/votes` read the roadmap from the same corpus version, the `roadmap.json` and `roadmap/<track>.json` files the contract describes, through `src/lib/roadmap/`. The docs pointer refuses a version whose roadmap breaks its schemas, as it refuses a page that fails to compile. A version without a roadmap still serves the docs, and every instance treats it alike: the Roadmap page answers 200 with a "roadmap unavailable" line and a `noindex` robots tag, vote writes answer 503 with a `roadmap_votes_unavailable` line, and a `roadmap_missing` line goes to the log at ERROR, once per version and then at most once a minute. While no corpus loads, the Roadmap page fails as the docs pages do, and vote writes answer 503.

The page keeps its state in the query (`view`, `tab`, `filter`, `release`), so `/data/roadmap?view=released&tab=<track>&release=<id>` is a release's permalink, with the release's title and description in its metadata (`src/lib/roadmap/released.ts`). Release and category links always name the track, so they survive a reordering of the tracks. `/data/roadmap/released.md` is the Markdown twin of the Released view, every track or the one `?tab=` names, narrowed by `?filter=`. The page's copy button builds the same Markdown from the roadmap the page rendered, so it copies what the reader sees. Reads of the twin log `docs_read` like the docs twins.

The header, footer, Build tools and API keys links into the docs come from a fixed list in `src/lib/docs/nav.ts`, so the root layout never reads the corpus and a corpus outage costs only the docs routes and the Roadmap page. Each path in that list is in `required-pages.yaml` in `dfo-docs`, whose publish refuses a corpus that lacks one, and refuses a version that drops a page the live version serves without a redirect. The sitemap lists the pages of the live corpus, and leaves them out with a logged line when the corpus cannot load.

The docs home (`DocsHome`) links to a second fixed list of pages, `DOCS_HOME_JOBS`, `DOCS_HOME_MACHINES` and `DOCS_HOME_SETUP_PATHS` in `src/lib/docs/layout/home.ts`, and takes each link's title and note from the page's title and description. Each of those paths belongs in `required-pages.yaml` with `used_by: docs home`, so add a path there before linking to it. A path the live corpus lacks drops out of the home, a group left with no links shows nothing, and the first request on that version logs a `docs_home_pages_missing` line.

With `DOCS_BUCKET` set, the first docs request reads `current.json` and loads the version it names, so a bucket outage costs only the docs routes and the Roadmap page. After that, a docs request that finds the pointer more than 60 s old starts one check and is answered from the live version while the check runs. A new version is unpacked into its own directory under the system's temporary directory, and every page is opened and compiled before the site serves it, the pages of a held blog included. The site keeps the live version and logs a `docs_corpus_refused` line at ERROR when the pointer cannot be read or the new version fails a check: an archive that does not match the pointer's SHA-256, a broken archive, another contract version, a page that does not parse or compile, a page body whose server components throw. That last check renders each served page's body through React's server component renderer, as a request does (`prerenderPageBody` in `src/components/organisms/DocsShell/pageBody.tsx`, run by `renderCorpusPages` in `src/lib/docs/source/prerender.ts`). Client components, such as tab sets, code blocks and diagrams, run only when a request renders the page to HTML, so a client component that throws is outside the check. The compiled pages are kept for the pages to serve. It logs `docs_corpus_loaded` when it moves to a version. It does not download a refused archive again while `current.json` names it, and each check (the first docs request after 60 s) logs the same `docs_corpus_refused` line again, so the alert on that line stays open until the pointer names another version. An instance with no live version whose pointer names a version it refuses loads the pointer's `previous` version instead and logs `docs_corpus_loaded` with `fallback: true`; when neither loads, docs requests answer 500 at once until 60 s have passed. `src/lib/docs/source/pointer.ts` holds the rules.

`GET /api/docs/corpus` is the route an uptime check calls. Cloud Run throttles the CPU of an idle instance, so a check started beside a page request can stall once the page has answered. This route waits for the check. When 60 s have passed since the last check it runs one, when a check is running it joins it, and otherwise it answers from the last check, so calls inside the interval read nothing from the bucket. It answers `{ "live_version", "pointer_version", "fallback" }` with `Cache-Control: no-store`: 200 when the site serves the version `current.json` names, and 503 when it serves a fallback (a refused version, or a pointer it cannot read) or has no corpus. With `DOCS_CORPUS_DIR` it answers 200 with the directory's version and a null `pointer_version`. The route writes no log line of its own. A due check logs as any check does, so a probe once a minute keeps a refused version's `docs_corpus_refused` lines coming. `src/lib/docs/source/corpusStatus.ts` holds the handler.

The skill zips at `/docs/<path>.zip` come from the live version's `files/` in the bucket (`src/app/docs-files`), or from the `DOCS_CORPUS_DIR` corpus, where they sit at their paths.

Cloud Run reads the bucket with the runtime service account's token from the metadata server, so a `gs://` bucket works only there. For a local run, publish a corpus to a directory and point the site at it:

```bash
# in dfo-docs: build a corpus, then publish it into a directory bucket
uv run dfo-docs-publish --site-out <corpus dir> --bucket /tmp/docs-bucket
# in the website
DOCS_BUCKET=file:///tmp/docs-bucket just start
```

`pnpm test:docs` checks a running site against the URL list of the fixture corpus, `src/lib/docs/test/fixtures/corpus-urls.json`, so the site under test serves that corpus through `DOCS_CORPUS_DIR`, as CI's "Docs URLs" step does. With `DOCS_E2E_BUCKET_DIR` set to the directory the site reads, it also publishes a new version there, checks that the site serves it within a check interval, checks that a corrupt version after it is refused, then puts the pointer back and removes the versions it wrote.

## Docs layout

The docs pages render in the Fumadocs docs layout (`DocsShell` in `src/components/organisms/DocsShell`, which each docs page renders around its body): area tabs under the site header, a sidebar with the docs search button, and the page with its outline.

The area tabs come from the `tabs` list in the corpus's root `meta.json` (`{ "title", "icon", "paths" }` rows, docs corpus contract "Tabs"). A page belongs to the tab whose `paths` entry is its longest prefix on path-segment boundaries, and the docs home belongs to none. Each tab that holds a page becomes a root folder of the page tree, so the sidebar shows the tree of the current page's tab, and a tab with no pages is hidden. A corpus with no `tabs` list shows one sidebar over the whole tree and no tab row. `tabbedTree` in `src/lib/docs/layout/tabs.ts` holds the rules. A tab's `icon` names a site icon (`Icon`); a name the site lacks shows no icon.

The API reference at `/docs/reference/api`, built from dfo-apis's OpenAPI document (`src/lib/docs/reference`), is served only while `DOCS_API_REFERENCE` is `on` (`apiReferenceServed` in `src/lib/docs/reference/reference.ts`). Otherwise its pages and twins answer 404, it leaves the Reference tab, docs search, the sitemap and llms.txt, the Try-it proxy at `/api/docs/playground` answers 404, and the site never reads the OpenAPI document.

The Technical blog, the corpus's `tech-blog` folder, is served once the corpus holds a finished essay: a page with `template: essay` and no `status: draft` (`essaysPublished` in `src/lib/docs/source/essays.ts`). Until then `openDocsCorpus` leaves the folder out, so its tab is hidden and its pages, twins and RSS feed answer 404. Publishing the first finished essay brings the blog in with that corpus version.

Below 768 px, where Fumadocs turns its sidebar into a drawer, a docs bar under the site header shows the reader's place ("Docs › Reference › API") and opens the drawer (`DocsBar` in `src/components/organisms/DocsShell/DocsBar.tsx`). The drawer starts with the docs search box, then the area tabs, then the page tree.

## Docs search

`GET /api/docs/search?query=<text>&limit=<n>` searches the docs corpus the site serves. It feeds the docs search box (`DocsSearchBox`). `query` holds 1 to 200 characters and `limit` is 1 to 20 pages (default 8). The answer is JSON:

```json
{
    "query": "share embed",
    "version": "20261203T090000Z-4c73448",
    "results": [
        {
            "title": "Share live data or a snapshot",
            "url": "/docs/build/share#live-or-snapshot",
            "twin": "/docs/build/share.md",
            "section": "Build with the DFO",
            "heading": "Live or snapshot",
            "excerpt": "A live link reads the data each time it opens.",
            "sections": [
                {
                    "url": "/docs/build/share#live-or-snapshot",
                    "path": ["Live or snapshot"],
                    "excerpt": "A live link reads the data each time it opens."
                }
            ]
        }
    ]
}
```

`results` lists one entry per page, best first. `url` carries the matched heading's anchor when there is one. `twin` is the page's Markdown twin, and null for a page that links out to an external package's docs. `section` is the top-level docs section, null for a page at the top. `heading` is null for a passage above the page's first heading. `excerpt` is plain prose of about 160 characters around the first matched word, with the corpus's alert and tab syntax removed. `sections` lists up to three matched sections of the page, best first, the first being `url`, `heading` and `excerpt`. Each section has its `url`, its heading `path` (from the first heading below the page title down to its own, empty above the first heading) and its `excerpt`. `version` names the corpus the results come from.

The index lives in memory, one per corpus object (`src/lib/docs/search/`). The first search after a new corpus loads builds it. The route takes no API key and counts against no visitor allowance. Each address gets `RATE_LIMIT_DOCS_SEARCH` calls per rate-limit window (default 300), on a counter of its own. A call over it answers 429 `rate_limited` with `Retry-After`, and a bad `query` or `limit` answers 400 `request_invalid`.

## Scripts

| Script                    | What it does                                                       |
| ------------------------- | ------------------------------------------------------------------ |
| `pnpm dev`                | Dev server (Turbopack)                                             |
| `pnpm build`              | Production build (standalone output)                               |
| `pnpm start`              | Serve the production build                                         |
| `pnpm lint`               | ESLint                                                             |
| `pnpm typecheck`          | `tsc --noEmit`                                                     |
| `pnpm test`               | Migration integration tests (`just db-up` first)                   |
| `pnpm test:studio-replay` | Recorded Studio conversations on both layouts (`pnpm build` first) |
| `pnpm lint:css`           | Stylelint (SCSS, BEM pattern)                                      |
| `pnpm lint:css:fix`       | Stylelint with autofix                                             |
| `pnpm format`             | Prettier over `src/`                                               |
| `pnpm optimize:svg`       | SVGO over `src/assets` (run after adding)                          |
| `pnpm db:generate`        | Generate a migration from `db/schema.ts`                           |
| `pnpm db:migrate:local`   | Apply migrations to the local database                             |

## Studio replay test

`pnpm test:studio-replay` plays every recorded Studio conversation in `e2e/studio-replay/fixtures/` to its end on both layouts, `?studio=classic` and `?studio=prompt`, against the production build. It starts the standalone server on a free localhost port with a made-up environment that reaches nothing, opens each conversation in headless Chromium, and answers every request the page makes from the recording, so no model, harness or search service runs. A run fails on a console error, a page error, a request no route answers, a request the recording did not expect, or a page that does not show what the recording says. The page must show the plan or question at each pause, and at the end as many cards as the last canvas holds and the start of the last reply. `pnpm test` leaves it out. CI's `replay` job runs it after its build.

The same run plays the chart on the Prompt layout at a phone's width and with reduced motion, card changes through the page's own controls (`e2e/studio-replay/regressions.ts`), with the harness's answers built from the recorded cards (`changes.ts`), and placeholders for coming cards (`placeholders.ts`), from recordings with the contract's `coming`, `placeholder_id` and `expected_cards` members added (`coming.ts`). `cardSources.ts` checks that number, chart, and table cards show long source names in full at 1440 and 390 px. A reply shown twice, a placeholder left at the end of a turn, and a second turn or answer request while a stream is open also fail it. Two of them need a signed-in reader, since only an account's page saves its conversation and reads the harness's state. For those, `account.ts` creates a database of the run's own on the Postgres that `pnpm test` uses (`PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`), migrates it, adds a test account with one session, and drops it at the end. The account, its session token and the site's auth secret are made per run and appear in no output. Without a reachable Postgres those two fail and name the variables to set. With `STUDIO_REPLAY_NO_DB=1` they are reported as skipped instead.

`routes.test.ts` in the same directory asks the built site for the Studio card, share and guest addresses over a stub dfo-apis, and checks the handler that answers each once the rewrites in `next.config.ts` and `src/proxy.ts` have run.

Run it locally after `pnpm build`, or with `just studio-replay`, which builds first, with the `PG*` variables you give `pnpm test`. It takes about three minutes. `STUDIO_REPLAY_SHARD=i/n` runs the i-th test and every n-th after it, in the order the file declares them, so the runs for `1/n` to `n/n` together play every test once. CI runs `1/2` and `2/2` in parallel. A value other than `i/n` with `1 <= i <= n` fails the run before any test starts. Before the first run, install the browser with `pnpm exec playwright-core install --only-shell chromium`.

### Record or edit a scenario

A fixture is one conversation: its name, a description, and its turns, each with the question the test types and the harness's stream in segments. The first segment answers the question's `POST /api/studio/turn`. Each later segment answers the `POST /api/studio/interrupt` the page sends at the pause the segment before it ended on, a plan (`plan.proposed`) or a clarifying question (`elicitation.request`), and carries `act`, how the test answers that pause (`{ "kind": "approve" }`, or `{ "kind": "answer", "picks": { "q1": "<option label>" } }`), and `expect`, the members the interrupt request must carry. Frames are the harness's `data:` frames in the order it sent them.

To record one, run the stack (`just stack`), send the question from Studio, and save each response body of `/api/studio/turn` and `/api/studio/interrupt` from the browser's network panel or with `curl -N`. Then:

```sh
node e2e/studio-replay/fromStream.ts <name> "<question>" turn.sse [interrupt.sse ...] > e2e/studio-replay/fixtures/<name>.json
```

Add `act` and `expect` to each later segment, a `description`, further turns by hand, and the name to `SCENARIOS` in `e2e/studio-replay/scenario.ts`. The repository is public, so before committing a fixture, reword any question a person typed unless it is one of the landing page's examples (`src/lib/studio/examples.ts`), and search it for credentials, tokens, email addresses, internal hostnames and session links. Keep every value as the harness sent it.

## Visual checks

`pnpm test:visual --base <url> --head <url>` screenshots the same routes on two running servers and counts the pixels that differ, so a styling change needs no committed baseline. Build the base revision and the head revision, start each on its own port with the same environment (the same `.env.local`, or the same `API_KEYS_ENABLED=false VISITOR_LIMITS_ENABLED=false` and database), and run:

```sh
pnpm test:visual --base http://localhost:3201 --head http://localhost:3202
```

The command refuses to run when `--base` and `--head` share an origin. It captures the routes in `e2e/visual/routes.ts` (home, docs, a deep docs page, data, sources, about, AI policy, Studio, an embed 404 and the site 404) and one scripted capture that opens `/docs`, follows the header's home link and shoots the page after the client navigation. That capture sets a window marker before the click and fails when the marker is gone on `/`, which means the link did a hard navigation. Each capture runs at 1440x900 and 390x844 in headless Chromium with reduced motion, loaded fonts, an idle network, and classic scrollbars drawn.

Each route declares the status of its main document (200, or 404 for the two 404 routes). A capture fails when either server answers another status, when a page raises a `pageerror`, when the page size differs between the servers, or when a mask matches no element.

Parts of the site animate or draw at random: the home page's canvas and Studio's example questions. They carry a `data-visual-noise` attribute, which the harness paints over, and `Math.random` is seeded. Other noise is measured. A capture shoots the base twice and the head once, one after the other, and the pixels that differ between the two base shots form a noise mask that the head comparison leaves out.

A capture passes when no more than `--max-pixels <n>` pixels differ outside the masks and the noise (default `0`). `--out <dir>` sets the report directory (default `visual-report`, ignored by git). The directory holds `<route>-<viewport>.base.png`, `.head.png` and `.diff.png` for each capture and a `summary.json` with each capture's differing and noise pixel counts and its result. The command exits 1 when a capture fails, and 2 on bad arguments. The browser installs as for the Studio replay test.

## API client package

The Search, Datasets and Graph types come from `@developmentfinance/client`, vendored as `vendor/developmentfinance-client-0.10.0.tgz`. The tarball is the `typescript/` package of the sdk repository, built and packed. It includes the apis pin in `dist/contract-source`. The package version can match a published release while the vendored build differs, so `vendor/developmentfinance-client.provenance.json` beside it names the sdk commit it was packed from and the apis revision that commit's `contract/SOURCE` pins. To refresh the tarball, pack that package into `vendor/`, update the provenance file, and re-lock:

```sh
cd <sdk checkout>/typescript
pnpm install && pnpm run build
pnpm pack --pack-destination <website checkout>/vendor
cd <website checkout>
just relock-client
```

Write the sdk checkout's `git rev-parse HEAD` as `sdk.commit` and its `contract/SOURCE` as `apis.commit` in the provenance file, both as full hashes. Name the sdk commit in the subject of the commit that vendors the tarball, as the earlier ones do (`chore(deps): vendor the client at sdk 82701c8`), and keep it in the pull request title, since a squash merge takes its subject from there. `pnpm check:client-provenance` checks the repository URLs, the pinned revisions, the package's contract source and the commit subject. Run it after committing. CI uses `--upstream v2` or `--upstream main` to check both revisions against their target branches, the sdk's `contract/SOURCE` and the proxy codes at that revision. After these checks pass, CI builds the pinned SDK commit in a fresh checkout with its frozen lockfile and compares the entire uncompressed tar archive with the vendored package. Merge the API and SDK changes with their history intact before merging the website change. If a squash changes a pin, rebuild and vendor the integrated SDK commit.

A new package version packs under a new file name. Point the `@developmentfinance/client` entry in `package.json` and the provenance file's `package` at it, delete the old tarball, then re-lock. `just relock-client` deletes the client's stale directory under `node_modules/.pnpm` (pnpm keeps an installed `file:` package of the same name and version, so a rebuilt tarball is otherwise ignored), has pnpm re-resolve the client's lockfile entries from the tarball with `pnpm install --lockfile-only --fix-lockfile`, runs `pnpm install --frozen-lockfile`, and imports the client to prove it loads. The re-lock needs the registry. It changes the client's entries and those of any dependency the new tarball adds. pnpm 10.34.9 also fills in deprecation notices and writes `eslint-plugin-import`'s peer suffix in one of two equivalent forms, so a re-lock can touch those few lines too. Commit the tarball and the lockfile together.

The tarball carries the statuses of the codes the proxy raises itself. `src/lib/proxy/proxy-codes.json` holds the full file, copied from the apis repository's `contract/client/proxy-codes.json` and formatted with Prettier. Copy it again when the client contract changes it.

## Conventions

- Styles: global partials live in `src/styles` (`_variables`, `_mixins`, `_breakpoints`, …). They are on the Sass load path, so import them from anywhere as `@use "variables" as *;` with no relative paths. Fluid rem sizing, `html { font-size: vw(16px) }`, scales the whole layout with the viewport (separate bases for desktop, tablet and phone, see `$widths`). Size things with `rem()` and `@include font-size()`, and write every design px value as `rem(x)`. Breakpoints are `@include breakpoint(phone)` (< 660px) and `@include breakpoint(tablet)` (660–1023px).
- Tailwind is for the docs pages only. `src/app/(site)/docs/docs.css` compiles Tailwind v4 (`@tailwindcss/postcss`, `postcss.config.mjs`) with `source(none)`, and its `@source` lines name the only files it scans: `src/app/(site)/docs` and `src/components/organisms/DocsShell`. Write Tailwind classes there and nowhere else; every other component uses its SCSS module. Next keeps a route's stylesheet after a client navigation away from it, so no rule in `docs.css` may match markup outside the docs layout: key a rule to `[data-docs-scope]`, which `DocsShell` renders, or to a Fumadocs id. Tailwind's preflight and Fumadocs' base rules come in through `preflight.scoped.css` and `fumadocs-base.scoped.css`, which `node scripts/scope-docs-css.mts` writes from the installed packages, each rule limited to `[data-docs-scope]`, Fumadocs' search panel (`#fd-search-dialog-content`, which portals to `<body>`), and their contents; run it after upgrading `tailwindcss` or `fumadocs-ui`, and `src/lib/docs/test/scopedCss.test.ts` fails until you do. Tailwind's colour palette is off, since its names (`--color-yellow-800`, `--color-white`) are site tokens: use the `fd-*` colours, which `docs.css` maps to the site tokens, or a token by name (`bg-(--color-sage)`). The site's reset (`_reset.scss` and the `*` block in `main.scss`) sits in the `reset` cascade layer, below Tailwind's layers. Unlayered site rules beat every Tailwind utility, so a site component inside the docs layout, such as `Icon`, keeps the sizes its SCSS module gives it unless an unlayered rule in `docs.css` sets them.
- Colors and fonts: components use `var(--color-*)` and `var(--font-*)`, and do not use `$color-*` or `$font-*` directly. The custom properties are emitted once in `src/styles/_root.scss` from the SCSS palette in `_variables.scss`, so add new colors in both places. CSS vars let sections re-theme parts of the UI by overriding them locally (for example, the header changes theme depending on what is underneath it). SCSS variables are for what CSS vars cannot do: breakpoints, sizes, and `rem()` math.
- Fonts: Outfit (300–800) and DM Mono (300–500), self-hosted via `@fontsource` and imported in `src/app/layout.tsx`.
- Icons: put the SVG in `src/assets/svg/`, register it in the `icons` map in `src/components/atoms/Icon/Icon.tsx`, and use it as `<Icon name="arrow" />`. SVGR compiles SVGs to React components (Turbopack rule in `next.config.ts`), so use `stroke="currentColor"` for icons to inherit text color. Static image imports are disabled (`images.disableStaticImages`), so reference bitmaps from `public/` by URL.
- Components: atomic design, `src/components/atoms|molecules|organisms/Name/Name.tsx` + `Name.module.scss`.
- Buttons: use the `Button` atom (`src/components/atoms/Button`) for every button, and add new variants there. When a button has an icon, the icon renders in its own wrapper segment 1px next to the label (icon itself 20×20). Pass `icon="name"`, and give icon-only buttons an `aria-label`. Hover plays a one-shot swap (the arrow flies out in its own direction, a copy rides in, and the label words roll up with a stagger) driven by the `.swapping` class from JS. Timings live only in `Button.tsx` (`SWAP_MS`, `WORD_STAGGER_MS`, `HOVER_INTENT_MS`) and reach the SCSS via `--swap-duration` and `--word-stagger`. To make a whole card trigger its button's hover, put `data-button-zone` on the card, and the button listens there. Hover styles are gated behind `@media (hover: hover)` so touch screens do not get stuck hover states.
- Animations use one system:
    - _Reveals_ (`src/styles/_reveal.scss` + `useReveal` hook): attach `useReveal()` once per section (it returns the section ref), and mark elements with `data-reveal` (rise, fade and subtle scale), `data-reveal="text"` (no scale, for all text), `data-reveal-group` (card-style unit: container + inner cascade) or `data-reveal-group="trigger"` (shared trigger, container static). Stagger via `style={revealIndex(n)}`, with the global pace in `$reveal-stagger`. The entrance is a CSS animation that starts when the HTML is styled, so content above the fold paints before hydration and shows without JavaScript. The hook parks an element once it is fully off screen (`data-reveal-parked`: the hidden pose with no animation) and unparks it when it enters the viewport's middle band, which replays the entrance. Parking is an attribute, because React rewrites `className` wholesale on re-render and would wipe a class.
    - _Text fill on scroll_: `SectionHeading` (label + h2, one continuous progression, per-section colors via `--section-label-color` and `--section-heading-color`) or the `TextFill` atom for any other text (`--text-fill-color`). Both are driven by `useFillProgress`, which lerps the displayed progress toward the scroll target so the fill trails the scroll smoothly. The scrub window lives in `utils/scroll.ts#travelProgress`.
    - _Parallax and scroll work_: `useScrollFrame(callback)` (rAF-throttled scroll and resize, disabled by passing `null`), progress formulas in `utils/scroll.ts` (`centeredProgress`, `travelProgress`, `enterProgress`), `usePrefersReducedMotion()` for gating, and `useInView(ref)` for visibility flags. The header hides on scroll down and returns on scroll up (direction tracking in `Header.tsx`, same scroll frame as its theme probe).
- Safe areas: the viewport is `viewport-fit: cover`. The page paints under the notch and home-indicator bands, and the fixed pieces (header, footer, Studio, drawers) pad by `env(safe-area-inset-*)` themselves.

## Component switches

`.env.example` describes each `V2_*` switch. All are off when unset, and four depend on each other:

- `V2_VERSIONS_ENABLED` opens the `/v2` gateway and the citation links `/v/{cv}` and `/v/{cv}/data`. Creating a component through it (`POST /v2/components`) needs an identity, so the call answers `401` unless `V2_VISITOR_TOKENS_ENABLED` is on too. It also needs an `Idempotency-Key` header, which the gateway passes through unchanged.
- `V2_VISITOR_TOKENS_ENABLED` needs `V2_COMPONENT_ACCOUNTS_ENABLED`, and through it a migrated database. With the first on and the second off, the server logs the error, answers every request with 500 and fails its startup probe: a token lets an account create components, which its deletion must remove.
- `V2_COMPONENT_SHARE_WRITES_ENABLED` covers creation only. With it off, owners can edit and withdraw their component pages while `V2_COMPONENTS_ENABLED` and `V2_VISITOR_TOKENS_ENABLED` are on. A live share and a Library publish send the canvas's `layout` with the page, so turn it on only where the API's `POST /v2/components` takes that member. An API without it refuses the page with `request_invalid`, and no link is made.
- `V2_COMPONENT_ACCOUNTS_ENABLED` moves a guest's pages to the account that signs in. The sign-in records the move in `guest_move` before it clears the guest's cookie, and the row goes once the API confirms the move. A move that fails, or that waits because the setting is off, is made at the account's next session read with the setting on, in any browser. An account deletion makes the pending moves first, and answers 503 and keeps the account when one fails. Turning it off does not undo it: a server that starts with it on first records that in `component_accounts_served`, and from then on every account deletion asks the API to delete the account's components, because they stay public after the setting is off. If the API refuses, the account is kept. The database holds the same rule for every way a `user` row can be deleted: from that first start, the `user_components_deleted` trigger refuses the delete until `components_deleted_at` says that the API confirmed. The API call needs the identity of a Cloud Run service, so a local database that has once run with the setting on cannot delete an account until `just db-reset`.

## Going back from v2

To take v2 away from readers, keep this website's v2 image and turn switches off. The image keeps serving the pages made on v2 with either assistant, and the database needs no change. The image that `main` builds is the last resort, because it cannot read component pages and cannot delete an account.

### With the v2 image

The API needs no change. It gives out version 1 definitions on `/api`, which the assistant that predates v2 reads, and version 2 on `/v2`, which the v2 assistant reads, whatever `DFO_V2_IDENTITY` says. Leave that setting on: the v2 assistant needs it for search and new cards until it is replaced. This holds for an API image that gives each surface its own version, which "The identity version 2 setting" in dfo-apis' `deploy/README.md` says how to check. If only the website goes back and the v2 assistant stays, do step 1 alone. To take both back, go in this order:

1. On the website, turn off `V2_SEARCH_ENABLED`, `V2_STUDIO_SEED_ENABLED`, `V2_GRAPH_ENABLED`, `V2_DOWNLOAD_CITATIONS_ENABLED`, `V2_COMPONENT_SHARE_WRITES_ENABLED` and `V2_COMPONENT_SHARE_REDIRECTS_ENABLED`. Keep `V2_COMPONENTS_ENABLED`, `V2_COMPONENT_ACCOUNTS_ENABLED`, `V2_VISITOR_TOKENS_ENABLED` and `V2_VERSIONS_ENABLED` on: they serve the component pages, their files, the citation links and account deletion.
2. Leave the API, its worker and its jobs on the v2 image with `DFO_V2_IDENTITY` and the other v2 settings as they are, since the four website switches that stay on read `/v2`.
3. Roll the assistant back, by the rollback section of its own deployment guide. `STUDIO_PROMPT_ENABLED` can stay on if the older assistant accepts `hold_removals`.

Search, downloads, Studio for guests and accounts, sign-in with a conversation in progress, and new shares work in this state. Component pages, their embeds and files, `/v/{cv}` links and conversations that the v2 assistant wrote open. Data from v2 goes on refreshing. These things stop:

- A canvas that holds a card made with the v2 assistant cannot get a new live link, and such a card cannot get a new link of its own, live or snapshot. The share dialog says "This cannot be shared as it stands." A snapshot link to the whole canvas works.
- A card made with the v2 assistant has no menu to change its unit. A page open since before the assistant went back still shows the menu, and Studio answers a pick with "This card's unit cannot change."
- Studio and the Library make no new component pages. Owners can edit and withdraw the ones they have.

To return to v2, go through the steps in reverse: the v2 assistant, then the six website switches. Conversations, datasets and shares made in between stay.

### With the image from `main`

Use this only if the v2 image cannot serve. Component pages, their embeds and files, and the `/v/{cv}` citation links answer `404` until the v2 image returns. A Get Data link or search share made on v2 shows no data, because `/api` does not serve version 2 definitions. Other shares open. The link of a share whose component page was edited on v2 shows the share as it was before the edit.

1. Keep the API on its v2 image with its v2 settings as they are, `DFO_V2_MOUNT_COMPONENTS` and `DFO_V2_IDENTITY` on, and roll the assistant back as above. This image searches and builds every download through `/api`, at version 1. The components stay stored, and the API can still delete an account's components.
2. Freeze pushes to this repository's `main`. The next push deploys over the rollback.
3. Take "Delete account" off the account page, or complete each deletion by hand. The `user_components_deleted` trigger refuses to delete a `user` row until the API confirms that the account's components are gone, and this image never asks the API. The attempt answers 500 after the account's share links and sessions are gone, and the account stays. Find those accounts:

    ```sql
    SELECT id, deleting_at FROM "user" WHERE deleting_at IS NOT NULL AND components_deleted_at IS NULL;
    ```

    For each one, call the API's `POST /internal/components/delete-account` as the website's service account. After the API confirms, record it, and the deletion then succeeds. Leave the trigger in place, since without it the account goes and its components stay public.

    ```sql
    UPDATE "user" SET components_deleted_at = now() WHERE id = '<user id>';
    ```

4. Ask Library admins to delete nothing published on v2. The deletion answers `204` and withdraws the Library item, but the component page behind it stays public. Find the items deleted anyway, and withdraw their pages once the v2 image is back:

    ```sql
    SELECT slug, share_id, published_by FROM library_artifact WHERE withdrawn_at IS NOT NULL AND share_id LIKE 'comp\_%';
    ```

## Legacy API retirement

`V1_ROUTE_NOTICES` maps each route group to an explicit UTC `deprecated_at`
and an optional `sunset_at`. Outside callers get 30 days of notice before
the switch to v2, and every `/api/v1` route group ends at the switch.
Review 30 days of website traffic for each group. Record a week of zero
first-party calls and verify the replacement before adding the group to
`V1_ROUTE_RETIREMENTS`. An empty list leaves the mirrors in service.

The route table in `src/lib/proxy/route-tombstones.json` comes from the API
client contract. Every public v1 route has a row, so each carries its group's notice. Each retired route returns `410 route_removed` with a
`next` request for the replacement, where there is one. Dataset and version reads return new
response shapes. The indicator table also requires the v2 download checks.
With `V2_GRAPH_ENABLED`, Graph Explorer reads its schema, usage, terms, search, node, and check routes through the site's reader-gated `/api/graph-explorer` bridge. The bridge uses the refresh grant in `LIVE_REFRESH_PRINCIPAL`. The public Graph mirror, its schema routes included, stays available until the `graph` group is retired or the mirror deleted. The retirement handler preserves replacement links for retired operations after the mirror is removed.

The legacy search surface has three entry points:

- `src/components/organisms/DataSearch/v1/` contains the editable v1 page and its editors. With `V2_SEARCH_ENABLED` and `V2_VERSIONS_ENABLED`, the v2 viewer opens old shares and dataset links. Turning off version reads also rolls Search back to the v1 editor. Edited permalinks use the site's `/api/search-restore` route when v2 is on and the v1 editor when it is off.
- `src/app/api/legacy-search/` serves rollback search. Its path and method allowlist is separate from the public `src/app/api/v1/` mirrors and their unversioned aliases. The site refuses this route once Search and version reads are both enabled.
- `src/lib/search/v1/` writes search shares to the legacy share store. `storedSearchShare.ts` reads that store while any of its share links are in use.

V2 Search reads catalogue counts and examples through the private Search API. The site uses the refresh grant in `LIVE_REFRESH_PRINCIPAL` for catalogue and edited-link restore calls. The browser sends neither proof. The reply checker uses the full pinned `runtime-openapi.strict.json` document. The generated search fixtures retain the API contract copies recorded in their provenance manifest.

With version or component reads enabled, the website uses the refresh grant for share creation, reads, history, downloads, snapshots, and deletion. The owner token is a separate credential. A service refusal leaves it intact. Both modes use the same stored records, so existing links and retries survive a rollback. Deploy the API operations before the website. Exact files require the original version and digest. A missing or withdrawn file cannot be replaced with a fresh build.

The `/api/v1` catch-all stays outside the deletion list so retired addresses keep their problem responses and replacement links. `pnpm test:v1-removal` checks the current routes in a disposable copy, removes the files and folders in `v1-folders.txt`, and switches the two compositions. It fails when a module that only v1 loads is missing from the list, checks TypeScript, imports the source modules, and tests the retired handlers. Use `pnpm test:v1-removal --tests` with the test database for the shared suite and `pnpm test:v1-removal --browser` with Chromium for the built site.

To prepare a deletion PR, run `pnpm test:v1-removal --write` on a clean branch in a separate checkout. It applies the same edits to that checkout. Inspect the diff and run all three checks again. Partial removal fails the manifest check.

An archived link with the old website Cloud Run origin can meet ingress
restrictions at that host. For a link whose original website origin is
verified, keep its path and query and use `https://developmentfinance.org`
to reach the compatibility response.
