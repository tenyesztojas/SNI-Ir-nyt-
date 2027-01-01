<#
Védett Karrier – EGYSÉGES F8–F15 MASTER RUNNER v4 (natív Windows PowerShell 5.1, WSL nélkül; csak helyi erőforrások).
  powershell -NoProfile -ExecutionPolicy Bypass -File .\vk-master-runner.ps1 -Repo "C:\...\0624_karrier_parity_1216" -ExpectedHead <40 jegyű SHA> [-Bundle .\vk-f8-f15.bundle] [-FetchOnet] [-Fresh] [-Keep]
v4: a worktree SAJÁT, izolált node_modules-szal fut (npm ci; a repó node_modules-át semmi nem írja); -FetchOnet: az O*NET 31.0
a hivatalos, ingyenes forrásból (CC BY 4.0) a gitignore-olt .vk-test-env alá; UTF-8 gyermekkimenet; tényleges lint;
részletes jelentés (futásazonosító, környezet, tesztszámok, hibanevek, forrás-hashek, saját erőforrások állapota).
Lépések (mindegyik időkorláttal, 30 mp-es életjellel, ellenőrzőponttal; azonos commiton a kész lépést nem ismétli, -Fresh: elölről):
   1. csomag-integritás (bundle verify)       2. kiinduló commit (= -ExpectedHead, a 0a57e17 production commit őse)
   3. izolált git worktree (a felhasználó munkakönyvtára és ága változatlan) + saját npm ci (lockfile-paritás)
   4. referenciaforrások keresése (find-reference-sources.ps1)   5. forrásellenőrzés (méret/SHA256/ZIP/PDF)
   6. v0.6 csomag valódi forrásokból (v0.5 + O*NET 31.0; családok→SOC: crosswalk-v06.json vagy a v0.5 forráskövetéséből),
      kétszer futtatva (bájtazonosság = reprodukálható) + sémaellenőrzés; hiányzó bemenetnél BLOCKED (nem SKIP, nem PASS)
   7–15. run-e2e-windows.ps1 VÁLTOZATLAN folyamata a worktree-ben: saját Docker-Supabase (project_id vk-karrier-parity), migrációk,
       szintetikus fiókok, PostgREST/RLS, next build + next start, E2E (Edge), F11–F13 DB/RLS, F9–F12 böngészős E2E valódi CSS-sel,
       axe lábléccel, CSP-smoke; jelentések; a végén CSAK a saját stack leállítása (-Keep: fut tovább).
   + unit-regresszió és TypeScript a worktree-ben.
Biztonság: production (swrhxhbjkrbjrhlcepjb) és a Védett Család tesztprojekt (csyjctsgmmxubibwrapv) tiltólistán – ha bármely
környezeti változó rájuk mutat, STOP. Nincs push, deploy, production DB-írás; más konténerhez/folyamathoz nem nyúl; a naplók maszkoltak.
A Windows-futás eredményét csak a tényleges futás után szabad PASS-nak tekinteni.
Kilépés: 0 = minden lépés PASS · 3 = nincs FAIL, de van BLOCKED/BLOCKED_DEPENDENCY/SKIP (NEM PASS) · 1 = FAIL · 2 = hibás paraméter.
#>
[CmdletBinding()]
param([Parameter(Mandatory = $true)][string]$Repo, [Parameter(Mandatory = $true)][string]$ExpectedHead, [string]$Bundle = '',
      [string]$Branch = 'claude/wizardly-ritchie-cqikhn', [switch]$FetchOnet, [switch]$Fresh, [switch]$Keep, [switch]$Uat,
      [int]$E2ETimeoutSec = 14400, [string[]]$Only = @(), [switch]$Fast, [switch]$Explore)
