# Deploys Cloud Functions a few at a time. A full `firebase deploy --only functions` rolls out ~60
# new Cloud Run revisions at once and can hit "Quota exceeded for total allowable CPU per project
# per region", which leaves those functions answering 503 until they are redeployed.
#
#   .\scripts\deploy-functions-batched.ps1                       # every exported function
#   .\scripts\deploy-functions-batched.ps1 -Names createOrder,quoteOrder
param(
  [string[]]$Names,
  [int]$BatchSize = 3,
  [string]$Project = 'bio-cart'
)
$ErrorActionPreference = 'Continue'
Set-Location (Join-Path $PSScriptRoot '..')
npm --prefix functions run build | Out-Null
if (-not $Names -or $Names.Count -eq 0) {
  $Names = node -e "const m=require('./functions/lib/index.js');console.log(Object.keys(m).filter(k=>m[k]&&typeof m[k]==='function'&&m[k].__endpoint).join(','))" | ForEach-Object { $_ -split ',' }
}
# These need the CASHFREE_PAYOUT_* secrets. Without them the whole batch would fail, so name them explicitly.
$needsPayoutSecrets = @('vendorPayouts', 'vendorPayoutWorker', 'cashfreePayoutWebhook')
if (-not $PSBoundParameters.ContainsKey('Names')) {
  $Names = $Names | Where-Object { $needsPayoutSecrets -notcontains $_ }
  Write-Host "Skipped (deploy with -Names once the CASHFREE_PAYOUT_* secrets exist): $($needsPayoutSecrets -join ', ')"
}
$failed = @()
for ($i = 0; $i -lt $Names.Count; $i += $BatchSize) {
  $batch = $Names[$i..([Math]::Min($i + $BatchSize, $Names.Count) - 1)]
  $only = ($batch | ForEach-Object { "functions:$_" }) -join ','
  $ok = $false
  for ($try = 1; $try -le 3 -and -not $ok; $try++) {
    Write-Host "[$($i + 1)-$($i + $batch.Count) of $($Names.Count)] $($batch -join ', ') (try $try)"
    $out = firebase deploy --only $only --project $Project --non-interactive 2>&1 | Out-String
    $ok = $out -match 'Deploy complete!' -and $out -notmatch 'Failed to (update|create|set invoker)'
    if (-not $ok) { Start-Sleep -Seconds (30 * $try) }
  }
  if (-not $ok) { $failed += $batch; Write-Host "  FAILED: $($batch -join ', ')" } else { Write-Host '  ok' }
}
if ($failed.Count) { Write-Host "Not deployed: $($failed -join ', ')"; exit 1 }
Write-Host "All $($Names.Count) functions deployed."
