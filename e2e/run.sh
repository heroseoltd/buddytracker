#!/usr/bin/env bash
#
# Exports the app for web, serves it, and runs the UI smoke test against it.
#
#   npm run test:ui
#
set -euo pipefail

PORT="${PORT:-4599}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$(dirname "$HERE")"

# The Expo container preinstalls Playwright's browsers outside node_modules.
if [ -z "${PW_CHROMIUM:-}" ] && [ -n "${PLAYWRIGHT_BROWSERS_PATH:-}" ]; then
  found="$(find "$PLAYWRIGHT_BROWSERS_PATH" -maxdepth 3 -type f -name chrome 2>/dev/null | head -1 || true)"
  [ -n "$found" ] && export PW_CHROMIUM="$found"
fi

cleanup() { [ -n "${SERVER_PID:-}" ] && kill "$SERVER_PID" 2>/dev/null || true; }
trap cleanup EXIT

echo "→ exporting web build"
rm -rf dist
npx expo export --platform web --output-dir dist >/dev/null

echo "→ serving on :$PORT"
npx --yes serve@14 dist -l "$PORT" --no-clipboard >/dev/null 2>&1 &
SERVER_PID=$!

for _ in $(seq 1 30); do
  curl -sf -o /dev/null "http://localhost:$PORT/" && break
  sleep 1
done

echo "→ running smoke test"
BASE_URL="http://localhost:$PORT" node "$HERE/smoke.mjs"
