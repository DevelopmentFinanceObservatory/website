# Override a value from the command line, as in `just LOG_LIMIT=200 logs`.
IMAGE      := "dfo-website:local"
DOCKERFILE := "deploy/Dockerfile"
ENV_FILE   := ".env.local"
ENV_SAMPLE := ".env.example"
PORT       := "3000"       # dev server port
RUN_PORT   := "8080"       # host port for run-local; the container always listens on 8080
PROJECT_ID := "dev-fin-observatory"
REGION     := "northamerica-northeast1"
AR_REPO    := "dfo-website-staging"
SERVICE    := env_var_or_default("SERVICE", "dfo-dev-website-staging")
LOG_LIMIT  := "50"         # log lines `logs` reads
AI_DIR     := "../ai"      # the ai checkout `stack` runs the harness and apis proxy from
MAIL_DIR   := ".mailpit"   # the local mail catcher's certificate and key (gitignored)
MAIL_SMTP  := "1025"       # Mailpit's SMTP port, SMTP_PORT in the env file
MAIL_UI    := "8025"       # Mailpit's inbox, http://localhost:<MAIL_UI>
GCP_ADC    := env_var("HOME") / ".config/gcloud/application_default_credentials.json"

# Show available commands (default)
_default:
    @just --list --unsorted

# Plain `pnpm install`, so that adding a dependency can move the lockfile.
#
# Install dependencies and create the local env file
setup: env
    #!/usr/bin/env bash
    set -euo pipefail
    pnpm install
    echo "Setup complete. Run 'just dev' to start."

# Create the local env file, if it doesn't already exist
env:
    #!/usr/bin/env bash
    set -euo pipefail
    if [ -f "{{ENV_FILE}}" ]; then
        echo "{{ENV_FILE}} already exists."
    else
        cp "{{ENV_SAMPLE}}" "{{ENV_FILE}}"
        echo "ok Created {{ENV_FILE}} from {{ENV_SAMPLE}}."
    fi

