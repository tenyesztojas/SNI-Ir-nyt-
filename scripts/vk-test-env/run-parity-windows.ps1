<#
Védett Karrier – natív Windows paritásos release-teszt (Windows PowerShell 5.1+, Docker Desktop; WSL, Git Bash, psql és pkill NÉLKÜL).

  powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\vk-test-env\run-parity-windows.ps1 [-Keep]

Mit csinál (csak a paritásos ellenőrzést, NEM a teljes regressziót):
  1. előfeltételek (Docker, Node, npm, git HEAD), a release-fájl --check
  2. SAJÁT, izolált helyi Supabase – rögzített CLI: supabase@3.6.0 (config.jsonc formátum):
     project_id = vk-karrier-parity, portok 55321/55322, Postgres 17.6.1.127 (supabase/.temp/postgres-version).
     A korábbi futás SAJÁT maradványait (.vk-test-env\supabase-parity, vk-karrier-parity konténerek) automatikusan eltakarítja.
     Foglalt portnál STOP – más folyamatot/konténert NEM állít le.
  3. a futó DB-konténer image-ének és a szerververziónak az igazolása (17.6.1.127 / 17.6) – eltérés = FAIL
  4. alap + VK + hotfix (apply-db.mjs) → szintetikus legacy tesztfiók (GoTrue admin API, helyi) → read-only preflight
     --parity (JSON) → release-parity-test.mjs (a tényleges release-fájl szintetikus F1-adatokkal, ROLLBACK; hibainjektálás;
     részleges állapot)
  5. a végén CSAK a saját projektet állítja le (supabase stop --project-id vk-karrier-parity); -Keep esetén fut tovább
Nem indít next build/dev szervert: hosztolt projekt (köztük a Védett Család tesztprojekt) felé nem küld kérést.
Docker-hívások: csak olvasás (info, ps/inspect a saját konténernevekre). Nincs rm/prune/kill; `supabase stop --all` tilos.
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
$CliVersion = '3.6.0'                    # rögzített CLI: config.jsonc, .temp/postgres-version felülírás, stop --project-id
$SB = "npx --yes supabase@$CliVersion"
$DbContainer = "supabase_db_$ProjectId"
$PortMap = @{ 54320 = 55320; 54321 = 55321; 54322 = 55322; 54323 = 55323; 54324 = 55324; 54325 = 55325; 54326 = 55326; 54327 = 55327; 54328 = 55328; 54329 = 55329 }
$NeedPorts = @(55321, 55322)             # a -x után ténylegesen kötött portok (kong API, Postgres)
$Exclude = 'studio,imgproxy,realtime,storage-api,edge-runtime,logflare,vector,supavisor,postgres-meta,mailpit'
$Results = New-Object System.Collections.ArrayList
$Failed = $false; $Started = $false; $MeasuredImage = ''

New-Item -ItemType Directory -Force -Path $Base, $Logs | Out-Null
Get-ChildItem $Logs -Filter 'parity-*.log' -ErrorAction SilentlyContinue | Remove-Item -Force
Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path $Base 'parity-preflight.json'), (Join-Path $Base 'parity-report.md')

