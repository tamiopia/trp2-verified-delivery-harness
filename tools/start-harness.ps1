# Starts a NEW live harness beside the old one (blue-green swap), checks that it polls the relay, and only then
# stops the old harness (the one that listens on -OldPort). Do not run it while a Sim Hours run is open.
#
#   powershell -ExecutionPolicy Bypass -File tools\start-harness.ps1            (new harness on port 7400)
#   powershell -ExecutionPolicy Bypass -File tools\start-harness.ps1 -Port 7401
#
# The Sim Hours relay key is typed into a hidden prompt. It is never written to a file, a command line or a log.
param([int]$Port = 7400, [int]$OldPort = 7401)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$busy = Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue
if ($busy) { throw "Port $Port is already in use (process $($busy[0].OwningProcess)). Pick the other port with -Port." }

$secure = Read-Host 'Paste the Sim Hours relay key (it stays hidden)' -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try { $key = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
if ($key -notmatch '^swrelay') { throw 'That does not look like a relay key. It should start with swrelay.' }

$out = Join-Path $env:TEMP "harness-$Port.out.log"
$err = Join-Path $env:TEMP "harness-$Port.err.log"
$env:SIMHOURS_RELAY_KEY = $key
$env:HARNESS_PORT = "$Port"
$env:HARNESS_DEBUG = '1'
try {
  $p = Start-Process -FilePath 'node' -ArgumentList 'harness/server.mjs' -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardOutput $out -RedirectStandardError $err -PassThru
} finally {
  Remove-Item Env:\SIMHOURS_RELAY_KEY -ErrorAction SilentlyContinue
  $key = $null
}
Write-Host "Started harness PID $($p.Id) on port $Port. Log: $out"

$health = $null
for ($i = 0; $i -lt 20 -and -not $health; $i++) {
  Start-Sleep -Seconds 1
  try { $health = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/health" -TimeoutSec 2 } catch { }
}
if (-not $health) { Write-Host 'FAIL: the new harness did not answer /health. See the log above.'; exit 1 }
Write-Host "Health: version $($health.version), live: $($health.live -join ', ')"

# A healthy harness logs "alive: poll ok" once the relay polls work.
$ok = $false
for ($i = 0; $i -lt 40 -and -not $ok; $i++) {
  Start-Sleep -Seconds 2
  if (Test-Path $out) { $ok = [bool](Select-String -Path $out -Pattern 'alive: poll ok' -Quiet) }
}
if (-not $ok) { Write-Host "WARNING: no 'alive: poll ok' in the log yet. The old harness was NOT stopped. Wait a minute and look at: $out"; exit 1 }
Write-Host "OK: the new harness (PID $($p.Id), port $Port) polls the relay."
$old = Get-NetTCPConnection -State Listen -LocalPort $OldPort -ErrorAction SilentlyContinue | Select-Object -First 1
if ($old -and $old.OwningProcess -ne $p.Id) {
  Stop-Process -Id $old.OwningProcess -Force
  Write-Host "Stopped the old harness (PID $($old.OwningProcess), port $OldPort)."
  Start-Sleep -Seconds 12
  try { $h = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/health" -TimeoutSec 3; Write-Host "New harness after the swap: version $($h.version), queued $($h.queued), pending $($h.pending)." } catch { Write-Host 'WARNING: the new harness did not answer /health after the swap.'; exit 1 }
}
Write-Host 'DONE. You can start the Sim Hours run now. Tell Claude: the new harness is up.'
