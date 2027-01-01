<#
Védett Karrier – böngészős E2E natív Windows PowerShell 5.1-en (WSL nélkül), kizárólag helyi Docker-Supabase-en.
  powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\vk-test-env\run-e2e-windows.ps1 [-Keep] [-Fresh]
Folytathatóság: a sikeres előkészítő lépéseket a .vk-test-env\e2e-state.json rögzíti (commit + a saját DB-konténer azonosítója).
Megszakítás után azonos commiton és ugyanazon a még futó saját stacken ezeket nem futtatja újra (-Fresh: mindent elölről).
Minden külső parancs időkorláttal, stdin nélkül (< nul) fut, 30 mp-enként látható állapotsort ír; időtúllépéskor csak a saját
folyamatfáját állítja le. Böngésző: elsődlegesen a rendszer Microsoft Edge (channel msedge, letöltés nélkül, automatikusan frissül);
ha nincs, a rögzített Playwright saját Chromiuma a projekt .vk-test-env\ms-playwright mappájába.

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
param([switch]$Keep, [switch]$Fresh, [switch]$DevServer, [switch]$Uat, [string[]]$Only = @(), [switch]$NoReuse, [switch]$Fast, [switch]$Explore)
# F28: -Only <azonosító,...>: csak a megadott tesztcsoportok (és az infrastruktúra) futnak; a többi NOT_RUN.
#      -NoReuse: a bizonyítékalapú újrafelhasználás kikapcsolása (minden csoport fut).
if ($env:VK_E2E_DEV_SERVER -eq "1") { $DevServer = [switch]$true }
$Only = @($Only | ForEach-Object { "$_" -split ',' } | ForEach-Object { $_.Trim() } | Where-Object { $_ })   # -File módban egyetlen vesszős sztring
Set-StrictMode -Version 2
$ErrorActionPreference = 'Stop'
$Utf8 = New-Object System.Text.UTF8Encoding $false
$PrevConsoleEnc = [Console]::OutputEncoding; [Console]::OutputEncoding = $Utf8; $OutputEncoding = $Utf8

