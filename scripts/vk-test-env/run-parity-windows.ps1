<#
Védett Karrier – natív Windows paritásos release-teszt (Windows PowerShell 5.1+, Docker Desktop; WSL, Git Bash, psql és pkill NÉLKÜL).

  powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\vk-test-env\run-parity-windows.ps1 [-Keep]

Mit csinál (csak a paritásos ellenőrzést, NEM a teljes regressziót):
  1. előfeltételek (Docker, Node, npm, git HEAD), a release-fájl --check
  2. SAJÁT, izolált helyi Supabase: project_id = vk-karrier-parity, saját portok (55321/55322), Postgres 17.6.1.127 kérve
     (szabad portok ellenőrzése; foglalt portnál STOP – más folyamatot/konténert NEM állít le)
  3. alap + VK + hotfix (apply-db.mjs) → read-only preflight --parity (JSON) → release-parity-test.mjs (a tényleges
     release-fájl szintetikus F1-adatokkal, ROLLBACK; hibainjektálás; részleges állapot)
  4. a végén CSAK a saját projektet állítja le (supabase stop --workdir <saját mappa>); -Keep esetén fut tovább
Nem indít next build/dev szervert: hosztolt projekt (köztük a Védett Család tesztprojekt) felé nem küld kérést.
Más konténert, volument, hálózatot vagy folyamatot (Tenyésztojás, Védett Család, MOTIS) nem listáz, nem állít le, nem töröl.
Jelentés: .vk-test-env\parity-report.md (+ parity-preflight.json, logs\parity-*.log). Kilépési kód: 0 = minden PASS.
Bizonyítékkategória: ALT-DOCKER-PARITY – helyi; NEM hosztolt tesztkapu.
#>
[CmdletBinding()]
param([switch]$Keep)
Set-StrictMode -Version 2
$ErrorActionPreference = 'Stop'

$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$Base = Join-Path $Root '.vk-test-env'
$Stack = Join-Path $Base 'supabase-parity'
$Logs = Join-Path $Base 'logs'
$ProjectId = 'vk-karrier-parity'
$ParityPg = '17.6.1.127'                 # a production Postgres image-verziója (read-only preflight, 2026-12-16)
$PortMap = @{ 54321 = 55321; 54322 = 55322; 54320 = 55320; 54323 = 55323; 54324 = 55324; 54325 = 55325; 54326 = 55326; 54327 = 55327; 54328 = 55328; 54329 = 55329 }
$NeedPorts = @(55321, 55322)             # a -x után ténylegesen kötött portok (kong API, Postgres)
$Exclude = 'studio,imgproxy,realtime,storage-api,edge-runtime,logflare,vector,supavisor,postgres-meta,mailpit'
$SB = 'npx --yes supabase@3'
$Results = New-Object System.Collections.ArrayList
$Failed = $false; $Started = $false

New-Item -ItemType Directory -Force -Path $Stack, $Logs | Out-Null
Get-ChildItem $Logs -Filter 'parity-*.log' -ErrorAction SilentlyContinue | Remove-Item -Force

function Mask-File([string]$p) {   # kulcsok maszkolása a naplóban (a CLI kiírja a helyi kulcsokat)
  if (Test-Path $p) {
    $t = [IO.File]::ReadAllText($p)
    $t = [regex]::Replace($t, '(eyJ|sb_secret_|sb_publishable_)[A-Za-z0-9._-]+', '$1***')
    $t = [regex]::Replace($t, '(postgres(ql)?://[^:\s]+:)[^@\s]+@', '$1***@')
    [IO.File]::WriteAllText($p, $t)
  }
}
function Run-Cmd([string]$name, [string]$cmdline) {
  # cmd /s /c: nincs PowerShell-stderr-csapda (PS 5.1), nincs MSYS-útvonalkonverzió; a kimenet a naplóba megy
  $log = Join-Path $Logs "parity-$name.log"
  & cmd.exe /d /s /c "`"($cmdline) > `"$log`" 2>&1`""
  $rc = $LASTEXITCODE; Mask-File $log; return $rc
}
function Step([string]$name, [scriptblock]$body) {
  if ($script:Failed) { [void]$Results.Add(@($name, 'SKIP (korábbi hiba)')); Write-Host ("{0,-58} SKIP" -f $name); return }
  $ok = $false; $why = ''
  try { $ok = [bool](& $body) } catch { $why = $_.Exception.Message }
  [void]$Results.Add(@($name, $(if ($ok) { 'PASS' } else { 'FAIL' })))
  Write-Host ("{0,-58} {1}" -f $name, $(if ($ok) { 'PASS' } else { 'FAIL' }))
  if (-not $ok) {
    $script:Failed = $true; if ($why) { Write-Host "    $why" }
    $log = Join-Path $Logs ("parity-" + ($name -replace '[^A-Za-z0-9]+', '_') + '.log')
    if (Test-Path $log) { Get-Content $log -Tail 15 | Where-Object { $_ -notmatch 'password|secret|eyJ' } | ForEach-Object { Write-Host "    $_" } }
  }
}
function Port-Free([int]$port) {
  $l = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $port)
  try { $l.Start(); return $true } catch { return $false } finally { try { $l.Stop() } catch {} }
}
function Lf([string]$n) { ($n -replace '[^A-Za-z0-9]+', '_') }

