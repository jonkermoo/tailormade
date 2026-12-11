#!/usr/bin/env bash
# One-time local setup on macOS (or Linux): checks the tools, then installs the
# API and frontend dependencies. Safe to run again.
#
#   ./setup.sh          then put the local.settings.json Johnny sent into api/
#   ./start.sh          every time you want to run the app (http://localhost:4280)
set -euo pipefail
cd "$(dirname "$0")"

missing=0
need() { echo "  missing: $1"; echo "    install: $2"; missing=1; }

echo "Checking tools..."
command -v python3.11 >/dev/null || need "Python 3.11" "brew install python@3.11"
if command -v node >/dev/null; then
  [ "$(node -p 'process.versions.node.split(".")[0]')" -ge 20 ] || need "Node 20 or newer" "brew install node"
else
  need "Node 20 or newer" "brew install node"
fi
command -v func >/dev/null || need "Azure Functions Core Tools v4" "brew tap azure/functions && brew install azure-functions-core-tools@4"
if ! (command -v odbcinst >/dev/null && odbcinst -q -d | grep -q "ODBC Driver 18 for SQL Server"); then
  need "ODBC Driver 18 for SQL Server (the API uses it to reach the database)" \
       "brew tap microsoft/mssql-release https://github.com/Microsoft/homebrew-mssql-release && brew install msodbcsql18   (it asks you to accept Microsoft's license)"
fi
if [ "$missing" = 1 ]; then
  echo "Install the tools above, then run ./setup.sh again."
  exit 1
fi
echo "  all tools found"

echo "Setting up the API (api/.venv)..."
[ -d api/.venv ] || python3.11 -m venv api/.venv
api/.venv/bin/python -m pip install --quiet --upgrade pip
api/.venv/bin/python -m pip install --quiet -r api/requirements.txt

echo "Setting up the frontend (frontend/node_modules)..."
npm ci --prefix frontend --silent

if [ ! -f api/local.settings.json ]; then
  cp api/local.settings.example.json api/local.settings.json
  echo "Created api/local.settings.json from the example."
  echo "  Replace it with the file Johnny sent you, or the API can't reach the database."
fi

echo
echo "Done. Start the app with:  ./start.sh"
