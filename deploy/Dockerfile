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
# the frozen install checks against the lockfile), the vendored tarballs they
# name (`file:vendor/...`) and the patches first, so the dependency layer
# caches across source-only changes.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY vendor ./vendor
COPY patches ./patches

# Installs the pnpm version package.json's packageManager names, so this build
# and CI's pnpm/action-setup (which reads that field) use the same one. Any
# `+sha512...` suffix is dropped, since npm takes a bare version.
RUN version="$(node -p "require('./package.json').packageManager.replace(/^pnpm@/, '').split('+')[0]")" \
    && npm install -g "pnpm@$version" \
    && pnpm --version
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile

COPY . .

ENV NEXT_TELEMETRY_DISABLED=1
# Prerendering loads src/lib/auth/auth.ts, which logs an error and a warning
# per page when BETTER_AUTH_SECRET and BETTER_AUTH_URL are unset. The
# placeholders live only in this command's environment, and the service reads
# the real values at run time.
#
# next build leaves its compiler cache of several hundred MB in .next/cache.
# No later stage reads it, so it goes in the same layer, which the deploy
# compresses and uploads to the GitHub Actions cache.
RUN BETTER_AUTH_SECRET=build-only-placeholder-signs-nothing \
    BETTER_AUTH_URL=http://localhost:3000 \
    pnpm build \
    && rm -rf .next/cache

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

# The conversation erasure Job's command (db/erase-conversations.ts), bundled
# the same way and for the same reason.
RUN pnpm run build:erase-conversations

# The card citation backfill (db/backfill-card-cites.ts), run by hand as an
# execution of the Library share check Job, bundled the same way and for the
# same reason.
RUN pnpm run build:backfill-card-cites

# The identity reference collector (db/collect-identity-references.ts), run
# by hand and bundled the same way.
RUN pnpm run build:collect-identity-references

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

# The event export Job's `command` override runs this bundle. It reads no
# file at runtime, so the bundle travels alone.
COPY --from=builder --chown=app:app /app/dist/export-events.cjs ./dist/export-events.cjs

# The share migration Job's `command` override runs this bundle, which also
# reads no file at runtime.
COPY --from=builder --chown=app:app /app/dist/migrate-shares.cjs ./dist/migrate-shares.cjs

# The Library share check Job's `command` override runs this bundle, which
# reads no file at runtime either.
COPY --from=builder --chown=app:app /app/dist/check-library-shares.cjs ./dist/check-library-shares.cjs

# The conversation erasure Job's `command` override runs this bundle, which
# reads no file at runtime either.
COPY --from=builder --chown=app:app /app/dist/erase-conversations.cjs ./dist/erase-conversations.cjs

# An execution of that Job with its arguments overridden runs the card
# citation backfill bundle, which reads no file at runtime either.
COPY --from=builder --chown=app:app /app/dist/backfill-card-cites.cjs ./dist/backfill-card-cites.cjs

# So does the identity reference collector.
COPY --from=builder --chown=app:app /app/dist/collect-identity-references.cjs ./dist/collect-identity-references.cjs

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=8080 \
    HOSTNAME=0.0.0.0

USER app
EXPOSE 8080

# Cloud Run sets $PORT at runtime. The standalone server reads PORT and
# HOSTNAME from the environment.
CMD ["node", "server.js"]
