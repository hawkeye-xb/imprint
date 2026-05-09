#!/usr/bin/env bash
# Pack the @imprint/cli workspace into a tarball that Pages serves at
# /cli/latest.tgz, so users can run:
#   npx https://imprint.hawkeye-xb.com/cli/latest.tgz
#
# Runs as part of the dashboard's build (see package.json `build`).
# Cloudflare Pages installs all workspaces before invoking this, so the
# CLI's deps (tsup) are available.

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
CLI_DIR="$REPO_ROOT/apps/cli"
OUT_DIR="$REPO_ROOT/apps/dashboard/public/cli"

echo "→ Building CLI"
pnpm --filter @imprint/cli build

echo "→ Packing tarball"
mkdir -p "$OUT_DIR"
# Wipe any prior tarballs so the dir doesn't accumulate cruft.
rm -f "$OUT_DIR"/*-imprint-cli-*.tgz "$OUT_DIR"/imprint-cli-*.tgz "$OUT_DIR"/latest.tgz

pushd "$CLI_DIR" >/dev/null
pnpm pack --pack-destination "$OUT_DIR" >/dev/null
popd >/dev/null

# pnpm pack flattens scope+name into the filename, e.g.
# `hawkeye-xb.com-imprint-cli-<ver>.tgz` for `@hawkeye-xb.com/imprint-cli`.
# Match anything ending with imprint-cli-<ver>.tgz to be scope-agnostic.
TARBALL=$(ls "$OUT_DIR"/*imprint-cli-*.tgz 2>/dev/null | head -n1)
if [[ -z "$TARBALL" ]]; then
  echo "✗ pack produced no tarball" >&2
  exit 1
fi

# Keep both: a stable `latest.tgz` for `npx`, and the versioned name for
# anyone pinning to a specific build.
cp "$TARBALL" "$OUT_DIR/latest.tgz"

echo "✓ CLI tarball ready:"
ls -la "$OUT_DIR"