# F28: -E2ETimeoutSec: a teljes E2E-szakasz felső korlátja (a csoportok saját, kikényszerített korláttal futnak; megszakítás után a
#      kész csoportok bizonyítéka megmarad és a következő futás folytatja). -Only: csak a megadott csoportazonosítók.
Set-StrictMode -Version 2
$ErrorActionPreference = 'Stop'
$Utf8 = New-Object System.Text.UTF8Encoding $false
$Utf8Bom = New-Object System.Text.UTF8Encoding $true   # jelentés: BOM-mal, hogy a PowerShell 5.1 Get-Content is helyesen olvassa
$script:Quarantined = @(); $script:QuarantineDir = $null
[Console]::OutputEncoding = $Utf8; $OutputEncoding = $Utf8
$ProdBase = '0a57e17a65cead2ac80b9f82a557ed6786d29d18'
$Deny = @('swrhxhbjkrbjrhlcepjb', 'csyjctsgmmxubibwrapv')
$results = New-Object System.Collections.ArrayList
function Mask([string]$t) { if (-not $t) { return $t }; $t = $t -replace 'eyJ[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{5,}', 'eyJ***'; $t = $t -replace '(postgres(ql)?://[^:/@\s]+:)[^@\s]+@', '$1***@'; $t = $t -replace '("?E2E_[A-Z0-9_]*PASSWORD"?\s*[:=]\s*)"?[^\s",]+', '$1***'; $t -replace '(sb_(secret|publishable)_)[A-Za-z0-9_\-]+', '$1***' }
# F32.1: a korábban (teljes futásban) előállított VALÓDI v0.6 csomag újrafelhasználása a UAT szakértői kötegéhez – újragenerálás
# nélkül, csak igazolt integritással: (1) a pipeline SHA256SUMS-a minden fájlra egyezik, (2) a kétszeri futás (v06-out1/out2)
# JSON-ja bájtazonos, (3) a csomag verziója 0.6.0. Bármely eltérésnél a csomag NEM használható (nincs csendes tartalék).
function Resolve-UatPackage([string]$base) {
  $d1 = Join-Path $base 'reference\v06-out1'; $d2 = Join-Path $base 'reference\v06-out2'; $f = 'vk-reference-data-v0.6.0.json'
  $j1 = Join-Path $d1 $f; $j2 = Join-Path $d2 $f; $sums = Join-Path $d1 'SHA256SUMS'
  if (-not (Test-Path -LiteralPath $j1)) { return [pscustomobject]@{ Status = 'N/A'; Path = $null; Detail = "nincs korábban előállított valódi v0.6 csomag ($j1) – a UAT a szintetikus F8-csomagot használja, ha van" } }
  if (-not (Test-Path -LiteralPath $sums)) { return [pscustomobject]@{ Status = 'FAIL'; Path = $null; Detail = 'a valódi v0.6 csomag mellől hiányzik a SHA256SUMS – integritás nem igazolható, nem használom' } }
  foreach ($l in @(Get-Content -LiteralPath $sums -Encoding UTF8 | Where-Object { $_ -match '^[0-9a-f]{64}\s+\S' })) {
    $h, $n = $l -split '\s+', 2; $fp = Join-Path $d1 $n.Trim()
    if (-not (Test-Path -LiteralPath $fp) -or (Get-FileHash -LiteralPath $fp -Algorithm SHA256).Hash -ne $h.ToUpperInvariant()) { return [pscustomobject]@{ Status = 'FAIL'; Path = $null; Detail = "SHA256SUMS eltérés: $($n.Trim()) – nem használom" } }
  }
  $h1 = (Get-FileHash -LiteralPath $j1 -Algorithm SHA256).Hash
  if (-not (Test-Path -LiteralPath $j2) -or (Get-FileHash -LiteralPath $j2 -Algorithm SHA256).Hash -ne $h1) { return [pscustomobject]@{ Status = 'FAIL'; Path = $null; Detail = 'a kétszeri futás (v06-out1/out2) nem bájtazonos vagy hiányzik – nem használom' } }
  try { $v = (Get-Content -LiteralPath $j1 -Raw -Encoding UTF8 | ConvertFrom-Json).dataset.version } catch { $v = $null }
  if ("$v" -ne '0.6.0') { return [pscustomobject]@{ Status = 'FAIL'; Path = $null; Detail = "a csomag verziója nem 0.6.0 ($v) – nem használom" } }
  [pscustomobject]@{ Status = 'PASS'; Path = $j1; Detail = "meglévő valódi v0.6 csomag, SHA256 $h1 · SHA256SUMS egyezik · kétszeri futás bájtazonos · NEM generáltam újra" }
}
function Add-Result($name, $status, $detail) { [void]$results.Add([pscustomobject]@{ Name = $name; Status = $status; Detail = (Mask "$detail") }); Write-Host ("[{0}] {1,-7} {2} {3}" -f (Get-Date -Format HH:mm:ss), $status, $name, (Mask "$detail")) }
# MINDEN natív parancs ezen megy át (Process API): PS 5.1 alatt az `& exe 2>$null` + ErrorActionPreference=Stop
# a natív stderr-t NativeCommandError-rá alakítja és megszakít (7b2a6d6 Windows-futás: `git worktree remove` nem létező worktree-n).
function Exec([string]$file, [string[]]$argv, [int]$timeoutSec = 120) {
  # F28: Job Object-felügyelet, kimenet fájlba (stdout/stderr külön) – a régi pipe + ReadToEnd egy, a pipe-ot öröklő unoka
  # miatt korlátlanul várhatott az EOF-ra. Időkorlát időzítőszálon; a saját folyamatfa maradéka korlátos időn belül leáll.
  Invoke-VkCapture (ConvertTo-VkArgv $file $argv) (Get-Location).Path $timeoutSec -NoShell   # shell nélkül: nincs argumentuminjektálás
}
function Git([string[]]$argv, [int]$timeoutSec = 120) { Exec 'git' $argv $timeoutSec }
function Norm-Path([string]$p) {   # git Windows-on C:/… alakot ad; összehasonlítás kis-nagybetű-függetlenül, záró perjel nélkül
  if (-not $p) { return '' }
  try { $f = [IO.Path]::GetFullPath(($p -replace '/', [IO.Path]::DirectorySeparatorChar)) } catch { $f = $p }
  $f = $f.TrimEnd('\', '/'); if ($env:OS -eq 'Windows_NT') { $f.ToLowerInvariant() } else { $f }
}
$vkProc = Join-Path $PSScriptRoot '_vkproc.ps1'
if (-not (Test-Path -LiteralPath $vkProc)) { Write-Host "HIBA: hiányzik a folyamatfelügyelő: $vkProc (a csomag része)"; exit 2 }
. $vkProc
$qeHelper = Join-Path $PSScriptRoot '_quickedit.ps1'
if (Test-Path -LiteralPath $qeHelper) { . $qeHelper } else { function Disable-VkQuickEdit { $null }; function Restore-VkQuickEdit($o) { } }
# F27: a gyermek E2E-futtató életjele (e2e-heartbeat.json) – csendes szakaszban megkülönbözteti a „fut, de nem ír” és a „megállt” állapotot
function Heartbeat-Info([string]$cwd) {
  try {
    $f = Join-Path $cwd '.vk-test-env\e2e-heartbeat.json'; if (-not (Test-Path -LiteralPath $f)) { return '' }
    $age = [int]((Get-Date) - (Get-Item -LiteralPath $f).LastWriteTime).TotalSeconds; $j = Get-Content -LiteralPath $f -Raw -Encoding UTF8 | ConvertFrom-Json
    " · gyermek-életjel $age mp-e ($($j.step), $($j.elapsed) mp)$(if ($age -gt 120) { ' – A GYERMEK NEM FRISSÍT' })"
  } catch { '' }
}
function Invoke-Native([string]$file, [string[]]$argv, [string]$cwd, [int]$timeoutSec, [string]$log, [string]$label) {
  # F28: Job Object-felügyelet (_vkproc.ps1): a határidőt időzítőszál kényszeríti ki – a megjelenítés lassúsága vagy egy
  # blokkoló konzol sem késlelteti; pipe nincs (a gyermek kimenete közvetlenül a naplóba megy, csak NUL + napló öröklődik);
  # a leállítás a teljes SAJÁT folyamatfát éri (unokák, böngészők, szerverek), idegen folyamatot nem.
  $cl = ConvertTo-VkArgv $file $argv   # shell nélkül (CreateProcess): nincs parancsértelmező, nincs argumentuminjektálás
  $script:NativeNext = 30
  $tick = {
    param($el, $lastOut, $lastLine)
    if ($el -ge $script:NativeNext) {
      $script:NativeNext = $el + 30
      if (($el - $lastOut) -ge 30) { Write-Host ("    … {0} fut: {1} mp · nincs új kimenet 30 mp óta · időkorlát {2} mp{3}" -f $label, $el, $timeoutSec, (Heartbeat-Info $cwd)) -ForegroundColor DarkGray }
    }
  }
  $r = Invoke-VkSupervised $label $cl $cwd $log $timeoutSec -OnTick $tick -Prefix '  │' -NoShell
  if ($r.Status -eq 'TIMEOUT') {
    Add-Content -LiteralPath $log -Encoding UTF8 -Value "IDOTULLEPES ($timeoutSec mp) – utolsó kimenet $($r.LastOutSec) mp-nél; leállítás $($r.KillSec) mp alatt, maradék folyamat: $($r.Remaining)"
    Write-Host "    IDŐTÚLLÉPÉS ($label, $timeoutSec mp; utolsó kimenet $($r.LastOutSec) mp-nél; a saját folyamatfa $($r.KillSec) mp alatt leállítva, maradék: $($r.Remaining))" -ForegroundColor Red
  } elseif ($r.Orphans) { Write-Host "    (${label}: a fő folyamat után $($r.Orphans) saját árva folyamat leállítva)" -ForegroundColor DarkGray }
  return $r.ExitCode
}
# ── v3 worktree-biztonság ────────────────────────────────────────────────────────────────────────────────────────
# Elvek: (1) globális `git worktree prune` SOHA – csak a saját, igazolt admin-bejegyzés törlődik; (2) törlés csak érvényes,
# kettős tulajdonosi markerrel (repo .vk-test-env\wt-master.owner.json + worktree .vk-test-env\master-owner.json, azonos
# véletlen token, repo- és worktree-útvonal, runner-azonosító, admin-könyvtár); (3) zárolás feloldása csak a saját tokenű,
# halott folyamathoz (vagy ehhez a futáshoz) tartozó zárnál, aktív használat nélkül; (4) cmd.exe nincs – junction
# New-Item -ItemType Junction-nel, bontás [IO.Directory]::Delete(nem rekurzív) a cél ellenőrzése után; (5) a repo HEAD-je,
# állapota, node_modules-a és minden más worktree regisztrációja a művelet előtt és után azonos; (6) egy repón egy runner.
$script:RunnerId = 'vk-master-runner/3'
function Canon([string]$p) { ([IO.Path]::GetFullPath(($p -replace '/', [IO.Path]::DirectorySeparatorChar))).TrimEnd('\', '/') }
function Test-Reparse($path) { (Test-Path -LiteralPath $path) -and ((Get-Item -LiteralPath $path -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) }
function Assert-SafePath([string]$path) {
  if (-not [IO.Path]::IsPathRooted($path)) { throw "nem abszolút útvonal: $path" }
  if ($path -match '(^|[\\/])\.{1,2}([\\/]|$)') { throw "nem kanonikus útvonal (. / ..): $path" }
  if ($path -match '[\x00-\x1f"%^&|<>!*?]') { throw "nem biztonságos karakter az útvonalban: $path" }
  $d = Canon $path
  while ($d) {
    if ($d -match '^[A-Za-z]:$') { break }   # meghajtógyökér (a „C:” önmagában az aktuális könyvtárat jelentené)
    if ((Test-Path -LiteralPath $d) -and (Test-Reparse $d)) { throw "reparse point (junction/link) az útvonalban: $d" }
    $parent = Split-Path -Path $d -Parent
    if (-not $parent -or $parent -eq $d) { break }; $d = $parent.TrimEnd('\', '/'); if (-not $d) { break }
  }
}
function Get-AllWorktrees($repo) {
  $r = Git @('-C', $repo, 'worktree', 'list', '--porcelain')
  if ($r.Code -ne 0) { throw "git worktree list sikertelen: $($r.Err.Trim())" }
  $list = New-Object System.Collections.ArrayList; $cur = $null
  foreach ($line in (($r.Out -replace "`r", '') -split "`n")) {
    if ($line -like 'worktree *') { $cur = [pscustomobject]@{ Path = $line.Substring(9); Head = ''; Locked = $false; LockReason = ''; Prunable = $false }; [void]$list.Add($cur) }
    elseif ($cur -and $line -like 'HEAD *') { $cur.Head = $line.Substring(5) }
    elseif ($cur -and ($line -eq 'locked' -or $line -like 'locked *')) { $cur.Locked = $true; if ($line.Length -gt 7) { $cur.LockReason = $line.Substring(7) } }
    elseif ($cur -and ($line -eq 'prunable' -or $line -like 'prunable *')) { $cur.Prunable = $true }
  }
  ,$list
}
function Get-WorktreeInfo($repo, $wt) {   # a TÉNYLEGES git-regisztráció (git worktree list --porcelain)
  $target = Norm-Path $wt
  $f = @((Get-AllWorktrees $repo) | Where-Object { (Norm-Path $_.Path) -eq $target })
  $e = if ($f.Count) { $f[0] } else { $null }
  [pscustomobject]@{ Registered = [bool]$e; Exists = (Test-Path -LiteralPath $wt); Head = $(if ($e) { $e.Head } else { '' }); Locked = $(if ($e) { $e.Locked } else { $false }); LockReason = $(if ($e) { $e.LockReason } else { '' }); Prunable = $(if ($e) { $e.Prunable } else { $false }) }
}
function Get-RepoSnapshot($repo, $wt) {   # a repo és MINDEN MÁS worktree állapota (a saját worktree kivételével)
  $h = (Git @('-C', $repo, 'rev-parse', 'HEAD')).Out.Trim(); $b = (Git @('-C', $repo, 'symbolic-ref', '-q', 'HEAD')).Out.Trim()
  $s = (Git @('-C', $repo, 'status', '--porcelain', '--untracked-files=no')).Out.Trim()
  $nm = Join-Path $repo 'node_modules'; $n = if (Test-Path -LiteralPath $nm) { @(Get-ChildItem -LiteralPath $nm -Force -Name).Count } else { -1 }
  $o = @((Get-AllWorktrees $repo) | Where-Object { (Norm-Path $_.Path) -ne (Norm-Path $wt) } | ForEach-Object { "$(Norm-Path $_.Path)|$($_.Head)|$($_.Locked)|$($_.LockReason)" }) -join ';'
  "$h|$b|$s|nm=$n|$o"
}
function Assert-OwnWorktreePath($wt) {   # csak a saját, rögzített helyű worktree-t kezeljük
  if ((Norm-Path $wt) -ne (Norm-Path (Join-Path $script:Base 'wt-master'))) { throw "nem saját worktree-útvonal: $wt" }
}
function Get-OwnerRecordPath { Join-Path $script:Base 'wt-master.owner.json' }
function Get-OwnerMarkerPath($wt) { Join-Path $wt '.vk-test-env\master-owner.json' }
function Get-CommonWorktreesDir($repo) {
  $r = Git @('-C', $repo, 'rev-parse', '--path-format=absolute', '--git-common-dir'); if ($r.Code -ne 0) { throw 'git common dir nem olvasható' }
  Join-Path $r.Out.Trim() 'worktrees'
}
function Write-Owner($repo, $wt, $commit) {
  $gd = Git @('-C', $wt, 'rev-parse', '--absolute-git-dir'); if ($gd.Code -ne 0) { throw 'a worktree admin-könyvtára nem olvasható' }
  $rec = [ordered]@{ schema = 'vk-master-owner/1'; runner = $script:RunnerId; repo = (Canon $repo); worktree = (Canon $wt); admin = (Canon $gd.Out.Trim())
    token = [guid]::NewGuid().ToString('N'); commit = $commit; host = [Environment]::MachineName; created = (Get-Date).ToUniversalTime().ToString('o') }
  $json = $rec | ConvertTo-Json
  New-Item -ItemType Directory -Force -Path (Split-Path (Get-OwnerMarkerPath $wt)) | Out-Null
  [IO.File]::WriteAllText((Get-OwnerRecordPath), $json, $Utf8); [IO.File]::WriteAllText((Get-OwnerMarkerPath $wt), $json, $Utf8)
  [pscustomobject]$rec
}
function Read-OwnerFile($p, $what) {
  if (-not (Test-Path -LiteralPath $p)) { throw "hiányzó tulajdonosi $what – nem igazolt saját munkaterület" }
  try { $o = Get-Content -LiteralPath $p -Raw -Encoding UTF8 | ConvertFrom-Json } catch { throw "hibás tulajdonosi $what (nem JSON)" }
  foreach ($k in 'schema', 'runner', 'repo', 'worktree', 'admin', 'token') { if (-not $o.PSObject.Properties[$k] -or -not "$($o.$k)") { throw "hibás tulajdonosi $what`: hiányzó $k" } }
  $o
}
function Get-Owner($repo, $wt) {   # érvényes, egyező rekord + (ha a worktree létezik) egyező marker; különben kivétel → STOP, törlés nélkül
  $r = Read-OwnerFile (Get-OwnerRecordPath) 'rekord'
  if ($r.schema -ne 'vk-master-owner/1' -or $r.runner -notlike 'vk-master-runner/*') { throw 'eltérő tulajdonosi rekord (séma/runner)' }
  if ($r.token -notmatch '^[0-9a-f]{32}$') { throw 'hibás tulajdonosi token' }
  if ((Norm-Path $r.repo) -ne (Norm-Path $repo) -or (Norm-Path $r.worktree) -ne (Norm-Path $wt)) { throw 'eltérő tulajdonosi rekord (repo/worktree)' }
  if ((Norm-Path (Split-Path $r.admin -Parent)) -ne (Norm-Path (Get-CommonWorktreesDir $repo))) { throw 'a rekord admin-könyvtára nem ennek a repónak a worktrees mappájában van' }
  if (Test-Path -LiteralPath $wt) {
    $m = Read-OwnerFile (Get-OwnerMarkerPath $wt) 'marker'
    if ($m.token -ne $r.token -or (Norm-Path $m.worktree) -ne (Norm-Path $wt) -or (Norm-Path $m.repo) -ne (Norm-Path $repo)) { throw 'a worktree markere eltér a tulajdonosi rekordtól' }
  }
  $r
}
function Test-ProcessAlive([int]$id) { try { $null = Get-Process -Id $id -ErrorAction Stop; $true } catch { $false } }
function Assert-NoActiveUse($wt) {   # más folyamat parancssora/futtatható fájlja nem hivatkozik a worktree-re
  if ($env:OS -ne 'Windows_NT') { return }
  $needle = Canon $wt
  $procs = @(Get-CimInstance Win32_Process -ErrorAction Stop | Where-Object { $_.ProcessId -ne $PID -and ("$($_.CommandLine)".IndexOf($needle, [StringComparison]::OrdinalIgnoreCase) -ge 0 -or "$($_.ExecutablePath)".IndexOf($needle, [StringComparison]::OrdinalIgnoreCase) -ge 0) })
  if ($procs.Count) { throw "aktív folyamat használja a worktree-t: $($procs[0].Name) (PID $($procs[0].ProcessId)) – STOP" }
}
function Lock-Reason($owner) { "vk-master-runner token=$($owner.token) pid=$PID host=$([Environment]::MachineName)" }
function Release-OwnLock($repo, $wt, $owner, $info) {   # csak saját tokenű, nem aktív zár oldható fel
  if (-not $info.Locked) { return }
  if ($info.LockReason -notmatch '^vk-master-runner token=([0-9a-f]{32}) pid=(\d+) host=(\S+)$') { throw "ismeretlen zárolás ('$($info.LockReason)') – STOP" }
  $tok = $Matches[1]; $lp = [int]$Matches[2]; $lh = $Matches[3]
  if ($tok -ne $owner.token) { throw 'más tokenű zárolás – STOP' }
  if ($lh -ne [Environment]::MachineName) { throw "más gép ($lh) zárolása – STOP" }
  if ($lp -ne $PID -and (Test-ProcessAlive $lp)) { throw "aktív zárolás: a zároló folyamat (PID $lp) fut – STOP" }
  Assert-NoActiveUse $wt
  $r = Git @('-C', $repo, 'worktree', 'unlock', $wt); if ($r.Code -ne 0) { throw "worktree unlock sikertelen: $($r.Err.Trim())" }
}
function Lock-OwnWorktree($repo, $wt, $owner) {
  $r = Git @('-C', $repo, 'worktree', 'lock', '--reason', (Lock-Reason $owner), $wt); if ($r.Code -ne 0) { throw "worktree lock sikertelen: $($r.Err.Trim())" }
}
function Get-ReparseTarget($path) { $t = (Get-Item -LiteralPath $path -Force).Target; if ($t -is [array]) { $t = $t[0] }; ("$t" -replace '^\\\\\?\?\\', '' -replace '^\\\?\?\\', '') }
function Remove-Junction($path, $expectedTarget) {
  if (-not (Test-Path -LiteralPath $path)) { return }
  if (-not (Test-Reparse $path)) { throw "$path nem junction (valódi mappa) – nem törlöm, kézi vizsgálat" }
  $t = Get-ReparseTarget $path
  if ((Norm-Path $t) -ne (Norm-Path $expectedTarget)) { throw "a junction célja ($t) nem a várt ($expectedTarget) – nem törlöm" }
  [IO.Directory]::Delete($path, $false)   # csak a hivatkozás törlődik, a cél nem (nem rekurzív)
  if (Test-Path -LiteralPath $path) { throw "a junction nem bontható: $path" }
}
function New-Junction($link, $target) {
  Assert-SafePath $link; Assert-SafePath $target
  if ($env:OS -eq 'Windows_NT') { [void](New-Item -ItemType Junction -Path $link -Target $target) } else { [void](New-Item -ItemType SymbolicLink -Path $link -Target $target) }
  if (-not (Test-Reparse $link) -or (Norm-Path (Get-ReparseTarget $link)) -ne (Norm-Path $target)) { throw "a node_modules junction nem a várt célra mutat: $link" }
}
function Remove-OwnAdminEntry($repo, $wt, $owner) {   # célzott „prune”: KIZÁRÓLAG a saját admin-bejegyzés
  $admin = $owner.admin
  Assert-SafePath $admin
  $gdFile = Join-Path $admin 'gitdir'
  if (-not (Test-Path -LiteralPath $gdFile)) { throw 'a saját admin-bejegyzésben nincs gitdir – STOP' }
  $pointed = (Get-Content -LiteralPath $gdFile -Raw -Encoding UTF8).Trim()
  if ((Norm-Path $pointed) -ne (Norm-Path (Join-Path $wt '.git'))) { throw 'az admin-bejegyzés nem a saját worktree-re mutat – STOP' }
  Remove-Item -LiteralPath $admin -Recurse -Force
}
function Get-QuarantineDir {   # adatvesztésmentes karantén: a gitignore-olt .vk-test-env alatt, futásonként egyedi mappa
  if (-not $script:QuarantineDir) { $script:QuarantineDir = Join-Path $script:Base ('quarantine\' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [guid]::NewGuid().ToString('N').Substring(0, 6)) }
  if (-not (Test-Path -LiteralPath $script:QuarantineDir)) { [void](New-Item -ItemType Directory -Path $script:QuarantineDir -Force) }
  Assert-SafePath $script:QuarantineDir
  $script:QuarantineDir
}
function Save-WorktreeChanges($repo, $wt) {
  # v5: bontás előtt a worktree minden módosított és nem követett (nem ignorált) fájlja SHA256-tal a karanténba kerül.
  # node_modules / .next / .vk-test-env ignorált (regenerálható) – nem érinti. Hibás olvasás → STOP, nincs törlés.
  $r = Git @('-C', $wt, 'status', '--porcelain=v1', '-z', '--untracked-files=all') 120
  if ($r.Code -ne 0) { throw "a worktree állapota nem olvasható (git status) – nem bontom: $($r.Err.Trim())" }
  $items = @("$($r.Out)" -split "`0" | Where-Object { $_ })
  $files = @(); $skipNext = $false
  foreach ($e in $items) {
    if ($skipNext) { $skipNext = $false; continue }
    if ($e.Length -lt 4) { continue }
    $x = $e.Substring(0, 2); $rel = $e.Substring(3)
    if ($x[0] -eq 'R' -or $x[0] -eq 'C') { $skipNext = $true }      # -z: átnevezésnél a régi név külön elem
    if ($x -match 'D') { continue }                                  # törölt fájl: nincs mit menteni
    $src = Join-Path $wt $rel
    if (Test-Path -LiteralPath $src -PathType Leaf) { $files += $rel }
  }
  if (-not $files.Count) { return 0 }
  $q = Join-Path (Get-QuarantineDir) 'worktree-changes'
  $manifest = @()
  foreach ($rel in $files) {
    $src = Join-Path $wt $rel; $dst = Join-Path $q $rel
    [void](New-Item -ItemType Directory -Path (Split-Path $dst) -Force)
    Copy-Item -LiteralPath $src -Destination $dst -Force
    $h1 = (Get-FileHash -LiteralPath $src -Algorithm SHA256).Hash; $h2 = (Get-FileHash -LiteralPath $dst -Algorithm SHA256).Hash
    if ($h1 -ne $h2) { throw "karantén-másolat eltér: $rel – nem bontom" }
    $manifest += [pscustomobject]@{ path = $rel; sha256 = $h1 }
  }
  [IO.File]::WriteAllText((Join-Path $q 'MANIFEST.json'), ($manifest | ConvertTo-Json -Depth 3), $Utf8Bom)
  $script:Quarantined += "worktree-változások: $($files.Count) fájl → $q"
  $files.Count
}
function Clear-WorktreeDeps($repo, $wt) {
  # v5: a worktree node_modules-a háromféle lehet:
  #   - junction/link (v3)  → csak a hivatkozás bontódik, ha a célja a repó node_modules-a (Remove-Junction);
  #   - valódi mappa, tiszta npm-telepítés (.package-lock.json, nincs benne reparse point) → regenerálható, törölhető;
  #   - valódi mappa, ismeretlen tartalommal (nincs .package-lock.json vagy van benne junction/link) → ÁTNEVEZÉS a karanténba
  #     (ugyanazon a köteten, adatvesztés nélkül), semmi nem törlődik. A repó node_modules-át egyik ág sem érinti.
  $nm = Join-Path $wt 'node_modules'
  if (-not (Test-Path -LiteralPath $nm)) { return 'nincs' }
  if (Test-Reparse $nm) { Remove-Junction $nm (Join-Path $repo 'node_modules'); return 'junction bontva' }
  $rp = @(Get-ChildItem -LiteralPath $nm -Recurse -Force -Attributes ReparsePoint -ErrorAction SilentlyContinue | Select-Object -First 1)
  $clean = (Test-Path -LiteralPath (Join-Path $nm '.package-lock.json') -PathType Leaf) -and -not $rp.Count
  if ($clean) {
    Remove-Item -LiteralPath $nm -Recurse -Force
    if (Test-Path -LiteralPath $nm) { throw "a saját node_modules nem törölhető: $nm" }
    $script:Quarantined += 'régi saját node_modules (tiszta npm-telepítés): törölve, a lockfile-ból újraépül'
    return 'npm-telepítés törölve'
  }
  $dst = Join-Path (Get-QuarantineDir) 'node_modules'
  [IO.Directory]::Move($nm, $dst)
  if ((Test-Path -LiteralPath $nm) -or -not (Test-Path -LiteralPath $dst)) { throw "a node_modules karanténba helyezése nem sikerült: $nm" }
  $why = if ($rp.Count) { "reparse point: $($rp[0].FullName.Substring($nm.Length))" } else { 'nincs .package-lock.json' }
  $script:Quarantined += "ismeretlen tartalmú node_modules ($why) → karantén: $dst"
  'karanténba helyezve'
}
function Remove-Worktree($repo, $wt) {
  Assert-OwnWorktreePath $wt; Assert-SafePath $repo; Assert-SafePath $wt
  $i = Get-WorktreeInfo $repo $wt
  if (-not $i.Registered -and -not $i.Exists) { return }          # nincs mit takarítani
  $o = Get-Owner $repo $wt                                         # hiányzó/hibás/eltérő marker → kivétel, semmi nem törlődik
  $before = Get-RepoSnapshot $repo $wt
  if ($i.Registered) { Release-OwnLock $repo $wt $o $i }
  Assert-NoActiveUse $wt
  if ($i.Exists) { [void](Save-WorktreeChanges $repo $wt); [void](Clear-WorktreeDeps $repo $wt) }
  if ($i.Registered -and $i.Exists) {
    $r = Git @('-C', $repo, 'worktree', 'remove', '--force', $wt) 300; if ($r.Code -ne 0) { throw "git worktree remove sikertelen: $($r.Err.Trim())" }
  } elseif ($i.Registered) { Remove-OwnAdminEntry $repo $wt $o }   # nem létező, de regisztrált saját worktree
  if (Test-Path -LiteralPath $wt) {                                # létező, nem regisztrált – a marker fent igazolva
    $rp = @(Get-ChildItem -LiteralPath $wt -Recurse -Force -Attributes ReparsePoint -ErrorAction SilentlyContinue)
    if ($rp.Count) { throw "a(z) $wt alatt ismeretlen junction/link maradt: $($rp[0].FullName) – nem törlöm" }
    Remove-Item -LiteralPath $wt -Recurse -Force
  }
  $after = Get-WorktreeInfo $repo $wt
  if ($after.Registered -or $after.Exists) { throw "a worktree takarítása nem teljes (regisztrált: $($after.Registered), létezik: $($after.Exists))" }
  if ((Get-RepoSnapshot $repo $wt) -ne $before) { throw 'a repo vagy egy másik worktree állapota megváltozott – STOP' }
  Remove-Item -LiteralPath (Get-OwnerRecordPath) -Force
}
function New-Worktree($repo, $wt, $commit) {
  Assert-OwnWorktreePath $wt; Assert-SafePath $repo; Assert-SafePath $wt
  $before = Get-RepoSnapshot $repo $wt
  $r = Git @('-C', $repo, 'worktree', 'add', '--detach', $wt, $commit) 300; if ($r.Code -ne 0) { throw "git worktree add sikertelen: $($r.Err.Trim())" }
  $i = Get-WorktreeInfo $repo $wt
  if (-not ($i.Registered -and $i.Exists -and $i.Head -eq $commit)) { throw 'az új worktree nem a várt állapotú' }
  $o = Write-Owner $repo $wt $commit
  Lock-OwnWorktree $repo $wt $o
  if ((Get-RepoSnapshot $repo $wt) -ne $before) { throw 'a repo vagy egy másik worktree állapota megváltozott – STOP' }
  $o
}
function Resume-Worktree($repo, $wt, $commit) {   # folytatás: érvényes marker, azonos commit, saját (nem junction) node_modules, saját nem aktív zár
  Assert-OwnWorktreePath $wt; Assert-SafePath $repo; Assert-SafePath $wt
  $i = Get-WorktreeInfo $repo $wt
  if (-not ($i.Registered -and $i.Exists -and -not $i.Prunable -and $i.Head -eq $commit)) { return $null }
  $o = Get-Owner $repo $wt
  $nm = Join-Path $wt 'node_modules'
  # v4: a worktree saját, izolált node_modules-szal fut (npm ci). Régi (v3) junction → nincs folytatás; a Remove-Worktree
  # a junctiont a cél ellenőrzése után, a célt érintetlenül hagyva bontja.
  if (Test-Reparse $nm) { return $null }
  Release-OwnLock $repo $wt $o $i
  Lock-OwnWorktree $repo $wt $o
  $o
}
function Get-UatRequiredSteps { @('F8.4 v0.6 csomag valódi forrásokból', 'E2E: F8.4 valodi v0.6 csomag: import dry-run (helyi DB)', 'E2E: E2E referenciaadat (tenyleges csomag)', 'E2E: E2E referenciaadat (valodi v0.6 csomag: import + funkcionalis)') }
function Test-UatGate($wt) {
  $mr = Join-Path $script:Base 'master-report.json'
  if (-not (Test-Path -LiteralPath $mr)) { return 'nincs korábbi teljes automatizált futás (master-report.json)' }
  $j = $null; try { $j = Get-Content -LiteralPath $mr -Raw -Encoding UTF8 | ConvertFrom-Json } catch { return 'olvashatatlan master-report.json' }
  if ("$($j.commit)" -ne $ExpectedHead) { return "a legutóbbi teljes futás más commitra vonatkozik ($($j.commit))" }
  # F31: elfogadási alap a teljes futás (PASS) VAGY a gyors kiadási kapu (FAST_GATE_PASS) – mindkettő azonos commiton;
  # REUSED = bizonyítékkal átvett PASS; CLEANUP_FAIL = külön lezárási jelzés; OUT_OF_SCOPE csak gyors kapunál megengedett
  $fastBase = (@($j.PSObject.Properties.Name) -contains 'mode') -and "$($j.mode)" -eq 'FAST_RELEASE_GATE'   # régi (mode nélküli) jelentés: teljes mód (Set-StrictMode)
  $okSt = @('PASS', 'REUSED', 'CLEANUP_FAIL'); if ($fastBase) { $okSt += 'OUT_OF_SCOPE' }
  $bad = @($j.results | Where-Object { $_.status -notin $okSt -and $_.name -notlike 'UAT*' })
  if ("$($j.overall)" -ne $(if ($fastBase) { 'FAST_GATE_PASS' } else { 'PASS' }) -or $bad.Count) { return "a teljes futás nem PASS (nem PASS lépés: $($bad.Count); pl. $(if ($bad.Count) { $bad[0].name + ' = ' + $bad[0].status } else { $j.overall }))" }
  $fz = Join-Path $wt 'docs\vedett-karrier\release\RC_FREEZE.json'
  if (-not (Test-Path -LiteralPath $fz)) { return 'nincs befagyasztott Release Candidate (RC_FREEZE.json hiányzik)' }
  $f = $null; try { $f = Get-Content -LiteralPath $fz -Raw -Encoding UTF8 | ConvertFrom-Json } catch { return 'olvashatatlan RC_FREEZE.json' }
  if ("$($f.status)" -ne 'FROZEN_RC') { return "az RC_FREEZE.json állapota nem FROZEN_RC ($($f.status))" }
  if (@($f.open_critical_items).Count) { return "nyitott kritikus tétel: $(@($f.open_critical_items)[0])" }
  # a referenciaadatok technikai feldolgozását UGYANENNEK a futásnak a tényleges lépései igazolják (nem a commitolt fájl):
  # valódi v0.6 csomag előállítása, importja a helyi DB-be és a tényleges csomag funkcionális E2E-je – mind PASS
  $int = @($j.results | Where-Object { "$($_.name)" -eq 'Belső eredmények (minden tesztcsoport)' } | Select-Object -Last 1)
  if (-not $int.Count -or "$($int[0].status)" -ne 'PASS') { return "a tesztcsoportok belső eredménye nem PASS vagy hiányzik ($(if ($int.Count) { $int[0].status } else { 'nincs' }))" }
  if ($fastBase) { return '' }   # gyors kapu: a referenciaadat-feldolgozás OUT_OF_SCOPE (az UAT-jegyzőkönyv ezt jelzi); a teljes mód követeli
  foreach ($req in (Get-UatRequiredSteps)) {
    $hit = @($j.results | Where-Object { "$($_.name)" -eq $req } | Select-Object -Last 1)
    if (-not $hit.Count) { return "a referenciaadatok technikai feldolgozása nincs igazolva – hiányzó lépés: $req" }
    if ("$($hit[0].status)" -ne 'PASS') { return "a referenciaadatok technikai feldolgozása nincs igazolva – $req = $($hit[0].status)" }
  }
  return ''
}
function Open-RunLock($base) {   # kizárólagos fájlzár: egy repón egyszerre egy runner (a folyamat végén az OS elengedi)
  try { [IO.File]::Open((Join-Path $base 'master-runner.lock'), [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None) }
  catch { throw 'egy másik master runner már fut ezen a repón (master-runner.lock foglalt) – STOP' }
}
function Last-Match($log, $pattern) { $m = Select-String -Path $log -Pattern $pattern -ErrorAction SilentlyContinue | Select-Object -Last 1; if ($m) { $m.Line.Trim() } else { '' } }
function Save-Checkpoint { [IO.File]::WriteAllText($script:Ckpt, (@{ head = $ExpectedHead; done = @($script:Done) } | ConvertTo-Json), $Utf8) }
function Checkpointed([string]$name, [scriptblock]$body) {
  if ($script:Done -contains $name) { Add-Result $name 'PASS' 'korábbi futásból (azonos commit, ellenőrzőpont) – nem ismételve'; return }
  $st = & $body
  if ($st -eq 'PASS') { $script:Done += $name; Save-Checkpoint }
}
$script:RunId = [guid]::NewGuid().ToString('N'); $script:RunStart = Get-Date; $nmRepoBefore = -1; $Wt = $null; $script:Sources = @(); $script:V06 = $null
function Get-OwnResources {
  # CSAK a saját erőforrások: a saját Supabase-projekt (project_id vk-karrier-parity) konténerei és a worktree-ben futó folyamatok
  $c = Exec 'docker' @('ps', '-a', '--filter', 'label=com.supabase.cli.project=vk-karrier-parity', '--format', '{{.Names}}={{.State}}') 30
  $cont = if ($c.Code -eq 0) { @("$($c.Out)" -split "`r?`n" | Where-Object { $_ }) } else { @("docker ps sikertelen (kód $($c.Code))") }
  $procs = @()
  try { if ($Wt) { $wl = (Norm-Path $Wt); $procs = @(Get-CimInstance Win32_Process -ErrorAction Stop | Where-Object { $_.ProcessId -ne $PID -and "$($_.CommandLine)".ToLowerInvariant().Contains($wl) } | ForEach-Object { "$($_.Name)#$($_.ProcessId)" }) } } catch { $procs = @('folyamatlista nem olvasható') }
  [pscustomobject]@{ Containers = $cont; Processes = $procs }
}
# F31: nem PASS, nem is FAIL állapotok. A NOT_RUN mindig blokkol; az OUT_OF_SCOPE csak a -Fast módban megengedett (ott a gyors kapu
# definíciója), teljes módban blokkol. A CLEANUP_FAIL külön jelzés (az üzleti eredményt nem írja felül), nem blokkol.
function Get-BlockingStatuses { $b = @('BLOCKED', 'BLOCKED_DEPENDENCY', 'SKIP', 'NOT_RUN', 'INTERRUPTED'); if (-not $Fast) { $b += 'OUT_OF_SCOPE' }; $b }
function Get-Overall([int]$fails, [int]$blk) { if ($fails) { 'FAIL' } elseif ($blk) { 'NEM TELJES (BLOCKED/SKIP/NOT_RUN – nem PASS)' } elseif ($Uat) { 'PASS' } elseif ($Fast) { 'FAST_GATE_PASS' } else { 'PASS' } }
function Write-Report {
  $fails = @($results | Where-Object { $_.Status -eq 'FAIL' }).Count
  $blk = @($results | Where-Object { $_.Status -in (Get-BlockingStatuses) }).Count
  $pass = @($results | Where-Object { $_.Status -in 'PASS', 'REUSED' }).Count
  $oos = @($results | Where-Object { $_.Status -eq 'OUT_OF_SCOPE' }).Count; $cln = @($results | Where-Object { $_.Status -eq 'CLEANUP_FAIL' }).Count
  $overall = Get-Overall $fails $blk
  $os = try { (Get-CimInstance Win32_OperatingSystem -ErrorAction Stop).Caption + ' ' + (Get-CimInstance Win32_OperatingSystem).Version } catch { [Environment]::OSVersion.VersionString }
  $dv = Exec 'docker' @('version', '--format', '{{.Server.Version}}') 30
  $res = Get-OwnResources
  $nmAfter = if (Test-Path (Join-Path $Repo 'node_modules')) { @(Get-ChildItem -Force (Join-Path $Repo 'node_modules')).Count } else { -1 }
  $lines = @('# Védett Karrier – F8–F15 master runner v5 (natív Windows, helyi)', '',
    "- Commit: $ExpectedHead", "- Futásazonosító: $($script:RunId)", "- Kezdés: $($script:RunStart.ToString('s')) · jelentés: $((Get-Date).ToString('s')) (helyi idő)",
    "- Gép: $env:COMPUTERNAME · $os · PowerShell $($PSVersionTable.PSVersion) · node $((Exec 'node' @('-v')).Out.Trim()) · $((Git @('--version')).Out.Trim()) · Docker $("$($dv.Out)".Trim())",
    '- Bizonyítékkategória: LOCAL-WINDOWS (nem hosztolt; production-bizonyítékként nem fogadható el)', '',
    '| Lépés | Eredmény | Részletek |', '|---|---|---|')
  foreach ($r in $results) { $lines += "| $($r.Name) | $($r.Status) | $($r.Detail -replace '\|', '/') |" }
  $lines += @('', "Összesítés: **$overall** · PASS/REUSED: $pass · FAIL: $fails · BLOCKED/BLOCKED_DEPENDENCY/SKIP/NOT_RUN: $blk (ezek NEM PASS) · OUT_OF_SCOPE: $oos · CLEANUP_FAIL: $cln", '')
  if ($Fast) { $lines += @('> **FAST_RELEASE_GATE** – csak a RELEASE_CRITICAL tesztek és előfeltételeik futottak. Ez NEM teljes regressziós PASS; a teljes regresszió külön mód (a `-Fast` nélkül).', '') }
  if (@($script:Sources).Count) {
    $lines += @('## Referenciaforrások (sources-report.json)', '', '| Forrás | Állapot | SHA256 | Megjegyzés |', '|---|---|---|---|')
    foreach ($x in $script:Sources) { $lines += "| $($x.name) | $($x.status) | $(if ($x.sha256) { $x.sha256 } else { '–' }) | $("$($x.detail)" -replace '\|', '/') |" }
    $lines += ''
  }
  # a technikai eredménytől KÜLÖN: ezeket semmilyen automatizált lépés nem teljesítheti
  $lines += @('## Nem technikai kapuk (külön, automatikusan nem teljesíthetők)', '',
    '- Szakmai (szakértői) validáció: **NINCS** – a futás szintetikus szakértői fiókokkal dolgozik (D3); géppel előállított adat nem minősül szakértőileg validáltnak',
    '- Jogi jóváhagyás (DPIA, adatkezelési tájékoztató, retention-ütemezés, pilot): **NINCS** (D4) – B és C szakasz: NO-GO',
    '- Hosztolt Supabase-bizonyíték: **NINCS** (0 Ft feltétel) – a helyi és CI-bizonyíték nem helyettesíti',
    '- Production: érintetlen (main 0a57e17, production DB, Vercel, Auth, funkciókapuk zárva) – ez a futás nem telepítési engedély', '')
  $lines += @('## Folytatás és saját erőforrások', '',
    "- Ellenőrzőpont (azonos commiton nem ismételt lépések): $(if (@($script:Done).Count) { @($script:Done) -join '; ' } else { 'nincs' }) · újraindítás: ugyanaz a parancs; -Fresh: elölről",
    "- Saját Docker-konténerek (vk-karrier-parity): $(if ($res.Containers.Count) { $res.Containers -join ', ' } else { 'nincs' })",
    "- Saját folyamatok a worktree-ben: $(if ($res.Processes.Count) { $res.Processes -join ', ' } else { 'nincs' })",
    "- Eredeti repó node_modules bejegyzésszáma: előtte $nmRepoBefore · utána $nmAfter ($(if ($nmRepoBefore -eq $nmAfter) { 'változatlan' } else { 'ELTÉR' }))",
    "- Karantén (adatvesztésmentes, .vk-test-env\quarantine): $(if (@($script:Quarantined).Count) { @($script:Quarantined) -join '; ' } else { 'nem volt szükség' })",
    '- Naplók: master-logs\ (relatív a repó .vk-test-env mappájához); E2E: e2e-report.md, master-logs\e2e.log')
  [IO.File]::WriteAllLines((Join-Path $script:Base 'master-report.md'), $lines, $Utf8Bom)
  $j = [ordered]@{ run_id = $script:RunId; commit = $ExpectedHead; mode = $(if ($Uat) { 'UAT' } elseif ($Fast) { 'FAST_RELEASE_GATE' } else { 'FULL' }); started = $script:RunStart.ToString('o'); finished = (Get-Date).ToString('o'); overall = $overall
    results = @($results | ForEach-Object { [ordered]@{ name = $_.Name; status = $_.Status; detail = $_.Detail } }); own_containers = $res.Containers; own_processes = $res.Processes
    repo_node_modules = @{ before = $nmRepoBefore; after = $nmAfter }; quarantine = @($script:Quarantined) }
  [IO.File]::WriteAllText((Join-Path $script:Base 'master-report.json'), ($j | ConvertTo-Json -Depth 5), $Utf8Bom)
}
function Write-Diag {
  # maszkolt diagnosztikai csomag nem PASS futás után: jelentések + naplók (kulcs, jelszó, kapcsolati jelszó maszkolva; credentials/.env soha)
  try {
    $dd = Join-Path $script:Base 'diag'; $stg = Join-Path $dd 'master-stage'; Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $stg
    New-Item -ItemType Directory -Force -Path $stg | Out-Null
    foreach ($f in 'master-report.md', 'master-report.json', 'e2e-report.md', 'sources-report.json', 'reference-resolve.json', 'uat-report.md') { $p = Join-Path $script:Base $f; if (Test-Path -LiteralPath $p) { Copy-Item -LiteralPath $p $stg } }
    if (Test-Path -LiteralPath $Logs) { Copy-Item -Recurse -LiteralPath $Logs (Join-Path $stg 'master-logs') }
    # F25.7: a belső E2E-diagnosztika is (nem csak a master-log kivonata): csoportnaplók, strukturált eredmények,
    # belső összesítés, hibás böngészős tesztek képernyőképei, a saját stack konténerállapota. Privát referenciaforrás,
    # referenciacsomag és annak képernyőképei NEM kerülnek bele.
    if ($Wt -and (Test-Path -LiteralPath $Wt)) {
      $we = Join-Path $Wt '.vk-test-env'; $ws = Join-Path $stg 'e2e-internal'; New-Item -ItemType Directory -Force -Path $ws | Out-Null
      foreach ($f in @(Get-ChildItem -LiteralPath (Join-Path $we 'logs') -File -Filter '*.log' -ErrorAction SilentlyContinue)) { Copy-Item -LiteralPath $f.FullName $ws }
      foreach ($f in 'internal-results.json', 'e2e-report.md', 'f11-f13-db.json', 'karrier-browser-e2e.json') { $p = Join-Path $we $f; if (Test-Path -LiteralPath $p) { Copy-Item -LiteralPath $p $ws } }
      $er = Join-Path $Wt 'e2e-results'
      if (Test-Path -LiteralPath $er) {
        foreach ($f in @(Get-ChildItem -LiteralPath $er -Recurse -File -ErrorAction SilentlyContinue | Where-Object { ($_.Extension -eq '.json' -and $_.Length -lt 5MB) -or ($_.Extension -eq '.png' -and $_.Name -like 'fail-*' -and $_.FullName -notmatch '[\\/]reference') })) {
          $rel = $f.FullName.Substring($er.Length).TrimStart('\', '/'); $dst = Join-Path (Join-Path $ws 'e2e-results') $rel
          New-Item -ItemType Directory -Force -Path (Split-Path $dst) | Out-Null; Copy-Item -LiteralPath $f.FullName $dst
        }
      }
      $cs = New-Object System.Collections.ArrayList
      foreach ($svc in 'db', 'auth', 'kong', 'rest', 'realtime', 'storage', 'studio') {
        $n = "supabase_${svc}_vk-karrier-parity"   # csak a SAJÁT stack, pontos névvel
        $i = Exec 'docker' @('inspect', '-f', '{{.State.Status}} restarts={{.RestartCount}} oom={{.State.OOMKilled}} exit={{.State.ExitCode}} started={{.State.StartedAt}}', $n) 30
        [void]$cs.Add("$n : $(if ($i.Code -eq 0) { "$($i.Out)".Trim() } else { 'nem fut / nincs' })")
        if ($i.Code -eq 0 -and $svc -in 'auth', 'kong', 'rest', 'db') { $l = Exec 'docker' @('logs', '--tail', '300', $n) 60; [IO.File]::WriteAllText((Join-Path $ws "container-$svc.log"), (Mask "$($l.Out)"), $Utf8) }
      }
      $st = Exec 'docker' @('stats', '--no-stream', '--format', '{{.Name}} {{.CPUPerc}} {{.MemUsage}}') 60
      [void]$cs.Add(''); [void]$cs.Add('docker stats (saját stack sorai):'); foreach ($ln in ("$($st.Out)" -split "`n")) { if ($ln -match 'vk-karrier-parity') { [void]$cs.Add($ln.Trim()) } }
      [IO.File]::WriteAllText((Join-Path $ws 'containers.txt'), ($cs -join "`r`n"), $Utf8)
    }
    Get-ChildItem -Recurse -File $stg | Where-Object { $_.Name -like 'credentials*' -or $_.Name -like '.env*' -or $_.Extension -in '.zip', '.heapsnapshot' -or $_.Name -like 'vk-reference-data*' -or $_.Name -like 'vk-skills-description*' } | Remove-Item -Force
    foreach ($f in Get-ChildItem -Recurse -File $stg | Where-Object { $_.Extension -ne '.png' }) { [IO.File]::WriteAllText($f.FullName, (Mask ([IO.File]::ReadAllText($f.FullName))), $Utf8) }
    $zip = Join-Path $dd ("vk-master-diag-" + $ExpectedHead.Substring(0, 7) + '-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.zip')
    Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::CreateFromDirectory($stg, $zip)
    Remove-Item -Recurse -Force $stg; Write-Host "Diagnosztikai csomag (maszkolt): $zip" -ForegroundColor Yellow
  } catch { Write-Host "INFO: a diagnosztikai csomag nem készült el: $($_.Exception.Message)" }
}
function Stop-Run($msg) { Add-Result 'STOP' 'FAIL' $msg; Write-Report; Write-Diag; exit 1 }

if ($ExpectedHead -notmatch '^[0-9a-f]{40}$') { Write-Host 'HIBA: -ExpectedHead 40 jegyű SHA kell'; exit 2 }
$Repo = (Resolve-Path $Repo).Path
$script:Base = Join-Path $Repo '.vk-test-env'; New-Item -ItemType Directory -Force -Path $script:Base | Out-Null
$Logs = Join-Path $script:Base 'master-logs'; New-Item -ItemType Directory -Force -Path $Logs | Out-Null
# F28: az előző futás bizonyítékainak archiválása MINDEN más lépés előtt (a master-report.json, master-logs\e2e.log és a
# csoportnaplók az új futásban felülíródnának). Sértetlenségi SHA256-tal; a döntést az e2e-groups.mjs hozza (ujjlenyomat).
$script:EvArchive = 'nem futott'
try {
  $wtLogsBase = Join-Path (Join-Path $script:Base 'wt-master') '.vk-test-env'
  $ar = Exec 'node' @((Join-Path $PSScriptRoot 'e2e-groups.mjs'), 'archive', "--run-dir=$($script:Base)", "--wt-dir=$wtLogsBase") 120
  $script:EvArchive = "$($ar.Out)$($ar.Err)".Trim()
  Write-Host "Előző futás bizonyítékai: $($script:EvArchive)" -ForegroundColor DarkGray
} catch { $script:EvArchive = "archiválás sikertelen: $($_.Exception.Message)" }
try { $script:RunLock = Open-RunLock $script:Base } catch { Stop-Run $_.Exception.Message }
$script:QeOrig = Disable-VkQuickEdit   # F27: kattintás a konzolablakba ne fagyassza le a futást
$script:Awake = Enable-VkKeepAwake   # F28: a futás alatt ne aludjon el a gép tétlenségből (csak ez a folyamat; visszaáll a végén)
if (-not $script:Awake) { Write-Host 'FIGYELEM: az alvás elleni kérés nem sikerült – a futás alatt ne altasd a gépet' -ForegroundColor Yellow }
$script:Ckpt = Join-Path $script:Base 'master-checkpoint.json'; $script:Done = @()
if (-not $Fresh -and (Test-Path $script:Ckpt)) { try { $c = Get-Content $script:Ckpt -Raw -Encoding UTF8 | ConvertFrom-Json; if ($c.head -eq $ExpectedHead) { $script:Done = @($c.done) } } catch {} }
# tiltólista: semmilyen környezeti változó nem mutathat production vagy a családi tesztprojekt felé
foreach ($v in (Get-ChildItem Env:)) { foreach ($d in $Deny) { if ("$($v.Value)" -match $d) { Stop-Run "a(z) $($v.Name) környezeti változó tiltott projektre mutat ($d) – zárd be ezt az ablakot, és új PowerShellben indítsd" } } }
if (-not (Get-Command git -ErrorAction SilentlyContinue) -or -not (Get-Command node -ErrorAction SilentlyContinue) -or -not (Get-Command docker -ErrorAction SilentlyContinue)) { Stop-Run 'git, node vagy docker hiányzik' }
$nvr = Exec 'node' @('-p', "process.versions.node.split('.')[0]"); $nv = 0; [void][int]::TryParse("$($nvr.Out)".Trim(), [ref]$nv)
if ($nv -lt 22) { Stop-Run "node $nv < 22" }
# F29: az alvásgátlás eredménye a jelentésben (sikertelenség nem érvényteleníti a futást: a felügyelő a felfüggesztést méri,
# és az érintett csoportot INTERRUPTED-ként – nem PASS-ként – rögzíti)
$awakeTxt = if ($script:Awake) { 'alvásgátlás: aktív' } else { 'alvásgátlás: NEM sikerült – felfüggesztés esetén az érintett csoport INTERRUPTED (nem PASS)' }
Add-Result 'előfeltételek' 'PASS' "node $((Exec 'node' @('-v')).Out.Trim()) · $((Git @('--version')).Out.Trim()) · PowerShell $($PSVersionTable.PSVersion) · $awakeTxt"
$st = Git @('-C', $Repo, 'status', '--porcelain', '--untracked-files=no'); if ($st.Code -ne 0) { Stop-Run "git status sikertelen: $($st.Err.Trim())" }
$dirty = $st.Out.Trim()
if ($dirty) { Stop-Run "a repo nem tiszta: $($dirty.Substring(0, [Math]::Min(120, $dirty.Length)))" }

# 1–2. integritás + kiinduló commit
if ($Bundle) {
  $Bundle = (Resolve-Path $Bundle).Path
  if ((Invoke-Native 'git' @('-C', $Repo, 'bundle', 'verify', $Bundle) $Repo 120 (Join-Path $Logs 'bundle-verify.log') 'bundle verify') -ne 0) { Stop-Run 'git bundle verify sikertelen' }
  $rc = Invoke-Native 'git' @('-C', $Repo, 'fetch', $Bundle, "+refs/heads/$($Branch):refs/vk-master/test") $Repo 300 (Join-Path $Logs 'fetch.log') 'fetch'
} else { $rc = Invoke-Native 'git' @('-C', $Repo, 'fetch', 'origin', "+refs/heads/$($Branch):refs/vk-master/test") $Repo 300 (Join-Path $Logs 'fetch.log') 'fetch' }
if ($rc -ne 0) { Stop-Run 'git fetch sikertelen (master-logs\fetch.log)' }
$got = (Git @('-C', $Repo, 'rev-parse', 'refs/vk-master/test')).Out.Trim()
if ($got -ne $ExpectedHead) { Stop-Run "a letöltött ág $got, várt: $ExpectedHead" }
if ((Git @('-C', $Repo, 'merge-base', '--is-ancestor', $ProdBase, $got)).Code -ne 0) { Stop-Run 'a 0a57e17 production commit nem őse' }
Add-Result 'csomag-integritás és kiinduló commit' 'PASS' "$($got.Substring(0,7)), a 0a57e17 őse"

# 3. izolált worktree
$Wt = Join-Path $script:Base 'wt-master'; $own = $null
# Életciklus (v3): folytatás csak érvényes kettős markerrel, azonos commiton, helyes junctionnel és nem aktív saját zárral;
# minden más esetben a Remove-Worktree csak IGAZOLT saját munkaterületet takarít (különben STOP, törlés nélkül).
# v4 – saját, izolált függőségkönyvtár: a megosztott (junction) node_modules-ba az npm írhatott (npm i --no-save → „Removing
# non-directory”), és az ESLint két feloldási utat látott. A worktree ezért saját `npm ci`-t kap (lockfile-paritás: az npm ci
# eltérő package.json/package-lock esetén megáll); a repó node_modules-át semmi nem olvassa és nem írja.
function Get-NpmCli {
  $n = (Get-Command node -ErrorAction Stop).Source
  foreach ($c in @((Join-Path (Split-Path $n) 'node_modules\npm\bin\npm-cli.js'), (Join-Path (Split-Path $n) '..\lib\node_modules\npm\bin\npm-cli.js'))) { if (Test-Path -LiteralPath $c) { return (Resolve-Path -LiteralPath $c).Path } }
  throw 'npm-cli.js nem található a node mellett – STOP'
}
function Install-OwnDeps($wt) {
  $nm = Join-Path $wt 'node_modules'
  if (Test-Reparse $nm) { throw 'a worktree node_modules junction/link – saját telepítés előtt nem bontható automatikusan – STOP' }
  $stamp = Join-Path $wt '.vk-test-env\npm-ci.lock.sha256'
  $lock = (Get-FileHash (Join-Path $wt 'package-lock.json') -Algorithm SHA256).Hash
  if ((Test-Path $nm) -and (Test-Path $stamp) -and ((Get-Content $stamp -Raw).Trim() -eq $lock)) { return 'meglévő saját npm ci (azonos lockfile)' }
  $rc = Invoke-Native 'node' @((Get-NpmCli), 'ci', '--no-audit', '--no-fund') $wt 2400 (Join-Path $Logs 'npm-ci.log') 'npm ci (worktree)'
  if ($rc -ne 0) { throw "npm ci sikertelen (kód $rc) – master-logs\npm-ci.log" }
  if (Test-Reparse $nm) { throw 'npm ci után a node_modules junction – STOP' }
  New-Item -ItemType Directory -Force -Path (Split-Path $stamp) | Out-Null; [IO.File]::WriteAllText($stamp, $lock, $Utf8)
  "saját npm ci (lockfile $($lock.Substring(0,12)))"
}
$nmRepoBefore = if (Test-Path (Join-Path $Repo 'node_modules')) { @(Get-ChildItem -Force (Join-Path $Repo 'node_modules')).Count } else { -1 }
try {
  $own = if ($Fresh) { $null } else { Resume-Worktree $Repo $Wt $got }
  if ($own) { Add-Result 'izolált worktree' 'PASS' 'folytatás: igazolt saját worktree azonos commiton (marker + junction + zár)' }
  else {
    $wi = Get-WorktreeInfo $Repo $Wt
    $why = if (-not $wi.Registered -and -not $wi.Exists) { 'új' } elseif ($wi.Registered -and -not $wi.Exists) { 'nem létező, de regisztrált saját → célzott admin-bejegyzés törlés' } elseif (-not $wi.Registered) { 'létező, nem regisztrált saját könyvtár → törlés' } else { 'saját worktree cseréje (eltérő commit / -Fresh / félbemaradt)' }
    Remove-Worktree $Repo $Wt
    $own = New-Worktree $Repo $Wt $got
    Add-Result 'izolált worktree' 'PASS' "$why · tulajdonosi marker + zár"
  }
  Add-Result 'izolált függőségek (worktree saját node_modules)' 'PASS' (Install-OwnDeps $Wt)
  # a korábbi helyi referenciacsomag (v0.5 JSON) a worktree-ben is elérhető – minden futásnál (folytatáskor is); gitignore-olt másolat
  $refSrc = Join-Path $script:Base 'reference'
  if (Test-Path $refSrc) {
    $refDst = Join-Path $Wt '.vk-test-env\reference'; New-Item -ItemType Directory -Force -Path $refDst | Out-Null
    Get-ChildItem -LiteralPath $refSrc -File | Copy-Item -Destination $refDst -Force
  }
} catch { Stop-Run "worktree: $($_.Exception.Message)" }

# befagyasztott RC: a worktree releváns fájljai bájtra egyeznek az RC_FREEZE.json SHA256-jegyzékével
if (Test-Path -LiteralPath (Join-Path $Wt 'docs\vedett-karrier\release\RC_FREEZE.json')) {
  $log = Join-Path $Logs 'rc-freeze-check.log'
  $rc = Invoke-Native 'node' @('scripts/vk-release/rc-freeze.mjs', '--check') $Wt 120 $log 'RC_FREEZE'
  Add-Result 'RC_FREEZE integritás (fájl-SHA256)' $(if ($rc -eq 0) { 'PASS' } else { 'FAIL' }) "$(Last-Match $log 'RC_FREEZE') · master-logs\rc-freeze-check.log"
}
try {
if ($Uat) {
  # UAT-KAPU (szigorú): csak befagyasztott RC-n és csak akkor, ha UGYANERRE a commitra a teljes automatizált futás
  # minden lépése PASS volt (nincs FAIL, BLOCKED, BLOCKED_DEPENDENCY vagy SKIP), és az RC_FREEZE.json nyitott kritikus tétel nélkül
  # FROZEN_RC. Az UAT nem hibakereső alkalom és nem helyettesíti a fejlesztői tesztelést.
  if ($Explore) {
    # F31: felfedező tulajdonosi kipróbálás – a kapu nem fut; az eredmény SOHA nem elfogadási bizonyíték (NOT_RUN → nem PASS, kilépés 3)
    Add-Result 'UAT-kapu' 'NOT_RUN' 'FELFEDEZŐ mód (-Explore): a kapu kihagyva – ez a kipróbálás NEM elfogadási és NEM release-bizonyíték'
  } else {
    $why = Test-UatGate $Wt
    if ($why) { Add-Result 'UAT-kapu' 'BLOCKED' $why; throw "UAT-kapu zárva: $why" }
    Add-Result 'UAT-kapu' 'PASS' 'befagyasztott RC, azonos commiton teljes PASS vagy FAST_RELEASE_GATE PASS'
  }
  # UAT – egyetlen tulajdonosi elfogadási alkalom: saját stack, migrációk, szintetikus szerepkörök, next start, böngésző.
  # A gyermekfolyamat a konzolt örökli (a kérdések láthatók, a válaszok beírhatók); az automatizált tesztek NEM futnak.
  $q = { param($x) if ($x -match '[\s"]') { '"' + ($x -replace '"', '\"') + '"' } else { $x } }
  $ua = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $Wt 'scripts\vk-test-env\run-e2e-windows.ps1'), '-Uat')
  if ($Fresh) { $ua += '-Fresh' }
  if ($Explore) { $ua += '-Explore' }   # F32.1: elszigetelt, nem biztonsági funkcióhiba mellett is kipróbálható (jelölve, NEM elfogadás)
  $pk = Resolve-UatPackage $script:Base
  Add-Result 'UAT: valódi v0.6 csomag (meglévő, integritás)' $pk.Status $pk.Detail
  if ($pk.Path) { $env:VK_UAT_PACKAGE = $pk.Path } else { Remove-Item Env:VK_UAT_PACKAGE -ErrorAction SilentlyContinue }
  $p = Start-Process -FilePath 'powershell.exe' -ArgumentList (($ua | ForEach-Object { & $q $_ }) -join ' ') -WorkingDirectory $Wt -NoNewWindow -Wait -PassThru
  $ur = Join-Path $Wt '.vk-test-env\uat-report.md'
  if (Test-Path -LiteralPath $ur) {
    # F32: a repó korábbi UAT-jegyzőkönyve (pl. a sikertelen 69467e1-es UAT) NEM íródik felül – időbélyeges néven megmarad
    $dst = Join-Path $script:Base 'uat-report.md'
    if (Test-Path -LiteralPath $dst) {
      $keep = Join-Path $script:Base ("uat-report-{0}.md" -f (Get-Item -LiteralPath $dst).LastWriteTime.ToString('yyyyMMdd-HHmmss'))
      if (Test-Path -LiteralPath $keep) { $keep = $keep -replace '\.md$', ('-' + [guid]::NewGuid().ToString('N').Substring(0, 8) + '.md') }
      Move-Item -LiteralPath $dst -Destination $keep
    }
    Copy-Item -Force -LiteralPath $ur -Destination $dst
  }
  if ($Explore) { Add-Result 'UAT – FELFEDEZŐ kipróbálás (NEM elfogadás)' 'NOT_RUN' "kilépési kód $($p.ExitCode) · visszajelzés: .vk-test-env\uat-report.md · tulajdonosi és technikai elfogadás NEM történt" } else {
  Add-Result 'UAT – tulajdonosi elfogadás (helyi, szintetikus)' $(switch ($p.ExitCode) { 0 { 'PASS' } 3 { 'BLOCKED' } default { 'FAIL' } }) "kilépési kód $($p.ExitCode) · jegyzőkönyv: .vk-test-env\uat-report.md · ez NEM automatizált tesztbizonyíték" }
} else {
  if ($Fast) {
    # F31: FAST_RELEASE_GATE – a referenciaadat-feldolgozás (O*NET, v0.6, lefedettség) REGRESSION/DIAGNOSTIC: ebben a kiadási
    # módban a referenciaadat-import productionben TILOS, így a telepítést nem érinti; a teljes mód változatlanul futtatja
    Add-Result 'Referenciaadat-feldolgozás (O*NET, v0.6, lefedettség)' 'OUT_OF_SCOPE' 'FAST_RELEASE_GATE: REGRESSION – nem futott (nem PASS); a teljes regresszió futtatja'
  } else {
    # 4–5. referenciaforrások: (-FetchOnet) hivatalos O*NET 31.0, majd keresés – az eredeti repó .vk-test-env\reference mappájában is
    $srcDir = Join-Path $script:Base 'reference\sources'
    if ($FetchOnet) {
      $log = Join-Path $Logs 'fetch-onet.log'
      $rc = Invoke-Native 'node' @('scripts/vk-test-env/fetch-onet.mjs', "--dest=$srcDir") $Wt 1800 $log 'O*NET letöltés'
      Add-Result 'F8 O*NET 31.0 hivatalos beszerzés (CC BY 4.0)' $(switch ($rc) { 0 { 'PASS' } 3 { 'BLOCKED' } default { 'FAIL' } }) "$(Last-Match $log 'O\*NET') · master-logs\fetch-onet.log"
    }
    $log = Join-Path $Logs 'sources.log'; $srcRep = Join-Path $script:Base 'sources-report.json'
    $rc = Invoke-Native 'powershell.exe' @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $Wt 'scripts\vk-test-env\find-reference-sources.ps1'), '-RepoRoot', $Repo, '-Report', $srcRep) $Wt 600 $log 'forráskeresés'
    $srcStatus = switch ($rc) { 0 { 'PASS' } 3 { 'BLOCKED' } default { 'FAIL' } }
    Add-Result 'F8 referenciaforrások (keresés + ellenőrzés)' $srcStatus "$(Last-Match $log 'F8 forrásállapot') · master-logs\sources.log"
    $sr = $null; try { $sr = Get-Content $srcRep -Raw -Encoding UTF8 | ConvertFrom-Json } catch {}
    if ($sr) { $script:Sources = @($sr.sources) }
    # 6. v0.6 valódi forrásokból: v0.5 (ZIP vagy feldolgozott JSON) + O*NET 31.0; családok→SOC: crosswalk-v06.json, ennek
    #    hiányában a v0.5 csomag forráskövetéséből (source_occupation_codes – dokumentált forrás, nem kitalált érték)
    if ($sr -and $sr.pipeline_ready) {
      $v05 = @($script:Sources | Where-Object { $_.id -eq 'v05' })[0]; $on = @($script:Sources | Where-Object { $_.id -eq 'onet' })[0]
      $work = Join-Path $script:Base 'reference\v06-work'; New-Item -ItemType Directory -Force -Path $work | Out-Null
      if ($v05.status -eq 'PROCESSED') { $baseJson = $v05.path } else {
        $x = Join-Path $work 'v05'; Expand-Archive -LiteralPath $v05.path -DestinationPath $x -Force
        $baseJson = @(Get-ChildItem $x -Recurse -Filter 'vk-reference-data-v1.json')[0].FullName
      }
      $onetDir = Join-Path $work 'onet31'; Expand-Archive -LiteralPath $on.path -DestinationPath $onetDir -Force
      $od = @(Get-ChildItem $onetDir -Recurse -Filter 'Work Context.txt')[0].DirectoryName
      $env:VK_ONET_DIR = $od   # a worktree-ben futó E2E-futtató is a hivatalos, kibontott O*NET 31.0-t lássa (F25.1)
      # F25.1: valódi O*NET 31.0 forráskompatibilitás (stabil Element ID, 31.0 név, skála, tartomány, horgonyok – minden hiba
      # egyetlen futásban; forras-preflight a pipeline-ban is). FAIL esetén a pipeline úgyis megállna – a pontos lista a naplóban.
      $log = Join-Path $Logs 'onet-real-compat.log'
      $rcc = Invoke-Native 'node' @('scripts/vk-test-env/onet-real-regression.mjs', "--onet-dir=$od", "--out=$(Join-Path $script:Base 'reference\onet-real-compat.json')") $Wt 600 $log 'O*NET 31.0 forráskompatibilitás'
      Add-Result 'F25.1 O*NET 31.0 forráskompatibilitás (valódi fájl)' $(switch ($rcc) { 0 { 'PASS' } 3 { 'BLOCKED' } default { 'FAIL' } }) "$(Last-Match $log 'FORRÁSKOMPATIBILITÁS|BLOCKED') · master-logs\onet-real-compat.log"
      $cwFile = Join-Path $script:Base 'reference\crosswalk-v06.json'; $cw = if (Test-Path $cwFile) { $cwFile } else { 'from-base' }
      $date = (Get-Date).ToString('yyyy-MM-dd'); $hashes = @(); $rc = 0
      foreach ($k in 1, 2) {   # kétszeri futtatás: bájtazonos kimenet = reprodukálható
        $o = Join-Path $script:Base "reference\v06-out$k"; $log = Join-Path $Logs "v06-$k.log"
        # a pipeline a végső forrásfeloldással kezd (hash, O*NET-provenance, licenc, séma): 3 = BLOCKED pontos okkal, 1 = FAIL
        $rc = Invoke-Native 'node' @('scripts/vk-test-env/reference-pipeline-v06.mjs', "--base=$baseJson", "--onet-dir=$od", "--onet-zip=$($on.path)", "--crosswalk=$cw", '--version=0.6.0', "--date=$date", "--out=$o") $Wt 900 $log "v0.6 pipeline ($k)"
        if ($rc -ne 0) { break }
        $hashes += (Get-FileHash (Join-Path $o 'vk-reference-data-v0.6.0.json') -Algorithm SHA256).Hash
      }
      if ($rc -eq 3) { Add-Result 'F8.4 v0.6 csomag valódi forrásokból' 'BLOCKED' "$(Last-Match $log 'F8 forrásfeloldás') · master-logs\$(Split-Path -Leaf $log)" }
      elseif ($rc -ne 0) { Add-Result 'F8.4 v0.6 csomag valódi forrásokból' 'FAIL' "$(Last-Match $log '(FORRÁS-ELŐELLENŐRZÉS.*FAIL|F8 forrásfeloldás: FAIL|STOP|SCHEMA|hiba)') · master-logs\$(Split-Path -Leaf $log)" }
      elseif ($hashes[0] -ne $hashes[1]) { Add-Result 'F8.4 v0.6 csomag valódi forrásokból' 'FAIL' "nem reprodukálható: $($hashes[0].Substring(0,12)) ≠ $($hashes[1].Substring(0,12))" }
      else {
        $script:V06 = Join-Path $script:Base 'reference\v06-out1\vk-reference-data-v0.6.0.json'
        # a böngészős/DB-lépések a worktree-ben is lássák (gitignore-olt másolat)
        $wtRef = Join-Path $Wt '.vk-test-env\reference\v06-out1'; New-Item -ItemType Directory -Force -Path $wtRef | Out-Null; Copy-Item -Force (Join-Path $script:Base 'reference\v06-out1\*') $wtRef
        Add-Result 'F8.4 v0.6 csomag valódi forrásokból' 'PASS' "vk-reference-data-v0.6.0.json · SHA256 $($hashes[0]) · kétszer futtatva bájtazonos · séma PASS · családok→SOC: $(if ($cw -eq 'from-base') { 'v0.5 forráskövetéséből' } else { 'crosswalk-v06.json' }) · $(Last-Match (Join-Path $Logs 'v06-1.log') 'csomag-sha256') · NEM VALIDÁLT (szakértői validáció szükséges)"
        # lefedettségi jelentés v0.5 → v0.6 (determinisztikus, offline; kimenet: reference\audit-v05-v06)
        $log = Join-Path $Logs 'coverage-v05-v06.log'
        $rc = Invoke-Native 'node' @('scripts/vk-test-env/reference-coverage-audit.mjs', '--compare', "--v05=$baseJson", "--v06=$($script:V06)", "--out=$(Join-Path $script:Base 'reference\audit-v05-v06')") $Wt 600 $log 'lefedettség v0.5→v0.6'
        Add-Result 'F8 lefedettségi jelentés v0.5 → v0.6' $(switch ($rc) { 0 { 'PASS' } 3 { 'BLOCKED' } default { 'FAIL' } }) "$(Last-Match $log 'LEFEDETTSÉG|BLOCKED') · master-logs\coverage-v05-v06.log"
      }
    } else {
      # pontos, tulajdonosnak érthető ok a Node-oldali forrásfeloldásból (hiányzó forrás → BLOCKED, sérült → FAIL; hamis PASS nincs)
      $v05 = @($script:Sources | Where-Object { $_.id -eq 'v05' -and $_.path })[0]; $on = @($script:Sources | Where-Object { $_.id -eq 'onet' -and $_.path })[0]
      $ra = @('scripts/vk-test-env/reference-pipeline-v06.mjs', '--resolve-sources', "--report=$(Join-Path $script:Base 'reference-resolve.json')")
      if ($v05) { $ra += $(if ($v05.path -like '*.zip') { "--base-zip=$($v05.path)" } else { "--base=$($v05.path)" }) }
      if ($on) { $ra += "--onet-zip=$($on.path)" }
      $log = Join-Path $Logs 'resolve-sources.log'
      $rc = Invoke-Native 'node' $ra $Wt 300 $log 'forrásfeloldás'
      $why = Last-Match $log 'F8 forrásfeloldás'; if ($rc -eq 0) { $why = "a forráskereső nem jelölte használhatónak a bemenetet (lásd sources-report.json) · $why" } elseif (-not $why) { $why = 'hiányzó vagy hibás bemenet: v0.5 és/vagy O*NET 31.0 – lásd sources-report.json' }
      Add-Result 'F8.4 v0.6 csomag valódi forrásokból' $(if ($rc -eq 1) { 'FAIL' } else { 'BLOCKED' }) "$why · mesterséges érték nem készül · master-logs\resolve-sources.log"
    }

  }
  # unit + TypeScript
  Checkpointed 'Karrier unit-regresszió' {
    $log = Join-Path $Logs 'unit.log'
    # explicit TAP-riporter: a Node 23+ alapértelmezett „spec” kimenetében nincs „# tests” sor (üres részletmező volt)
    # F25.5: a közös manifest futtatója (Linux CI és Windows CI ugyanezt futtatja); 3 = kihagyott teszt → nem PASS
    $rc = Invoke-Native 'node' @('scripts/vk-test-env/unit-run.mjs', "--out=$(Join-Path $Logs 'unit-result.json')") $Wt 1800 $log 'unit'
    $cnt = "$(Last-Match $log '^# tests') $(Last-Match $log '^# pass') $(Last-Match $log '^# fail') $(Last-Match $log '^# skipped')".Trim()
    $st = if ($rc -eq 0 -and (Last-Match $log '^# fail 0')) { 'PASS' } elseif ($rc -eq 3) { 'SKIP' } else { 'FAIL' }
    $bad = @(Select-String -Path $log -Pattern '^\s*not ok \d+ - (.+)$' -ErrorAction SilentlyContinue | ForEach-Object { $_.Matches[0].Groups[1].Value.Trim() } | Where-Object { $_ -notmatch '\.test\.ts$' } | Select-Object -First 8)
    $det = if ($cnt) { $cnt } else { "nincs TAP-összesítés (kilépési kód $rc)" }
    if ($st -eq 'FAIL') { $det += " · sikertelen: $(if ($bad.Count) { $bad -join ' ¦ ' } else { 'lásd napló' })" }
    Add-Result 'Karrier unit-regresszió' $st "$det · master-logs\unit.log"; $st
  }
  if ($Fast) {
    Add-Result 'TypeScript + ESLint (külön lépés)' 'OUT_OF_SCOPE' 'FAST_RELEASE_GATE: a next build (E2E-szakasz) típusellenőrzése és lint-hibaellenőrzése fedi; a külön lépés a teljes módban fut'
  } else {
  Checkpointed 'TypeScript' {
    $log = Join-Path $Logs 'tsc.log'
    $rc = Invoke-Native 'node' @('node_modules/typescript/bin/tsc', '--noEmit', '-p', '.') $Wt 1200 $log 'tsc'
    $st = if ($rc -eq 0) { 'PASS' } else { 'FAIL' }; Add-Result 'TypeScript' $st "kilépési kód $rc"; $st
  }
  Checkpointed 'ESLint (next lint)' {
    # tényleges lint a worktree saját függőségeivel; a .eslintrc.json root:true miatt a szülőrepó konfigurációja nem töltődik
    $log = Join-Path $Logs 'lint.log'
    $rc = Invoke-Native 'node' @('node_modules/next/dist/bin/next', 'lint') $Wt 1200 $log 'lint'
    $errs = @(Select-String -Path $log -Pattern '(\s|^)Error:|was conflicted' -ErrorAction SilentlyContinue).Count
    $warn = @(Select-String -Path $log -Pattern '\sWarning:' -ErrorAction SilentlyContinue).Count
    $st = if ($rc -eq 0 -and $errs -eq 0) { 'PASS' } else { 'FAIL' }
    Add-Result 'ESLint (next lint)' $st "kilépési kód $rc · hiba: $errs · figyelmeztetés: $warn · master-logs\lint.log"; $st
  }
  }
  # F31: Védett Család / Védett Útvonal alapszintű non-regresszió (mindkét módban): production-diff 0 + saját tesztek a production-alapvonalhoz mérve
  $log = Join-Path $Logs 'protected-modules.log'
  $rc = Invoke-Native 'node' @('scripts/vk-release/protected-modules-check.mjs') $Wt 900 $log 'védett modulok'
  Add-Result 'Védett Család + Védett Útvonal érintetlenség' $(if ($rc -eq 0) { 'PASS' } else { 'FAIL' }) "$(Last-Match $log 'VÉDETT MODULOK') · master-logs\protected-modules.log"

  # 7–15. helyi Docker-Supabase + build + E2E/axe/CSP – a meglévő futtató (saját ellenőrzőpontjaival)
  $log = Join-Path $Logs 'e2e.log'
  $e2eArgs = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $Wt 'scripts\vk-test-env\run-e2e-windows.ps1'))
  if ($Fresh) { $e2eArgs += '-Fresh' }; if ($Keep) { $e2eArgs += '-Keep' }; if (@($Only).Count) { $e2eArgs += @('-Only', ($Only -join ',')) }; if ($Fast) { $e2eArgs += '-Fast' }
  # F28: a futásazonosítót a master adja (a végső jelentés a gyermek leállítása után is ebből készül); a csoportrekordok és az
  # archivált bizonyítékok a repó .vk-test-env mappájában vannak (a worktree újraépítése nem semmisíti meg őket)
  $script:E2ERunId = [guid]::NewGuid().ToString('N')
  $env:VK_E2E_RUN_ID_IN = $script:E2ERunId; $env:VK_E2E_EVIDENCE_DIR = $script:Base
  try { $rc = Invoke-Native 'powershell.exe' $e2eArgs $Wt $E2ETimeoutSec $log 'helyi stack + E2E' }
  finally { Remove-Item Env:VK_E2E_RUN_ID_IN, Env:VK_E2E_EVIDENCE_DIR -ErrorAction SilentlyContinue }
  # F28: végső csoportjelentés MINDIG (időtúllépés / megszakítás után is): katalógus ∪ csoportrekordok; hiányzó = NOT_RUN
  $fr = Exec 'node' @((Join-Path $Wt 'scripts\vk-test-env\e2e-groups.mjs'), 'report', "--dir=$($script:Base)", "--run-id=$($script:E2ERunId)", "--out=$(Join-Path $script:Base 'e2e-final.json')", "--md=$(Join-Path $script:Base 'e2e-final.md')") 120
  $finLine = "$($fr.Out)".Trim()
  Add-Result 'E2E végső csoportjelentés (katalógus, NOT_RUN is)' $(if ($fr.Code -eq 0) { 'PASS' } else { 'FAIL' }) "$finLine · e2e-final.md · előző futás: $($script:EvArchive)"
  if ($rc -eq 124) { Add-Result 'helyi stack + E2E (időkorlát)' 'FAIL' "a teljes E2E-szakasz $E2ETimeoutSec mp után leállítva (saját folyamatfa); a kész csoportok bizonyítéka megmaradt – újraindításkor folytatódik" }
  $rep = Join-Path $Wt '.vk-test-env\e2e-report.md'
  if (Test-Path $rep) {
    Copy-Item -Force $rep (Join-Path $script:Base 'e2e-report.md')
    foreach ($row in (Get-Content $rep -Encoding UTF8 | Where-Object { $_ -match '^\| (?!Lépés|---)' })) {
      $c = $row.Trim('|').Split('|'); if ($c.Count -ge 2) { $s = $c[1].Trim(); $st = if ($s -match '^PASS') { 'PASS' } elseif ($s -match '^REUSED') { 'REUSED' } elseif ($s -match '^OUT_OF_SCOPE') { 'OUT_OF_SCOPE' } elseif ($s -match '^NOT_RUN') { 'NOT_RUN' } elseif ($s -match '^INTERRUPTED') { 'INTERRUPTED' } elseif ($s -match '^UAT mód') { 'UAT_MODE' } elseif ($s -match '^SKIP') { 'SKIP' } elseif ($s -match '^BLOCKED_DEPENDENCY') { 'BLOCKED_DEPENDENCY' } elseif ($s -match '^BLOCKED') { 'BLOCKED' } else { 'FAIL' }; Add-Result ('E2E: ' + $c[0].Trim()) $st $s; if ($s -match 'CLEANUP_FAIL') { Add-Result ('E2E cleanup: ' + $c[0].Trim()) 'CLEANUP_FAIL' 'lezárási időkorlát – a fenti üzleti eredmény megőrizve; a saját folyamatfát a futtató zárta le' } }
    }
    foreach ($j in 'karrier-browser-e2e.json', 'f11-f13-db.json', 'internal-results.json') { $p = Join-Path $Wt ".vk-test-env\$j"; if (Test-Path $p) { Copy-Item -Force $p (Join-Path $script:Base $j) } }
    # F25.5: a tesztcsoportok BELSŐ FAIL/SKIP/BLOCKED eredményei külön, kötelező lépésként (a futtatói PASS ezt nem fedheti el)
    $ir = Join-Path $Wt '.vk-test-env\internal-results.json'; $irj = $null
    if (Test-Path -LiteralPath $ir) { try { $irj = Get-Content -LiteralPath $ir -Raw -Encoding UTF8 | ConvertFrom-Json } catch {} }
    if ($null -eq $irj) { Add-Result 'Belső eredmények (minden tesztcsoport)' 'FAIL' 'nincs/olvashatatlan internal-results.json – a belső eredmény ismeretlen' }
    else {
      $t = $irj.totals; $det = "$($t.pass) PASS, $($t.fail) FAIL, $($t.skip) SKIP, $($t.blocked) BLOCKED, $($t.na) N/A · internal-results.json"
      if (@($irj.failing).Count) { $det += " · belső FAIL: $(@($irj.failing) -join ', ')" }
      if (@($irj.skipping).Count) { $det += " · belső SKIP: $(@($irj.skipping) -join ', ')" }
      Add-Result 'Belső eredmények (minden tesztcsoport)' $(if ("$($irj.status)" -eq 'PASS') { 'PASS' } elseif ("$($irj.status)" -eq 'SKIP') { 'SKIP' } else { 'FAIL' }) $det
    }
  } else { Add-Result 'helyi stack + E2E' 'FAIL' "nincs e2e-report.md (kilépési kód $rc) – master-logs\e2e.log" }
  if ($rc -notin 0, 3 -and -not @($results | Where-Object { ($_.Name -like 'E2E:*' -or $_.Name -eq 'helyi stack + E2E') -and $_.Status -eq 'FAIL' }).Count) { Add-Result 'helyi stack + E2E (kilépési kód)' 'FAIL' "kód $rc · master-logs\e2e.log" }
}   # -Uat else
} finally {
  Restore-VkQuickEdit $script:QeOrig; Disable-VkKeepAwake
  # a jelentések a repo .vk-test-env mappájában maradnak; a worktree-t (és csak a saját junctiont) bontjuk
  # hiba esetén a worktree (benne a saját stack munkakönyvtára) a folytatáshoz megmarad
  try {
    if (-not $Keep -and -not @($results | Where-Object { $_.Status -eq 'FAIL' }).Count) { Remove-Worktree $Repo $Wt }
    elseif ($own) { Release-OwnLock $Repo $Wt $own (Get-WorktreeInfo $Repo $Wt) }   # megmarad a folytatáshoz, a saját zár feloldva
  } catch { Add-Result 'worktree bontása' 'FAIL' $_.Exception.Message }
  Write-Report
}
# az eredeti repó node_modules-a nem változhatott (a worktree saját függőségekkel fut)
$nmEnd = if (Test-Path (Join-Path $Repo 'node_modules')) { @(Get-ChildItem -Force (Join-Path $Repo 'node_modules')).Count } else { -1 }
if ($nmEnd -ne $nmRepoBefore) { Add-Result 'eredeti repó node_modules érintetlen' 'FAIL' "bejegyzésszám $nmRepoBefore → $nmEnd"; Write-Report }
$fails = @($results | Where-Object { $_.Status -eq 'FAIL' }).Count
$blk = @($results | Where-Object { $_.Status -in (Get-BlockingStatuses) }).Count
Write-Host ''
if ($fails -or $blk) { Write-Diag }
if ($fails) { Write-Host "ÖSSZESÍTÉS: FAIL ($fails) – jelentés: $(Join-Path $script:Base 'master-report.md')" -ForegroundColor Red; exit 1 }
if ($blk) { Write-Host "ÖSSZESÍTÉS: NEM TELJES – nincs FAIL, de $blk lépés BLOCKED/SKIP (nem PASS) – jelentés: $(Join-Path $script:Base 'master-report.md')" -ForegroundColor Yellow; exit 3 }
if ($Fast) { Write-Host "ÖSSZESÍTÉS: FAST_RELEASE_GATE PASS (NEM teljes regresszió) – jelentés: $(Join-Path $script:Base 'master-report.md')" -ForegroundColor Green }
else { Write-Host "ÖSSZESÍTÉS: minden lépés PASS – jelentés: $(Join-Path $script:Base 'master-report.md')" -ForegroundColor Green }
exit 0
