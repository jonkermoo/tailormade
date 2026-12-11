#!/usr/bin/env bash
# Runs the API (port 7071) and the site (port 5173), then puts the Static Web
# Apps CLI in front of both on http://localhost:4280. The CLI imitates GitHub
# sign-in locally: click Sign in and type any username on its fake login page.
# Stop everything with Ctrl+C.
set -euo pipefail
cd "$(dirname "$0")"

[ -d api/.venv ] && [ -d frontend/node_modules ] || { echo "Run ./setup.sh first."; exit 1; }
[ -f api/local.settings.json ] || { echo "api/local.settings.json is missing. Run ./setup.sh, then add the file Johnny sent."; exit 1; }

trap 'kill 0' EXIT INT TERM
(cd api && PATH="$PWD/.venv/bin:$PATH" func start --port 7071) &
(cd frontend && npm run dev -- --port 5173 --strictPort) &
npx --yes @azure/static-web-apps-cli@2.0.10 start tailormade