function Mask-File([string]$p) {   # kulcsok/jelszavak maszkolása a naplóban
  if (Test-Path $p) {
    $t = [IO.File]::ReadAllText($p)
    $t = [regex]::Replace($t, '(eyJ|sb_secret_|sb_publishable_)[A-Za-z0-9._-]+', '$1***')
    $t = [regex]::Replace($t, '(postgres(ql)?://[^:\s]+:)[^@\s]+@', '$1***@')
    [IO.File]::WriteAllText($p, $t)
  }
}
function Run-Cmd([string]$name, [string]$cmdline) {
  # cmd /s /c: nincs PowerShell-stderr-csapda (PS 5.1), nincs MSYS-útvonalkonverzió; a teljes kimenet a naplóba megy
  $log = Join-Path $Logs "parity-$name.log"
  & cmd.exe /d /s /c "`"($cmdline) > `"$log`" 2>&1`""
  $rc = $LASTEXITCODE; Mask-File $log; return $rc
}
function Capture([string]$cmdline) {   # stdout egy ideiglenes fájlba (stderr eldobva), majd vissza szövegként
  $tmp = Join-Path $Base ("cap-" + [guid]::NewGuid().ToString('N') + '.tmp')
  try { & cmd.exe /d /s /c "`"($cmdline) > `"$tmp`" 2>nul`""; $rc = $LASTEXITCODE; $t = if (Test-Path $tmp) { [IO.File]::ReadAllText($tmp) } else { '' }; return @($rc, $t) }
  finally { Remove-Item $tmp -Force -ErrorAction SilentlyContinue }
}
function Lf([string]$n) { ($n -replace '[^A-Za-z0-9]+', '_') }
function Step([string]$name, [scriptblock]$body) {
  if ($script:Failed) { [void]$Results.Add(@($name, 'SKIP (korábbi hiba)')); Write-Host ("{0,-60} SKIP" -f $name); return }
  $ok = $false; $why = ''
  try { $ok = [bool](& $body) } catch { $why = $_.Exception.Message }
  $res = if ($ok) { 'PASS' } elseif ($why) { "FAIL – $why" } else { 'FAIL' }
  [void]$Results.Add(@($name, $res)); Write-Host ("{0,-60} {1}" -f $name, $res)
  if (-not $ok) {
    $script:Failed = $true
    $log = Join-Path $Logs ("parity-" + (Lf $name) + '.log')
    if (Test-Path $log) { Get-Content $log -Tail 15 | Where-Object { $_ -notmatch 'password|secret|eyJ' } | ForEach-Object { Write-Host "    $_" } }
  }
}
function Port-Free([int]$port) {
  $l = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $port)
  try { $l.Start(); return $true } catch { return $false } finally { try { $l.Stop() } catch {} }
}
function Own-Containers {   # CSAK a saját projekt konténernevei (supabase_<szolgáltatás>_vk-karrier-parity)
  $r = Capture "docker ps -a --filter `"name=_$ProjectId`" --format `"{{.Names}}`""
  @(($r[1] -split "`r?`n") | Where-Object { $_ -match "^supabase_[a-z_]+_$([regex]::Escape($ProjectId))$" })
}
function Stop-Own {
  # a CLI a project_id alapján csak a saját konténereket/volumeneket kezeli; --all SOHA
  if (-not (Test-Path (Join-Path $Stack 'supabase'))) { New-Item -ItemType Directory -Force -Path (Join-Path $Stack 'supabase') | Out-Null }
  [void](Run-Cmd 'stop' "$SB stop --project-id $ProjectId --no-backup --workdir `"$Stack`"")
}

try {
  # A gyermekfolyamatok ne lássanak hosztolt Supabase-konfigurációt; CLI-telemetria kikapcsolva
  foreach ($v in 'NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'VK_TEST_PROJECT_REF', 'VK_RELEASE_DB_URL', 'VK_TEST_LEGACY_USER_ID', 'SUPABASE_ACCESS_TOKEN', 'SUPABASE_DB_PASSWORD') { Remove-Item "Env:$v" -ErrorAction SilentlyContinue }
  $env:MSYS_NO_PATHCONV = '1'; $env:NEXT_TELEMETRY_DISABLED = '1'; $env:DO_NOT_TRACK = '1'; $env:SUPABASE_TELEMETRY_DISABLED = '1'
  Set-Location $Root

  Step 'elofeltetelek' {
    if ((Run-Cmd (Lf 'elofeltetelek') "docker info --format `"{{.ServerVersion}}`" && node --version && npm --version && git rev-parse --short HEAD && $SB --version") -ne 0) { throw 'Docker/Node/npm/git/Supabase CLI nem érhető el (fut a Docker Desktop?)' }
    $v = (Capture "$SB --version")[1].Trim()
    if ($v -notmatch [regex]::Escape($CliVersion)) { throw "a Supabase CLI verziója nem $CliVersion ($v)" }
    if (-not (Test-Path (Join-Path $Root 'node_modules\pg'))) {
      if ((Run-Cmd 'pg_install' 'npm i --no-save --no-package-lock pg@8') -ne 0) { throw 'pg telepítése sikertelen' }
    }
    $true
  }
  Step 'release-fajl naprakesz (--check)' { (Run-Cmd (Lf 'release-fajl naprakesz (--check)') 'node scripts/vk-release/build-karrier-single-tx.mjs --check') -eq 0 }
  Step 'sajat maradvanyok takaritasa + portok (55321, 55322)' {
    if (@(Own-Containers).Count -gt 0) { Stop-Own }
    $left = @(Own-Containers)
    if ($left.Count) { throw "saját konténer maradt: $($left -join ', ') – kézi vizsgálat szükséges (más konténert nem törlünk)" }
    if (Test-Path $Stack) { Remove-Item -Recurse -Force $Stack }          # csak a saját tesztmappa
    New-Item -ItemType Directory -Force -Path $Stack | Out-Null
    $busy = @($NeedPorts | Where-Object { -not (Port-Free $_) })
    if ($busy.Count) { throw "foglalt port(ok): $($busy -join ', ') – más folyamatot nem állítunk le" }
    $true
  }
  Step 'sajat helyi Supabase (CLI 3.6.0, config.jsonc)' {
    if ((Run-Cmd 'init' "$SB init --yes --workdir `"$Stack`"") -ne 0) { throw 'supabase init' }
    $cfgPath = Join-Path $Stack 'supabase\config.jsonc'
    if (-not (Test-Path $cfgPath)) { throw 'a CLI nem hozott létre supabase\config.jsonc fájlt' }
    foreach ($other in 'config.toml', 'config.json') { if (Test-Path (Join-Path $Stack "supabase\$other")) { throw "váratlan konfigurációs fájl: $other" } }
    $cfg = [IO.File]::ReadAllText($cfgPath)
    $cfg = [regex]::Replace($cfg, '(?m)^(\s*)"project_id"\s*:\s*"[^"]*"', "`${1}`"project_id`": `"$ProjectId`"")   # kommentelt sorokat nem érint
    $cfg = [regex]::Replace($cfg, '(?m)^(\s*"(port|shadow_port)"\s*:\s*)(543\d\d)(\s*,?)', { param($m) $m.Groups[1].Value + $PortMap[[int]$m.Groups[3].Value] + $m.Groups[4].Value })
    $cfg = [regex]::Replace($cfg, '(?m)^(\s*"inspector_port"\s*:\s*)8083(\s*,?)', '${1}58083${2}')
    [IO.File]::WriteAllText($cfgPath, $cfg)
    if ($cfg -notmatch "(?m)^\s*`"project_id`": `"$ProjectId`"" -or $cfg -notmatch '"port"\s*:\s*55321' -or $cfg -notmatch '"port"\s*:\s*55322' -or $cfg -notmatch '"major_version"\s*:\s*17' -or $cfg -match '"port"\s*:\s*543\d\d') {
      throw 'config.jsonc izolálása sikertelen (project_id / portok / major_version)' }
    New-Item -ItemType Directory -Force -Path (Join-Path $Stack 'supabase\.temp') | Out-Null
    [IO.File]::WriteAllText((Join-Path $Stack 'supabase\.temp\postgres-version'), $ParityPg)
    $script:Started = $true
    if ((Run-Cmd (Lf 'sajat helyi Supabase (CLI 3.6.0, config.jsonc)') "$SB start --workdir `"$Stack`" -x $Exclude") -ne 0) { throw 'supabase start' }
    $true
  }
  Step 'Postgres-image igazolasa (17.6.1.127)' {
    $r = Capture "docker inspect --format `"{{.Config.Image}}`" $DbContainer"
    $script:MeasuredImage = $r[1].Trim()
    if ($r[0] -ne 0 -or $script:MeasuredImage -notmatch ":$([regex]::Escape($ParityPg))$") { throw "a DB-konténer image-e: '$($script:MeasuredImage)' (elvárt: *:$ParityPg)" }
    $true
  }
  Step 'helyi kapcsolati adatok (status -o json)' {
    $r = Capture "$SB status -o json --workdir `"$Stack`""
    $raw = $r[1]; $i = $raw.IndexOf('{'); if ($r[0] -ne 0 -or $i -lt 0) { throw 'status -o json: nincs JSON-kimenet' }
    $j = $raw.Substring($i) | ConvertFrom-Json
    foreach ($k in 'API_URL', 'DB_URL', 'SERVICE_ROLE_KEY', 'ANON_KEY') { if (-not ($j.PSObject.Properties.Name -contains $k) -or -not $j.$k) { throw "status JSON: hiányzó kulcs $k" } }
    if ($j.DB_URL -notmatch '^postgres(ql)?://[^@]+@(127\.0\.0\.1|localhost):55322/') { throw 'a DB_URL nem a saját (55322-es) példányra mutat' }
    if ($j.API_URL -notmatch '^http://(127\.0\.0\.1|localhost):55321') { throw 'az API_URL nem a saját (55321-es) példányra mutat' }
    $env:VK_TEST_TARGET = 'local'; $env:VK_TEST_SUPABASE_URL = $j.API_URL; $env:VK_TEST_DB_URL = $j.DB_URL
    $env:VK_TEST_ANON_KEY = $j.ANON_KEY; $env:VK_TEST_SERVICE_ROLE_KEY = $j.SERVICE_ROLE_KEY
    $true
  }
  Step 'alap + VK + hotfix (apply-db)' { (Run-Cmd (Lf 'alap + VK + hotfix (apply-db)') 'node scripts/vk-test-env/apply-db.mjs --apply --stop-before=fixture-legacy') -eq 0 }
  Step 'szintetikus legacy tesztfiok (helyi GoTrue)' {
    if ((Run-Cmd (Lf 'szintetikus legacy tesztfiok (helyi GoTrue)') 'node scripts/vk-test-env/create-test-users.mjs --confirm-emails') -ne 0) { throw 'create-test-users' }
    $cred = Join-Path $Base 'credentials.local.json'
    $id = (Get-Content $cred -Raw -Encoding UTF8 | ConvertFrom-Json).E2E_LEGACY_ID
    if ($id -notmatch '^[0-9a-f-]{36}$') { throw 'E2E_LEGACY_ID hiányzik' }
    $env:VK_TEST_LEGACY_USER_ID = $id; $true
  }
  Step 'read-only preflight --parity (JSON, PG 17.6)' {
    $env:VK_RELEASE_ENV = 'local'; $env:VK_RELEASE_PROJECT_REF = 'local'; $env:VK_RELEASE_DB_URL = $env:VK_TEST_DB_URL
    try { $rc = Run-Cmd (Lf 'read-only preflight --parity (JSON, PG 17.6)') 'node scripts/vk-release/preflight-readonly.mjs --phase=pre --parity --out=.vk-test-env/parity-preflight.json' }
    finally { Remove-Item Env:VK_RELEASE_DB_URL -ErrorAction SilentlyContinue }
    if ($rc -ne 0) { return $false }
    $pf = Join-Path $Base 'parity-preflight.json'   # hamis PASS ellen: a jelentésnek léteznie kell, és PASS-nak kell lennie
    if (-not (Test-Path $pf)) { throw 'a preflight nem írt JSON-jelentést' }
    $rep = Get-Content $pf -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($rep.result -ne 'PASS' -or $rep.evidence_class -ne 'ALT-DOCKER-PARITY' -or $rep.state -ne 'none') { throw "preflight: $($rep.result) / $($rep.evidence_class) / $($rep.state)" }
    $true
  }
  Step 'release-paritas (valodi release-fajl, ROLLBACK)' {
    $n = Lf 'release-paritas (valodi release-fajl, ROLLBACK)'
    if ((Run-Cmd $n 'node scripts/vk-test-env/release-parity-test.mjs') -ne 0) { return $false }
    $t = Get-Content (Join-Path $Logs "parity-$n.log") -Encoding UTF8   # hamis PASS ellen: mind az 5 ellenőrzés PASS, FAIL nincs
    $pass = @($t | Where-Object { $_ -match '^PASS: ' }).Count; $fail = @($t | Where-Object { $_ -match '^FAIL: ' }).Count
    if ($pass -ne 5 -or $fail -ne 0) { throw "paritásos ellenőrzések: $pass PASS / $fail FAIL (elvárt: 5/0)" }
    $true
  }
} catch {
  $Failed = $true; Write-Host "MEGSZAKÍTVA: $($_.Exception.Message)" -ForegroundColor Red
} finally {
  foreach ($v in 'VK_TEST_DB_URL', 'VK_TEST_ANON_KEY', 'VK_TEST_SERVICE_ROLE_KEY', 'VK_RELEASE_DB_URL') { Remove-Item "Env:$v" -ErrorAction SilentlyContinue }
  if ($Started -and -not $Keep) { Stop-Own }
  $commit = (& git -C $Root rev-parse --short HEAD 2>$null)
  $pgv = ''; $pf = Join-Path $Base 'parity-preflight.json'
  if (Test-Path $pf) { try { $pgv = ((Get-Content $pf -Raw -Encoding UTF8 | ConvertFrom-Json).checks | Where-Object { $_.id -eq 'version.postgres' }).detail } catch {} }
  $lines = @('# Védett Karrier – paritásos release-teszt (natív Windows)', '', "Futás: $((Get-Date).ToString('s'))  ·  commit: $commit", '',
    'Cél: helyi Docker (nem hosztolt; élesítési bizonyítékként nem fogadható el)',
    "Paritás: Supabase Postgres $ParityPg kérve; DB-image: $MeasuredImage; szerver: $pgv (bizonyítékkategória: ALT-DOCKER-PARITY – nem hosztolt tesztkapu)",
    "Futtató: Windows PowerShell $($PSVersionTable.PSVersion) · Supabase CLI $CliVersion · izolált project_id: $ProjectId · portok: $($NeedPorts -join ', ')", '',
    '| Lépés | Eredmény |', '|---|---|') + ($Results | ForEach-Object { "| $($_[0]) | $($_[1]) |" }) + @('', "Összesítés: $(if ($Failed) { 'FAIL' } else { 'PASS' })")
  $lines | Set-Content -Encoding UTF8 (Join-Path $Base 'parity-report.md')
  Write-Host "Jelentés: $(Join-Path $Base 'parity-report.md')"
}
if ($Failed) { exit 1 } else { exit 0 }
