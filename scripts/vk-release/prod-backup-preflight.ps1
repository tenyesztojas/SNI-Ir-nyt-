<#
  Védett Karrier – production MENTÉS + izolált visszaállítási próba + READ-ONLY preflight, egyetlen paranccsal.
  Windows PowerShell 5.1. NEM telepít, NEM ír a production adatbázisba, NEM nyit funkciókaput.

  powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\vk-release\prod-backup-preflight.ps1 [-CaCert <prod-ca-2021.crt>]

  Lépések: 1) release-állapot (tiszta munkakönyvtár, release-ág, a production main a HEAD őse)  2) szükséges fájlok
  (Docker, Node, Supabase CA-tanúsítvány, a mentőeszköz bájtazonossága)  3) mentés + titkosítás + izolált visszaállítás
  (backup-and-restore-test-karrier.ps1 – a kapcsolati URI-t és a jelmondatot ő kéri, rejtetten)  4) a bizonyíték
  ellenőrzése (verify-backup-evidence-karrier.ps1)  5) READ-ONLY preflight (a kapcsolati URI-t rejtetten még egyszer kéri)
  6) readiness-jelentés a friss bizonyítékokkal.  Kilépési kód: 0 = minden PASS · 1 = STOP · 3 = preflight kézi tételekkel.
  Mentés hatóköre: docs/vedett-karrier/MENTES-HATOKOR.md – ez NEM teljes katasztrófa-helyreállítási mentés.
#>
param([string]$CaCert)
$ErrorActionPreference = 'Stop'
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$Ref = 'swrhxhbjkrbjrhlcepjb'
$Out = Join-Path $Root '.vk-release'; New-Item -ItemType Directory -Force -Path $Out | Out-Null
$Log = Join-Path $Out ("prod-backup-preflight-{0}.log" -f (Get-Date).ToString('yyyyMMdd-HHmmss'))
function Say([string]$m, [string]$c = 'Gray') { $l = "[{0}] {1}" -f (Get-Date).ToString('HH:mm:ss'), $m; Write-Host $l -ForegroundColor $c; Add-Content -Path $Log -Value $l -Encoding UTF8 }
function Stop-Run([string]$m) { Say "STOP: $m" Red; exit 1 }
function Native([string]$exe, [string[]]$a) { $o = $ErrorActionPreference; $ErrorActionPreference = 'Continue'; try { $r = & $exe @a 2>&1 | Out-String; @($LASTEXITCODE, $r) } finally { $ErrorActionPreference = $o } }
Set-Location $Root
Say "Védett Karrier – production mentés + preflight (csak olvas) · napló: $Log" Cyan

# 1) release-állapot
$st = Native 'git' @('status', '--porcelain'); if ($st[0] -ne 0) { Stop-Run 'git nem érhető el' }
if ("$($st[1])".Trim()) { Stop-Run "piszkos munkakönyvtár:`n$($st[1])" }
$br = (Native 'git' @('rev-parse', '--abbrev-ref', 'HEAD'))[1].Trim()
if ($br -match '^(HEAD|main|master|production|prod)$') { Stop-Run "nem release-ágon állsz ($br)" }
$head = (Native 'git' @('rev-parse', 'HEAD'))[1].Trim()
$rm = Native 'git' @('ls-remote', 'origin', 'refs/heads/main'); if ($rm[0] -ne 0) { Stop-Run 'a GitHub main nem olvasható (hálózat?)' }
$main = ("$($rm[1])" -split '\s+')[0]
$anc = Native 'git' @('merge-base', '--is-ancestor', $main, $head)
if ($anc[0] -ne 0) { Stop-Run "a production main ($($main.Substring(0,7))) nem őse a HEAD-nek ($($head.Substring(0,7))) – előbb a security release és az összehangolás" }
Say "Release-állapot: PASS · ág $br · HEAD $($head.Substring(0,7)) · GitHub main $($main.Substring(0,7)) (a HEAD őse)" Green

