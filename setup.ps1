# One-time local setup on Windows: checks the tools, then installs the API and
# frontend dependencies. Safe to run again.
#
#   powershell -ExecutionPolicy Bypass -File .\setup.ps1
#   then put the local.settings.json Johnny sent into api\
#   powershell -ExecutionPolicy Bypass -File .\start.ps1   (every time; opens http://localhost:4280)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

$missing = $false
function Need($what, $how) { Write-Host "  missing: $what"; Write-Host "    install: $how"; $script:missing = $true }

Write-Host 'Checking tools...'
$py = Get-Command py -ErrorAction SilentlyContinue
if (-not $py -or -not (& py -3.11 --version 2>$null)) { Need 'Python 3.11' 'winget install -e --id Python.Python.3.11' }
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node -or [int]((node -p "process.versions.node.split('.')[0]")) -lt 20) { Need 'Node 20 or newer' 'winget install -e --id OpenJS.NodeJS.LTS' }
if (-not (Get-Command func -ErrorAction SilentlyContinue)) { Need 'Azure Functions Core Tools v4' 'npm install -g azure-functions-core-tools@4 --unsafe-perm true' }
if (-not (Get-OdbcDriver -Name 'ODBC Driver 18 for SQL Server' -ErrorAction SilentlyContinue)) {
    Need 'ODBC Driver 18 for SQL Server (the API uses it to reach the database)' 'download the x64 installer from https://learn.microsoft.com/sql/connect/odbc/download-odbc-driver-for-sql-server'
}
if ($missing) { Write-Host 'Install the tools above, open a new PowerShell window, then run setup.ps1 again.'; exit 1 }
Write-Host '  all tools found'

Write-Host 'Setting up the API (api\.venv)...'
if (-not (Test-Path 'api\.venv')) { & py -3.11 -m venv api\.venv }
& api\.venv\Scripts\python.exe -m pip install --quiet --upgrade pip
& api\.venv\Scripts\python.exe -m pip install --quiet -r api\requirements.txt

Write-Host 'Setting up the frontend (frontend\node_modules)...'
npm ci --prefix frontend --silent

if (-not (Test-Path 'api\local.settings.json')) {
    Copy-Item 'api\local.settings.example.json' 'api\local.settings.json'
    Write-Host 'Created api\local.settings.json from the example.'
    Write-Host "  Replace it with the file Johnny sent you, or the API can't reach the database."
}
Write-Host ''
Write-Host 'Done. Start the app with:  powershell -ExecutionPolicy Bypass -File .\start.ps1'
