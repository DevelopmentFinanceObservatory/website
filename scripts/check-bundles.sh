#!/usr/bin/env bash
# Smoke-tests the db/ bundles in dist/ that the `pnpm build:*` scripts write.
# It builds nothing. Each Job bundle runs with no environment and must load,
# then exit non-zero with stderr naming its first required setting. A bundle
# that fails to load at all (a broken import, a bundling target mismatch)
# also exits non-zero, so only the named setting tells the two apart, and an
# exit of 0 fails the check. The card citation backfill runs by hand, so it
# must print its usage for --help, before it reads any setting.
#
# Usage: scripts/check-bundles.sh  (from the repository root)
set -uo pipefail

failed=0
checked=0

fail() {
    echo "::error::$1"
    failed=1
}

# check_env <bundle> <variable>
check_env() {
    local bundle="dist/$1.cjs" variable="$2" stderr_output status

    checked=$((checked + 1))
    echo "-- $bundle"

    if [ ! -f "$bundle" ]; then
        fail "$bundle is missing. Run its pnpm build:$1 script first."
        return
    fi

    # env -i drops every variable the shell carries, so a setting exported
    # locally cannot satisfy the check. PATH stays for node itself.
    stderr_output=$(env -i PATH="$PATH" node "$bundle" 2>&1 >/dev/null)
    status=$?

    echo "$stderr_output"

    if [ "$status" -eq 0 ]; then
        fail "$bundle exited 0 with no environment; expected it to fail naming the missing $variable env var."
        return
    fi

    case "$stderr_output" in
    *"missing required environment variable $variable"*) ;;
    *)
        fail "$bundle's stderr did not name the missing $variable env var, so it may have failed to load at all."
        ;;
    esac
}

check_env migrate WEBSITE_DB_NAME
check_env export-events EXPORT_BQ_PROJECT
check_env migrate-shares PRESENTATION_SHARE_IMPORT_PRINCIPAL
check_env check-library-shares SEARCH_API_BASE

checked=$((checked + 1))
echo "-- dist/backfill-card-cites.cjs --help"
if [ ! -f dist/backfill-card-cites.cjs ]; then
    fail "dist/backfill-card-cites.cjs is missing. Run its pnpm build:backfill-card-cites script first."
elif ! stdout_output=$(env -i PATH="$PATH" node dist/backfill-card-cites.cjs --help); then
    echo "$stdout_output"
    fail "dist/backfill-card-cites.cjs --help exited non-zero."
else
    echo "$stdout_output"
    case "$stdout_output" in
    *"--write"*) ;;
    *) fail "dist/backfill-card-cites.cjs --help did not print its usage." ;;
    esac
fi

if [ "$failed" -ne 0 ]; then
    echo "Bundle smoke test failed ($checked bundles checked)." >&2
    exit 1
fi

echo "All $checked bundles passed."
