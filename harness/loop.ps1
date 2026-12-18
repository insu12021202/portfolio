# Portfolio review loop. See README "자동 검수 루프".
# Resumable: re-run the same command after an interruption or a usage-limit stop (exit 75).
param([int]$MaxRounds = 4)
$env:PYTHONIOENCODING = "utf-8"
Push-Location $PSScriptRoot
try {
  python loop.py --max-rounds $MaxRounds
  $code = $LASTEXITCODE
  if ($code -eq 75) { Write-Host "Usage limit reached. Re-run harness/loop.ps1 after the limit resets." }
  exit $code
} finally { Pop-Location }
