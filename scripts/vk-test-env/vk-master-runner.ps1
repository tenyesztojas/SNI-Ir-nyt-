<#
Védett Karrier – EGYSÉGES F8–F15 MASTER RUNNER (natív Windows PowerShell 5.1, WSL nélkül; csak helyi erőforrások).
  powershell -NoProfile -ExecutionPolicy Bypass -File .\vk-master-runner.ps1 -Repo "C:\...\0624_karrier_parity_1216" -ExpectedHead <40 jegyű SHA> [-Bundle .\vk-f8-f15.bundle] [-Fresh] [-Keep]
Lépések (mindegyik időkorláttal, 30 mp-es életjellel, ellenőrzőponttal; azonos commiton a kész lépést nem ismétli, -Fresh: elölről):
   1. csomag-integritás (bundle verify)       2. kiinduló commit (= -ExpectedHead, a 0a57e17 production commit őse)
   3. izolált git worktree (a felhasználó munkakönyvtára és ága változatlan; node_modules junction csak azonos lockfile mellett)
   4. referenciaforrások keresése (find-reference-sources.ps1)   5. forrásellenőrzés (méret/SHA256/ZIP/PDF)
   6. v0.6 csomag valódi forrásokból – csak ha minden bemenet megvan; különben BLOCKED (nem SKIP, nem PASS)
   7–15. run-e2e-windows.ps1 VÁLTOZATLAN folyamata a worktree-ben: saját Docker-Supabase (project_id vk-karrier-parity), migrációk,
       szintetikus fiókok, PostgREST/RLS, next build + next start, E2E (Edge), F11–F13 DB/RLS, F9–F12 böngészős E2E valódi CSS-sel,
       axe lábléccel, CSP-smoke; jelentések; a végén CSAK a saját stack leállítása (-Keep: fut tovább).
   + unit-regresszió és TypeScript a worktree-ben.
Biztonság: production (swrhxhbjkrbjrhlcepjb) és a Védett Család tesztprojekt (csyjctsgmmxubibwrapv) tiltólistán – ha bármely
környezeti változó rájuk mutat, STOP. Nincs push, deploy, production DB-írás; más konténerhez/folyamathoz nem nyúl; a naplók maszkoltak.
A Windows-futás eredményét csak a tényleges futás után szabad PASS-nak tekinteni. Kilépés: 0 = nincs FAIL (BLOCKED/SKIP nem PASS).
#>
[CmdletBinding()]
param([Parameter(Mandatory = $true)][string]$Repo, [Parameter(Mandatory = $true)][string]$ExpectedHead, [string]$Bundle = '',
      [string]$Branch = 'claude/wizardly-ritchie-cqikhn', [switch]$Fresh, [switch]$Keep)
