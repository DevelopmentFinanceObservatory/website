# syntax=docker/dockerfile:1
#
# The Cloud Run image. Build it from the repository root, not from deploy/.

# Both stages pin node:26-slim to its multi-arch index digest, which resolves on
# CI and on an Apple silicon Mac. A digest of one platform's image does not.
FROM node:26-slim@sha256:0266f6c9d930c7e62881a56f737231ea23fc02b0e96703da0784a09032f71389 AS builder

WORKDIR /app

# Before the source, so the dependency layer caches across source-only changes.
# The frozen install checks pnpm-workspace.yaml against the lockfile.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches

# npm takes a bare version, so a `+sha512...` suffix is dropped.
RUN version="$(node -p "require('./package.json').packageManager.replace(/^pnpm@/, '').split('+')[0]")" \
    && npm install -g "pnpm@$version" \
    && pnpm --version
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile

COPY . .

ENV NEXT_TELEMETRY_DISABLED=1
# Prerendering logs an error and a warning per page when BETTER_AUTH_SECRET and
# BETTER_AUTH_URL are unset. The placeholders live only in this command.
#
# .next/cache goes in the same layer, or the deploy would upload several hundred
# MB to the GitHub Actions cache.
RUN BETTER_AUTH_SECRET=build-only-placeholder-signs-nothing \
    BETTER_AUTH_URL=http://localhost:3000 \
    pnpm build \
    && rm -rf .next/cache

# Commands of the Cloud Run Jobs. No route handler imports them, so the standalone
# output misses them. esbuild puts every dependency into one file, so they need no
# node_modules at run time.
RUN pnpm run build:migrate

RUN pnpm run build:export-events

RUN pnpm run build:check-library-shares

RUN pnpm run build:erase-conversations

# Run by hand, as executions of the Library share check Job.
RUN pnpm run build:backfill-card-cites

RUN pnpm run build:collect-identity-references

RUN pnpm run build:erase-old-shares

FROM node:26-slim@sha256:0266f6c9d930c7e62881a56f737231ea23fc02b0e96703da0784a09032f71389 AS runtime

# The runtime never runs npm, npx or corepack, and the bundled npm has a tar with
# CVE-2026-140230 to CVE-2026-140252.
#
# The base image's openssl (CVE-2026-107494 and CVE-2026-124709) and libzstd1
# (CVE-2026-124851) lag their fixed Debian builds. Drop the upgrade once the base
# image digest has the fixes.
RUN rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
    && apt-get update \
    && apt-get install -y --no-install-recommends --only-upgrade \
        openssl libssl3t64 openssl-provider-legacy libzstd1 \
    && rm -rf /var/lib/apt/lists/*

# node:26-slim has a `node` user at UID 1000, so useradd picks a free system UID.
RUN groupadd --system app \
    && useradd --system --gid app --home-dir /app --no-create-home app

WORKDIR /app

# The standalone output leaves out the static assets and public/.
COPY --from=builder --chown=app:app /app/.next/standalone ./
COPY --from=builder --chown=app:app /app/.next/static ./.next/static
COPY --from=builder --chown=app:app /app/public ./public

# drizzle-orm reads the .sql files from disk at run time, so they are not in the
# bundle.
COPY --from=builder --chown=app:app /app/dist/migrate.cjs ./dist/migrate.cjs
COPY --from=builder --chown=app:app /app/db/migrations ./db/migrations

COPY --from=builder --chown=app:app /app/dist/export-events.cjs ./dist/export-events.cjs

COPY --from=builder --chown=app:app /app/dist/check-library-shares.cjs ./dist/check-library-shares.cjs

COPY --from=builder --chown=app:app /app/dist/erase-conversations.cjs ./dist/erase-conversations.cjs

COPY --from=builder --chown=app:app /app/dist/backfill-card-cites.cjs ./dist/backfill-card-cites.cjs

COPY --from=builder --chown=app:app /app/dist/collect-identity-references.cjs ./dist/collect-identity-references.cjs
COPY --from=builder --chown=app:app /app/dist/erase-old-shares.cjs ./dist/erase-old-shares.cjs

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=8080 \
    HOSTNAME=0.0.0.0

USER app
EXPOSE 8080

CMD ["node", "server.js"]