# 2) szükséges fájlok és eszközök
if ((Native 'docker' @('info', '--format', '{{.ServerVersion}}'))[0] -ne 0) { Stop-Run 'a Docker nem fut' }
if ((Native 'node' @('--version'))[0] -ne 0) { Stop-Run 'Node.js nem érhető el' }
if (-not $CaCert) { $CaCert = @((Join-Path $env:USERPROFILE 'Downloads\prod-ca-2021.crt'), (Join-Path $Root 'prod-ca-2021.crt')) | Where-Object { Test-Path $_ } | Select-Object -First 1 }
if (-not $CaCert -or -not (Test-Path $CaCert)) { Stop-Run 'a Supabase CA-tanúsítvány (prod-ca-2021.crt) nem található – -CaCert <útvonal> (Supabase: Project Settings → Database → SSL)' }
if ((Get-Content $CaCert -Raw) -notmatch '-----BEGIN CERTIFICATE-----') { Stop-Run "a(z) $CaCert nem PEM tanúsítvány" }
$need = 'scripts\vk-backup\backup-and-restore-test-karrier.ps1', 'scripts\vk-backup\backup-core.sh', 'scripts\vk-backup\verify-backup-evidence-karrier.ps1', 'scripts\vk-release\preflight-readonly.mjs', 'scripts\vk-release\readiness.ps1'
foreach ($f in $need) { if (-not (Test-Path (Join-Path $Root $f))) { Stop-Run "hiányzó fájl: $f" } }
$core = (Get-FileHash (Join-Path $Root 'scripts\vk-backup\backup-core.sh') -Algorithm SHA256).Hash
if ($core -ne '8B5EA48E29E4A646EE8948DDACE6143647A5466BCDAD5549D897A97A5FC8CCD5') { Stop-Run "a backup-core.sh nem az ellenőrzött változat ($core) – futtasd a vk-update.ps1-et (eol=lf újrakivétel)" }
if (-not (Test-Path (Join-Path $Root 'node_modules\pg'))) { Say 'pg csomag telepítése (--no-save, csak a preflighthoz)'; $r = Native 'npm' @('i', '--no-save', '--no-audit', '--no-fund', 'pg@8'); if ($r[0] -ne 0) { Stop-Run 'pg telepítése sikertelen' } }
Say "Fájlok és eszközök: PASS · CA: $CaCert · backup-core.sh bájtazonos" Green

# 3) mentés + izolált visszaállítás (a szkript maga kéri a kapcsolati URI-t és a jelmondatot)
$t0 = Get-Date
Say 'Mentés + titkosítás + izolált visszaállítási próba indul (a kért adatokat rejtetten add meg)…' Cyan
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Root 'scripts\vk-backup\backup-and-restore-test-karrier.ps1') -CaCert $CaCert
if ($LASTEXITCODE -ne 0) { Stop-Run 'a mentés vagy a visszaállítási próba sikertelen – nincs érvényes bizonyíték' }
$ev = Get-ChildItem -Path (Join-Path $Root 'scripts\vk-backup\backup-out') -Recurse -Filter 'BACKUP_EVIDENCE.txt' -ErrorAction SilentlyContinue | Where-Object { $_.LastWriteTime -ge $t0 } | Sort-Object LastWriteTime | Select-Object -Last 1
if (-not $ev) { Stop-Run 'a futás nem hozott létre friss BACKUP_EVIDENCE.txt-t' }
$bid = (Select-String -Path $ev.FullName -Pattern '^Mentésazonosító: (\S+)' -Encoding UTF8 | Select-Object -First 1).Matches.Groups[1].Value
Say "Mentés + visszaállítás: PASS · azonosító $bid · $($ev.FullName)" Green

# 4) bizonyíték-ellenőrzés
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Root 'scripts\vk-backup\verify-backup-evidence-karrier.ps1') -Evidence $ev.FullName
if ($LASTEXITCODE -ne 0) { Stop-Run 'a mentési bizonyíték ellenőrzése sikertelen' }
Say 'Bizonyíték-ellenőrzés (hash, HMAC, manifest): PASS' Green

# 5) READ-ONLY preflight
$pf = Join-Path $Out ("preflight-pre-{0}.json" -f (Get-Date).ToString('yyyyMMdd-HHmmss'))
$sec = Read-Host -AsSecureString 'Production kapcsolati URI a READ-ONLY preflighthoz (rejtett)'
$b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
try {
  $env:VK_RELEASE_DB_URL = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b)
  $env:VK_RELEASE_ENV = 'production'; $env:VK_RELEASE_PROJECT_REF = $Ref; $env:NODE_EXTRA_CA_CERTS = (Resolve-Path $CaCert).Path
  & node (Join-Path $Root 'scripts\vk-release\preflight-readonly.mjs') --phase=pre "--out=$pf"
  $pfc = $LASTEXITCODE
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b); Remove-Item Env:VK_RELEASE_DB_URL, Env:VK_RELEASE_ENV, Env:VK_RELEASE_PROJECT_REF, Env:NODE_EXTRA_CA_CERTS -ErrorAction SilentlyContinue
}
if ($pfc -eq 1 -or $pfc -eq 2) { Stop-Run "a read-only preflight FAIL (kód $pfc) – jelentés: $pf" }
Say ("READ-ONLY preflight: {0} · {1}" -f $(if ($pfc -eq 0) { 'PASS' } else { 'PASS kézi tételekkel' }), $pf) $(if ($pfc -eq 0) { 'Green' } else { 'Yellow' })

# 6) readiness a friss bizonyítékokkal (E2E/build bizonyíték újrahasznosítva, ha a hatókör azonos)
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Root 'scripts\vk-release\readiness.ps1') -BackupEvidence $ev.FullName -PreflightJson $pf -NoBuild
$rc = $LASTEXITCODE
Say "Kész · mentés $bid · preflight kód $pfc · readiness kód $rc · a production adatbázis nem módosult. A/B/C: .vk-release\readiness.json" Cyan
if ($pfc -eq 3) { exit 3 } else { exit 0 }
