<#
Védett Karrier – böngészős E2E natív Windows PowerShell 5.1-en (WSL nélkül), kizárólag helyi Docker-Supabase-en.
  powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\vk-test-env\run-e2e-windows.ps1 [-Keep]

Újrahasznosít, nem duplikál:
  1. run-parity-windows.ps1 -Keep  – VÁLTOZATLANUL: izolált stack (project_id vk-karrier-parity, automatikus portkészlet,
     PG 17.6.1.127), alap + VK + hotfix, szintetikus fiók, read-only preflight, release-paritás (ROLLBACK);
  2. ugyanazon a saját stacken: legacy fixture + F1 atomi + F2, „B” munkáltató, PostgREST/RLS, szintetikus referencia-import;
  3. saját `next dev` folyamat szabad porton (csak a saját PID-fáját állítja le), helyi Supabase-kulcsokkal;
  4. meglévő E2E-k: munkáltatói folyamat (asztali + mobil), F2 régi URL-ek, Karrieriránytű (asztali + mobil).
Biztonság: production és a Védett Család hosztolt tesztprojektje nem érhető el (env-fájl-őr + _guard.mjs); más
projekt konténereihez/folyamataihoz nem nyúl; a saját stacket a végén leállítja (-Keep: fut tovább).
Kimenet: .vk-test-env\e2e-report.md (commit, lépésenként PASS/FAIL/SKIP). Kilépési kód: 0 = minden PASS.
#>
[CmdletBinding()]
param([switch]$Keep)
Set-StrictMode -Version 2
$ErrorActionPreference = 'Stop'
$Utf8 = New-Object System.Text.UTF8Encoding $false
$PrevConsoleEnc = [Console]::OutputEncoding; [Console]::OutputEncoding = $Utf8; $OutputEncoding = $Utf8

