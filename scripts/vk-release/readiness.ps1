<#
Védett Karrier – helyi release readiness (Windows PowerShell 5.1+, WSL nélkül). CSAK OLVAS; production jelszót nem kér.
  powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\vk-release\readiness.ps1 [-BackupEvidence <BACKUP_EVIDENCE.txt>] [-PreflightJson <json>] [-NoBuild] [-E2E]
Lépések:
  1. gyors előjelentés (tesztek/audit nélkül) → mely helyi bizonyítékok elavultak;
  2. CSAK az elavultak újrafuttatása: run-parity-windows.ps1 és/vagy backup-and-restore-test-karrier.ps1 -SelfTest;
  3. ha megadtad: verify-backup-evidence-karrier.ps1 a production mentési bizonyítékra;
  4. végső jelentés (unit tesztek, npm audit, tsc + next build) → .vk-release\readiness.json.
Kilépési kód: 0 = jelentés kész, nincs FAIL; 1 = FAIL vagy futtatási hiba.
#>
[CmdletBinding()]
param([string]$BackupEvidence, [string]$PreflightJson, [switch]$NoBuild, [switch]$E2E)
Set-StrictMode -Version 2
$ErrorActionPreference = 'Stop'
# UTF-8 konzol: különben a PS 5.1 a node kimenetét OEM-kódlappal (852) dekódolja → hibás ékezetek.
$PrevConsoleEnc = [Console]::OutputEncoding
$Utf8 = New-Object System.Text.UTF8Encoding $false
[Console]::OutputEncoding = $Utf8; $OutputEncoding = $Utf8
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
Set-Location $Root
$Out = Join-Path $Root '.vk-release'
New-Item -ItemType Directory -Force -Path $Out | Out-Null
$env:NEXT_TELEMETRY_DISABLED = '1'; $env:DO_NOT_TRACK = '1'
function Run-Native([string]$exe, [string[]]$argv) {
  # PS 5.1: natív stderr + Stop = hamis kivétel; a kilépési kód a mérvadó.
  # Out-Host: a gyermek kimenete ÉLŐBEN a konzolra megy (a futtatók maguk maszkolnak); különben a függvény
  # visszatérési értéke nyelné el a teljes kimenetet, és a '-ne 0' tömbre értékelődne.
  $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try { & $exe @argv 2>&1 | ForEach-Object { "$_" } | Out-Host; return [int]$LASTEXITCODE } finally { $ErrorActionPreference = $prev }
}
function Run-NativeCapture([string]$exe, [string[]]$argv) {
  # a kimenet feldolgozásra kell (pl. mentési bizonyíték azonosítója); utolsó elem: kilépési kód
  $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try { $o = @(& $exe @argv 2>&1 | ForEach-Object { "$_" }); $o | Out-Host; return ,($o + [int]$LASTEXITCODE) } finally { $ErrorActionPreference = $prev }
}
function Check-Field([string]$file, [string]$id, [string]$field) {
  $r = Get-Content $file -Raw -Encoding UTF8 | ConvertFrom-Json
  ($r.checks | Where-Object { $_.id -eq $id } | Select-Object -First 1).$field
}
function Check-Status([string]$file, [string]$id) {
  $r = Get-Content $file -Raw -Encoding UTF8 | ConvertFrom-Json
  ($r.checks | Where-Object { $_.id -eq $id } | Select-Object -First 1).status
}
$fail = $false
try {
  $pre = Join-Path $Out 'readiness-pre.json'
  [void](Run-Native 'node' @('scripts/vk-release/readiness.mjs', '--skip-tests', '--skip-audit', "--out=$pre"))
  if (-not (Test-Path $pre)) { throw 'az előjelentés nem készült el' }
  if ((Check-Status $pre 'evidence.win-parity') -ne 'PASS') {
    Write-Host '== paritásos teszt (a bizonyíték elavult)' -ForegroundColor Cyan
    if ((Run-Native 'powershell' @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $Root 'scripts\vk-test-env\run-parity-windows.ps1'))) -ne 0) { $fail = $true; Write-Host 'FAIL: paritásos teszt' -ForegroundColor Red }
  } else { Write-Host "KIHAGYVA: paritásos teszt – érvényes bizonyíték: $(Check-Field $pre 'evidence.win-parity' 'source') (hatókör változatlan)" }
  if ((Check-Status $pre 'evidence.backup-selftest') -ne 'PASS') {
    Write-Host '== mentési önteszt (a bizonyíték elavult)' -ForegroundColor Cyan
    if ((Run-Native 'powershell' @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $Root 'scripts\vk-backup\backup-and-restore-test-karrier.ps1'), '-SelfTest')) -ne 0) { $fail = $true; Write-Host 'FAIL: mentési önteszt' -ForegroundColor Red }
  } else { Write-Host "KIHAGYVA: mentési önteszt – érvényes bizonyíték: $(Check-Field $pre 'evidence.backup-selftest' 'source') (hatókör változatlan)" }
  if ($E2E -and (Check-Status $pre 'tests.browser_e2e') -eq 'PASS') {
    # azonos E2E-hatókör (kód, fixture, migráció, lockfile, futtató bájtazonos) és 72 órán belüli PASS → nem futtatjuk újra
    Write-Host "KIHAGYVA: böngészős E2E – érvényes bizonyíték: $(Check-Field $pre 'tests.browser_e2e' 'detail')"
  } elseif ($E2E) {
    Write-Host '== böngészős E2E (helyi Docker, asztali + mobil; a hatókör változott vagy nincs érvényes bizonyíték)' -ForegroundColor Cyan
    if ((Run-Native 'powershell' @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $Root 'scripts\vk-test-env\run-e2e-windows.ps1'))) -ne 0) { $fail = $true; Write-Host 'FAIL: böngészős E2E' -ForegroundColor Red }
  }
  Remove-Item Env:VK_BACKUP_VERIFIED_ID -ErrorAction SilentlyContinue
  if ($BackupEvidence) {
    $v = Run-NativeCapture 'powershell' @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $Root 'scripts\vk-backup\verify-backup-evidence-karrier.ps1'), '-Evidence', $BackupEvidence)
    $vid = $null; $vrc = @($v)[-1]
    foreach ($l in @($v)) { $m = [regex]::Match("$l", '^PASS: VK_RELEASE_BACKUP_ID=(vk-karrier-\d{8}-\d{6})\b'); if ($m.Success) { $vid = $m.Groups[1].Value } }
    if ($vid -and $vrc -eq 0) { $env:VK_BACKUP_VERIFIED_ID = $vid } else { Write-Host 'a production mentési bizonyíték ellenőrzése nem PASS' -ForegroundColor Yellow }
  }
  $argv = @('scripts/vk-release/readiness.mjs', "--out=$(Join-Path $Out 'readiness.json')")
  if (-not $NoBuild) { $argv += '--build' }
  if ($BackupEvidence) { $argv += "--backup-evidence=$BackupEvidence" }
  if ($PreflightJson) { $argv += "--preflight-json=$PreflightJson" }
  if ((Run-Native 'node' $argv) -ne 0) { $fail = $true }
} catch { $fail = $true; Write-Host "MEGSZAKÍTVA: $($_.Exception.Message)" -ForegroundColor Red }
finally { Remove-Item Env:VK_BACKUP_VERIFIED_ID -ErrorAction SilentlyContinue }
$final = Join-Path $Out 'readiness.json'
if (Test-Path $final) {
  # A JSON UTF-8 BOM-mal készül; -Encoding UTF8 nélkül a PS 5.1 ANSI-ként olvasná.
  $r = Get-Content $final -Raw -Encoding UTF8 | ConvertFrom-Json
  Write-Host '== Összesítés' -ForegroundColor Cyan
  foreach ($c in $r.checks) { if ($c.status -ne 'PASS' -and @($c.blocks).Count -gt 0) { Write-Host ("{0,-14} {1,-26} {2}" -f $c.status, $c.id, $c.next_action) } }
  foreach ($p in $r.stages.PSObject.Properties) { Write-Host ("SZAKASZ {0}: {1}" -f $p.Name, $p.Value.decision) }
}
Write-Host "Jelentés: $final  (hosted_gate: NOT_SATISFIED; funkciókapu nem nyílt)"
[Console]::OutputEncoding = $PrevConsoleEnc
if ($fail) { exit 1 } else { exit 0 }
