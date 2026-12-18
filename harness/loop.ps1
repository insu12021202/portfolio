# Portfolio review loop. See README "자동 검수 루프".
# Resumable: re-run the same command after an interruption or a usage-limit stop (exit 75).
# Extra args go to loop.py, e.g.: harness/loop.ps1 --pages index.html work-04-campaign-report.html --runs runs-2
$env:PYTHONIOENCODING = "utf-8"
Push-Location $PSScriptRoot
try {
  python loop.py @args
  $code = $LASTEXITCODE
  if ($code -eq 75) { Write-Host "Usage limit reached. Re-run the same command after the limit resets." }
  exit $code
} finally { Pop-Location }
