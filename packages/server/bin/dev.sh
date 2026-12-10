#!/usr/bin/env sh

set -e

# corepack depends on the bind-mounted volume, so it needs to happen in run-time, not on build-time.
corepack prepare --activate
pnpm install
# The dev workflow (tsc --watch + server) is defined in the workspace-root package.json.
pnpm --workspace-root run dev
