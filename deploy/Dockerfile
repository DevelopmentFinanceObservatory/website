# syntax=docker/dockerfile:1
#
# Cloud Run image for the DFO website: the Next.js app in standalone output
# mode (next.config.ts sets `output: 'standalone'`, per the conventions in
# docs/development.md).
#
# Build from the REPO ROOT, not from deploy/:
#
#   docker buildx build -f deploy/Dockerfile -t <image> .

# Both stages pin node:26-slim to its multi-arch index digest, which resolves
# to the amd64 image on CI and the arm64 image on an Apple silicon Mac.
# node:26-slim
FROM node:26-slim@sha256:0266f6c9d930c7e62881a56f737231ea23fc02b0e96703da0784a09032f71389 AS builder

WORKDIR /app

# Manifest, lockfile, pnpm settings (overrides and the build-script allowlist
# the frozen install checks against the lockfile) and the vendored tarballs
# they name (`file:vendor/...`) first, so the dependency layer caches across
# source-only changes.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY vendor ./vendor

# Installs the pnpm version package.json's packageManager names, so this build
# and CI's pnpm/action-setup (which reads that field) use the same one. Any
# `+sha512...` suffix is dropped, since npm takes a bare version.
RUN version="$(node -p "require('./package.json').packageManager.replace(/^pnpm@/, '').split('+')[0]")" \
    && npm install -g "pnpm@$version" \
    && pnpm --version
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile

COPY . .

# `pnpm build` writes the snapshot of the site's copy (scripts/cms-snapshot.ts)
# from the Sanity dataset these name, or from the copy file CMS_COPY_FILE
# names, and fails with neither. The deploy passes the first two, and a
# local build with no Sanity project the third. The standalone output carries
# the snapshot (outputFileTracingIncludes in next.config.ts). The deploy's
# CMS_SNAPSHOT_RUN differs on each run, so a rerun of the same commit builds
# again and takes a fresh snapshot.
ARG SANITY_PROJECT_ID
ARG SANITY_DATASET
ARG CMS_COPY_FILE
ARG CMS_SNAPSHOT_RUN

ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm build

# Bundled separately from the Next.js build. Standalone output only traces
# and copies files reachable from a route handler, and the migrate
# entrypoint (db/migrate.ts) is a Cloud Run Job command outside the request
# path, so no route handler imports it and tracing misses it. esbuild
# inlines every dependency (pg, drizzle-orm, the Cloud SQL connector) into
# one file, so the runtime stage below needs no node_modules for it at all,
# pruned or otherwise.
RUN pnpm run build:migrate

# The event export Job's command (db/export-events.ts), bundled the same way
# and for the same reason.
RUN pnpm run build:export-events

# The share migration Job's command (db/migrate-shares.ts), bundled the
# same way and for the same reason.
RUN pnpm run build:migrate-shares

# The Library share check Job's command (db/check-library-shares.ts),
# bundled the same way and for the same reason.
RUN pnpm run build:check-library-shares

# The card citation backfill (db/backfill-card-cites.ts), run by hand as an
# execution of the Library share check Job, bundled the same way and for the
# same reason.
RUN pnpm run build:backfill-card-cites

# node:26-slim
FROM node:26-slim@sha256:0266f6c9d930c7e62881a56f737231ea23fc02b0e96703da0784a09032f71389 AS runtime

# The runtime never runs npm, npx or corepack: the start command is
# `node server.js` and every Job command is a bundled `node dist/*.cjs`.
# Removing them drops the npm that node:26-slim bundles, whose tar carries
# CVE-2026-140230 to CVE-2026-140252.
#
# The base image's openssl (3.5.x, CVE-2026-107494 and CVE-2026-124709) and
# libzstd1 (CVE-2026-124851) lag their fixed Debian builds, so upgrade
# them here. Drop the upgrade once the base image digest carries the fixes.
RUN rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
    && apt-get update \
    && apt-get install -y --no-install-recommends --only-upgrade \
        openssl libssl3t64 openssl-provider-legacy libzstd1 \
    && rm -rf /var/lib/apt/lists/*

# node:26-slim already ships a `node` user at UID 1000, so let useradd pick
# a free system UID rather than asking for one that is taken.
RUN groupadd --system app \
    && useradd --system --gid app --home-dir /app --no-create-home app

WORKDIR /app

# Standalone output bundles the server and the pruned node_modules. Static
# assets and public/ are served by that same server but emitted separately.
COPY --from=builder --chown=app:app /app/.next/standalone ./
COPY --from=builder --chown=app:app /app/.next/static ./.next/static
COPY --from=builder --chown=app:app /app/public ./public

# The migration Job's `command` override, set once in the Job's own
# Terraform definition, runs this instead of server.js. Both the bundle
# and the raw .sql files travel here: readMigrationFiles (drizzle-orm) reads
# the migrations folder off disk at runtime, so it isn't inlined into the
# bundle.
COPY --from=builder --chown=app:app /app/dist/migrate.cjs ./dist/migrate.cjs
COPY --from=builder --chown=app:app /app/db/migrations ./db/migrations

# The event export Job's `command` override runs this bundle. With no
# SANITY_PROJECT_ID it reads the Studio page's example prompts from the
# snapshot of the site's copy, `.cms-snapshot/copy.ndjson` in the working
# directory, which the standalone output above places in /app.
COPY --from=builder --chown=app:app /app/dist/export-events.cjs ./dist/export-events.cjs

# The share migration Job's `command` override runs this bundle, which also
# reads no file at runtime.
COPY --from=builder --chown=app:app /app/dist/migrate-shares.cjs ./dist/migrate-shares.cjs

# The Library share check Job's `command` override runs this bundle, which
# reads no file at runtime either.
COPY --from=builder --chown=app:app /app/dist/check-library-shares.cjs ./dist/check-library-shares.cjs

# An execution of that Job with its arguments overridden runs the card
# citation backfill bundle, which reads no file at runtime either.
COPY --from=builder --chown=app:app /app/dist/backfill-card-cites.cjs ./dist/backfill-card-cites.cjs

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=8080 \
    HOSTNAME=0.0.0.0

USER app
EXPOSE 8080

# Cloud Run sets $PORT at runtime. The standalone server reads PORT and
# HOSTNAME from the environment.
CMD ["node", "server.js"]