try {
  # A gyermekfolyamatok ne lássanak hosztolt Supabase-konfigurációt (build/dev nem fut, de fail-closed)
  foreach ($v in 'NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'VK_TEST_PROJECT_REF', 'VK_RELEASE_DB_URL') { Remove-Item "Env:$v" -ErrorAction SilentlyContinue }
  $env:MSYS_NO_PATHCONV = '1'; $env:NEXT_TELEMETRY_DISABLED = '1'; $env:DO_NOT_TRACK = '1'
  Set-Location $Root

  Step 'elofeltetelek' {
    if ((Run-Cmd (Lf 'elofeltetelek') 'docker info --format "{{.ServerVersion}}" && node --version && npm --version && git rev-parse --short HEAD') -ne 0) { throw 'Docker/Node/npm/git nem érhető el (fut a Docker Desktop?)' }
    if (-not (Test-Path (Join-Path $Root 'node_modules\pg'))) {
      if ((Run-Cmd 'pg_install' 'npm i --no-save --no-package-lock pg@8') -ne 0) { throw 'pg telepítése sikertelen' }
    }
    $true
  }
  Step 'release-fajl naprakesz (--check)' { (Run-Cmd (Lf 'release-fajl naprakesz (--check)') 'node scripts/vk-release/build-karrier-single-tx.mjs --check') -eq 0 }
  Step 'sajat portok szabadok (55321, 55322)' {
    # Ha a saját projektünk egy korábbi futásból még áll, előbb azt állítjuk le (csak a saját project_id-t)
    if (Test-Path (Join-Path $Stack 'supabase\config.toml')) { [void](Run-Cmd 'stop_previous' "$SB stop --no-backup --workdir `"$Stack`"") }
    $busy = @($NeedPorts | Where-Object { -not (Port-Free $_) })
    if ($busy.Count) { throw "foglalt port(ok): $($busy -join ', ') – más folyamatot nem állítunk le; szabadítsd fel vagy állítsd le kézzel" }
    $true
  }
  Step 'sajat helyi Supabase (izolalt, PG 17.6)' {
    if (-not (Test-Path (Join-Path $Stack 'supabase\config.toml'))) {
      if ((Run-Cmd 'init' "$SB init --yes --workdir `"$Stack`"") -ne 0) { throw 'supabase init' }
    }
    $cfgPath = Join-Path $Stack 'supabase\config.toml'
    $cfg = [IO.File]::ReadAllText($cfgPath)
    $cfg = [regex]::Replace($cfg, '(?m)^project_id\s*=\s*".*"\s*$', "project_id = `"$ProjectId`"")
    $cfg = [regex]::Replace($cfg, '(?m)^(\s*(port|shadow_port|smtp_port|pop3_port)\s*=\s*)(543\d\d)\s*$', { param($m) $m.Groups[1].Value + $PortMap[[int]$m.Groups[3].Value] })
    $cfg = [regex]::Replace($cfg, '(?m)^(\s*inspector_port\s*=\s*)8083\s*$', '${1}58083')
    [IO.File]::WriteAllText($cfgPath, $cfg)
    if ($cfg -notmatch "(?m)^project_id = `"$ProjectId`"\s*$" -or $cfg -notmatch '(?m)^\s*port\s*=\s*55322\s*$') { throw 'config.toml izolálása sikertelen' }
    New-Item -ItemType Directory -Force -Path (Join-Path $Stack 'supabase\.temp') | Out-Null
    [IO.File]::WriteAllText((Join-Path $Stack 'supabase\.temp\postgres-version'), $ParityPg)
    $script:Started = $true
    if ((Run-Cmd (Lf 'sajat helyi Supabase (izolalt, PG 17.6)') "$SB start --workdir `"$Stack`" -x $Exclude") -ne 0) { throw 'supabase start' }
    $js = Join-Path $Base 'parity-status.tmp'
    & cmd.exe /d /s /c "`"$SB status -o json --workdir `"$Stack`" > `"$js`" 2>nul`""
    try { $raw = [IO.File]::ReadAllText($js); $j = $raw.Substring($raw.IndexOf('{')) | ConvertFrom-Json } finally { Remove-Item $js -Force -ErrorAction SilentlyContinue }
    if ($j.DB_URL -notmatch '^postgres(ql)?://[^@]+@(127\.0\.0\.1|localhost):55322/') { throw 'a helyi DB_URL nem a saját (55322-es) példányra mutat' }
    $env:VK_TEST_TARGET = 'local'; $env:VK_TEST_SUPABASE_URL = $j.API_URL; $env:VK_TEST_DB_URL = $j.DB_URL
    $env:VK_TEST_ANON_KEY = $j.ANON_KEY; $env:VK_TEST_SERVICE_ROLE_KEY = $j.SERVICE_ROLE_KEY
    $true
  }
  Step 'alap + VK + hotfix (apply-db)' { (Run-Cmd (Lf 'alap + VK + hotfix (apply-db)') 'node scripts/vk-test-env/apply-db.mjs --apply --stop-before=fixture-legacy') -eq 0 }
  Step 'read-only preflight --parity (JSON)' {
    $env:VK_RELEASE_ENV = 'local'; $env:VK_RELEASE_PROJECT_REF = 'local'; $env:VK_RELEASE_DB_URL = $env:VK_TEST_DB_URL
    try { $rc = Run-Cmd (Lf 'read-only preflight --parity (JSON)') 'node scripts/vk-release/preflight-readonly.mjs --phase=pre --parity --out=.vk-test-env/parity-preflight.json' }
    finally { Remove-Item Env:VK_RELEASE_DB_URL -ErrorAction SilentlyContinue }
    $rc -eq 0
  }
  Step 'release-paritas (valodi release-fajl, ROLLBACK)' { (Run-Cmd (Lf 'release-paritas (valodi release-fajl, ROLLBACK)') 'node scripts/vk-test-env/release-parity-test.mjs') -eq 0 }
} catch {
  $Failed = $true; Write-Host "MEGSZAKÍTVA: $($_.Exception.Message)" -ForegroundColor Red
} finally {
  foreach ($v in 'VK_TEST_DB_URL', 'VK_TEST_ANON_KEY', 'VK_TEST_SERVICE_ROLE_KEY', 'VK_RELEASE_DB_URL') { Remove-Item "Env:$v" -ErrorAction SilentlyContinue }
  if ($Started -and -not $Keep) { [void](Run-Cmd 'stop' "$SB stop --no-backup --workdir `"$Stack`"") }   # csak a saját project_id
  $commit = (& git -C $Root rev-parse --short HEAD 2>$null)
  $pgv = ''; $pf = Join-Path $Base 'parity-preflight.json'
  if (Test-Path $pf) { try { $pgv = ((Get-Content $pf -Raw -Encoding UTF8 | ConvertFrom-Json).checks | Where-Object { $_.id -eq 'version.postgres' }).detail } catch {} }
  $lines = @('# Védett Karrier – paritásos release-teszt (natív Windows)', '', "Futás: $((Get-Date).ToString('s'))  ·  commit: $commit", '',
    'Cél: helyi Docker (nem hosztolt; élesítési bizonyítékként nem fogadható el)',
    "Paritás: Supabase Postgres $ParityPg kérve; mért: $pgv (bizonyítékkategória: ALT-DOCKER-PARITY – nem hosztolt tesztkapu)",
    "Futtató: Windows PowerShell $($PSVersionTable.PSVersion) · izolált project_id: $ProjectId · portok: $($NeedPorts -join ', ')", '',
    '| Lépés | Eredmény |', '|---|---|') + ($Results | ForEach-Object { "| $($_[0]) | $($_[1]) |" }) + @('', "Összesítés: $(if ($Failed) { 'FAIL' } else { 'PASS' })")
  $lines | Set-Content -Encoding UTF8 (Join-Path $Base 'parity-report.md')
  Write-Host "Jelentés: $(Join-Path $Base 'parity-report.md')"
}
if ($Failed) { exit 1 } else { exit 0 }
