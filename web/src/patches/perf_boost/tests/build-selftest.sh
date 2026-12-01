#!/usr/bin/env bash
# Verify the proposed manifest integration without touching Master's shared files.
set -euo pipefail
WEB_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
TEMP_BASE="${TMPDIR:-${HOME:-.}/.tmp}"
mkdir -p "$TEMP_BASE"
STAGE="$(mktemp -d "$TEMP_BASE/agy-perf-build.XXXXXX")"
trap 'rm -rf "$STAGE"' EXIT
cp "$WEB_ROOT/build.sh" "$WEB_ROOT/src.manifest" "$WEB_ROOT/main.js" "$WEB_ROOT/patch_main.py" "$STAGE/"
cp -a "$WEB_ROOT/src" "$STAGE/src"
cat >> "$STAGE/src.manifest" <<'MANIFEST'

bundle iife patches/perf_boost.js
src/patches/perf_boost/config.js
src/patches/perf_boost/ui.js
src/patches/perf_boost/optimizer.js
src/patches/perf_boost/hud.js
src/patches/perf_boost/command-palette.js
src/patches/perf_boost/install.js
src/patches/perf_boost/public-api.js
MANIFEST
bash "$STAGE/build.sh"
node --check "$STAGE/generated/patches/perf_boost.js"
echo 'Performance Boost staged manifest integration: OK'