Set-StrictMode -Version 2
$ErrorActionPreference = 'Stop'
$Utf8 = New-Object System.Text.UTF8Encoding $false
[Console]::OutputEncoding = $Utf8; $OutputEncoding = $Utf8
$ProdBase = '0a57e17a65cead2ac80b9f82a557ed6786d29d18'
$Deny = @('swrhxhbjkrbjrhlcepjb', 'csyjctsgmmxubibwrapv')
$results = New-Object System.Collections.ArrayList
function Mask([string]$t) { if (-not $t) { return $t }; $t = $t -replace 'eyJ[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{5,}', 'eyJ***'; $t = $t -replace '(postgres(ql)?://[^:/@\s]+:)[^@\s]+@', '$1***@'; $t -replace '(sb_(secret|publishable)_)[A-Za-z0-9_\-]+', '$1***' }
function Add-Result($name, $status, $detail) { [void]$results.Add([pscustomobject]@{ Name = $name; Status = $status; Detail = (Mask "$detail") }); Write-Host ("[{0}] {1,-7} {2} {3}" -f (Get-Date -Format HH:mm:ss), $status, $name, (Mask "$detail")) }
# MINDEN natív parancs ezen megy át (Process API): PS 5.1 alatt az `& exe 2>$null` + ErrorActionPreference=Stop
# a natív stderr-t NativeCommandError-rá alakítja és megszakít (7b2a6d6 Windows-futás: `git worktree remove` nem létező worktree-n).
function Exec([string]$file, [string[]]$argv, [int]$timeoutSec = 120, [string]$Raw = '') {
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $file; $psi.UseShellExecute = $false; $psi.CreateNoWindow = $true
  $psi.RedirectStandardOutput = $true; $psi.RedirectStandardError = $true; $psi.RedirectStandardInput = $true
  # -Raw: a cmd.exe a parancssorát nyersen értelmezi (a \" jelölést nem ismeri) – ott a hívó adja a pontos szöveget
  $psi.Arguments = if ($Raw) { $Raw } else { ($argv | ForEach-Object { if ($_ -eq '' -or $_ -match '[\s"]') { '"' + ($_ -replace '"', '\"') + '"' } else { $_ } }) -join ' ' }
  try { $p = [System.Diagnostics.Process]::Start($psi) } catch { return [pscustomobject]@{ Code = 127; Out = ''; Err = "nem indítható: $file" } }
  $p.StandardInput.Close()
  $o = $p.StandardOutput.ReadToEndAsync(); $e = $p.StandardError.ReadToEndAsync()
  if (-not $p.WaitForExit($timeoutSec * 1000)) { try { $p.Kill() } catch {}; return [pscustomobject]@{ Code = 124; Out = ''; Err = "időtúllépés ($timeoutSec mp): $file" } }
  $p.WaitForExit()
  [pscustomobject]@{ Code = $p.ExitCode; Out = $o.Result; Err = $e.Result }
}
function Git([string[]]$argv, [int]$timeoutSec = 120) { Exec 'git' $argv $timeoutSec }
function Norm-Path([string]$p) {   # git Windows-on C:/… alakot ad; összehasonlítás kis-nagybetű-függetlenül, záró perjel nélkül
  if (-not $p) { return '' }
  try { $f = [IO.Path]::GetFullPath(($p -replace '/', [IO.Path]::DirectorySeparatorChar)) } catch { $f = $p }
  $f = $f.TrimEnd('\', '/'); if ($env:OS -eq 'Windows_NT') { $f.ToLowerInvariant() } else { $f }
}
function Get-WorktreeInfo($repo, $wt) {   # a TÉNYLEGES git-regisztráció (git worktree list --porcelain)
  $r = Git @('-C', $repo, 'worktree', 'list', '--porcelain')
  if ($r.Code -ne 0) { throw "git worktree list sikertelen: $($r.Err.Trim())" }
  $target = Norm-Path $wt; $cur = $null; $found = $null
  foreach ($line in (($r.Out -replace "`r", '') -split "`n")) {
    if ($line -like 'worktree *') { $cur = [pscustomobject]@{ Path = $line.Substring(9); Head = ''; Locked = $false; Prunable = $false }; if ((Norm-Path $cur.Path) -eq $target) { $found = $cur } }
    elseif ($cur -and $line -like 'HEAD *') { $cur.Head = $line.Substring(5) }
    elseif ($cur -and $line -like 'locked*') { $cur.Locked = $true }
    elseif ($cur -and $line -like 'prunable*') { $cur.Prunable = $true }
  }
  [pscustomobject]@{ Registered = [bool]$found; Exists = (Test-Path -LiteralPath $wt); Head = $(if ($found) { $found.Head } else { '' }); Locked = $(if ($found) { $found.Locked } else { $false }); Prunable = $(if ($found) { $found.Prunable } else { $false }) }
}
function Invoke-Native([string]$file, [string[]]$argv, [string]$cwd, [int]$timeoutSec, [string]$log, [string]$label) {
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $file; $psi.WorkingDirectory = $cwd; $psi.UseShellExecute = $false
  $psi.RedirectStandardOutput = $true; $psi.RedirectStandardError = $true; $psi.RedirectStandardInput = $true
  $psi.Arguments = ($argv | ForEach-Object { if ($_ -match '[\s"]') { '"' + ($_ -replace '"', '\"') + '"' } else { $_ } }) -join ' '
  $p = [System.Diagnostics.Process]::Start($psi); $p.StandardInput.Close()
  $outTask = $p.StandardOutput.ReadToEndAsync(); $errTask = $p.StandardError.ReadToEndAsync()
  $sw = [Diagnostics.Stopwatch]::StartNew()
  while (-not $p.WaitForExit(30000)) {
    Write-Host ("    … {0} fut: {1} mp" -f $label, [int]$sw.Elapsed.TotalSeconds)   # életjel
    if ($sw.Elapsed.TotalSeconds -ge $timeoutSec) { [void](Exec 'taskkill.exe' @('/PID', "$($p.Id)", '/T', '/F') 30); [IO.File]::WriteAllText($log, "IDOTULLEPES ($timeoutSec mp)", $Utf8); return 124 }   # csak a saját folyamatfa
  }
  $p.WaitForExit()
  [IO.File]::WriteAllText($log, (Mask ($outTask.Result + "`n--- stderr ---`n" + $errTask.Result)), $Utf8)
  return $p.ExitCode
}
function Test-Reparse($path) { (Test-Path -LiteralPath $path) -and ((Get-Item -LiteralPath $path -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) }
function Remove-Junction($path) {
  # a junction CSAK hivatkozásként törölhető (cmd rmdir); Remove-Item -Recurse PS 5.1 alatt követheti a célt (a repó node_modules-ára)
  if (Test-Reparse $path) { if ($path -match '["%^&|<>]') { throw "nem biztonságos útvonal a cmd.exe-nek: $path" }
    $r = Exec 'cmd.exe' @() 60 "/d /c rmdir `"$path`""; if ($r.Code -ne 0) { throw "a junction nem bontható: $path – $($r.Err.Trim())" } }
  elseif (Test-Path -LiteralPath $path) { throw "$path nem junction (valódi mappa) – nem törlöm, kézi vizsgálat" }
}
function Assert-OwnWorktreePath($wt) {   # csak a saját, rögzített helyű worktree-t kezeljük
  if ((Norm-Path $wt) -ne (Norm-Path (Join-Path $script:Base 'wt-master'))) { throw "nem saját worktree-útvonal: $wt" }
}
function Remove-Worktree($repo, $wt) {
  Assert-OwnWorktreePath $wt
  $i = Get-WorktreeInfo $repo $wt
  if ($i.Exists) {
    $nm = Join-Path $wt 'node_modules'; if (Test-Path -LiteralPath $nm) { Remove-Junction $nm }
  }
  if ($i.Registered -and $i.Locked) { $r = Git @('-C', $repo, 'worktree', 'unlock', $wt); if ($r.Code -ne 0) { throw "worktree unlock sikertelen: $($r.Err.Trim())" } }
  if ($i.Registered -and $i.Exists) {          # létező, regisztrált
    $r = Git @('-C', $repo, 'worktree', 'remove', '--force', $wt) 300
    if ($r.Code -ne 0) { throw "git worktree remove sikertelen: $($r.Err.Trim())" }
  } elseif ($i.Registered) {                   # nem létező, de regisztrált (korábbi megszakítás / kézi törlés)
    $r = Git @('-C', $repo, 'worktree', 'prune'); if ($r.Code -ne 0) { throw "git worktree prune sikertelen: $($r.Err.Trim())" }
  }
  if (Test-Path -LiteralPath $wt) {            # létező, nem (vagy már nem) regisztrált könyvtár
    $rp = @(Get-ChildItem -LiteralPath $wt -Recurse -Force -Attributes ReparsePoint -ErrorAction SilentlyContinue)
    if ($rp.Count) { throw "a(z) $wt alatt ismeretlen junction/link maradt: $($rp[0].FullName) – nem törlöm" }
    Remove-Item -LiteralPath $wt -Recurse -Force
  }
  [void](Git @('-C', $repo, 'worktree', 'prune'))
  $after = Get-WorktreeInfo $repo $wt
  if ($after.Registered -or $after.Exists) { throw "a worktree takarítása nem teljes (regisztrált: $($after.Registered), létezik: $($after.Exists))" }
}
function New-Worktree($repo, $wt, $commit) {
  $r = Git @('-C', $repo, 'worktree', 'add', '--detach', $wt, $commit) 300
  if ($r.Code -ne 0) { throw "git worktree add sikertelen: $($r.Err.Trim())" }
  $i = Get-WorktreeInfo $repo $wt
  if (-not ($i.Registered -and $i.Exists -and $i.Head -eq $commit)) { throw 'az új worktree nem a várt állapotú' }
}
function New-Junction($link, $target) {
  if ("$link$target" -match '["%^&|<>]') { throw "nem biztonságos útvonal a cmd.exe-nek: $link" }
  $r = Exec 'cmd.exe' @() 60 "/d /c mklink /J `"$link`" `"$target`""
  if ($r.Code -ne 0 -or -not (Test-Reparse $link)) { throw "a node_modules junction nem hozható létre: $($r.Err.Trim())" }
}
function Last-Match($log, $pattern) { $m = Select-String -Path $log -Pattern $pattern -ErrorAction SilentlyContinue | Select-Object -Last 1; if ($m) { $m.Line.Trim() } else { '' } }
function Save-Checkpoint { [IO.File]::WriteAllText($script:Ckpt, (@{ head = $ExpectedHead; done = @($script:Done) } | ConvertTo-Json), $Utf8) }
function Checkpointed([string]$name, [scriptblock]$body) {
  if ($script:Done -contains $name) { Add-Result $name 'PASS' 'korábbi futásból (azonos commit, ellenőrzőpont) – nem ismételve'; return }
  $st = & $body
  if ($st -eq 'PASS') { $script:Done += $name; Save-Checkpoint }
}
function Write-Report {
  $fails = @($results | Where-Object { $_.Status -eq 'FAIL' }).Count; $blk = @($results | Where-Object { $_.Status -in 'BLOCKED', 'SKIP' }).Count
  $lines = @('# Védett Karrier – F8–F15 master runner (natív Windows, helyi)', '', "Commit: $ExpectedHead", "Gép: $env:COMPUTERNAME · $(Get-Date -Format s)", 'Bizonyítékkategória: LOCAL-WINDOWS (nem hosztolt, production-bizonyítékként nem fogadható el)', '', '| Lépés | Állapot | Részlet |', '|---|---|---|')
  foreach ($r in $results) { $lines += "| $($r.Name) | $($r.Status) | $($r.Detail -replace '\|', '/') |" }
  $lines += ''; $lines += "Összesítés: $(if ($fails) { 'FAIL' } else { 'PASS' }) (FAIL: $fails · BLOCKED/SKIP: $blk – a BLOCKED/SKIP nem PASS)"
  [IO.File]::WriteAllLines((Join-Path $script:Base 'master-report.md'), $lines, $Utf8)
}
function Stop-Run($msg) { Add-Result 'STOP' 'FAIL' $msg; Write-Report; exit 1 }

if ($ExpectedHead -notmatch '^[0-9a-f]{40}$') { Write-Host 'HIBA: -ExpectedHead 40 jegyű SHA kell'; exit 2 }
$Repo = (Resolve-Path $Repo).Path
$script:Base = Join-Path $Repo '.vk-test-env'; New-Item -ItemType Directory -Force -Path $script:Base | Out-Null
$Logs = Join-Path $script:Base 'master-logs'; New-Item -ItemType Directory -Force -Path $Logs | Out-Null
$script:Ckpt = Join-Path $script:Base 'master-checkpoint.json'; $script:Done = @()
if (-not $Fresh -and (Test-Path $script:Ckpt)) { try { $c = Get-Content $script:Ckpt -Raw -Encoding UTF8 | ConvertFrom-Json; if ($c.head -eq $ExpectedHead) { $script:Done = @($c.done) } } catch {} }
# tiltólista: semmilyen környezeti változó nem mutathat production vagy a családi tesztprojekt felé
foreach ($v in (Get-ChildItem Env:)) { foreach ($d in $Deny) { if ("$($v.Value)" -match $d) { Stop-Run "a(z) $($v.Name) környezeti változó tiltott projektre mutat ($d) – zárd be ezt az ablakot, és új PowerShellben indítsd" } } }
if (-not (Get-Command git -ErrorAction SilentlyContinue) -or -not (Get-Command node -ErrorAction SilentlyContinue) -or -not (Get-Command docker -ErrorAction SilentlyContinue)) { Stop-Run 'git, node vagy docker hiányzik' }
$nvr = Exec 'node' @('-p', "process.versions.node.split('.')[0]"); $nv = 0; [void][int]::TryParse("$($nvr.Out)".Trim(), [ref]$nv)
if ($nv -lt 22) { Stop-Run "node $nv < 22" }
Add-Result 'előfeltételek' 'PASS' "node $((Exec 'node' @('-v')).Out.Trim()) · $((Git @('--version')).Out.Trim()) · PowerShell $($PSVersionTable.PSVersion)"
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
$Wt = Join-Path $script:Base 'wt-master'
# Életciklus a tényleges git-regisztráció alapján (git worktree list --porcelain):
#  nem létező + nem regisztrált → létrehozás · létező + regisztrált + azonos commit + junction → folytatás (nem -Fresh)
#  minden más (eltérő commit, nem létező de regisztrált, létező de nem regisztrált, zárolt, félbemaradt) → takarítás, majd létrehozás
$lockA = (Get-FileHash (Join-Path $Repo 'package-lock.json') -Algorithm SHA256).Hash
if (-not (Test-Path (Join-Path $Repo 'node_modules'))) { Stop-Run 'a repóban nincs node_modules (npm ci szükséges)' }
try {
  $wi = Get-WorktreeInfo $Repo $Wt
  $reuse = (-not $Fresh) -and $wi.Registered -and $wi.Exists -and (-not $wi.Prunable) -and $wi.Head -eq $got -and (Test-Reparse (Join-Path $Wt 'node_modules'))
  if ($reuse) { Add-Result 'izolált worktree' 'PASS' 'folytatás: a meglévő, regisztrált worktree azonos commiton' }
  else {
    $why = if (-not $wi.Registered -and -not $wi.Exists) { 'új' } elseif ($wi.Registered -and -not $wi.Exists) { 'nem létező, de regisztrált → prune' } elseif (-not $wi.Registered) { 'létező, nem regisztrált könyvtár → törlés' } elseif ($wi.Head -ne $got) { "eltérő commit ($($wi.Head.Substring(0, [Math]::Min(7, $wi.Head.Length)))) → csere" } else { 'félbemaradt (junction hiányzik / -Fresh / zárolt) → újra' }
    Remove-Worktree $Repo $Wt
    New-Worktree $Repo $Wt $got
    $lockB = (Get-FileHash (Join-Path $Wt 'package-lock.json') -Algorithm SHA256).Hash
    if ($lockA -ne $lockB) { Remove-Worktree $Repo $Wt; Stop-Run 'a package-lock.json eltér: előbb npm ci a repóban (nem fut automatikusan)' }
    New-Junction (Join-Path $Wt 'node_modules') (Join-Path $Repo 'node_modules')
    # a korábbi helyi referenciaforrások/csomag a worktree-ben is elérhetők (másolat, gitignore-olt)
    if (Test-Path (Join-Path $script:Base 'reference')) { Copy-Item -Recurse -Force (Join-Path $script:Base 'reference') (Join-Path $Wt '.vk-test-env\reference') }
    Add-Result 'izolált worktree' 'PASS' "$why · a munkakönyvtár változatlan; node_modules junction (azonos lockfile)"
  }
} catch { Stop-Run "worktree: $($_.Exception.Message)" }

try {
  # 4–5. referenciaforrások
  $log = Join-Path $Logs 'sources.log'
  $rc = Invoke-Native 'powershell.exe' @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $Wt 'scripts\vk-test-env\find-reference-sources.ps1'), '-Report', (Join-Path $script:Base 'sources-report.json')) $Wt 300 $log 'forráskeresés'
  $srcStatus = switch ($rc) { 0 { 'PASS' } 3 { 'BLOCKED' } default { 'FAIL' } }
  Add-Result 'F8 referenciaforrások (keresés + ellenőrzés)' $srcStatus (Last-Match $log 'F8 forrásállapot')
  # 6. v0.6 valódi forrásokból: csak teljes bemenettel (a családok→SOC megfeleltetés szakmai bemenet, nem találjuk ki)
  if ($srcStatus -eq 'PASS' -and (Test-Path (Join-Path $Wt '.vk-test-env\reference\vk-reference-data-v1.json')) -and (Test-Path (Join-Path $Wt '.vk-test-env\reference\crosswalk-v06.json'))) {
    $onet = Join-Path $Wt '.vk-test-env\reference\onet31'
    if (-not (Test-Path $onet)) { Expand-Archive -LiteralPath (Join-Path $Wt '.vk-test-env\reference\sources\db_31_0_text.zip') -DestinationPath $onet -Force }
    $od = @(Get-ChildItem $onet -Recurse -Filter 'Work Context.txt' | Select-Object -First 1)
    $log = Join-Path $Logs 'v06.log'
    $rc = Invoke-Native 'node' @('scripts/vk-test-env/reference-pipeline-v06.mjs', '--base=.vk-test-env/reference/vk-reference-data-v1.json', "--onet-dir=$($od[0].DirectoryName)", '--crosswalk=.vk-test-env/reference/crosswalk-v06.json', '--version=0.6.0', "--date=$(Get-Date -Format yyyy-MM-dd)", '--out=.vk-test-env/reference/v06') $Wt 900 $log 'v0.6 pipeline'
    Add-Result 'F8.4 v0.6 csomag valódi forrásokból' $(if ($rc -eq 0) { 'PASS' } else { 'FAIL' }) (Last-Match $log '(PASS|FAIL|BLOCKED)')
  } else { Add-Result 'F8.4 v0.6 csomag valódi forrásokból' 'BLOCKED' 'hiányzó forrás vagy családok→SOC megfeleltetés (crosswalk-v06.json); mesterséges érték nem készül' }

  # unit + TypeScript
  Checkpointed 'Karrier unit-regresszió' {
    $log = Join-Path $Logs 'unit.log'
    $rc = Invoke-Native 'node' @('--test', '--experimental-strip-types', '__tests__/vedett-karrier/*.test.ts') $Wt 1800 $log 'unit'
    $st = if ($rc -eq 0 -and (Last-Match $log '^# fail 0')) { 'PASS' } else { 'FAIL' }
    Add-Result 'Karrier unit-regresszió' $st "$(Last-Match $log '^# tests') $(Last-Match $log '^# pass') $(Last-Match $log '^# fail')"; $st
  }
  Checkpointed 'TypeScript' {
    $log = Join-Path $Logs 'tsc.log'
    $rc = Invoke-Native 'node' @('node_modules/typescript/bin/tsc', '--noEmit', '-p', '.') $Wt 1200 $log 'tsc'
    $st = if ($rc -eq 0) { 'PASS' } else { 'FAIL' }; Add-Result 'TypeScript' $st "kilépési kód $rc"; $st
  }

  # 7–15. helyi Docker-Supabase + build + E2E/axe/CSP – a meglévő futtató (saját ellenőrzőpontjaival)
  $log = Join-Path $Logs 'e2e.log'
  $e2eArgs = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $Wt 'scripts\vk-test-env\run-e2e-windows.ps1'))
  if ($Fresh) { $e2eArgs += '-Fresh' }; if ($Keep) { $e2eArgs += '-Keep' }
  $rc = Invoke-Native 'powershell.exe' $e2eArgs $Wt 7200 $log 'helyi stack + E2E'
  $rep = Join-Path $Wt '.vk-test-env\e2e-report.md'
  if (Test-Path $rep) {
    Copy-Item -Force $rep (Join-Path $script:Base 'e2e-report.md')
    foreach ($row in (Get-Content $rep -Encoding UTF8 | Where-Object { $_ -match '^\| (?!Lépés|---)' })) {
      $c = $row.Trim('|').Split('|'); if ($c.Count -ge 2) { $s = $c[1].Trim(); $st = if ($s -match '^PASS') { 'PASS' } elseif ($s -match '^SKIP') { 'SKIP' } elseif ($s -match '^BLOCKED') { 'BLOCKED' } else { 'FAIL' }; Add-Result ('E2E: ' + $c[0].Trim()) $st $s }
    }
    foreach ($j in 'karrier-browser-e2e.json', 'f11-f13-db.json') { $p = Join-Path $Wt ".vk-test-env\$j"; if (Test-Path $p) { Copy-Item -Force $p (Join-Path $script:Base $j) } }
  } else { Add-Result 'helyi stack + E2E' 'FAIL' "nincs e2e-report.md (kilépési kód $rc) – master-logs\e2e.log" }
  if ($rc -ne 0 -and -not @($results | Where-Object { $_.Name -like 'E2E:*' -and $_.Status -eq 'FAIL' }).Count) { Add-Result 'helyi stack + E2E (kilépési kód)' 'FAIL' "kód $rc" }
} finally {
  # a jelentések a repo .vk-test-env mappájában maradnak; a worktree-t (és csak a saját junctiont) bontjuk
  # hiba esetén a worktree (benne a saját stack munkakönyvtára) a folytatáshoz megmarad
  try { if (-not $Keep -and -not @($results | Where-Object { $_.Status -eq 'FAIL' }).Count) { Remove-Worktree $Repo $Wt } } catch { Add-Result 'worktree bontása' 'FAIL' $_.Exception.Message }
  Write-Report
}
$fails = @($results | Where-Object { $_.Status -eq 'FAIL' }).Count
Write-Host ''; Write-Host "ÖSSZESÍTÉS: $(if ($fails) { 'FAIL' } else { 'PASS' }) – jelentés: $(Join-Path $script:Base 'master-report.md')"
exit $(if ($fails) { 1 } else { 0 })
