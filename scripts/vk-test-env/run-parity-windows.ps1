<#
Védett Karrier – natív Windows paritásos release-teszt (Windows PowerShell 5.1+, Docker Desktop; WSL, Git Bash, psql és pkill NÉLKÜL).

  powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\vk-test-env\run-parity-windows.ps1 [-Keep]

Mit csinál (csak a paritásos ellenőrzést, NEM a teljes regressziót):
  1. előfeltételek (Docker, Node, npm, git HEAD), a release-fájl --check
  2. SAJÁT, izolált helyi Supabase – rögzített CLI: supabase@3.6.0 (config.jsonc formátum):
     project_id = vk-karrier-parity, automatikusan választott szabad portkészlet (alap: 55320–55330), Postgres 17.6.1.127.
     A Supabase CLI minden hívása a saját tesztmappában fut (a repó gyökerében nem keletkezik supabase\.temp).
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
$SB = "cd /d `"$Stack`" && npx --yes supabase@$CliVersion"   # cwd = saját mappa: a CLI a cwd supabase\.temp-jébe is ír
$DbContainer = "supabase_db_$ProjectId"
# Portkészlet: alap+0..alap+9 a config 5432x portjainak, alap+10 az edge inspector-portnak. Az első szabad készlet nyer.
$PortBases = @(55320, 56320, 57320, 58320, 59320, 45320, 46320, 47320)
$MaxStartAttempts = 3                    # portütközés miatti korlátozott újrapróbálkozás (mindig új készlettel)
$PortBase = 0; $ApiPort = 0; $DbPort = 0
$Exclude = 'studio,imgproxy,realtime,storage-api,edge-runtime,logflare,vector,supavisor,postgres-meta,mailpit'
$Results = New-Object System.Collections.ArrayList
$Failed = $false; $Started = $false; $MeasuredImage = ''

New-Item -ItemType Directory -Force -Path $Base, $Logs, $Stack | Out-Null   # $SB a $Stack-ben fut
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
  # A Docker 0.0.0.0-ra köt: wildcard + loopback IPv4 és (ha van) IPv6 wildcard, kizárólagos kötéssel
  $addrs = @([System.Net.IPAddress]::Any, [System.Net.IPAddress]::Loopback)
  if ([System.Net.Sockets.Socket]::OSSupportsIPv6) { $addrs += [System.Net.IPAddress]::IPv6Any }
  foreach ($a in $addrs) {
    $l = New-Object System.Net.Sockets.TcpListener($a, $port); $l.ExclusiveAddressUse = $true
    try { $l.Start() } catch { return $false } finally { try { $l.Stop() } catch {} }
  }
  $true
}
function Excluded-Ranges {   # Windows által lefoglalt (Hyper-V/WinNAT) tartományok – csak olvasás
  $r = @()
  foreach ($v in 'ipv4', 'ipv6') {
    $o = & netsh.exe interface $v show excludedportrange protocol=tcp 2>$null
    foreach ($ln in @($o)) { if ("$ln" -match '^\s*(\d+)\s+(\d+)') { $r += ,@([int]$Matches[1], [int]$Matches[2]) } }
  }
  ,$r
}
function Docker-Ports {   # bármely (idegen) konténer által publikált hosztportok – csak olvasás, semmit nem állít le
  $set = @{}
  $o = (Capture 'docker ps --format "{{.Ports}}"')[1]
  foreach ($m in [regex]::Matches($o, ':(\d+)(?:-(\d+))?->')) {
    $a = [int]$m.Groups[1].Value; $b = if ($m.Groups[2].Success) { [int]$m.Groups[2].Value } else { $a }
    for ($x = $a; $x -le $b; $x++) { $set[$x] = $true }
  }
  $set
}
function Pick-PortBase([int[]]$skip) {
  $ex = Excluded-Ranges; $dp = Docker-Ports
  foreach ($b in $PortBases) {
    if ($skip -contains $b) { continue }
    $ok = $true
    for ($p = $b; $p -le $b + 10 -and $ok; $p++) {
      if ($dp.ContainsKey($p)) { $ok = $false; break }
      foreach ($r in $ex) { if ($p -ge $r[0] -and $p -le $r[1]) { $ok = $false; break } }
      if ($ok -and -not (Port-Free $p)) { $ok = $false }
    }
    if ($ok) { return $b }
  }
  0
}
function Write-Cfg([int]$b) {   # a init utáni (project_id-vel izolált) eredetiből; minden port a választott készletre
  $cfg = [regex]::Replace($script:CfgBase, '(?m)^(\s*"(port|shadow_port)"\s*:\s*)543(\d\d)(\s*,?)', { param($m) $m.Groups[1].Value + ($b + [int]$m.Groups[3].Value - 20) + $m.Groups[4].Value })
  $cfg = [regex]::Replace($cfg, '(?m)^(\s*"inspector_port"\s*:\s*)8083(\s*,?)', "`${1}$($b + 10)`${2}")
  [IO.File]::WriteAllText($script:CfgPath, $cfg)
  $script:PortBase = $b; $script:ApiPort = $b + 1; $script:DbPort = $b + 2
  if ($cfg -notmatch "(?m)^\s*`"project_id`": `"$ProjectId`"" -or $cfg -notmatch "`"port`"\s*:\s*$($b + 1)\b" -or $cfg -notmatch "`"port`"\s*:\s*$($b + 2)\b" -or $cfg -notmatch '"major_version"\s*:\s*17' -or $cfg -match '"port"\s*:\s*543\d\d' -or $cfg -match '"inspector_port"\s*:\s*8083\b') {
    throw 'config.jsonc izolálása sikertelen (project_id / portok / major_version)' }
}
function Is-PortConflict([string]$log) {
  (Test-Path $log) -and ((Get-Content $log -Raw) -match 'ports are not available|address already in use|Only one usage of each socket address|forbidden by its access permissions|bind: ')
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
  Step 'sajat maradvanyok takaritasa + portkeszlet' {
    if (@(Own-Containers).Count -gt 0) { Stop-Own }
    $left = @(Own-Containers)
    if ($left.Count) { throw "saját konténer maradt: $($left -join ', ') – kézi vizsgálat szükséges (más konténert nem törlünk)" }
    if (Test-Path $Stack) { Remove-Item -Recurse -Force $Stack }          # csak a saját tesztmappa
    # korábbi verzió maradványa: a repó gyökerében a CLI által írt supabase\.temp (csak ha kizárólag CLI-gyorsítótár van benne)
    $rt = Join-Path $Root 'supabase\.temp'
    if (Test-Path $rt) {
      $names = @(Get-ChildItem -Force $rt | ForEach-Object { $_.Name })
      if (@($names | Where-Object { $_ -notin 'cli-latest' }).Count -eq 0) { Remove-Item -Recurse -Force $rt }
      else { Write-Host "    figyelem: $rt egyéb fájlokat tartalmaz ($($names -join ', ')) – érintetlenül hagyva (.gitignore-ban)" }
    }
    New-Item -ItemType Directory -Force -Path $Stack | Out-Null
    if ((Pick-PortBase @()) -eq 0) { throw "nincs szabad portkészlet ($($PortBases -join ', ') +0..10) – más folyamatot nem állítunk le" }
    $true
  }
  Step 'sajat helyi Supabase (CLI 3.6.0, config.jsonc)' {
    if ((Run-Cmd 'init' "$SB init --yes --workdir `"$Stack`"") -ne 0) { throw 'supabase init' }
    $cfgPath = Join-Path $Stack 'supabase\config.jsonc'
    if (-not (Test-Path $cfgPath)) { throw 'a CLI nem hozott létre supabase\config.jsonc fájlt' }
    foreach ($other in 'config.toml', 'config.json') { if (Test-Path (Join-Path $Stack "supabase\$other")) { throw "váratlan konfigurációs fájl: $other" } }
    $cfg = [IO.File]::ReadAllText($cfgPath)
    $script:CfgBase = [regex]::Replace($cfg, '(?m)^(\s*)"project_id"\s*:\s*"[^"]*"', "`${1}`"project_id`": `"$ProjectId`"")   # kommentelt sorokat nem érint
    $script:CfgPath = $cfgPath
    New-Item -ItemType Directory -Force -Path (Join-Path $Stack 'supabase\.temp') | Out-Null
    [IO.File]::WriteAllText((Join-Path $Stack 'supabase\.temp\postgres-version'), $ParityPg)
    $tried = @()
    for ($try = 1; $try -le $MaxStartAttempts; $try++) {
      $b = Pick-PortBase $tried
      if ($b -eq 0) { throw "nincs több szabad portkészlet (próbálva: $($tried -join ', '))" }
      $tried += $b; Write-Cfg $b
      $script:Started = $true
      $n = (Lf 'sajat helyi Supabase (CLI 3.6.0, config.jsonc)') + "_try$try"
      if ((Run-Cmd $n "$SB start --workdir `"$Stack`" -x $Exclude") -eq 0) { return $true }
      $conflict = Is-PortConflict (Join-Path $Logs "parity-$n.log")
      Stop-Own                                            # csak a saját project_id
      $left = @(Own-Containers); if ($left.Count) { throw "saját konténer maradt: $($left -join ', ')" }
      if (-not $conflict) { throw "supabase start (nem portütközés; napló: parity-$n.log)" }
      Write-Host "    portütközés a(z) $b készleten – új készlet ($try/$MaxStartAttempts)"
    }
    throw "portütközés $MaxStartAttempts próbálkozás után is (készletek: $($tried -join ', '))"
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
    if ($j.DB_URL -notmatch "^postgres(ql)?://[^@]+@(127\.0\.0\.1|localhost):$DbPort/") { throw "a DB_URL nem a saját ($DbPort) példányra mutat" }
    if ($j.API_URL -notmatch "^http://(127\.0\.0\.1|localhost):$ApiPort(/|$)") { throw "az API_URL nem a saját ($ApiPort) példányra mutat" }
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
    "Futtató: Windows PowerShell $($PSVersionTable.PSVersion) · Supabase CLI $CliVersion · izolált project_id: $ProjectId · portkészlet: $PortBase (API $ApiPort, DB $DbPort)", '',
    '| Lépés | Eredmény |', '|---|---|') + ($Results | ForEach-Object { "| $($_[0]) | $($_[1]) |" }) + @('', "Összesítés: $(if ($Failed) { 'FAIL' } else { 'PASS' })")
  $lines | Set-Content -Encoding UTF8 (Join-Path $Base 'parity-report.md')
  Write-Host "Jelentés: $(Join-Path $Base 'parity-report.md')"
}
if ($Failed) { exit 1 } else { exit 0 }
