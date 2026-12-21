#!/usr/bin/env bash
# Adds the CORS origins the Sanity Studio needs to a Sanity project, each
# allowed to send the editor's credentials, and leaves the project's other
# origins as they are. Sanity allows the address of a Studio that `sanity
# deploy` registered, so a deployed Studio needs none here. An origin the
# project holds keeps its credentials setting, which `sanity cors list` does
# not print. An Administrator runs it from the repository root after `pnpm
# exec sanity login` in cms/:
#
#   scripts/sanity-cors.sh <project id>
set -euo pipefail

project=${1:?usage: scripts/sanity-cors.sh <project id>}

origins=(
    # `pnpm dev` in cms/
    http://localhost:3333
)

cd "$(dirname "$0")/../cms"

# cms/sanity.cli.ts asks for a dataset as well, which a project's CORS
# origins do not depend on.
export SANITY_STUDIO_PROJECT_ID="$project" SANITY_STUDIO_DATASET=production

existing=$(pnpm exec sanity cors list)

for origin in "${origins[@]}"; do
    if grep -qxF "$origin" <<<"$existing"; then
        echo "$origin is allowed"
    else
        pnpm exec sanity cors add "$origin" --credentials
    fi
done