. (Join-Path $PSScriptRoot '_vkproc.ps1')   # F28: Job Object-folyamatfelügyelő (korlátos időkorlát, saját folyamatfa)
$script:Awake = Enable-VkKeepAwake   # F28: a futás alatt ne aludjon el a gép (b8b2197: kb. 1 órás felfüggesztés → hamis TIMEOUT)
if (-not $script:Awake) { Write-Host 'FIGYELEM: az alvásgátlás nem sikerült – felfüggesztés esetén az érintett csoport INTERRUPTED (nem PASS) lesz; a futás alatt ne altasd a gépet' -ForegroundColor Yellow }
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$Base = Join-Path $Root '.vk-test-env'
$Stack = Join-Path $Base 'supabase-parity'          # a paritásos futtató saját munkakönyvtára
$Logs = Join-Path $Base 'logs'
$ProjectId = 'vk-karrier-parity'
$CliVersion = '3.6.0'
$SB = "cd /d `"$Stack`" && npx --yes supabase@$CliVersion"
$PwVersion = '1.66.0'                               # aktuális Playwright (az 1.51.1 csak a Next opcionális peer-tartománya volt, nem projektfüggőség)
$FamilyRef = 'csyjctsgmmxubibwrapv'; $ProdRef = 'swrhxhbjkrbjrhlcepjb'
$Results = New-Object System.Collections.ArrayList
$Failed = $false; $Blocked = $false; $InfraFailed = $false; $StackUp = $false; $Dev = $null; $DevPort = 0
New-Item -ItemType Directory -Force -Path $Base, $Logs | Out-Null
Get-ChildItem $Logs -Filter 'e2e-*.log' -ErrorAction SilentlyContinue | Remove-Item -Force
Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path $Base 'e2e-report.md')

function Mask-File([string]$p) {   # F28: streamelő, korlátos (64 MB felett a közepe kihagyva, jelölve) – azonos minták (_vkproc.ps1 LogTools)
  if (Test-Path -LiteralPath $p) { try { [VkProc.LogTools]::MaskFile($p, 67108864) } catch { Write-Host "    FIGYELEM: maszkolás sikertelen ($p): $($_.Exception.Message)" -ForegroundColor Yellow } }
}
function Mask-Line([string]$l) {   # F25.7: élő közvetítés – soronkénti maszkolás (ugyanazok a minták, mint a Mask-File-ban)
  $l = [regex]::Replace("$l", '(eyJ|sb_secret_|sb_publishable_)[A-Za-z0-9._-]+', '$1***')
  $l = [regex]::Replace($l, '(postgres(ql)?://[^:\s]+:)[^@\s]+@', '$1***@')
  [regex]::Replace($l, '("?E2E_[A-Z0-9_]*PASSWORD"?\s*[:=]\s*)"?[^\s",]+', '$1***')
}
function Read-NewLines([string]$p, [ref]$pos, [ref]$rest) {   # a napló hozzáfűzött része (megosztott olvasás), csak teljes sorok
  try {
    $fs = New-Object IO.FileStream($p, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::ReadWrite)
    try {
      if ($fs.Length -le $pos.Value) { return @() }
      [void]$fs.Seek($pos.Value, [IO.SeekOrigin]::Begin); $buf = New-Object byte[] ($fs.Length - $pos.Value); $n = $fs.Read($buf, 0, $buf.Length); $pos.Value += $n
    } finally { $fs.Dispose() }
    $t = $rest.Value + [Text.Encoding]::UTF8.GetString($buf, 0, $n); $parts = $t -split "\r?\n"
    $rest.Value = $parts[-1]; return @($parts[0..($parts.Count - 2)] | Where-Object { $_.Trim() })
  } catch { return @() }
}
function Last-Line([string]$p) {   # a futó folyamat naplójának utolsó nem üres sora (megosztott olvasás, maszkolva)
  try {
    $fs = New-Object IO.FileStream($p, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::ReadWrite)
    try { if ($fs.Length -gt 4096) { [void]$fs.Seek(-4096, [IO.SeekOrigin]::End) }; $t = (New-Object IO.StreamReader($fs, [Text.Encoding]::UTF8)).ReadToEnd() } finally { $fs.Dispose() }
    $l = @(($t -split "[\r\n]+") | Where-Object { $_.Trim() }) | Select-Object -Last 1
    if (-not $l) { return '' }
    $l = [regex]::Replace([regex]::Replace("$l", '(eyJ|sb_secret_)[A-Za-z0-9._-]+', '$1***'), '(postgres(ql)?://[^:\s]+:)[^@\s]+@', '$1***@')
    if ($l.Length -gt 110) { $l = $l.Substring(0, 110) + '…' }; return $l
  } catch { return '' }
}
function Run-Cmd([string]$name, [string]$cmdline, [int]$TimeoutSec = 900) {
  # F28: Job Object-felügyelet (_vkproc.ps1) – határidő időzítőszálon (a megjelenítéstől független), pipe nélküli napló,
  # csak NUL + napló öröklődik, a leállítás a teljes saját folyamatfát éri korlátos időn belül; idegen folyamatot nem.
  $log = Join-Path $Logs "e2e-$name.log"
  $script:LastOut = 0; $script:QuietNext = 30
  $tick = {
    param($el, $lastOut, $lastLine)
    $script:LastOut = $lastOut
    try { [IO.File]::WriteAllText($script:Heartbeat, (@{ at = (Get-Date).ToString('s'); step = $name; group = $script:CurGroup; elapsed = $el; last_out = $lastOut; last_line = [VkProc.LogTools]::MaskLine("$lastLine"); remaining_groups = $script:Remaining } | ConvertTo-Json -Compress)) } catch {}
    if ($el -ge $script:QuietNext) { $script:QuietNext = $el + 30; if (($el - $lastOut) -ge 30) { Write-Host ("    … {0,4} mp · nincs új kimenet 30 mp óta · időkorlát {1} mp · utolsó: {2}" -f $el, $TimeoutSec, (Last-Line $log)) -ForegroundColor DarkGray } }
  }
  $r = Invoke-VkSupervised $name $cmdline (Get-Location).Path $log $TimeoutSec -OnTick $tick
  if ($r.Status -eq 'INTERRUPTED') {
    $script:GroupInterrupted = $true
    Add-Content -Path $log -Encoding UTF8 -Value "MEGSZAKADT: a gép $($r.SuspendedSec) mp-re felfüggesztve (alvás/hibernálás) – környezeti megszakítás, nem alkalmazáshiba; újrafuttatandó"
    Write-Host "    MEGSZAKADT – $name · a gép $($r.SuspendedSec) mp-re felfüggesztve (alvás/hibernálás); a csoport eredménye nem értékelhető, újrafuttatandó" -ForegroundColor Yellow
  } elseif ($r.Status -eq 'TIMEOUT') {
    $script:GroupTimedOut = $true
    Add-Content -Path $log -Encoding UTF8 -Value "IDŐTÚLLÉPÉS: $TimeoutSec mp után a futtató leállította (csak a saját folyamatfát; leállítás $($r.KillSec) mp, maradék $($r.Remaining))"
    Write-Host "    IDŐTÚLLÉPÉS ($TimeoutSec mp) – $name · utolsó kimenet $($r.LastOutSec) mp-nél: $(Last-Line $log) · leállítás $($r.KillSec) mp alatt" -ForegroundColor Red
  } elseif ($r.ExitCode -eq 124 -and (Select-String -LiteralPath $log -Pattern '^WATCHDOG:' -Quiet)) {
    # F30: a Node saját kemény határideje (watchdog, 124) is időtúllépés – nem FAIL (19c79d1: az F12 FAIL-ként rögzült)
    $script:GroupTimedOut = $true
    Write-Host "    IDŐTÚLLÉPÉS (watchdog) – $name · $(Last-Line $log)" -ForegroundColor Red
  } elseif ($r.Orphans) { Write-Host "    (${name}: a fő folyamat után $($r.Orphans) saját árva folyamat leállítva)" -ForegroundColor DarkGray }
  return $r.ExitCode
}
function Capture([string]$cmdline) {
  # F28: pipe nélkül, felügyelve (a régi `& cmd.exe` a futtató összes örökölhető handle-jét továbbadta)
  $r = Invoke-VkCapture $cmdline (Get-Location).Path 600
  return @($r.Code, $r.Out)
}
$Times = New-Object System.Collections.ArrayList
. (Join-Path $PSScriptRoot '_quickedit.ps1'); $script:QeOrig = Disable-VkQuickEdit
$EvDir = if ($env:VK_E2E_EVIDENCE_DIR -and (Test-Path -LiteralPath $env:VK_E2E_EVIDENCE_DIR)) { $env:VK_E2E_EVIDENCE_DIR } else { $Base }   # F28: csoportrekordok + archívum (tartós)
$script:Heartbeat = Join-Path $Base 'e2e-heartbeat.json'   # F27: életjel – a master runner csendes szakaszban ebből látja, hogy a futtató él-e
$script:GroupNo = 0; $script:IntTotal = 0; $script:IntDone = 0; $script:LastOut = 0
$RunStart = Get-Date
$RunId = if ("$env:VK_E2E_RUN_ID_IN" -match '^[0-9a-f]{32}$') { $env:VK_E2E_RUN_ID_IN } else { [guid]::NewGuid().ToString('N') }   # F28: a master adhatja   # futásazonosító: a strukturált eredmények ehhez kötöttek (nem fájl-időbélyeghez)
# StrictMode-biztos mezőolvasás (hiányzó JSON-mező nem kivétel)
function JProp($o, [string]$n) { if ($null -ne $o -and $o.PSObject.Properties[$n]) { $o.$n } else { $null } }
function Lf([string]$n) { ($n -replace '[^A-Za-z0-9]+', '_') }
$script:DoneGroups = 0; $script:CurGroup = ''; $script:Remaining = 0; $script:GroupTimedOut = $false; $script:GroupInterrupted = $false
# F28: stabil csoportazonosítók a katalógusból (e2e-groups.mjs); a katalógus a teljes tervet adja (NOT_RUN-hoz)
$script:Catalog = @(); $script:CatalogCount = 0
function Group-Id([string]$n) { foreach ($g in $script:Catalog) { if (($g.name -match '^/.*/$' -and $n -match $g.name.Trim('/')) -or $g.name -eq $n) { return $g.id } }; return (Lf $n) }
function Rec-Group([string]$name, [string]$status, [int]$sec = 0) {   # F28: atomi csoportrekord (SKIP/BLOCKED is – a végső jelentés ne NOT_RUN-nak mutassa)
  $glog = Join-Path $Logs ("e2e-" + (Lf $name) + '.log')
  $r = Capture "node scripts/vk-test-env/e2e-groups.mjs record --dir=`"$EvDir`" --run-id=$RunId --commit=$Head --name=`"$name`" --status=$status --sec=$sec --exit=$(if ($status -eq 'PASS') { 0 } else { 1 }) --log=`"$glog`""
  if ($r[0] -ne 0) { Write-Host "    FIGYELEM: a csoportrekord nem íródott ki ($("$($r[1])".Trim()))" -ForegroundColor Yellow }
}
$script:UatKeep = @('F8 szintetikus v0.6 csomag (valodi pipeline)')   # UAT-ban is kell: a szakértői köteg forrása
function Step([string]$name, [scriptblock]$body, [switch]$Independent, [string]$DependsOn) {
  # -Independent: önálló, izolált fixture-ű tesztcsoport – egy másik TESZTcsoport hibája nem hagyja ki,
  # csak az előfeltétel (stack, adatbázis, böngésző, next dev) hibája.
  # -Uat: tulajdonosi elfogadási mód – a stack, a migrációk, a fiókok és az alkalmazás elindul, az automatizált
  # tesztcsoportok (ezeket a master runner már lefuttatta) NEM futnak; az eredményük nem PASS, hanem „UAT mód – nem futott”.
  if ($Uat -and $Independent -and $name -notin $script:UatKeep) { [void]$Results.Add(@($name, 'UAT mód – nem futott')); return }
  if ($script:InfraFailed -or ($script:Failed -and -not $Independent)) { [void]$Results.Add(@($name, 'SKIP (előfeltétel-hiba)')); Rec-Group $name 'SKIP'; Write-Host ("{0,-58} SKIP" -f $name); return }
  $script:GroupNo++; $np = @($Results | Where-Object { $_[1] -notmatch '^(PASS|REUSED)' }).Count
  $script:Remaining = [Math]::Max(0, $script:CatalogCount - $script:DoneGroups)
  $left = if ($script:IntTotal) { " · integrált csomag $($script:IntDone + 1)/$($script:IntTotal), hátra $($script:IntTotal - $script:IntDone - 1)" } else { '' }
  Write-Host ("▶ #{0} {1} · eddig {2} PASS / {3} nem PASS · hátra kb. {6}/{7} csoport · eltelt {4:hh\:mm\:ss}{5}" -f $script:GroupNo, $name, (@($Results).Count - $np), $np, ((Get-Date) - $RunStart), $left, $script:Remaining, $script:CatalogCount) -ForegroundColor Cyan
  # -DependsOn: a függő tesztcsoport csak az előfeltétel tényleges PASS-a után fut; különben BLOCKED_DEPENDENCY (nem PASS,
  # és nem önálló alkalmazáshiba – a jelentés külön mutatja)
  if ($DependsOn) {
    $dep = @($Results | Where-Object { $_[0] -eq $DependsOn } | Select-Object -Last 1)
    if (-not $dep.Count -or $dep[0][1] -notin 'PASS', 'REUSED') {
      $script:Blocked = $true; [void]$Results.Add(@($name, "BLOCKED_DEPENDENCY – előfeltétel nem PASS: $DependsOn")); Rec-Group $name 'BLOCKED'; Write-Host ("{0,-58} BLOCKED_DEPENDENCY ({1})" -f $name, $DependsOn) -ForegroundColor Yellow; return
    }
  }
  # F28: -Only – a kiválasztáson kívüli TESZTcsoport nem fut (NOT_RUN); az infrastruktúra mindig fut
  $gid = Group-Id $name
  if (@($Only).Count -and $Independent -and $gid -notin $Only) { $oos = if ($Fast) { 'OUT_OF_SCOPE (FAST_RELEASE_GATE – nem futott, nem PASS)' } else { 'NOT_RUN (kiválasztáson kívül)' }; [void]$Results.Add(@($name, $oos)); Write-Host ("{0,-58} {1}" -f $name, $oos) -ForegroundColor DarkGray; return }
  # F28: bizonyítékalapú újrafelhasználás – csak azonos ujjlenyomatú, sértetlen, belsőleg tiszta korábbi PASS (e2e-groups.mjs)
  if ($Independent -and -not $NoReuse -and -not $Fresh) {
    $d = Capture "node scripts/vk-test-env/e2e-groups.mjs reuse --dir=`"$EvDir`" --run-id=$RunId --commit=$Head --name=`"$name`""
    if ($d[0] -eq 0) { [void]$Results.Add(@($name, 'REUSED')); $script:DoneGroups++; Write-Host ("{0,-58} REUSED – {1}" -f $name, ("$($d[1])".Trim() -split "`t" | Select-Object -Skip 1) -join ' · ') -ForegroundColor Green; return }
  }
  $script:CurGroup = $name; $script:GroupTimedOut = $false; $script:GroupInterrupted = $false
  $ok = $false; $why = ''; Write-Host ("== {0}  ({1})" -f $name, (Get-Date).ToString('HH:mm:ss')) -ForegroundColor Cyan
  $sw = [Diagnostics.Stopwatch]::StartNew()
  try { $ok = [bool](& $body) } catch { $why = $_.Exception.Message }
  $res = if ($script:GroupInterrupted -and -not $ok) { 'INTERRUPTED (gép felfüggesztve)' } elseif ($script:GroupTimedOut) { 'TIMEOUT' } elseif ($ok) { 'PASS' } elseif ($why) { "FAIL – $why" } else { 'FAIL' }
  # F31: a lezárási (böngésző/erőforrás) időtúllépés KÜLÖN státusz – a már lefutott ellenőrzések PASS-át nem írja felül
  $glogC = Join-Path $Logs ("e2e-" + (Lf $name) + '.log')
  if ($ok -and (Test-Path -LiteralPath $glogC) -and (Select-String -LiteralPath $glogC -Pattern '^VK_CLEANUP_FAIL' -Quiet)) { $res = 'PASS · CLEANUP_FAIL (lezárási időkorlát; üzleti eredmény megőrizve)' }
  if ($script:GroupTimedOut) { $ok = $false }
  # F28: atomi csoportrekord azonnal a csoport után (a későbbi megszakítás nem semmisíti meg)
  $st = if ($res -match '^(PASS|TIMEOUT|INTERRUPTED)') { $Matches[1] } else { 'FAIL' }
  Rec-Group $name $st ([int]$sw.Elapsed.TotalSeconds)
  $script:DoneGroups++
  [void]$Times.Add(("- {0}: {1} mp" -f $name, [int]$sw.Elapsed.TotalSeconds))
  [void]$Results.Add(@($name, $res)); Write-Host ("{0,-58} {1}  ({2} mp)" -f $name, $res, [int]$sw.Elapsed.TotalSeconds)
  if (-not $ok) {
    $script:Failed = $true; if (-not $Independent) { $script:InfraFailed = $true }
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
function Run-Step([string]$name, [string]$cmdline, [int]$TimeoutSec = 900) {
  # F27: a Node-tesztek saját kemény határidővel futnak (a csoport-időkorlát előtt 120 mp-cel): WATCHDOG-sor + atomi részeredmény,
  # így a külső leállításra csak végső esetben van szükség
  if ($cmdline -match '^node scripts/' -and $cmdline -notmatch '_watchdog') { $cmdline = $cmdline -replace '^node ', 'node --import ./scripts/vk-test-env/_watchdog.mjs '; $env:VK_E2E_MAX_SEC = [string]([Math]::Max(60, $TimeoutSec - 120)) }
  (Run-Cmd (Lf $name) $cmdline $TimeoutSec) -eq 0
}
# ---- folytathatóság: csak azonos commit + ugyanaz a (még futó) saját DB-konténer esetén ----
$StatePath = Join-Path $Base 'e2e-state.json'
$Head = (Invoke-VkCapture "git -C `"$Root`" rev-parse HEAD" $Root 60).Out.Trim()   # F28: felügyelt, pipe nélkül
Set-Location $Root
$ScopeR = Capture 'node scripts/vk-release/evidence-scope.mjs e2e'; $Scope = if ($ScopeR[0] -eq 0) { "$($ScopeR[1])".Trim() } else { 'e2e:unknown' }
$State = $null; $Resumed = New-Object System.Collections.ArrayList
$env:VK_E2E_RUN_ID = $RunId; $env:VK_E2E_COMMIT = $Head; $env:VK_E2E_SCOPE = $Scope
$env:VK_E2E_NO_REUSE = if ($NoReuse -or $Fresh) { '1' } else { '0' }   # F30: az F12-egységek átvétele is ezt követi
$cat = Capture 'node scripts/vk-test-env/e2e-groups.mjs catalog'
if ($cat[0] -ne 0) { Write-Host 'HIBA: a tesztcsoport-katalógus nem olvasható (e2e-groups.mjs)' -ForegroundColor Red; exit 2 }
$script:Catalog = @("$($cat[1])" | ConvertFrom-Json); $script:CatalogCount = $script:Catalog.Count
# F31: -Fast = FAST_RELEASE_GATE – csak a RELEASE_CRITICAL csoportok + előfeltételeik (e2e-groups.mjs fast-ids); a többi OUT_OF_SCOPE
if ($Fast) {
  if (@($Only).Count) { Write-Host 'HIBA: a -Fast és az -Only együtt nem adható meg' -ForegroundColor Red; exit 2 }
  $fi = Capture 'node scripts/vk-test-env/e2e-groups.mjs fast-ids'
  if ($fi[0] -ne 0 -or -not "$($fi[1])".Trim()) { Write-Host 'HIBA: a gyors kapu kiválasztása nem olvasható (e2e-groups.mjs fast-ids)' -ForegroundColor Red; exit 2 }
  $Only = @("$($fi[1])".Trim() -split ',' | ForEach-Object { $_.Trim() } | Where-Object { $_ })
  Write-Host "FAST_RELEASE_GATE: $(@($Only).Count) RELEASE_CRITICAL/előfeltétel csoport (ez NEM teljes regresszió)" -ForegroundColor Cyan
}
$bad = @($Only | Where-Object { $_ -and $_ -notin @($script:Catalog | ForEach-Object { $_.id }) })
if ($bad.Count) { Write-Host "HIBA: ismeretlen csoportazonosító(k) az -Only-ban: $($bad -join ', ')" -ForegroundColor Red; exit 2 }
Write-Host ("Futás {0} · katalógus: {1} csoport{2}{3}" -f $RunId, $script:CatalogCount, $(if (@($Only).Count) { " · csak: $($Only -join ', ')" } else { '' }), $(if ($NoReuse -or $Fresh) { ' · újrafelhasználás KI' } else { ' · bizonyítékalapú újrafelhasználás BE' }))
function Db-ContainerId { $r = Capture "docker inspect -f `"{{.Id}}`" supabase_db_$ProjectId"; if ($r[0] -eq 0) { $r[1].Trim() } else { '' } }
function Save-State { $script:State | ConvertTo-Json -Depth 4 | Set-Content -Encoding UTF8 $StatePath }
function Resumable([string]$name, [scriptblock]$body) {
  if ($script:State -and @($script:State.done) -contains $name -and -not $script:Failed) {
    [void]$Resumed.Add($name); [void]$Results.Add(@($name, 'PASS')); Write-Host ("{0,-58} PASS (folytatva: korábban PASS ugyanezen a commiton és stacken)" -f $name); return
  }
  Step $name $body
  if (-not $script:Failed -and $script:State) { $script:State.done = @(@($script:State.done) + $name); Save-State }
}
function Invoke-Uat {
  # Egyetlen tulajdonosi elfogadási alkalom: a böngésző megnyílik, a kérdések csak emberi megítélést igényelnek.
  $url = $env:E2E_BASE_URL; $acc = Join-Path $Base 'uat-accounts.local.md'; $list = Join-Path $Root 'docs\vedett-karrier\launch\OWNER_UAT_CHECKLIST.md'
  Write-Host ''; Write-Host '=== TULAJDONOSI ELFOGADÁSI TESZT (UAT) ===' -ForegroundColor Green
  Write-Host "Alkalmazás: $url  (helyi, szintetikus adatok)"; Write-Host "Fiókok és jelszavak: $acc"; Write-Host "Ellenőrzőlista: $list"
  Write-Host "Menünavigációs előellenőrzés (melyik funkció érhető el a menüből, mi NOT_TESTABLE): $(Join-Path $Base 'uat-nav-check.md')"
  if (@($script:UatMarked).Count) { Write-Host "FIGYELEM – ismert, jelölt funkcióhiba (ezt ne fogadd el; a többi kipróbálható): $($script:UatMarked -join '; ')" -ForegroundColor Yellow }
  if ($Explore) { Write-Host 'FELFEDEZŐ MÓD: a válaszok rögzülnek, de ez NEM tulajdonosi és NEM technikai elfogadás.' -ForegroundColor Yellow }
  try { Start-Process $url } catch { Write-Host "A böngésző nem nyílt meg automatikusan – nyisd meg: $url" }
  try { Start-Process notepad.exe -ArgumentList "`"$acc`"" } catch {}
  $q = @(
    @('1', 'Érthető-e a rendszer (főoldal, bevezetés, hozzájárulás) első használatra?'),
    @('2', 'Megfelelő-e a vizuális megjelenés (asztali és mobil nézet), illeszkedik-e a Védett Sarok arculatához?'),
    @('3', 'Logikus-e a munkakereső útja (profil → Karrieriránytű → kompatibilitás → preferencialap)?'),
    @('4', 'Megfelelő-e a megfogalmazás (nem infantilizáló, nem diagnosztizáló, egyértelmű)?'),
    @('5', 'Használható-e a munkáltatói felület (munkakör felvétele, automatikus mentés, aktiválás)?'),
    @('6', 'Hasznos-e a Karrieriránytű és a kompatibilitási magyarázat („Mi hiányzik még?”)?'),
    @('7', 'Megfelelő-e a preferencialap (kiválasztás, előnézet, PDF, megosztás, visszavonás)?'),
    @('8', 'Átlátható-e az admin és a moderálás (visszaküldés javításra, bejelentések), mobilon is?'),
    @('9', 'Egyértelmű-e a hozzájárulás visszavonása és a saját adatok törlése (mi törlődik, mi marad)?'),
    @('10', 'Vállalható-e a teljes termékélmény a nyilvános induláshoz (a jogi és szakmai kapuktól függetlenül)?'))
  $ans = @()
  Write-Host ''; Write-Host 'Az ellenőrzőlista végigjárása után válaszolj: I = igen, R = részben, N = nem; utána rövid megjegyzés (Enter: nincs).'
  foreach ($x in $q) {
    do { $a = (Read-Host "[$($x[0])] $($x[1]) (I/R/N)").Trim().ToUpperInvariant() } while ($a -notin @('I', 'R', 'N'))
    $note = Read-Host '    megjegyzés'
    $ans += [pscustomobject]@{ No = $x[0]; Q = $x[1]; A = $a; Note = $note }
  }
  $accepted = -not @($ans | Where-Object { $_.A -ne 'I' }).Count
  $commit = (Exec-Git @('-C', $Root, 'rev-parse', 'HEAD')).Trim()
  $lines = @('# Védett Karrier – tulajdonosi elfogadási jegyzőkönyv (UAT, helyi)', '', "- Commit: $commit", "- Futásazonosító: $RunId", "- Időpont: $((Get-Date).ToString('s'))",
    "- Környezet: helyi Docker-Supabase (project_id $ProjectId), next start ($url), szintetikus fiókok – NEM production",
    "- Mód: $(if ($Explore) { 'FELFEDEZŐ – NEM elfogadás' } else { 'elfogadási UAT' })",
    "- Ismert, jelölt funkcióhiba: $(if (@($script:UatMarked).Count) { $script:UatMarked -join '; ' } else { 'nincs' })", '',
    '| # | Kérdés | Válasz | Megjegyzés |', '|---|---|---|---|') + ($ans | ForEach-Object { "| $($_.No) | $($_.Q) | $(@{ I = 'igen'; R = 'részben'; N = 'nem' }[$_.A]) | $("$($_.Note)" -replace '\|', '/') |" }) + @('',
    "Eredmény: $(if ($Explore) { 'FELFEDEZŐ KIPRÓBÁLÁS – NEM elfogadás (a válaszok visszajelzésként rögzítve)' } elseif ($accepted -and -not @($script:UatMarked).Count) { 'ELFOGADVA (tulajdonosi UAT)' } else { 'NEM ELFOGADVA – a „részben”/„nem” válaszok vagy a jelölt funkcióhiba javítást igényelnek' })", '',
    'A tulajdonosi elfogadás NEM production-telepítési engedély; a jogi, szakértői és production-kapuk változatlanok.')
  # F32: a korábbi UAT-jegyzőkönyv NEM íródik felül – időbélyeges néven megmarad (pl. a sikertelen 69467e1-es UAT)
  $prevUat = Join-Path $Base 'uat-report.md'
  if (Test-Path -LiteralPath $prevUat) {
    $keep = Join-Path $Base ("uat-report-{0}.md" -f (Get-Item -LiteralPath $prevUat).LastWriteTime.ToString('yyyyMMdd-HHmmss'))
    if (-not (Test-Path -LiteralPath $keep)) { Move-Item -LiteralPath $prevUat -Destination $keep } else { Move-Item -LiteralPath $prevUat -Destination ($keep -replace '\.md$', "-$RunId.md") }
    Write-Host "Korábbi UAT-jegyzőkönyv megőrizve: $keep"
  }
  [IO.File]::WriteAllLines($prevUat, $lines, (New-Object System.Text.UTF8Encoding $true))
  Write-Host "Jegyzőkönyv: $(Join-Path $Base 'uat-report.md')"
  if (-not $accepted) { $script:Blocked = $true }
}
function Exec-Git([string[]]$a) { $cl = 'git ' + (($a | ForEach-Object { if ($_ -match '[\s"]') { '"' + $_ + '"' } else { $_ } }) -join ' '); $r = Invoke-VkCapture $cl $Root 120; "$($r.Out)$($r.Err)" }   # F28: felügyelt
function Load-Creds { Get-Content (Join-Path $Base 'credentials.local.json') -Raw -Encoding UTF8 | ConvertFrom-Json }
$SecretEnv = 'VK_TEST_DB_URL', 'VK_TEST_ANON_KEY', 'VK_TEST_SERVICE_ROLE_KEY', 'NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY',
  'E2E_EMPLOYER_EMAIL', 'E2E_EMPLOYER_PASSWORD', 'E2E_EMPLOYER2_EMAIL', 'E2E_EMPLOYER2_PASSWORD', 'E2E_ADMIN_EMAIL', 'E2E_ADMIN_PASSWORD'

try {
  Set-Location $Root
  foreach ($v in $SecretEnv + @('VK_TEST_PROJECT_REF', 'VK_RELEASE_DB_URL', 'SUPABASE_ACCESS_TOKEN', 'SUPABASE_DB_PASSWORD', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN')) { Remove-Item "Env:$v" -ErrorAction SilentlyContinue }
  $env:MSYS_NO_PATHCONV = '1'; $env:NEXT_TELEMETRY_DISABLED = '1'; $env:DO_NOT_TRACK = '1'; $env:SUPABASE_TELEMETRY_DISABLED = '1'

  if (-not $Fresh -and (Test-Path $StatePath)) {
    try {
      $st = Get-Content $StatePath -Raw -Encoding UTF8 | ConvertFrom-Json
      $cid = Db-ContainerId
      if ($st.scope -eq $Scope -and $Scope -match '^e2e:[0-9a-f]{64}$' -and $cid -and $st.db_container -eq $cid) { $State = $st; $StackUp = $true; Write-Host "FOLYTATÁS: azonos commit és saját stack ($($cid.Substring(0, 12))); kész lépések: $(@($st.done).Count)" -ForegroundColor Yellow }
      else { Write-Host 'INFO: a korábbi állapot nem folytatható (más commit vagy nincs meg ugyanaz a saját stack) – teljes futás' }
    } catch { Write-Host 'INFO: az állapotfájl nem olvasható – teljes futás' }
  }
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
  Resumable 'paritasos futtato -Keep (valtozatlan, sajat stack)' {
    $p = Join-Path $Root 'scripts\vk-test-env\run-parity-windows.ps1'
    & powershell -NoProfile -ExecutionPolicy Bypass -File $p -Keep | Out-Host
    $rc = $LASTEXITCODE; $script:StackUp = $true
    if ($rc -ne 0) { throw 'a paritásos futtató nem PASS (lásd .vk-test-env\parity-report.md)' }
    $cid = Db-ContainerId; if (-not $cid) { throw 'a saját DB-konténer nem azonosítható' }
    $script:State = [pscustomobject]@{ commit = $Head; scope = $Scope; db_container = $cid; done = @() }; Save-State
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
  Resumable 'legacy fixture + F1 atomi + F2 (apply-db, A szakasz)' { Run-Step 'legacy fixture + F1 atomi + F2 (apply-db, A szakasz)' 'node scripts/vk-test-env/apply-db.mjs --apply --with-fixture --stop-before=f9-expert-validation' }
  # F45: indulási DB-delta a production A szakasz állapotán (valódi generált fájl, ROLLBACK, negatív próbák)
  Resumable 'indulási delta próbafuttatás' { (Run-Step 'indulási delta naprakész' 'node scripts/vk-release/build-launch-delta-tx.mjs --check') -and (Run-Step 'indulási delta próbafuttatás' 'node scripts/vk-test-env/launch-delta-rehearsal.mjs') }
  Resumable 'Karrier delta migrációk (apply-db)' { Run-Step 'Karrier delta migrációk (apply-db)' 'node scripts/vk-test-env/apply-db.mjs --apply --with-fixture' }
  Resumable 'B munkaltato (helyi GoTrue)' { Run-Step 'B munkaltato (helyi GoTrue)' 'node scripts/vk-test-env/create-test-users.mjs --confirm-emails --register-b' }
  Resumable 'PostgREST/RLS (valodi API, F2)' {
    $env:VK_EXPECT_F2 = '1'
    try { Run-Step 'PostgREST/RLS (valodi API, F2)' 'node scripts/vk-test-env/postgrest-rls-test.mjs' } finally { Remove-Item Env:VK_EXPECT_F2 -ErrorAction SilentlyContinue }
  }
  Resumable 'referencia-import (szintetikus)' { Run-Step 'referencia-import (szintetikus)' 'node scripts/vk-test-env/reference-import-test.mjs' }
  if (Test-Path (Join-Path $Base 'reference\vk-reference-data-v1.json')) {
    Step 'v0.5 referenciacsomag (helyi DB: FK, tartomany, ismetelt import)' { Run-Step 'v0.5 referenciacsomag (helyi DB: FK, tartomany, ismetelt import)' 'node scripts/vk-test-env/reference-data-check.mjs' }
  } else { Write-Host 'INFO: nincs v0.5 referenciacsomag – ez külön kapu (reference.package); az E2E a szintetikus importtal fut' }
  # F8.4: a valódi forrásokból előállt v0.6 csomag importálhatósága a helyi DB-n (dry-run: séma, FK, tartomány; semmi nem módosul)
  $v06 = Join-Path $Base 'reference\v06-out1\vk-reference-data-v0.6.0.json'
  if (Test-Path $v06) {
    Step 'F8.4 valodi v0.6 csomag: import dry-run (helyi DB)' -Independent -DependsOn 'v0.5 referenciacsomag (helyi DB: FK, tartomany, ismetelt import)' {
      Run-Step 'F8.4 valodi v0.6 csomag: import dry-run (helyi DB)' "node scripts/vk-test-env/import-reference-data.mjs `"$v06`"" 600
    }
  } else { Write-Host 'INFO: nincs valódi v0.6 csomag (F8.4 BLOCKED a master runnerben) – import dry-run nem futott' }
  Step "bongeszo (pg + playwright $PwVersion; rendszer-Edge vagy Chromium)" {
    # egyetlen --no-save telepítés (különben az npm a korábbi --no-save csomagot eltávolíthatja)
    $n = Lf "bongeszo (pg + playwright $PwVersion; rendszer-Edge vagy Chromium)"
    # függőségvédelem: az npm csak SAJÁT (nem junction/link) node_modules-ba írhat – megosztott függőségkönyvtárba soha
    $nmHere = Join-Path $Root 'node_modules'
    if ((Test-Path -LiteralPath $nmHere) -and ((Get-Item -LiteralPath $nmHere -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'a node_modules junction/link – az npm i megosztott függőségkönyvtárba írna; STOP (saját npm ci szükséges)' }
    if ((Run-Cmd "$n-npm" "npm i --no-save --no-package-lock --no-audit --no-fund pg@8 playwright@$PwVersion" 600) -ne 0) { throw 'npm i (pg, playwright) – lásd a -npm naplót' }
    Remove-Item Env:E2E_BROWSER_CHANNEL, Env:PLAYWRIGHT_BROWSERS_PATH, Env:VK_CHROMIUM_PATH -ErrorAction SilentlyContinue
    $edge = @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe") | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
    if ($edge) {
      $env:E2E_BROWSER_CHANNEL = 'msedge'
      $env:VK_CHROMIUM_PATH = $edge   # az újabb tesztcsomagok executablePath-szal indítanak – ugyanaz a rendszer-Edge
      if ((Run-Cmd "$n-edge" 'node scripts/vk-test-env/browser-check.mjs' 150) -eq 0) { Write-Host "    $(Last-Line (Join-Path $Logs "e2e-$n-edge.log"))"; return $true }
      Write-Host '    a rendszer-Edge nem indítható – tartalék: Playwright Chromium' -ForegroundColor Yellow
      Remove-Item Env:E2E_BROWSER_CHANNEL, Env:VK_CHROMIUM_PATH -ErrorAction SilentlyContinue
    }
    $env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $Base 'ms-playwright'   # projekt-helyi, gitignore-olt; megszakadt telepítés nem szennyezi a profilt
    if ((Run-Cmd "$n-install" 'npx --no-install playwright install chromium' 1200) -ne 0) { throw 'playwright install chromium – lásd a -install naplót (időtúllépés: 1200 mp)' }
    if ((Run-Cmd "$n-chromium" 'node scripts/vk-test-env/browser-check.mjs' 150) -ne 0) { throw 'a letöltött Chromium nem indítható – lásd a -chromium naplót' }
    Write-Host "    $(Last-Line (Join-Path $Logs "e2e-$n-chromium.log"))"; $true
  }
  # E2E-szerver: alapból production build + `next start` (nincs útvonalankénti dev-fordítás és dev-ellenőrzés; a valós
  # futáshoz közeli időzítés). -DevServer kapcsolóval a korábbi `next dev` mód (összehasonlító méréshez).
  $Mode = if ($DevServer) { 'dev' } else { 'start' }
  Step "next $Mode (sajat folyamat, szabad port, helyi kulcsok)" {
    foreach ($p in 3100..3199) { if (Port-Free $p) { $script:DevPort = $p; break } }
    if (-not $script:DevPort) { throw 'nincs szabad port 3100–3199 között' }
    $env:NEXT_PUBLIC_SUPABASE_URL = $env:VK_TEST_SUPABASE_URL; $env:NEXT_PUBLIC_SUPABASE_ANON_KEY = $env:VK_TEST_ANON_KEY
    $env:SUPABASE_SERVICE_ROLE_KEY = $env:VK_TEST_SERVICE_ROLE_KEY; $env:NEXT_PUBLIC_SITE_URL = "http://localhost:$($script:DevPort)"
    $env:VK_EMPLOYER_REGISTRATION_OPEN = 'true'; $env:VK_PERSONAL_FEATURES_OPEN = 'true'   # CSAK ebben a helyi folyamatban
    # F32: UAT-ban a Védett Útvonal fejléc-menüpontja is látszódjon (meglévő kapcsoló, CSAK ebben a helyi folyamatban; productionben
    # nem változik). Az automatizált E2E-csoportok feltételei változatlanok, ezért csak -Uat módban.
    if ($Uat) { $env:VEDETT_ROUTE_ENABLED = 'true' }
    if ($Mode -eq 'start') {
      # meglévő, dokumentált kapcsoló: memóriás limiter (mint `next dev` alatt), helyi Upstash nincs; a production kapu változatlan
      $env:RATE_LIMIT_ENV = 'development'
      # a build a HELYI stack nyilvános adataival készül (NEXT_PUBLIC_* beégetve); időmérés külön lépésként a naplóban
      $bw = [Diagnostics.Stopwatch]::StartNew()
      $rc = Run-Cmd 'next-build' 'npx --no-install next build' 1800
      [void](Invoke-VkCapture "git -C `"$Root`" checkout -- next-env.d.ts" $Root 60)   # a build ne hagyja piszkosan (felügyelt)
      [void]$Times.Add(("- next build (E2E, helyi stack): {0} mp" -f [int]$bw.Elapsed.TotalSeconds))
      if ($rc -ne 0) { throw 'next build hiba – lásd logs\e2e-next-build.log' }
    }
    $log = Join-Path $Logs 'e2e-next-dev.log'
    $script:Dev = Start-VkProc "npx --no-install next $Mode -p $($script:DevPort)" $Root $log 0   # F28: saját job – a leállítás a teljes fát éri
    $ok = $false
    for ($i = 0; $i -lt 90; $i++) {
      Start-Sleep -Seconds 3
      if ($script:Dev.HasExited) { throw "a next $Mode kilépett (lásd logs\e2e-next-dev.log)" }
      try { $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 60 "http://localhost:$($script:DevPort)/belepes"; if ($r.StatusCode -eq 200) { $ok = $true; break } } catch {}
    }
    if (-not $ok) { throw "a next $Mode nem válaszolt 270 mp alatt" }
    if ($Mode -eq 'dev') {
      # dev módban az első kérés fordít – bemelegítés; az állapotkód itt nem értékelt
      foreach ($u in '/belepes', '/vedett-karrier', '/vedett-karrier/munkaltato', '/vedett-karrier/munkaltato/regisztracio', '/vedett-karrier/munkaltato/munkakorok/new',
                     '/admin/vedett-karrier/munkaltatok', '/vedett-karrier/hozzajarulas', '/vedett-karrier/kepessegek', '/vedett-karrier/karrieriranytu', '/vedettmunka') {
        $t0 = [Diagnostics.Stopwatch]::StartNew()
        try { [void](Invoke-WebRequest -UseBasicParsing -TimeoutSec 240 -MaximumRedirection 0 "http://localhost:$($script:DevPort)$u") } catch {}
        Write-Host ("    bemelegítés {0,-46} {1,4} mp" -f $u, [int]$t0.Elapsed.TotalSeconds)
      }
      $env:E2E_TIMEOUT_SCALE = '3'   # csak várakozási időkorlát (dev-fordítás); az ellenőrzések változatlanok
    }
    $env:E2E_BASE_URL = "http://localhost:$($script:DevPort)"
    $true
  }
  if ($Uat) {
    Step 'UAT: szintetikus szerepkörök (helyi)' {
      # F32.1: a szakértői köteg forrása. Elsőként a master által ELLENŐRZÖTT, korábban előállított valódi v0.6 csomag
      # (VK_UAT_PACKAGE: SHA256SUMS + kétszeri bájtazonos futás igazolva – nem generáljuk újra); ha nincs, a worktree
      # szintetikus F8-csomagja. (UAT módban az F8-lépés csak a UAT UTÁN futna, ezért korábban mindig hiányzott.)
      $pkg = if ($env:VK_UAT_PACKAGE -and (Test-Path -LiteralPath $env:VK_UAT_PACKAGE)) { $env:VK_UAT_PACKAGE } else { Join-Path $Root '.vk-test-env\f8-synthetic\out\vk-reference-data-v0.6.0.json' }
      $pa = if (Test-Path -LiteralPath $pkg) { " --package=`"$pkg`"" } else { '' }
      Write-Host "    szakértői köteg forrása: $(if ($pa) { $pkg } else { 'nincs v0.6 csomag – szakértői köteg nem készül' })"
      (Run-Cmd 'uat-setup' "node --import ./scripts/vk-test-env/render/register.mjs scripts/vk-test-env/uat-setup.mjs$pa" 600) -eq 0
    }
    Step 'UAT: automatikus füstpróba (minden szerepkör, valódi böngésző)' { (Run-Cmd 'uat-smoke' 'node scripts/vk-test-env/uat-smoke.mjs' 600) -eq 0 }
    # F32: a füstpróba közvetlen URL-eket nyit – a tulajdonos viszont a MENÜBŐL keres. Ez a lépés a /belepes űrlapon jelentkezik be, és
    # csak kattintással (első lépés a fejléc menüjéből) jut el minden funkcióhoz; ha bármi nem érhető el, a UAT nem indul.
    $preNav = $script:Failed; $script:UatMarked = @()
    Step 'UAT: menünavigációs előellenőrzés (fejléc-menü, kattintással)' {
      if ((Run-Cmd 'uat-nav-check' 'node scripts/vk-test-env/uat-nav-check.mjs' 900) -eq 0) { return $true }
      # F32.1: FELFEDEZŐ módban egy (legfeljebb két) elszigetelt, nem biztonsági funkcióhiba nem akadályozza a többi funkció
      # kipróbálását – a lépés FAIL marad (a futás nem PASS), a hibás funkció a UAT-ban és a jegyzőkönyvben jelölt.
      $nj = Join-Path $Base 'uat-nav-check.json'
      if ($Explore -and (Test-Path -LiteralPath $nj)) {
        $nr = Get-Content -LiteralPath $nj -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($nr.explore_may_continue) { $script:UatMarked = @($nr.failed_functions); throw "elszigetelt funkcióhiba: $($script:UatMarked -join '; ') – felfedező UAT folytatódik (jelölt, NEM elfogadás)" }
      }
      $false
    }
    # technikai hibával a tulajdonos nem kezd UAT-ot; kivétel: felfedező mód + kizárólag a menüellenőrzés elszigetelt funkcióhibája
    if (-not $script:Failed -or ($Explore -and -not $preNav -and @($script:UatMarked).Count)) { Invoke-Uat }
  }
  foreach ($vp in 'desktop', 'mobile') {
    Step "E2E munkaltatoi folyamat ($vp)" -Independent {
      $n = Lf "E2E munkaltatoi folyamat ($vp)"
      if ((Run-Cmd "$n-fresh-a" 'node scripts/vk-test-env/create-test-users.mjs --confirm-emails --fresh-a') -ne 0) { throw 'új A munkáltató' }
      $c = Load-Creds
      foreach ($k in 'EMPLOYER', 'EMPLOYER2', 'ADMIN') { Set-Item "Env:E2E_${k}_EMAIL" $c."E2E_${k}_EMAIL"; Set-Item "Env:E2E_${k}_PASSWORD" $c."E2E_${k}_PASSWORD" }
      $env:E2E_VIEWPORT = $vp
      Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path $Root "e2e-results\$vp\results.json")   # elavult eredmény ne számítson
      if ((Run-Cmd $n 'node scripts/e2e/vedett-karrier-employer-e2e.mjs' 1500) -ne 0) { return $false }
      $res = Join-Path $Root "e2e-results\$vp\results.json"   # hamis PASS ellen: a lépések tényleges eredménye
      if (-not (Test-Path $res)) { throw 'nincs results.json' }
      $rjo = Get-Content $res -Raw -Encoding UTF8 | ConvertFrom-Json
      if ((JProp (JProp $rjo 'evidence') 'run_id') -ne $RunId) { throw 'a results.json nem ebből a futásból származik' }
      $steps = @(JProp $rjo 'results')
      $bad = @($steps | Where-Object { $_.status -ne 'PASS' })
      if ($steps.Count -eq 0 -or $bad.Count) {
        $f = @($bad | Where-Object { $_.status -eq 'FAIL' } | Select-Object -First 1)
        $first = if ($f.Count) { " · első hiba: $($f[0].no). $($f[0].name) @ $($f[0].url) [HTTP $($f[0].http_status)]" } else { '' }
        throw "lépések: $($steps.Count), nem PASS: $($bad.Count)$first"
      }
      $true
    }
  }
  Step 'F2 regi VedettMunka URL-ek (HTTP)' -Independent { Run-Step 'F2 regi VedettMunka URL-ek (HTTP)' 'node scripts/vk-test-env/legacy-sunset-http-test.mjs' }
  Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path $Root 'e2e-results\discovery\results.json')   # elavult eredmény ne számítson
  Step 'E2E Karrieriranytu (asztali + mobil)' -Independent { Run-Step 'E2E Karrieriranytu (asztali + mobil)' 'node scripts/e2e/vedett-karrier-discovery-e2e.mjs' 1200 }
  # tesztfixture-preferenciák a valódi triggerrel (mind az 51 aldimenzió, 5 összehasonlítási típus; tranzakció, ROLLBACK)
  Step 'preferencia-fixture (valodi trigger, ROLLBACK)' -Independent { Run-Step 'preferencia-fixture (valodi trigger, ROLLBACK)' 'node scripts/vk-test-env/preference-fixture-db-test.mjs' 300 }
  # a tényleges referenciacsomag funkcionális E2E-je (a szintetikus Karrieriránytű-E2E után visszaállítja a valódi adatot)
  Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path $Root 'e2e-results\reference\results.json')   # elavult eredmény ne számítson
  if (Test-Path (Join-Path $Base 'reference\vk-reference-data-v1.json')) {
    Step 'E2E referenciaadat (tenyleges csomag)' -Independent { Run-Step 'E2E referenciaadat (tenyleges csomag)' 'node scripts/e2e/vedett-karrier-reference-e2e.mjs' 1200 }
  } else { Write-Host 'INFO: nincs referenciacsomag – a referencia-E2E nem futott (reference.functional_e2e: BLOCKED)' }
  # F8.4: a valódi forrásokból előállt v0.6 csomag TÉNYLEGES helyi importja (egy tranzakció, importnapló) és funkcionális E2E-je
  if ((Test-Path $v06) -and (Test-Path (Join-Path $Base 'reference\vk-skills-description-hu.json'))) {
    Step 'E2E referenciaadat (valodi v0.6 csomag: import + funkcionalis)' -Independent -DependsOn 'F8.4 valodi v0.6 csomag: import dry-run (helyi DB)' {
      $env:VK_REFERENCE_FILE = $v06
      try { Run-Step 'E2E referenciaadat (valodi v0.6 csomag: import + funkcionalis)' 'node scripts/e2e/vedett-karrier-reference-e2e.mjs' 1200 } finally { Remove-Item Env:VK_REFERENCE_FILE -ErrorAction SilentlyContinue }
    }
  } else { Write-Host 'INFO: nincs valódi v0.6 csomag – a v0.6 import + E2E nem futott (a master runner UAT-kapuja zárva marad)' }
  # F8–F15: valódi DB/RLS (F11 bizonytalan válaszok, F12 munkáltatói életciklus, F13 pilot), szintetikus v0.6 csomag,
  # böngészős E2E valódi CSS-sel (F9 döntés mentése + újratöltés, F11 egyszerű/részletes nézet 320 px / 200% / csökkentett mozgás,
  # F11 varázsló billentyűzettel, F12 automatikus mentés, lábléc-kontraszt), szakértői felület axe lábléccel, CSP-smoke.
  $env:VK_APP_URL = $env:E2E_BASE_URL; $env:VK_W3_BASE = $env:E2E_BASE_URL   # F34 megosztási biztonsági teszt ugyanazt a szervert használja
  $env:VK_W3_SERVER_LOG = Join-Path $Logs 'e2e-next-dev.log'   # F28: F34 H7 – a saját next-szerver naplója (Linux-paritás; b8b2197: hiányzott)
  Step 'F11-F13 DB/RLS (valodi API)' -Independent { Run-Step 'F11-F13 DB/RLS (valodi API)' "node --import ./scripts/vk-test-env/render/register.mjs scripts/vk-test-env/f11-f13-db-test.mjs --out=`"$(Join-Path $Base 'f11-f13-db.json')`"" 600 }
  Step 'F8 szintetikus v0.6 csomag (valodi pipeline)' -Independent { Run-Step 'F8 szintetikus v0.6 csomag (valodi pipeline)' 'node scripts/vk-test-env/f8-synthetic-package.mjs' 300 }
  # F25.1: valódi O*NET 31.0 forráskompatibilitás (a master runner -FetchOnet után a kibontott hivatalos mappával; ott külön
  # master-lépés is). Forrás nélkül SKIP – szintetikus helyettesítő nincs, hamis PASS nincs.
  $onetDir = if ($env:VK_ONET_DIR) { $env:VK_ONET_DIR } else { Join-Path $Base 'reference\v06-work\onet31\db_31_0_text' }
  if (Test-Path -LiteralPath (Join-Path $onetDir 'Work Context Categories.txt')) {
    Step 'F25.1 O*NET 31.0 forraskompatibilitas (valodi fajl)' -Independent { Run-Step 'F25.1 O*NET 31.0 forraskompatibilitas (valodi fajl)' "node scripts/vk-test-env/onet-real-regression.mjs --onet-dir=`"$onetDir`" --out=.vk-test-env/onet-real-compat.json" 600 }
  } else { [void]$Results.Add(@('F25.1 O*NET 31.0 forraskompatibilitas (valodi fajl)', 'SKIP (nincs hivatalos O*NET 31.0 – a master runner -FetchOnet kapcsolóval tölti le)')) }
  Step 'F9-F12 bongeszo E2E (valodi CSS, axe, lablec)' -Independent -DependsOn 'F8 szintetikus v0.6 csomag (valodi pipeline)' {
    Run-Step 'F9-F12 bongeszo E2E (valodi CSS, axe, lablec)' "node --import ./scripts/vk-test-env/render/register.mjs scripts/vk-test-env/karrier-browser-e2e-local.mjs --package=.vk-test-env/f8-synthetic/out/vk-reference-data-v0.6.0.json --out=`"$(Join-Path $Base 'karrier-browser-e2e.json')`"" 1500
  }
  Step 'F9 szakertoi felulet axe (lablec is)' -Independent -DependsOn 'F9-F12 bongeszo E2E (valodi CSS, axe, lablec)' { Run-Step 'F9 szakertoi felulet axe (lablec is)' 'node scripts/vk-test-env/validation-a11y-local.mjs' 600 }
  # ── F8–F21 integrált csomagok – ugyanazok a lépések, mint a Linux CI-ben (run-local-docker.sh), sorosan, saját tagelt fiókokkal ──
  $Syn = '.vk-test-env/f8-synthetic/out/vk-reference-data-v0.6.0.json'
  $RG = 'node --import ./scripts/vk-test-env/render/register.mjs'
  $F8 = 'F8 szintetikus v0.6 csomag (valodi pipeline)'
  $Int = @(
    @('F8 lefedettseg v0.5->v0.6 (szintetikus, SZINTETIKUS jelolessel)', "node scripts/vk-test-env/reference-coverage-audit.mjs --compare --v05=.vk-test-env/f8-synthetic/input/base.json --v06=$Syn --out=.vk-test-env/f8-synthetic/audit-v05-v06", $F8),
    @('F8 alternativ jeloltek: import -> validacios koteg (DB/RLS)', 'node scripts/vk-test-env/reference-alternatives-db-test.mjs', $F8),
    @('F9 validacio DB/RLS', "node scripts/vk-test-env/validation-db-test.mjs --package=$Syn", $F8),
    @('F9 munkafelulet DB/RLS', 'node scripts/vk-test-env/validation-workspace-db-test-f9.mjs', ''),
    @('W2 F12 profil + F9 DB-oldali szures/tomeges DB/RLS', 'node scripts/vk-test-env/w2-f12-f9-db-test.mjs', ''),
    @('F17/F18 DB/RLS', 'node scripts/vk-test-env/discovery-db-test.mjs', ''),
    @('F13/F20 admin DB/RLS', 'node scripts/vk-test-env/admin-pilot-db-test.mjs', ''),
    @('F19 preferencialap v2 DB/RLS', 'node scripts/vk-test-env/preferencialap-v2-db-test.mjs', ''),
    @('F21 negativ biztonsagi csomag (nyitott kapu)', 'node scripts/vk-test-env/security-negative-f21.mjs', ''),
    @('F9 munkafelulet E2E', 'node scripts/vk-test-env/validation-workspace-e2e-f9.mjs', ''),
    @('W2 F12 profilszerkesztes + F9 tomeges E2E', 'node scripts/vk-test-env/w2-f12-f9-browser-e2e.mjs', ''),
    @('F17/F18 E2E', 'node scripts/vk-test-env/discovery-browser-e2e.mjs', ''),
    @('F13/F20 admin E2E', 'node scripts/vk-test-env/admin-pilot-browser-e2e.mjs', ''),
    @('F40 akadálymentességi söprés (7 nézet)', 'node scripts/vk-test-env/a11y-sweep-f40.mjs', ''),
    @('F39 üzemmód DB-teszt', 'node scripts/vk-test-env/w1-launch-mode-db-test.mjs', ''),
    @('F41 RLS-/jogosultsági audit', 'node scripts/vk-test-env/w1-rls-audit.mjs', ''),
    @('F39 üzemmód böngészős smoke', 'node scripts/vk-test-env/w1-launch-mode-browser-smoke.mjs', ''),
    @('F28–F30 kezdőlap + onboarding + Iránytű E2E', 'node scripts/vk-test-env/w2-onboarding-e2e.mjs', ''),
    @('F34 megosztási token biztonsági teszt', 'node scripts/vk-test-env/w3-share-security-test.mjs', ''),
    @('F32/F34 böngészés + bejelentés + megosztás E2E', 'node scripts/vk-test-env/w3-browse-share-e2e.mjs', ''),
    @('F35/F36/F37 munkáltatói életciklus E2E', 'node scripts/vk-test-env/w4-employer-e2e.mjs', ''),
    @('F38 admin mobil E2E (375 px)', 'node scripts/vk-test-env/w4-admin-mobile-e2e.mjs', ''),
    @('F11/F16/F19 fejlec + preferencialap E2E (PDF is)', 'node scripts/vk-test-env/c1-header-pref-e2e.mjs', ''),
    @('F16 utvonal-leltar (zsakutca, hiba-/betoltesi allapot)', 'node scripts/vk-test-env/f16-route-inventory.mjs', ''),
    @('F16 teljes felhasznaloi folyamat E2E (desktop + mobil 320/375, axe)', 'node scripts/vk-test-env/f16-flow-e2e.mjs', ''),
    @('F12 12 munkaltatoi forgatokonyv E2E', 'node scripts/vk-test-env/f12-scenario-units.mjs --out=e2e-results/f12/results.json --unit-timeout=900', '', 7200),   # F30: 13 önálló egység, egységenként 900 s
    @('megorzesi cleanup (dry-run, helyi)', 'node scripts/vk-test-env/retention-cleanup.mjs', '')
  )
  $env:VK_HTTP_GATE = 'open'
  $script:IntTotal = $Int.Count; $script:IntDone = 0
  foreach ($t in $Int) {
    $nm = $t[0]; $cl = $t[1]; $dep = $t[2]; $to = if ($t.Count -ge 4) { [int]$t[3] } else { 1800 }
    if ($dep) { Step $nm -Independent -DependsOn $dep { Run-Step $nm $cl $to } } else { Step $nm -Independent { Run-Step $nm $cl $to } }
    $script:IntDone++
  }
  $script:IntTotal = 0
  if (-not $Uat) {
    # automatizált UAT-füstpróba a teljes futás részeként (a tulajdonosi UAT csak ezután, a -Uat módban indul)
    Step 'UAT-fiokok (szintetikus) – automatikus' -Independent -DependsOn $F8 { Run-Step 'UAT-fiokok (szintetikus) – automatikus' "$RG scripts/vk-test-env/uat-setup.mjs --package=$Syn" 600 }
    Step 'UAT-fustproba – automatikus' -Independent -DependsOn 'UAT-fiokok (szintetikus) – automatikus' { Run-Step 'UAT-fustproba – automatikus' 'node scripts/vk-test-env/uat-smoke.mjs' 600 }
  }
  Step 'CSP-smoke (sajat next start)' -Independent { Run-Step 'CSP-smoke (sajat next start)' 'node scripts/vk-test-env/csp-local-smoke.mjs' 600 }
} catch {
  $Failed = $true; Write-Host "MEGSZAKÍTVA: $($_.Exception.Message)" -ForegroundColor Red
} finally {
  if ($script:Dev) { try { $script:Dev.Kill('futás vége'); [void]$script:Dev.WaitGone(30000) } finally { $script:Dev.Dispose() } }   # csak a saját job (korlátos)
  foreach ($v in $SecretEnv + @('VK_EMPLOYER_REGISTRATION_OPEN', 'VK_PERSONAL_FEATURES_OPEN', 'VEDETT_ROUTE_ENABLED', 'E2E_BASE_URL', 'E2E_VIEWPORT', 'VK_W3_SERVER_LOG', 'VK_E2E_RUN_ID', 'VK_E2E_COMMIT', 'VK_E2E_SCOPE', 'E2E_TIMEOUT_SCALE', 'VK_HTTP_GATE', 'VK_CHROMIUM_PATH', 'NEXT_PUBLIC_SITE_URL', 'RATE_LIMIT_ENV', 'VK_APP_URL')) { Remove-Item "Env:$v" -ErrorAction SilentlyContinue }
  if ($StackUp -and -not $Keep -and -not $Failed) { Remove-Item -Force -ErrorAction SilentlyContinue $StatePath }   # leállított stackre nem lehet folytatni
  if ($StackUp -and $Failed -and -not $Keep) {
    # hiba után a saját stack fut tovább, hogy az újraindítás a kész lépéseket folytathassa (más projekt erőforrását nem érinti)
    Write-Host "INFO: a saját stack ($ProjectId) fut a folytatáshoz. Újrafuttatás: ugyanez a parancs. Leállítás: cd /d `"$Stack`" && npx supabase@$CliVersion stop --project-id $ProjectId --no-backup" -ForegroundColor Yellow
  } elseif ($StackUp -and -not $Keep) {   # a CLI a project_id alapján csak a saját konténereket/volumeneket kezeli; --all SOHA
    [void](Run-Cmd 'stop' "$SB stop --project-id $ProjectId --no-backup --workdir `"$Stack`"")
  }
  $commit = (Invoke-VkCapture "git -C `"$Root`" rev-parse HEAD" $Root 60).Out.Trim()
  $lines = @('# Védett Karrier – böngészős E2E (natív Windows, helyi Docker)', '', "Futás: $((Get-Date).ToUniversalTime().ToString('s'))Z  ·  commit: $commit", "Futásazonosító: $RunId  ·  kezdés: $($RunStart.ToUniversalTime().ToString('s'))Z", "Hatókör: $Scope", '',
    'Cél: helyi Docker (nem hosztolt; production-bizonyítékként nem fogadható el) · bizonyítékkategória: LOCAL-DOCKER-E2E', '',
    "Mód: $(if ($Fast) { 'FAST_RELEASE_GATE – csak RELEASE_CRITICAL + előfeltételek (NEM teljes regresszió)' } elseif (@($Only).Count) { 'részleges (-Only)' } else { 'teljes regresszió' })", '',
    '| Lépés | Eredmény |', '|---|---|') + ($Results | ForEach-Object { "| $($_[0]) | $($_[1]) |" }) + @('',
    "Böngésző: $(if ($env:E2E_BROWSER_CHANNEL) { 'rendszer Microsoft Edge (msedge)' } else { "Playwright $PwVersion Chromium" })",
    "Folytatott lépések (korábbi PASS, azonos commit és saját DB-konténer): $(if ($Resumed.Count) { $Resumed -join '; ' } else { 'nincs' })", '',
    "Összesítés: $(if ($Uat) { 'UAT MÓD – automatizált tesztek nem futottak (nem tesztbizonyíték); jegyzőkönyv: uat-report.md' } elseif ($Failed) { 'FAIL' } elseif ($Blocked) { 'NEM TELJES (BLOCKED_DEPENDENCY – nem PASS)' } elseif ($Fast) { 'FAST_RELEASE_GATE PASS (NEM teljes regresszió)' } else { 'PASS' })", '', "## Időmérés (E2E-szerver: next $Mode)", '') + $Times
  # Hibarészletek (nem táblázatsor – a bizonyíték-értékelő csak a táblázatot olvassa): szintetikus helyi adatok
  $det = New-Object System.Collections.ArrayList
  foreach ($vp in 'desktop', 'mobile') {
    $rj = Join-Path $Root "e2e-results\$vp\results.json"
    if (Test-Path $rj) { try { foreach ($x in @((JProp (Get-Content $rj -Raw -Encoding UTF8 | ConvertFrom-Json) 'results') | Where-Object { $_ -and (JProp $_ 'status') -eq 'FAIL' })) {
      [void]$det.Add("- [$vp] $(JProp $x 'no'). $(JProp $x 'name') · URL: $(JProp $x 'url') · HTTP: $(JProp $x 'http_status') · képernyőkép: e2e-results/$vp/$(JProp $x 'screenshot')")
      [void]$det.Add("  hiba: $(("$(JProp $x 'error')" -replace '\s+', ' '))")
      foreach ($k in 'console_errors', 'page_errors', 'failed_requests') { $v = @(JProp $x $k); if ($v.Count -and $v[0]) { [void]$det.Add("  ${k}: $(($v | Select-Object -Last 3) -join ' ¦ ')") } }
    } } catch {} }
  }
  if ($det.Count) { $lines += @('', '## Hibarészletek', '') + $det }
  # Belső SKIP-ek (a futtatói lépés PASS-a mellett): ezek a funkciók NEM tekinthetők ellenőrzöttnek
  $sk = New-Object System.Collections.ArrayList
  foreach ($g in 'desktop', 'mobile', 'discovery') {
    # az aktuális futás azonosítója alapján (nem fájl-időbélyeg); StrictMode-biztos: a discovery-eredményben nincs 'results' mező
    $rj = Join-Path $Root "e2e-results\$g\results.json"
    if (-not (Test-Path $rj)) { [void]$sk.Add("- [$g] ismeretlen: nincs results.json"); continue }
    $j = $null; try { $j = Get-Content $rj -Raw -Encoding UTF8 | ConvertFrom-Json } catch {}
    if ($null -eq $j) { [void]$sk.Add("- [$g] ismeretlen: olvashatatlan results.json"); continue }
    if ((JProp (JProp $j 'evidence') 'run_id') -ne $RunId) { [void]$sk.Add("- [$g] ismeretlen: nem ebből a futásból származó results.json"); continue }
    $names = @(@(JProp $j 'skips') + @(@(JProp $j 'results') | Where-Object { $_ -and (JProp $_ 'status') -eq 'SKIP' } | ForEach-Object { JProp $_ 'name' }) | Where-Object { $_ })
    $n = JProp $j 'skip'; if ($null -eq $n) { [void]$sk.Add("- [$g] ismeretlen: nincs skip-mező"); continue }
    if ([int]$n -gt 0 -or $names.Count) { [void]$sk.Add("- [$g] $([Math]::Max([int]$n, $names.Count)) SKIP: $($names -join ' ¦ ')") }
  }
  # F25.5: minden tesztcsoport belső FAIL/SKIP/BLOCKED eredménye strukturáltan (nem csak a desktop/mobile/discovery results.json)
  $agg = Capture "node scripts/vk-test-env/aggregate-internal.mjs --logs=`"$Logs`" --prefix=e2e- --out=`"$(Join-Path $Base 'internal-results.json')`""
  $aggLines = @("$($agg[1])" -split "\r?\n" | Where-Object { $_.Trim() })
  $aggSkip = @($aggLines | Where-Object { $_ -match '^Belső SKIP: (.+)$' } | ForEach-Object { $Matches[1] } | Where-Object { $_ -ne 'nincs' })
  $aggFail = @($aggLines | Where-Object { $_ -match '^Belső FAIL: (.+)$' } | ForEach-Object { $Matches[1] } | Where-Object { $_ -ne 'nincs' })
  $skAll = @($sk | ForEach-Object { ($_ -split ' SKIP')[0] -replace '^- ', '' }) + $aggSkip
  $lines += @('', "Belső SKIP: $(if ($skAll.Count) { $skAll -join ', ' } else { 'nincs' })", "Belső FAIL: $(if ($aggFail.Count) { $aggFail -join ', ' } else { 'nincs' })") + $sk
  $lines += @('', '## Belső eredmények (strukturált, internal-results.json)', '') + @($aggLines | Where-Object { $_ -notmatch '^Belső (SKIP|FAIL): ' })
  if ($agg[0] -ne 0 -and $agg[0] -ne 3 -and $agg[0] -ne 1) { $lines += "FIGYELEM: a belső összesítő nem futott le (kód $($agg[0])) – a belső eredmény ISMERETLEN, nem PASS" }
  if ($Failed) {
    $nd = Join-Path $Logs 'e2e-next-dev.log'
    if (Test-Path $nd) { Mask-File $nd; $lines += @('', '## next dev napló (utolsó releváns sorok, maszkolva)', '') + @(Get-Content $nd -Tail 400 -Encoding UTF8 | Where-Object { $_ -match 'rror|Unhandled|failed|GET /|POST /' } | Select-Object -Last 25 | ForEach-Object { "    $_" }) }
  }
  # F28: végső, katalógusalapú jelentés (a futás minden csoportja: PASS/REUSED/FAIL/TIMEOUT/BLOCKED/SKIP/NOT_RUN)
  $fin = Capture "node scripts/vk-test-env/e2e-groups.mjs report --dir=`"$EvDir`" --run-id=$RunId --out=`"$(Join-Path $Base 'e2e-final.json')`" --md=`"$(Join-Path $Base 'e2e-final.md')`" --fast=$(if ($Fast) { '1' } else { '0' }) --uat=$(if ($Uat) { '1' } else { '0' })"
  $lines += @('', '## Végső csoportjelentés (e2e-final.json / e2e-final.md)', '', "$($fin[1])".Trim())
  if ($fin[0] -ne 0 -and -not $Uat) { $script:Failed = $true; $Failed = $true }   # nem szigorú teljes PASS → nem lehet 0 a kilépési kód
$lines | Set-Content -Encoding UTF8 (Join-Path $Base 'e2e-report.md')
  if ($Failed) {
    # Egyetlen maszkolt diagnosztikai csomag: jelentés, maszkolt naplók, results.json, képernyőképek (szintetikus adatok).
    # SOHA: credentials.local.json, .env*, kulcs, jelszó.
    try {
      $dd = Join-Path $Base 'diag'; $stg = Join-Path $dd 'e2e-stage'; Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $stg
      New-Item -ItemType Directory -Force -Path $stg | Out-Null
      Copy-Item (Join-Path $Base 'e2e-report.md') $stg
      Get-ChildItem $Logs -Filter 'e2e-*.log' -ErrorAction SilentlyContinue | ForEach-Object { Mask-File $_.FullName; Copy-Item $_.FullName $stg }
      if (Test-Path (Join-Path $Root 'e2e-results')) { Copy-Item -Recurse (Join-Path $Root 'e2e-results') (Join-Path $stg 'e2e-results') }
      Get-ChildItem -Recurse $stg -Include 'credentials*', '.env*' -ErrorAction SilentlyContinue | Remove-Item -Force
      $zip = Join-Path $dd ("vk-e2e-diag-" + "$commit".Substring(0, [Math]::Min(7, "$commit".Length)) + '.zip'); Remove-Item -Force -ErrorAction SilentlyContinue $zip
      Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::CreateFromDirectory($stg, $zip)
      Remove-Item -Recurse -Force $stg; Write-Host "Diagnosztikai csomag (maszkolt): $zip" -ForegroundColor Yellow
    } catch { Write-Host "INFO: a diagnosztikai csomag nem készült el: $($_.Exception.Message)" }
  }
  Write-Host "Jelentés: $(Join-Path $Base 'e2e-report.md')"
  Restore-VkQuickEdit $script:QeOrig; Disable-VkKeepAwake
  [Console]::OutputEncoding = $PrevConsoleEnc
}
if ($Failed) { exit 1 } elseif ($Blocked) { exit 3 } else { exit 0 }   # 3 = nincs FAIL, de függő lépés BLOCKED (nem PASS)
