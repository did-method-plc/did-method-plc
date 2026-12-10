#!/usr/bin/env sh

set -e

# corepack depends on the bind-mounted volume, so it needs to happen in run-time, not on build-time.
corepack prepare --activate
pnpm install
# Build once first: dev:server starts in parallel with tsc --watch and exits on a
# fresh clone if dist/ does not exist yet.
pnpm --workspace-root run build
# The dev workflow (tsc --watch + server) is defined in the workspace-root package.json.
pnpm --workspace-root run dev