# Node reads NODE_EXTRA_CA_CERTS only at startup, so the mail catcher's
# certificate cannot be set in {{ENV_FILE}}.
#
# Run the dev server (Turbopack)
dev:
    #!/usr/bin/env bash
    set -euo pipefail
    port={{quote(PORT)}}
    cert={{quote(MAIL_DIR)}}/cert.pem
    if [[ "$cert" != /* ]]; then cert="$PWD/$cert"; fi
    if [ -f "$cert" ]; then
        if [ -z "${NODE_EXTRA_CA_CERTS:-}" ]; then
            export NODE_EXTRA_CA_CERTS="$cert"
        elif [ -f "$NODE_EXTRA_CA_CERTS" ] && [ -r "$NODE_EXTRA_CA_CERTS" ]; then
            ca_bundle="$(mktemp "${TMPDIR:-/tmp}/dfo-website-ca.XXXXXX")"
            trap 'rm -f -- "$ca_bundle"' EXIT
            trap 'trap "" INT TERM; exit 130' INT
            trap 'trap "" INT TERM; exit 143' TERM
            { cat -- "$NODE_EXTRA_CA_CERTS"; printf '\n'; cat -- "$cert"; } > "$ca_bundle"
            export NODE_EXTRA_CA_CERTS="$ca_bundle"
        fi
    fi
    echo "http://localhost:$port"
    pnpm dev --port "$port"

# Make the local mail catcher's TLS certificate
mail-cert:
    #!/usr/bin/env bash
    set -euo pipefail
    mail_dir={{quote(MAIL_DIR)}}
    if [ -f "$mail_dir/cert.pem" ] && [ -f "$mail_dir/key.pem" ]; then
        exit 0
    fi
    mkdir -p -- "$mail_dir"
    openssl req -x509 -newkey rsa:2048 -nodes -days 3650 -subj /CN=localhost \
        -addext "subjectAltName=DNS:localhost,IP:127.0.0.1,IP:::1" \
        -keyout "$mail_dir/key.pem" -out "$mail_dir/cert.pem" 2>/dev/null
    echo "ok Created $mail_dir/cert.pem for the local mail catcher."

# Run the apis proxy, the ai harness, Mailpit and the dev server together
stack: mail-cert
    #!/usr/bin/env bash
    set -muo pipefail
    ai_dir={{quote(AI_DIR)}}
    mail_dir={{quote(MAIL_DIR)}}
    if [ ! -f "$ai_dir/justfile" ]; then
        echo "No ai checkout at $ai_dir. Clone it there or pass AI_DIR=<path>." >&2
        exit 1
    fi
    if ! gcloud auth print-access-token >/dev/null 2>&1; then
        echo "warning: gcloud has no valid login, so the apis proxy will exit. Run 'gcloud auth login'." >&2
    fi
    color=0
    if [ -t 1 ] && [ -z "${NO_COLOR:-}" ]; then color=1; fi
    run() {
        local name="$1" hue="$2"; shift 2
        (
            # Keep the command, its descendants, and the log filter in one job group.
            set +m
            "$@" </dev/null 2>&1 | awk -v name="$(printf '%-5s' "$name")" -v hue="$hue" -v color="$color" '
                BEGIN {
                    esc = sprintf("%c", 27)
                    prefix = color ? esc "[" hue "m" name " |" esc "[0m " : name " | "
                    red = color ? esc "[31m" : ""
                    reset = color ? esc "[0m" : ""
                }
                /(^|[^[:alnum:]_])(ERROR|FATAL|CRITICAL|Traceback|[A-Za-z]*(Error|Exception))([^[:alnum:]_]|$)|^error[:[]|⨯/ {
                    print prefix red $0 reset; fflush(); next
                }
                { print prefix $0; fflush() }'
        ) &
    }
    cleanup() {
        local pid
        while IFS= read -r pid; do
            kill -TERM -- "-$pid" 2>/dev/null || true
        done < <(jobs -p)
        wait 2>/dev/null
    }
    start_harness() {
        # The harness mounts its presentation tools only during startup.
        local deadline=$((SECONDS + 15))
        while [[ "$(curl --noproxy '*' --silent --max-time 1 --output /dev/null \
            --write-out '%{http_code}' "http://127.0.0.1:8083/v2")" != 200 ]]; do
            if (( SECONDS >= deadline )) || ! kill -0 "$apis_pid" 2>/dev/null; then
                echo "warning: the apis release is unavailable. Starting the harness anyway. Restart it when the proxy is ready." >&2
                break
            fi
            sleep 1
        done
        just --justfile "$ai_dir/justfile" --working-directory "$ai_dir" dev
    }
    trap cleanup EXIT
    trap 'trap "" INT TERM; exit 130' INT
    trap 'trap "" INT TERM; exit 143' TERM
    run apis 36 just --justfile "$ai_dir/justfile" --working-directory "$ai_dir" apis-proxy
    apis_pid=$!
    run ai 35 start_harness
    if ! command -v mailpit >/dev/null 2>&1; then
        echo "warning: no mailpit on PATH, so email is off. Install it (brew install mailpit)." >&2
    elif lsof -nP -iTCP:{{MAIL_SMTP}} -sTCP:LISTEN >/dev/null 2>&1; then
        echo "warning: port {{MAIL_SMTP}} is taken, so Mailpit isn't started. Stop the other mail catcher to use this one." >&2
    else
        run mail 33 mailpit --smtp 127.0.0.1:{{MAIL_SMTP}} --listen 127.0.0.1:{{MAIL_UI}} \
            --smtp-tls-cert "$mail_dir/cert.pem" --smtp-tls-key "$mail_dir/key.pem" --smtp-require-starttls
    fi
    run web 32 just PORT={{quote(PORT)}} MAIL_DIR={{quote(MAIL_DIR)}} dev
    wait

# Needs `just build` first. Next warns that `next start` does not work with
# `output: 'standalone'`. It serves locally all the same. To check what Cloud Run
# runs, use `just docker-build`, then `just run-local`.
#
# Serve the production build on the host
start:
    pnpm start

# Optimize SVGs with SVGO
optimize-svg:
    pnpm optimize:svg

# The port is fixed when the container is created, so changing PGPORT needs
# `db-reset`. The password is a throwaway for this container alone.
#
# Start the local Postgres container, or check the Postgres PG* points at
db-up:
    #!/usr/bin/env bash
    set -euo pipefail
    port="${PGPORT:-5433}"
    if [ "$(just _db-existing)" = yes ]; then
        just _db-check-existing
        exit 0
    fi
    if ! command -v docker >/dev/null 2>&1; then
        echo "Error: no Postgres answers at ${PGHOST:-localhost}:$port, and Docker isn't installed to start one." >&2
        echo "  Install Docker, or point PGHOST/PGPORT/PGUSER/PGPASSWORD at a Postgres 18 you run (docs/development.md)." >&2
        exit 1
    fi
    if docker inspect dfo-website-db >/dev/null 2>&1; then
        docker start dfo-website-db >/dev/null
        current=$(docker port dfo-website-db 5432/tcp | head -1 | awk -F: '{print $NF}')
        echo "ok Started existing dfo-website-db container (port 127.0.0.1:$current)."
        if [ "$current" != "$port" ]; then
            echo "warn The container is on port $current, not $port. Run '${PGPORT:+PGPORT=$port }just db-reset' to recreate it." >&2
        fi
    else
        docker run -d --name dfo-website-db -e POSTGRES_PASSWORD=postgres -p "127.0.0.1:$port:5432" postgres:18.4 >/dev/null
        echo "ok Created dfo-website-db container (postgres:18.4, port 127.0.0.1:$port)."
    fi
    for _ in $(seq 1 30); do
        if docker exec dfo-website-db pg_isready -U postgres >/dev/null 2>&1; then
            exit 0
        fi
        sleep 1
    done
    echo "Error: dfo-website-db did not become ready within 30s." >&2
    exit 1

# Apply migrations to the local database
db-migrate:
    pnpm db:migrate:local

# On a Postgres you run yourself it drops nothing, since that server and its
# cluster-wide roles are not this recipe's to wipe.
#
# Drop and recreate the local Postgres container, then reapply migrations
db-reset:
    #!/usr/bin/env bash
    set -euo pipefail
    if [ "$(just _db-existing)" = yes ]; then
        echo "Error: PG* points at a Postgres other than the dfo-website-db container (${PGHOST:-localhost}:${PGPORT:-5433}); db-reset won't drop anything there." >&2
        # The defaults expand when the printed command is run, which keeps passwords out
        # of this output.
        # shellcheck disable=SC2016
        echo '  To start the website database over on it: PGPASSWORD="${PGPASSWORD-postgres}" dropdb -h "${PGHOST:-localhost}" -p "${PGPORT:-5433}" -U "${PGUSER:-postgres}" website && just db-migrate' >&2
        exit 1
    fi
    docker rm -f dfo-website-db >/dev/null 2>&1 || true
    just db-up
    just db-migrate

# Prints "yes" when a Postgres other than a running dfo-website-db container
# answers at PGHOST:PGPORT, otherwise "no". It prints rather than exits non-zero,
# so that a "no" is not reported as a failed recipe.
_db-existing:
    #!/usr/bin/env bash
    set -euo pipefail
    host="${PGHOST:-localhost}"
    port="${PGPORT:-5433}"
    if ! command -v pg_isready >/dev/null 2>&1 || ! pg_isready -q -h "$host" -p "$port"; then
        echo no
        exit 0
    fi
    if { [ "$host" = localhost ] || [ "$host" = 127.0.0.1 ]; } \
        && command -v docker >/dev/null 2>&1 \
        && [ -n "$(docker ps -q --filter name='^dfo-website-db$' 2>/dev/null)" ] \
        && docker port dfo-website-db 5432/tcp 2>/dev/null | grep -q ":$port\$"; then
        echo no
        exit 0
    fi
    echo yes

# The password default applies only when PGPASSWORD is unset, since an empty one is
# a real choice under trust auth.
_db-check-existing:
    #!/usr/bin/env bash
    set -euo pipefail
    host="${PGHOST:-localhost}"
    port="${PGPORT:-5433}"
    user="${PGUSER:-postgres}"
    export PGPASSWORD="${PGPASSWORD-postgres}"
    if ! command -v psql >/dev/null 2>&1; then
        echo "ok Using the Postgres at $host:$port (no psql here to check its version or that $user is a superuser)."
        exit 0
    fi
    query="select current_setting('server_version_num')::int / 10000, rolsuper from pg_roles where rolname = current_user"
    if ! info=$(psql -X -A -t -h "$host" -p "$port" -U "$user" -d postgres -c "$query" 2>&1); then
        echo "Error: a Postgres answers at $host:$port, but logging in as $user failed:" >&2
        echo "  $info" >&2
        echo "  Set PGUSER and PGPASSWORD to a superuser on it (docs/development.md)." >&2
        exit 1
    fi
    IFS='|' read -r major super <<< "$info"
    if [ "$super" != "t" ]; then
        echo "Error: $user on $host:$port isn't a superuser; db-migrate needs one to create the website database and its roles." >&2
        exit 1
    fi
    if [ "$major" -lt 18 ]; then
        echo "warn The Postgres at $host:$port is version $major; CI runs 18, so a migration can pass here and fail there." >&2
    fi
    echo "ok Using the Postgres at $host:$port (version $major, superuser $user), not the dfo-website-db container."

# Generate a migration from db/schema.ts changes
db-generate:
    pnpm db:generate

# Superset of the npm 'lint' script: ESLint plus Stylelint (SCSS)
lint:
    pnpm lint
    pnpm lint:css

# Write-only: applies Prettier and Stylelint fixes in place
format:
    pnpm format
    pnpm lint:css:fix

# Type-check with tsc --noEmit
typecheck:
    pnpm typecheck

# Needs a reachable Postgres 18 (`just db-up`).
#
# Run migration integration tests
test:
    pnpm test

# Production build (standalone output)
build:
    pnpm build

# Needs Chromium once (`pnpm exec playwright-core install --only-shell chromium`)
# and the same Postgres as `test`.
#
# Play the recorded Studio conversations on both layouts
studio-replay: build
    pnpm test:studio-replay

# Build and smoke-test the db/ bundles
bundles:
    pnpm build:migrate
    pnpm build:export-events
    pnpm build:erase-old-shares
    pnpm build:check-library-shares
    pnpm build:erase-conversations
    pnpm build:backfill-card-cites
    pnpm build:collect-identity-references
    scripts/check-bundles.sh

# CI also compares the copies with that commit (docs/development.md, "Contract
# copies").
#
# Check the apis commit the contract copies name
check-contract-copies:
    pnpm check:contract-copies

# Needs Docker and uv. Keep the versions equal to those in ci.yml.
#
# Lint the GitHub workflows
workflow-lint:
    docker run --rm --volume "$PWD:/repo" --workdir /repo rhysd/actionlint:1.7.12@sha256:b1934ee5f1c509618f2508e6eb47ee0d3520686341fec936f3b79331f9315667 -color
    uvx zizmor==1.33.1 --offline .github

# CI also checks the docs URLs against the built site.
#
# Run the CI checks one after another
check: check-contract-copies lint typecheck test build studio-replay bundles workflow-lint

# Build the Cloud Run image
docker-build:
    docker buildx build --platform linux/amd64 --provenance=false --load --tag {{IMAGE}} -f {{DOCKERFILE}} .

# No --read-only, because next/image writes under .next/cache at request time.
# No -t, because it fails without a terminal, as from a script or CI.
#
# Run the built image locally
run-local:
    #!/usr/bin/env bash
    set -euo pipefail
    args=(--rm -i --init -p {{RUN_PORT}}:8080)
    if [ -f "{{ENV_FILE}}" ]; then args+=(--env-file "{{ENV_FILE}}"); fi
    echo "container -> http://localhost:{{RUN_PORT}}"
    docker run "${args[@]}" {{IMAGE}}

# tsconfig.json is incremental, so a stale *.tsbuildinfo can make a typecheck
# pass here and fail in CI.
#
# Remove build output, the incremental typecheck cache, and the local image
clean:
    #!/usr/bin/env bash
    set -euo pipefail
    rm -rf .next *.tsbuildinfo
    docker rmi {{IMAGE}} >/dev/null 2>&1 || true
    echo "Cleaned."

# Show branch, remote, built images, and env file status
status:
    #!/usr/bin/env bash
    echo "Git branch:"
    git branch --show-current
    echo ""
    echo "Remote:"
    git remote -v
    echo ""
    echo "Docker images:"
    docker images | grep -E "dfo-website|REPOSITORY" || echo "  (none found)"
    echo ""
    echo "Env file:"
    if [ -f "{{ENV_FILE}}" ]; then echo "  ok {{ENV_FILE}}"; else echo "  missing {{ENV_FILE}} (run 'just env')"; fi

# Check the local environment: tooling, node_modules, pnpm version
doctor:
    #!/usr/bin/env bash
    echo "Tooling:"
    for tool in node pnpm git gcloud; do
        if command -v "$tool" >/dev/null 2>&1; then
            echo "  ok    $tool"
        else
            echo "  MISS  $tool"
        fi
    done
    if command -v docker >/dev/null 2>&1; then
        echo "  ok    docker"
    else
        echo "  MISS  docker (needed by docker-build and run-local; the database can use a Postgres you already run, see docs/development.md)"
    fi
    echo ""
    if [ -d node_modules ]; then
        echo "  ok    node_modules present"
    else
        echo "  MISS  node_modules -- run 'just setup'"
    fi
    echo ""
    # The field may carry a +sha512 hash after the version.
    want=$(node -p "require('./package.json').packageManager.split('@')[1].split('+')[0]")
    have=$(pnpm --version 2>/dev/null || true)
    if [ "$have" = "$want" ]; then
        echo "  ok    pnpm $have matches package.json"
    else
        echo "  MISS  pnpm $have, package.json wants $want"
    fi
    if node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 18) ? 0 : 1)' 2>/dev/null; then
        echo "  ok    node $(node --version) (>= 22.18)"
    else
        echo "  MISS  node $(node --version 2>/dev/null), need >= 22.18"
    fi

# Pass the line count as `just LOG_LIMIT=200 logs`, since a second --limit in
# ARGS would give gcloud two.
#
# Tail recent Cloud Run logs
logs *ARGS: _check-gcloud
    gcloud run services logs read {{SERVICE}} --project {{PROJECT_ID}} --region {{REGION}} --limit {{LOG_LIMIT}} {{ARGS}}

# Reads latestReadyRevisionName, because the order of status.conditions is not
# part of the API contract.
#
# Show the live service's URL, serving revision, and image
deployed: _check-gcloud
    gcloud run services describe {{SERVICE}} --project {{PROJECT_ID}} --region {{REGION}} \
        --format="value(status.url, status.latestReadyRevisionName, spec.template.spec.containers[0].image)"

# Set REGION/PROJECT_ID/AR_REPO on the dev GitHub Environment
set-dev-deploy-vars repo='DevelopmentFinanceObservatory/website':
    gh variable set REGION     --env dev --repo {{repo}} --body {{REGION}}
    gh variable set PROJECT_ID --env dev --repo {{repo}} --body {{PROJECT_ID}}
    gh variable set AR_REPO    --env dev --repo {{repo}} --body {{AR_REPO}}

# An expired login is still listed as ACTIVE, so print-access-token makes a real
# call. The ADC file is checked for presence alone, to save a second one.
_check-gcloud:
    #!/usr/bin/env bash
    if ! gcloud auth print-access-token >/dev/null 2>&1; then
        echo "Error: no working gcloud credentials (none active, or the token needs a"
        echo "refresh). Run 'gcloud auth login'."
        exit 1
    fi
    if [ ! -f "{{GCP_ADC}}" ]; then
        echo "Error: GCP Application Default Credentials not found."
        echo "Run 'gcloud auth application-default login'."
        exit 1
    fi