$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$Base = Join-Path $Root '.vk-test-env'
$Stack = Join-Path $Base 'supabase-parity'          # a paritásos futtató saját munkakönyvtára
$Logs = Join-Path $Base 'logs'
$ProjectId = 'vk-karrier-parity'
$CliVersion = '3.6.0'
$SB = "cd /d `"$Stack`" && npx --yes supabase@$CliVersion"
$PwVersion = '1.51.1'                               # a lockfile @playwright/test verziója
$FamilyRef = 'csyjctsgmmxubibwrapv'; $ProdRef = 'swrhxhbjkrbjrhlcepjb'
$Results = New-Object System.Collections.ArrayList
$Failed = $false; $StackUp = $false; $Dev = $null; $DevPort = 0
New-Item -ItemType Directory -Force -Path $Base, $Logs | Out-Null
Get-ChildItem $Logs -Filter 'e2e-*.log' -ErrorAction SilentlyContinue | Remove-Item -Force
Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path $Base 'e2e-report.md')

function Mask-File([string]$p) {
  if (Test-Path $p) {
    $t = [IO.File]::ReadAllText($p)
    $t = [regex]::Replace($t, '(eyJ|sb_secret_|sb_publishable_)[A-Za-z0-9._-]+', '$1***')
    $t = [regex]::Replace($t, '(postgres(ql)?://[^:\s]+:)[^@\s]+@', '$1***@')
    $t = [regex]::Replace($t, '("?E2E_[A-Z0-9_]*PASSWORD"?\s*[:=]\s*)"?[^\s",]+', '$1***')
    [IO.File]::WriteAllText($p, $t)
  }
}
function Run-Cmd([string]$name, [string]$cmdline) {   # cmd /s /c: nincs PS 5.1 stderr-csapda; a kimenet maszkolt naplóba
  $log = Join-Path $Logs "e2e-$name.log"
  & cmd.exe /d /s /c "`"($cmdline) > `"$log`" 2>&1`""
  $rc = $LASTEXITCODE; Mask-File $log; return $rc
}
function Capture([string]$cmdline) {
  $tmp = Join-Path $Base ("cap-" + [guid]::NewGuid().ToString('N') + '.tmp')
  try { & cmd.exe /d /s /c "`"($cmdline) > `"$tmp`" 2>nul`""; $rc = $LASTEXITCODE; $t = if (Test-Path $tmp) { [IO.File]::ReadAllText($tmp) } else { '' }; return @($rc, $t) }
  finally { Remove-Item $tmp -Force -ErrorAction SilentlyContinue }
}
function Lf([string]$n) { ($n -replace '[^A-Za-z0-9]+', '_') }
function Step([string]$name, [scriptblock]$body) {
  if ($script:Failed) { [void]$Results.Add(@($name, 'SKIP (korábbi hiba)')); Write-Host ("{0,-58} SKIP" -f $name); return }
  $ok = $false; $why = ''
  try { $ok = [bool](& $body) } catch { $why = $_.Exception.Message }
  $res = if ($ok) { 'PASS' } elseif ($why) { "FAIL – $why" } else { 'FAIL' }
  [void]$Results.Add(@($name, $res)); Write-Host ("{0,-58} {1}" -f $name, $res)
  if (-not $ok) {
    $script:Failed = $true
    $log = Join-Path $Logs ("e2e-" + (Lf $name) + '.log')
    if (Test-Path $log) { Get-Content $log -Tail 20 -Encoding UTF8 | Where-Object { $_ -notmatch 'password|secret|eyJ' } | ForEach-Object { Write-Host "    $_" } }
  }
}
function Port-Free([int]$port) {
  foreach ($ip in [Net.IPAddress]::Loopback, [Net.IPAddress]::Any) {
    $l = New-Object Net.Sockets.TcpListener($ip, $port)
    try { $l.Start() } catch { return $false } finally { try { $l.Stop() } catch {} }
  }
  $true
}
function Run-Step([string]$name, [string]$cmdline) { (Run-Cmd (Lf $name) $cmdline) -eq 0 }
function Load-Creds { Get-Content (Join-Path $Base 'credentials.local.json') -Raw -Encoding UTF8 | ConvertFrom-Json }
$SecretEnv = 'VK_TEST_DB_URL', 'VK_TEST_ANON_KEY', 'VK_TEST_SERVICE_ROLE_KEY', 'NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY',
  'E2E_EMPLOYER_EMAIL', 'E2E_EMPLOYER_PASSWORD', 'E2E_EMPLOYER2_EMAIL', 'E2E_EMPLOYER2_PASSWORD', 'E2E_ADMIN_EMAIL', 'E2E_ADMIN_PASSWORD'

try {
  Set-Location $Root
  foreach ($v in $SecretEnv + @('VK_TEST_PROJECT_REF', 'VK_RELEASE_DB_URL', 'SUPABASE_ACCESS_TOKEN', 'SUPABASE_DB_PASSWORD', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN')) { Remove-Item "Env:$v" -ErrorAction SilentlyContinue }
  $env:MSYS_NO_PATHCONV = '1'; $env:NEXT_TELEMETRY_DISABLED = '1'; $env:DO_NOT_TRACK = '1'; $env:SUPABASE_TELEMETRY_DISABLED = '1'

  Step 'env-fajl-or (nincs hosztolt Supabase a .env* fajlokban)' {
    # A `next dev` betölti a repó .env* fájljait; ha bármelyik hosztolt Supabase-re mutat, nem indulunk el (a fájlokat nem módosítjuk).
    $bad = @()
    foreach ($f in '.env', '.env.local', '.env.development', '.env.development.local') {
      $p = Join-Path $Root $f
      if ((Test-Path $p) -and ((Get-Content $p -Raw -Encoding UTF8) -match "supabase\.co|$FamilyRef|$ProdRef|pooler\.supabase")) { $bad += $f }
    }
    if ($bad.Count) { throw ("hosztolt Supabase-hivatkozás: " + ($bad -join ', ') + " – nevezd át ideiglenesen (pl. .env.local -> .env.local.off), majd futtasd újra") }
    $true
  }
  Step 'paritasos futtato -Keep (valtozatlan, sajat stack)' {
    $p = Join-Path $Root 'scripts\vk-test-env\run-parity-windows.ps1'
    & powershell -NoProfile -ExecutionPolicy Bypass -File $p -Keep | Out-Host
    $rc = $LASTEXITCODE; $script:StackUp = $true
    if ($rc -ne 0) { throw 'a paritásos futtató nem PASS (lásd .vk-test-env\parity-report.md)' }
    $true
  }
  Step 'helyi kapcsolati adatok (sajat stack)' {
    $r = Capture "$SB status -o json --workdir `"$Stack`""
    $raw = $r[1]; $i = $raw.IndexOf('{'); if ($r[0] -ne 0 -or $i -lt 0) { throw 'status -o json: nincs JSON-kimenet' }
    $j = $raw.Substring($i) | ConvertFrom-Json
    if ($j.API_URL -notmatch '^http://(127\.0\.0\.1|localhost):\d+/?$' -or $j.DB_URL -notmatch '@(127\.0\.0\.1|localhost):\d+/') { throw 'nem helyi stack' }
    $env:VK_TEST_TARGET = 'local'; $env:VK_TEST_SUPABASE_URL = $j.API_URL.TrimEnd('/'); $env:VK_TEST_DB_URL = $j.DB_URL
    $env:VK_TEST_ANON_KEY = $j.ANON_KEY; $env:VK_TEST_SERVICE_ROLE_KEY = $j.SERVICE_ROLE_KEY
    $env:VK_TEST_LEGACY_USER_ID = (Load-Creds).E2E_LEGACY_ID
    if ($env:VK_TEST_LEGACY_USER_ID -notmatch '^[0-9a-f-]{36}$') { throw 'E2E_LEGACY_ID hiányzik' }
    $true
  }
  Step 'legacy fixture + F1 atomi + F2 (apply-db)' { Run-Step 'legacy fixture + F1 atomi + F2 (apply-db)' 'node scripts/vk-test-env/apply-db.mjs --apply --with-fixture' }
  Step 'B munkaltato (helyi GoTrue)' { Run-Step 'B munkaltato (helyi GoTrue)' 'node scripts/vk-test-env/create-test-users.mjs --confirm-emails --register-b' }
  Step 'PostgREST/RLS (valodi API, F2)' {
    $env:VK_EXPECT_F2 = '1'
    try { Run-Step 'PostgREST/RLS (valodi API, F2)' 'node scripts/vk-test-env/postgrest-rls-test.mjs' } finally { Remove-Item Env:VK_EXPECT_F2 -ErrorAction SilentlyContinue }
  }
  Step 'referencia-import (szintetikus)' { Run-Step 'referencia-import (szintetikus)' 'node scripts/vk-test-env/reference-import-test.mjs' }
  if (Test-Path (Join-Path $Base 'reference\vk-reference-data-v1.json')) {
    Step 'v0.5 referenciacsomag (helyi DB: FK, tartomany, ismetelt import)' { Run-Step 'v0.5 referenciacsomag (helyi DB: FK, tartomany, ismetelt import)' 'node scripts/vk-test-env/reference-data-check.mjs' }
  } else { Write-Host 'INFO: nincs v0.5 referenciacsomag – ez külön kapu (reference.package); az E2E a szintetikus importtal fut' }
  Step "pg + playwright $PwVersion + chromium (--no-save)" {
    # egyetlen --no-save telepítés (különben az npm a korábbi --no-save csomagot eltávolíthatja); a böngésző a felhasználói profilba kerül
    $n = Lf "pg + playwright $PwVersion + chromium (--no-save)"
    if ((Run-Cmd "$n-npm" "npm i --no-save --no-package-lock --no-audit --no-fund pg@8 playwright@$PwVersion") -ne 0) { throw 'npm i' }
    (Run-Cmd $n "npx --no-install playwright install chromium") -eq 0
  }
  Step 'next dev (sajat folyamat, szabad port, helyi kulcsok)' {
    foreach ($p in 3100..3199) { if (Port-Free $p) { $script:DevPort = $p; break } }
    if (-not $script:DevPort) { throw 'nincs szabad port 3100–3199 között' }
    $env:NEXT_PUBLIC_SUPABASE_URL = $env:VK_TEST_SUPABASE_URL; $env:NEXT_PUBLIC_SUPABASE_ANON_KEY = $env:VK_TEST_ANON_KEY
    $env:SUPABASE_SERVICE_ROLE_KEY = $env:VK_TEST_SERVICE_ROLE_KEY; $env:NEXT_PUBLIC_SITE_URL = "http://localhost:$($script:DevPort)"
    $env:VK_EMPLOYER_REGISTRATION_OPEN = 'true'; $env:VK_PERSONAL_FEATURES_OPEN = 'true'   # CSAK ebben a helyi folyamatban
    $log = Join-Path $Logs 'e2e-next-dev.log'
    $script:Dev = Start-Process -FilePath 'cmd.exe' -ArgumentList "/d /s /c `"npx --no-install next dev -p $($script:DevPort) > `"$log`" 2>&1`"" -PassThru -WindowStyle Hidden
    $ok = $false
    for ($i = 0; $i -lt 90; $i++) {
      Start-Sleep -Seconds 3
      if ($script:Dev.HasExited) { throw 'a next dev kilépett (lásd logs\e2e-next-dev.log)' }
      try { $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 60 "http://localhost:$($script:DevPort)/belepes"; if ($r.StatusCode -eq 200) { $ok = $true; break } } catch {}
    }
    if (-not $ok) { throw 'a next dev nem válaszolt 270 mp alatt' }
    foreach ($u in '/vedett-karrier/munkaltato', '/vedett-karrier', '/vedettmunka') { try { [void](Invoke-WebRequest -UseBasicParsing -TimeoutSec 120 -MaximumRedirection 0 "http://localhost:$($script:DevPort)$u") } catch {} }
    $env:E2E_BASE_URL = "http://localhost:$($script:DevPort)"
    $true
  }
  foreach ($vp in 'desktop', 'mobile') {
    Step "E2E munkaltatoi folyamat ($vp)" {
      $n = Lf "E2E munkaltatoi folyamat ($vp)"
      if ((Run-Cmd "$n-fresh-a" 'node scripts/vk-test-env/create-test-users.mjs --confirm-emails --fresh-a') -ne 0) { throw 'új A munkáltató' }
      $c = Load-Creds
      foreach ($k in 'EMPLOYER', 'EMPLOYER2', 'ADMIN') { Set-Item "Env:E2E_${k}_EMAIL" $c."E2E_${k}_EMAIL"; Set-Item "Env:E2E_${k}_PASSWORD" $c."E2E_${k}_PASSWORD" }
      $env:E2E_VIEWPORT = $vp
      Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path $Root "e2e-results\$vp\results.json")   # elavult eredmény ne számítson
      if ((Run-Cmd $n 'node scripts/e2e/vedett-karrier-employer-e2e.mjs') -ne 0) { return $false }
      $res = Join-Path $Root "e2e-results\$vp\results.json"   # hamis PASS ellen: a lépések tényleges eredménye
      if (-not (Test-Path $res)) { throw 'nincs results.json' }
      $steps = @((Get-Content $res -Raw -Encoding UTF8 | ConvertFrom-Json).results)
      $bad = @($steps | Where-Object { $_.status -ne 'PASS' })
      if ($steps.Count -eq 0 -or $bad.Count) { throw "lépések: $($steps.Count), nem PASS: $($bad.Count)" }
      $true
    }
  }
  Step 'F2 regi VedettMunka URL-ek (HTTP)' { Run-Step 'F2 regi VedettMunka URL-ek (HTTP)' 'node scripts/vk-test-env/legacy-sunset-http-test.mjs' }
  Step 'E2E Karrieriranytu (asztali + mobil)' { Run-Step 'E2E Karrieriranytu (asztali + mobil)' 'node scripts/e2e/vedett-karrier-discovery-e2e.mjs' }
} catch {
  $Failed = $true; Write-Host "MEGSZAKÍTVA: $($_.Exception.Message)" -ForegroundColor Red
} finally {
  if ($Dev -and -not $Dev.HasExited) { & taskkill.exe /PID $Dev.Id /T /F 2>$null | Out-Null }   # csak a saját folyamatfa
  foreach ($v in $SecretEnv + @('VK_EMPLOYER_REGISTRATION_OPEN', 'VK_PERSONAL_FEATURES_OPEN', 'E2E_BASE_URL', 'E2E_VIEWPORT', 'NEXT_PUBLIC_SITE_URL')) { Remove-Item "Env:$v" -ErrorAction SilentlyContinue }
  if ($StackUp -and -not $Keep) {   # a CLI a project_id alapján csak a saját konténereket/volumeneket kezeli; --all SOHA
    [void](Run-Cmd 'stop' "$SB stop --project-id $ProjectId --no-backup --workdir `"$Stack`"")
  }
  $commit = (& git -C $Root rev-parse HEAD 2>$null)
  $lines = @('# Védett Karrier – böngészős E2E (natív Windows, helyi Docker)', '', "Futás: $((Get-Date).ToUniversalTime().ToString('s'))Z  ·  commit: $commit", '',
    'Cél: helyi Docker (nem hosztolt; production-bizonyítékként nem fogadható el) · bizonyítékkategória: LOCAL-DOCKER-E2E', '',
    '| Lépés | Eredmény |', '|---|---|') + ($Results | ForEach-Object { "| $($_[0]) | $($_[1]) |" }) + @('', "Összesítés: $(if ($Failed) { 'FAIL' } else { 'PASS' })")
  $lines | Set-Content -Encoding UTF8 (Join-Path $Base 'e2e-report.md')
  Write-Host "Jelentés: $(Join-Path $Base 'e2e-report.md')"
  [Console]::OutputEncoding = $PrevConsoleEnc
}
if ($Failed) { exit 1 } else { exit 0 }
