$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw 'Please install Node.js 22+ from https://nodejs.org/ and run this installer again.'
}
& node scripts/setup.mjs @args
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
