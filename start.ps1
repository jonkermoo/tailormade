# Runs the API (port 7071) and the site (port 5173) in two windows, then puts
# the Static Web Apps CLI in front of both on http://localhost:4280. The CLI
# imitates GitHub sign-in locally: click Sign in and type any username on its
# fake login page. To stop: Ctrl+C here, then close the two other windows.
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
Set-Location $root

if (-not (Test-Path 'api\.venv') -or -not (Test-Path 'frontend\node_modules')) { Write-Host 'Run setup.ps1 first.'; exit 1 }
if (-not (Test-Path 'api\local.settings.json')) { Write-Host 'api\local.settings.json is missing. Run setup.ps1, then add the file Johnny sent.'; exit 1 }

$api = "Set-Location '$root\api'; & '.\.venv\Scripts\Activate.ps1'; func start --port 7071"
Start-Process powershell -ArgumentList '-NoExit', '-ExecutionPolicy', 'Bypass', '-Command', $api
$web = "Set-Location '$root\frontend'; npm run dev -- --port 5173 --strictPort"
Start-Process powershell -ArgumentList '-NoExit', '-ExecutionPolicy', 'Bypass', '-Command', $web

Write-Host 'Open http://localhost:4280 once the CLI says it is ready.'
npx --yes @azure/static-web-apps-cli@2.0.10 start tailormade
