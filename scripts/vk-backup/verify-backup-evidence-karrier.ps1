<#
Védett Karrier – mentési bizonyíték ellenőrzése release előtt (Windows PowerShell 5.1+).
  .\verify-backup-evidence-karrier.ps1 -Evidence .\backup-out\BACKUP_EVIDENCE.txt
Karrier-változat (az eredeti verify-backup-evidence.ps1 változatlan). Csak PRODUCTION módú, 'vk-karrier-' azonosítójú, hash-egyező bizonyítékot fogad el. Önteszt-bizonyíték: mindig STOP.
#>
param([Parameter(Mandatory = $true)][string]$Evidence)
$ErrorActionPreference = 'Stop'
function Stop-Run([string]$m) { Write-Host "STOP: $m" -ForegroundColor Red; exit 1 }
if ((Split-Path -Leaf $Evidence) -ne 'BACKUP_EVIDENCE.txt') { Stop-Run 'csak BACKUP_EVIDENCE.txt fogadható el (önteszt-bizonyíték nem)' }
$t = Get-Content -Encoding UTF8 $Evidence
if ($t -match 'SELFTEST|szintetikus') { Stop-Run 'önteszt-bizonyíték' }
if ($t[0] -ne 'Mód: PRODUCTION swrhxhbjkrbjrhlcepjb') { Stop-Run 'nem production mód / nem a várt projekt' }
$id = ($t | Where-Object { $_ -match '^Mentésazonosító: (vk-karrier-\d{8}-\d{6})$' } | Select-Object -First 1)
if (-not $id) { Stop-Run 'hiányzó vagy érvénytelen mentésazonosító' }
$F = $Matches[1]; $dir = Split-Path -Parent (Resolve-Path $Evidence)
$n = 0
foreach ($l in $t) {
  if ($l -match '^(enc|enc\.hmac|sha256|manifest\.json|restored\.json)  ([0-9a-f]{64})$') {
    $p = Join-Path $dir "$F.$($Matches[1])"; $exp = $Matches[2]
    if (-not (Test-Path $p)) { Stop-Run "hiányzó fájl: $F.$($Matches[1])" }
    if ((Get-FileHash -Algorithm SHA256 $p).Hash.ToLower() -ne $exp) { Stop-Run "hash-eltérés: $F.$($Matches[1])" }
    $n++
  }
}
if ($n -ne 5) { Stop-Run 'hiányos hash-lista' }
if (-not ($t -match '^Release: Védett Karrier F1–F5 ELŐTTI állapot')) { Stop-Run 'nem Karrier release előtti mentés' }
if (-not ($t -match '^Oszlopjog-ellenőrzés: OK ')) { Stop-Run 'hiányzó oszlopjog-ellenőrzés (employer_note)' }
if ((Get-FileHash $(Join-Path $dir "$F.manifest.json")).Hash -ne (Get-FileHash $(Join-Path $dir "$F.restored.json")).Hash) { Stop-Run 'manifest-eltérés' }
Write-Host "PASS: VK_RELEASE_BACKUP_ID=$F  VK_RELEASE_RESTORE_TESTED=yes"
exit 0
