# Lance le backend sans Docker (Windows PowerShell)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot

if (-not (Test-Path "$root\.env")) {
    Copy-Item "$root\.env.example" "$root\.env"
}
New-Item -ItemType Directory -Force -Path "$root\data" | Out-Null

Set-Location "$root\backend"
if (-not (Test-Path ".\.venv")) {
    python -m venv .venv
}
.\.venv\Scripts\python -m pip install --upgrade pip
.\.venv\Scripts\python -m pip install -r requirements-dev.txt

.\.venv\Scripts\python -m uvicorn app.main:app --reload --port 8000
