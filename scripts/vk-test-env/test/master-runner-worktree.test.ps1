<#
A vk-master-runner.ps1 worktree-életciklusának tesztje VALÓDI git-tel (pwsh 7 / Windows PowerShell 5.1).
  pwsh -NoProfile -File scripts/vk-test-env/test/master-runner-worktree.test.ps1
A runner függvényeit AST-ből tölti be (a runner fő része nem fut). Nem Windows-on a junctiont szimbolikus link helyettesíti
(a cmd.exe mklink/rmdir ott nem tesztelhető – ezt a jelentés külön jelzi). Kilépés: 0 = minden PASS.
#>
param([string]$Runner)
$ErrorActionPreference = 'Stop'
$runner = if ($Runner) { $Runner } else { Join-Path $PSScriptRoot '..\vk-master-runner.ps1' }
$ast = [System.Management.Automation.Language.Parser]::ParseFile((Resolve-Path $runner).Path, [ref]$null, [ref]$null)
foreach ($n in 'Exec', 'Git', 'Norm-Path', 'Get-WorktreeInfo', 'Test-Reparse', 'Remove-Junction', 'Assert-OwnWorktreePath', 'Remove-Worktree', 'New-Worktree', 'New-Junction') {
  $f = $ast.FindAll({ param($x) $x -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $x.Name -eq $n }, $true)[0]
  if (-not $f) { throw "hiányzó függvény: $n" }; . ([scriptblock]::Create($f.Extent.Text))
}
$onWindows = $env:OS -eq 'Windows_NT'
if (-not $onWindows) {
  function New-Junction($link, $target) { [void](New-Item -ItemType SymbolicLink -Path $link -Target $target) }
  function Remove-Junction($path) { if (Test-Reparse $path) { [IO.Directory]::Delete($path) } elseif (Test-Path -LiteralPath $path) { throw "$path nem junction" } }
}
$fail = 0; $n = 0
function Ok($c, $name, $why = '') { $script:n++; if ($c) { Write-Host "PASS  $name" } else { $script:fail++; Write-Host "FAIL  $name $why" } }
# statikus őr: a runner nem hív közvetlenül natív parancsot (PS 5.1 NativeCommandError), és nem használ 2>$null-t
$code = (Get-Content (Resolve-Path $runner).Path -Raw -Encoding UTF8) -replace '(?m)^\s*#.*$', ''
$bad = [regex]::Matches($code, '&\s*(git|node|npm|npx|cmd\.exe|cmd|taskkill(\.exe)?|docker)\b|2>\s*\$null')
Ok ($bad.Count -eq 0) 'statikus: nincs közvetlen natív hívás és 2>$null (minden az Exec/Invoke-Native segédfüggvényen megy)' (($bad | ForEach-Object { $_.Value }) -join ', ')
$tmp = Join-Path ([IO.Path]::GetTempPath()) ("vkwt-" + [guid]::NewGuid().ToString('N')); New-Item -ItemType Directory $tmp | Out-Null
try {
  $repo = Join-Path $tmp 'repo'; New-Item -ItemType Directory $repo | Out-Null
  foreach ($a in @(@('init', '-q'), @('config', 'user.email', 't@t.invalid'), @('config', 'user.name', 't'))) { [void](Git (@('-C', $repo) + $a)) }
  Set-Content (Join-Path $repo 'a.txt') 'a'; [void](Git @('-C', $repo, 'add', '.')); [void](Git @('-C', $repo, 'commit', '-qm', 'a'))
  $c1 = (Git @('-C', $repo, 'rev-parse', 'HEAD')).Out.Trim()
  Set-Content (Join-Path $repo 'a.txt') 'b'; [void](Git @('-C', $repo, 'commit', '-qam', 'b')); $c2 = (Git @('-C', $repo, 'rev-parse', 'HEAD')).Out.Trim()
  New-Item -ItemType Directory (Join-Path $repo 'node_modules') | Out-Null; Set-Content (Join-Path $repo 'node_modules\keep.txt') 'x'
  $script:Base = Join-Path $repo '.vk-test-env'; New-Item -ItemType Directory $script:Base | Out-Null
  $wt = Join-Path $script:Base 'wt-master'
  $keep = Join-Path $repo 'node_modules\keep.txt'

  # natív stderr + Stop: nem szakít meg (a 7b2a6d6 hibája)
  $r = Git @('-C', $repo, 'worktree', 'remove', '--force', $wt)
  Ok ($r.Code -ne 0 -and $r.Err -match 'not a working tree|is not a working tree|not a valid') 'natív hiba stderr-rel ErrorActionPreference=Stop mellett: kód + üzenet, kivétel nélkül' $r.Err

  # 1. nem létező, nem regisztrált
  $i = Get-WorktreeInfo $repo $wt; Ok (-not $i.Registered -and -not $i.Exists) '1. nem létező + nem regisztrált: helyes felismerés'
  Remove-Worktree $repo $wt; Ok $true '1. takarítás no-op, kivétel nélkül'
  New-Worktree $repo $wt $c1; New-Junction (Join-Path $wt 'node_modules') (Join-Path $repo 'node_modules')
  $i = Get-WorktreeInfo $repo $wt; Ok ($i.Registered -and $i.Exists -and $i.Head -eq $c1) 'létrehozás: regisztrált, létezik, HEAD = várt commit'

  # 2. létező, regisztrált (+ junction) → eltávolítás; a junction célja (repo node_modules) érintetlen
  Remove-Worktree $repo $wt; $i = Get-WorktreeInfo $repo $wt
  Ok (-not $i.Registered -and -not $i.Exists -and (Test-Path $keep)) '2. létező + regisztrált: eltávolítva, a repó node_modules-a érintetlen'

  # 3. nem létező, de regisztrált (kézi törlés / megszakítás)
  New-Worktree $repo $wt $c1; Remove-Item -Recurse -Force $wt
  $i = Get-WorktreeInfo $repo $wt; Ok ($i.Registered -and -not $i.Exists) '3. nem létező + regisztrált: helyes felismerés'
  Remove-Worktree $repo $wt; $i = Get-WorktreeInfo $repo $wt; Ok (-not $i.Registered -and -not $i.Exists) '3. prune után nincs regisztráció'

  # 4. létező, nem regisztrált könyvtár (a 7b2a6d6-hiba esete)
  New-Item -ItemType Directory (Join-Path $wt 'sub') -Force | Out-Null; Set-Content (Join-Path $wt 'sub\x.txt') 'x'
  $i = Get-WorktreeInfo $repo $wt; Ok (-not $i.Registered -and $i.Exists) '4. létező + nem regisztrált: helyes felismerés'
  Remove-Worktree $repo $wt; Ok (-not (Test-Path $wt)) '4. a nem regisztrált saját könyvtár törölve'

  # 5. zárolt (megszakított futás) regisztrált worktree
  New-Worktree $repo $wt $c1; [void](Git @('-C', $repo, 'worktree', 'lock', $wt))
  $i = Get-WorktreeInfo $repo $wt; Ok $i.Locked '5. zárolt worktree felismerve'
  Remove-Worktree $repo $wt; $i = Get-WorktreeInfo $repo $wt; Ok (-not $i.Registered -and -not $i.Exists) '5. zárolt worktree feloldva és eltávolítva'

  # 6. eltérő commit: a folytatás feltétele nem teljesül
  New-Worktree $repo $wt $c1; $i = Get-WorktreeInfo $repo $wt; Ok ($i.Head -eq $c1 -and $i.Head -ne $c2) '6. eltérő commit felismerve (nincs folytatás)'
  Remove-Worktree $repo $wt

  # 7. nem regisztrált könyvtárban ismeretlen link: nem töröl semmit
  New-Item -ItemType Directory $wt | Out-Null; $ext = Join-Path $tmp 'external'; New-Item -ItemType Directory $ext | Out-Null; Set-Content (Join-Path $ext 'e.txt') 'e'
  New-Junction (Join-Path $wt 'idegen') $ext
  $threw = $false; try { Remove-Worktree $repo $wt } catch { $threw = $_.Exception.Message -match 'ismeretlen junction' }
  Ok ($threw -and (Test-Path (Join-Path $ext 'e.txt')) -and (Test-Path $wt)) '7. ismeretlen link a könyvtárban: STOP, semmi nem törlődött'
  Remove-Junction (Join-Path $wt 'idegen'); Remove-Item -Recurse -Force $wt

  # 8. idegen útvonal: elutasítva
  $threw = $false; try { Remove-Worktree $repo (Join-Path $repo 'masik') } catch { $threw = $_.Exception.Message -match 'nem saját' }
  Ok $threw '8. nem saját worktree-útvonal elutasítva'

  # 9. a node_modules helyén valódi mappa: nem törli
  New-Worktree $repo $wt $c1; New-Item -ItemType Directory (Join-Path $wt 'node_modules') | Out-Null
  $threw = $false; try { Remove-Worktree $repo $wt } catch { $threw = $_.Exception.Message -match 'nem junction' }
  Ok ($threw -and (Test-Path $wt)) '9. valódi node_modules mappa a worktree-ben: STOP, nem töröl'
  Remove-Item -Recurse -Force (Join-Path $wt 'node_modules'); Remove-Worktree $repo $wt

  # 10. Norm-Path: git perjeles kimenete = Windows-útvonal
  Ok ((Norm-Path ($wt -replace '\\', '/')) -eq (Norm-Path $wt)) '10. perjeles és visszaperjeles útvonal egyezik'
} finally { Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue }
Write-Host ''; Write-Host "WORKTREE-ÉLETCIKLUS: $(if ($fail) { 'FAIL' } else { 'PASS' }) ($($n - $fail)/$n) · PowerShell $($PSVersionTable.PSVersion) · junction: $(if ($onWindows) { 'valódi (cmd mklink/rmdir)' } else { 'szimbolikus link (cmd.exe nem elérhető)' })"
exit $(if ($fail) { 1 } else { 0 })
