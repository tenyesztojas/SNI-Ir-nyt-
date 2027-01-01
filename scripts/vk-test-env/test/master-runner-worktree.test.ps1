<#
vk-master-runner.ps1 v3 – worktree-biztonsági önteszt VALÓDI git-tel, kizárólag ideiglenes könyvtárban.
  powershell -NoProfile -ExecutionPolicy Bypass -File master-runner-worktree.test.ps1 [-Runner <vk-master-runner.ps1>]
A runner MINDEN függvényét AST-ből tölti be (a fő rész nem fut), a junctiont a runner saját New-Junction/Remove-Junction
függvénye kezeli (Windows: New-Item -ItemType Junction; máshol szimbolikus link). Kilépés: 0 = minden PASS.
#>
param([string]$Runner)
$ErrorActionPreference = 'Stop'
$Utf8 = New-Object System.Text.UTF8Encoding $false; $Utf8Bom = New-Object System.Text.UTF8Encoding $true
$runner = if ($Runner) { $Runner } else { Join-Path $PSScriptRoot '..\vk-master-runner.ps1' }
$runnerText = Get-Content (Resolve-Path $runner).Path -Raw -Encoding UTF8
$ast = [System.Management.Automation.Language.Parser]::ParseInput($runnerText, [ref]$null, [ref]$null)
# F28: a master natív hívásai a folyamatfelügyelőn mennek át (a csomagban a runner mellett van)
$vkp = Join-Path (Split-Path (Resolve-Path $runner).Path) '_vkproc.ps1'; if (-not (Test-Path -LiteralPath $vkp)) { $vkp = Join-Path $PSScriptRoot '..\_vkproc.ps1' }
. $vkp
foreach ($f in $ast.FindAll({ param($x) $x -is [System.Management.Automation.Language.FunctionDefinitionAst] }, $false)) { . ([scriptblock]::Create($f.Extent.Text)) }
$script:RunnerId = 'vk-master-runner/3'
$fail = 0; $n = 0
function Ok($c, $name, $why = '') { $script:n++; if ($c) { Write-Host "PASS  $name" } else { $script:fail++; Write-Host "FAIL  $name $why" } }
function Throws([scriptblock]$b, [string]$pattern) { try { & $b; Write-Host "    (nem dobott kivételt; várt: $pattern)"; return $false } catch { $m = $_.Exception.Message; if ($m -match $pattern) { return $true }; Write-Host "    (eltérő kivétel: $m; várt: $pattern)"; return $false } }

# statikus őrök
$code = $runnerText -replace '(?m)^\s*#.*$', ''
$bad = [regex]::Matches($code, '&\s*(git|node|npm|npx|cmd\.exe|cmd|taskkill(\.exe)?|docker)\b|2>\s*\$null')
Ok ($bad.Count -eq 0) 'statikus: nincs közvetlen natív hívás és 2>$null' (($bad | ForEach-Object { $_.Value }) -join ', ')
Ok (-not ($code -match "'prune'")) 'statikus: nincs globális git worktree prune'
Ok (-not ($code -match 'cmd\.exe|mklink|rmdir')) 'statikus: nincs cmd.exe / mklink / rmdir (argumentuminjektálás kizárva)'

$tmp = Join-Path ([IO.Path]::GetTempPath()) ('vkwt3-' + [guid]::NewGuid().ToString('N')); New-Item -ItemType Directory $tmp | Out-Null
$sleeper = $null
try {
  $repo = Join-Path $tmp 'repo'; New-Item -ItemType Directory $repo | Out-Null
  foreach ($a in @(@('init', '-q'), @('config', 'user.email', 't@t.invalid'), @('config', 'user.name', 't'), @('config', 'core.autocrlf', 'false'))) { [void](Git (@('-C', $repo) + $a)) }
  Set-Content (Join-Path $repo '.gitignore') '.vk-test-env/' ; Set-Content (Join-Path $repo 'a.txt') 'a'
  [void](Git @('-C', $repo, 'add', '.')); [void](Git @('-C', $repo, 'commit', '-qm', 'a')); $c1 = (Git @('-C', $repo, 'rev-parse', 'HEAD')).Out.Trim()
  Set-Content (Join-Path $repo 'a.txt') 'b'; [void](Git @('-C', $repo, 'commit', '-qam', 'b')); $c2 = (Git @('-C', $repo, 'rev-parse', 'HEAD')).Out.Trim()
  $nmRepo = Join-Path $repo 'node_modules'; New-Item -ItemType Directory $nmRepo | Out-Null; Set-Content (Join-Path $nmRepo 'keep.txt') 'x'
  $script:Base = Join-Path $repo '.vk-test-env'; New-Item -ItemType Directory $script:Base | Out-Null
  $script:Quarantined = @(); $script:QuarantineDir = $null   # mint a master 32. sora (StrictMode a felügyelő betöltése óta aktív)
  $wt = Join-Path $script:Base 'wt-master'
  $nmCount = { @(Get-ChildItem -LiteralPath $nmRepo -Force -Name).Count }
  $nmOk = { (Test-Path (Join-Path $nmRepo 'keep.txt')) -and ((& $nmCount) -eq 1) }
  # idegen worktree-k: egy létező és egy HIÁNYZÓ (regisztrált, könyvtár nélkül) – ezek nem változhatnak
  $foreign = Join-Path $tmp 'foreign-wt'; [void](Git @('-C', $repo, 'worktree', 'add', '--detach', $foreign, $c1))
  $gone = Join-Path $tmp 'foreign-missing'; [void](Git @('-C', $repo, 'worktree', 'add', '--detach', $gone, $c1)); Remove-Item -Recurse -Force $gone
  $foreignState = { @((Get-AllWorktrees $repo) | Where-Object { (Norm-Path $_.Path) -in @((Norm-Path $foreign), (Norm-Path $gone)) } | ForEach-Object { "$(Norm-Path $_.Path)|$($_.Head)" }) -join ';' }
  $foreignBefore = & $foreignState
  Ok ($foreignBefore.Split(';').Count -eq 2) 'előkészítés: 2 idegen worktree regisztrálva (1 hiányzó könyvtárral)'

  # N. nem létező + nem regisztrált: no-op
  Remove-Worktree $repo $wt; Ok (-not (Test-Path $wt)) 'nem létező + nem regisztrált: no-op, kivétel nélkül'

  # B. első futtatás
  $o = New-Worktree $repo $wt $c2; New-Item -ItemType Directory (Join-Path $wt 'node_modules') | Out-Null   # v4: saját node_modules (npm ci helyett)
  $i = Get-WorktreeInfo $repo $wt
  $m = Get-Content (Get-OwnerMarkerPath $wt) -Raw | ConvertFrom-Json; $r = Get-Content (Get-OwnerRecordPath) -Raw | ConvertFrom-Json
  Ok ($i.Registered -and $i.Exists -and $i.Head -eq $c2 -and $i.LockReason -eq (Lock-Reason $o)) 'első futtatás: regisztrált, HEAD = várt, saját zárral'
  Ok ($m.token -eq $r.token -and $r.token -match '^[0-9a-f]{32}$' -and (Norm-Path $r.repo) -eq (Norm-Path $repo) -and (Norm-Path $r.worktree) -eq (Norm-Path $wt) -and $r.runner -eq 'vk-master-runner/3') 'első futtatás: kettős tulajdonosi marker (token, repo, worktree, runner)'
  Ok (-not (Test-Reparse (Join-Path $wt 'node_modules'))) 'első futtatás: saját, izolált node_modules (nem junction)'

  # C. ismételt futtatás (folytatás) – saját zár, majd halott PID-ű saját zár
  $o2 = Resume-Worktree $repo $wt $c2; Ok ($o2 -and $o2.token -eq $o.token) 'ismételt futtatás: folytatás az igazolt saját worktree-n'
  [void](Git @('-C', $repo, 'worktree', 'unlock', $wt)); [void](Git @('-C', $repo, 'worktree', 'lock', '--reason', "vk-master-runner token=$($o.token) pid=999999 host=$([Environment]::MachineName)", $wt))
  $o3 = Resume-Worktree $repo $wt $c2; Ok ($o3 -and (Get-WorktreeInfo $repo $wt).LockReason -eq (Lock-Reason $o)) 'megszakított futás után: halott PID-ű saját zár átvéve, folytatás'
  Ok ($null -eq (Resume-Worktree $repo $wt $c1)) 'eltérő commit: nincs folytatás'
  # régi (v3) junction a worktree-ben → nincs folytatás (a bontást a K. pont teszteli)
  $nmWt = Join-Path $wt 'node_modules'; Remove-Item -Recurse -Force $nmWt; New-Junction $nmWt $nmRepo
  Ok ($null -eq (Resume-Worktree $repo $wt $c2) -and (& $nmOk)) 'régi junctionos worktree: nincs folytatás, a repó node_modules érintetlen'

  # D. aktív zárolás (élő idegen folyamat PID-je a saját tokennel) → STOP, nincs törlés
  $sleeper = if ($env:OS -eq 'Windows_NT') { Start-Process -PassThru -WindowStyle Hidden powershell.exe -ArgumentList '-NoProfile', '-Command', 'Start-Sleep 120' } else { Start-Process -PassThru sleep -ArgumentList '120' }
  [void](Git @('-C', $repo, 'worktree', 'unlock', $wt)); [void](Git @('-C', $repo, 'worktree', 'lock', '--reason', "vk-master-runner token=$($o.token) pid=$($sleeper.Id) host=$([Environment]::MachineName)", $wt))
  Ok ((Throws { Remove-Worktree $repo $wt } 'aktív zárolás') -and (Test-Path $wt) -and (Get-WorktreeInfo $repo $wt).Registered) 'aktív zárolás: STOP, a worktree megmaradt'
  # E. ismeretlen zárolás → STOP
  [void](Git @('-C', $repo, 'worktree', 'unlock', $wt)); [void](Git @('-C', $repo, 'worktree', 'lock', '--reason', 'valaki mas dolgozik', $wt))
  Ok ((Throws { Remove-Worktree $repo $wt } 'ismeretlen zárolás') -and (Test-Path $wt)) 'ismeretlen zárolás: STOP, nincs törlés'
  [void](Git @('-C', $repo, 'worktree', 'unlock', $wt)); Lock-OwnWorktree $repo $wt $o

  # F. hibás marker → STOP, nincs törlés
  $mp = Get-OwnerMarkerPath $wt; $orig = Get-Content $mp -Raw
  [IO.File]::WriteAllText($mp, ($orig -replace $o.token, ('0' * 32)), $Utf8)
  Ok ((Throws { Remove-Worktree $repo $wt } 'marker') -and (Test-Path $wt)) 'eltérő marker-token: STOP, nincs törlés'
  [IO.File]::WriteAllText($mp, '{ nem json', $Utf8)
  Ok ((Throws { Remove-Worktree $repo $wt } 'hibás tulajdonosi marker') -and (Test-Path $wt)) 'sérült marker: STOP, nincs törlés'
  Remove-Item $mp; Ok ((Throws { Remove-Worktree $repo $wt } 'hiányzó tulajdonosi marker') -and (Test-Path $wt)) 'hiányzó marker: STOP, nincs törlés'
  [IO.File]::WriteAllText($mp, $orig, $Utf8)
  $rp = Get-OwnerRecordPath; $rorig = Get-Content $rp -Raw
  $bogus = $rorig | ConvertFrom-Json; $bogus.repo = (Join-Path $tmp 'masik-repo'); [IO.File]::WriteAllText($rp, ($bogus | ConvertTo-Json), $Utf8)
  Ok ((Throws { Remove-Worktree $repo $wt } 'eltérő tulajdonosi rekord \(repo/worktree\)') -and (Test-Path $wt)) 'eltérő repo a rekordban: STOP, nincs törlés'
  [IO.File]::WriteAllText($rp, $rorig, $Utf8)

  # K. rossz célú junction → STOP
  Remove-Junction $nmWt $nmRepo
  $decoy = Join-Path $tmp 'decoy'; New-Item -ItemType Directory $decoy | Out-Null; Set-Content (Join-Path $decoy 'd.txt') 'd'
  New-Junction $nmWt $decoy
  Ok ((Throws { Remove-Worktree $repo $wt } 'junction célja') -and (Test-Path (Join-Path $decoy 'd.txt')) -and (Test-Path $wt)) 'idegen célú junction: STOP, a cél érintetlen'
  Remove-Junction $nmWt $decoy; New-Junction $nmWt $nmRepo

  # rendes eltávolítás (létező + regisztrált, saját zárral)
  Remove-Worktree $repo $wt
  Ok (-not (Get-WorktreeInfo $repo $wt).Registered -and -not (Test-Path $wt) -and -not (Test-Path (Get-OwnerRecordPath))) 'saját worktree eltávolítva, rekord törölve'
  Ok (& $nmOk) 'junction célkönyvtára (repo node_modules) érintetlen'
  Ok ((& $foreignState) -eq $foreignBefore -and (Test-Path $foreign)) 'idegen és idegen hiányzó worktree regisztrációja változatlan'

  # H. megszakított saját futás: könyvtár törölve, regisztráció és halott PID-ű zár marad → célzott admin-törlés, majd újraindítás
  $o = New-Worktree $repo $wt $c2; New-Junction (Join-Path $wt 'node_modules') $nmRepo
  [void](Git @('-C', $repo, 'worktree', 'unlock', $wt)); [void](Git @('-C', $repo, 'worktree', 'lock', '--reason', "vk-master-runner token=$($o.token) pid=999999 host=$([Environment]::MachineName)", $wt))
  Remove-Junction (Join-Path $wt 'node_modules') $nmRepo; Remove-Item -Recurse -Force $wt
  $i = Get-WorktreeInfo $repo $wt; Ok ($i.Registered -and -not $i.Exists) 'megszakítás szimulálva: regisztrált, könyvtár nélkül'
  Remove-Worktree $repo $wt
  Ok (-not (Get-WorktreeInfo $repo $wt).Registered) 'megszakított saját futás: CSAK a saját admin-bejegyzés törölve'
  Ok ((& $foreignState) -eq $foreignBefore) 'a másik, hiányzó worktree regisztrációja NEM változott (nincs globális prune)'
  $o = New-Worktree $repo $wt $c2; New-Junction (Join-Path $wt 'node_modules') $nmRepo
  Ok ((Get-WorktreeInfo $repo $wt).Registered) 'megszakítás után az újraindítás működik'
  Remove-Worktree $repo $wt

  # függőségvédelem: junctionos node_modules-ra a saját telepítés nem indul
  $o = New-Worktree $repo $wt $c2; New-Junction (Join-Path $wt 'node_modules') $nmRepo
  Ok ((Throws { Install-OwnDeps $wt } 'junction') -and (& $nmOk)) 'junctionos node_modules: npm ci nem indul (megosztott függőségbe nincs írás)'
  Remove-Worktree $repo $wt
  Ok (& $nmOk) 'régi junctionos worktree bontása: a repó node_modules érintetlen'

  # V5. v3 → v4/v5 átállás: a régi worktree-ben VALÓDI node_modules mappa (nem junction)
  $script:Quarantined = @(); $script:QuarantineDir = $null
  # (a) tiszta npm-telepítés → törölhető (regenerálható), a módosított/nem követett fájlok SHA256-tal karanténba kerülnek
  $o = New-Worktree $repo $wt $c2
  $nmW = Join-Path $wt 'node_modules'; New-Item -ItemType Directory (Join-Path $nmW 'pkg') -Force | Out-Null
  Set-Content (Join-Path $nmW '.package-lock.json') '{}'; Set-Content (Join-Path $nmW 'pkg\index.js') 'x'
  Set-Content (Join-Path $wt 'a.txt') 'helyi módosítás'; Set-Content (Join-Path $wt 'uj-jegyzet.txt') 'nem mentett'
  Remove-Worktree $repo $wt
  $qc = if ($script:QuarantineDir) { Join-Path $script:QuarantineDir 'worktree-changes' } else { '' }
  Ok ((-not (Get-WorktreeInfo $repo $wt).Registered) -and -not (Test-Path $wt)) 'v3→v5: valódi (tiszta npm) node_modules-os régi worktree biztonságosan bontva'
  Ok ($qc -and ((Get-Content (Join-Path $qc 'a.txt') -Raw).Trim() -eq 'helyi módosítás') -and (Test-Path (Join-Path $qc 'uj-jegyzet.txt')) -and (Test-Path (Join-Path $qc 'MANIFEST.json'))) 'v3→v5: módosított és nem mentett fájlok SHA256-manifesttel a karanténban'
  Ok (& $nmOk) 'v3→v5: a repó node_modules érintetlen'
  # (b) ismeretlen tartalmú node_modules (nincs .package-lock.json) → ÁTNEVEZÉS a karanténba, semmi nem törlődik
  $script:QuarantineDir = $null
  $o = New-Worktree $repo $wt $c2; New-Item -ItemType Directory (Join-Path $wt 'node_modules') -Force | Out-Null; Set-Content (Join-Path $wt 'node_modules\egyedi.txt') 'egyedi'
  Remove-Worktree $repo $wt
  Ok ((-not (Test-Path $wt)) -and $script:QuarantineDir -and ((Get-Content (Join-Path $script:QuarantineDir 'node_modules\egyedi.txt') -Raw).Trim() -eq 'egyedi')) 'v3→v5: ismeretlen tartalmú node_modules karanténba helyezve (adatvesztés nélkül)'
  # (c) junction a valódi node_modules BELSEJÉBEN → karantén, a junction célja érintetlen
  $script:QuarantineDir = $null
  $ext = Join-Path $tmp 'kulso-cel'; New-Item -ItemType Directory $ext | Out-Null; Set-Content (Join-Path $ext 'ne-torold.txt') 'k'
  $o = New-Worktree $repo $wt $c2; New-Item -ItemType Directory (Join-Path $wt 'node_modules') -Force | Out-Null; Set-Content (Join-Path $wt 'node_modules\.package-lock.json') '{}'
  New-Junction (Join-Path $wt 'node_modules\link') $ext
  Remove-Worktree $repo $wt
  Ok ((-not (Test-Path $wt)) -and (Test-Path (Join-Path $ext 'ne-torold.txt')) -and $script:QuarantineDir -and (Test-Path (Join-Path $script:QuarantineDir 'node_modules\.package-lock.json'))) 'v3→v5: junctiont tartalmazó node_modules karanténba, a külső cél érintetlen'
  Ok (& $nmOk) 'v3→v5: a repó node_modules mindhárom esetben érintetlen'
  Ok ((& $foreignState) -eq $foreignBefore) 'v3→v5: idegen worktree-k regisztrációja változatlan'

  # UAT-kapu: csak befagyasztott RC-n, azonos commiton teljes PASS után
  $ExpectedHead = $c2; $gw = Join-Path $tmp 'gatewt'; New-Item -ItemType Directory (Join-Path $gw 'docs\vedett-karrier\release') -Force | Out-Null
  $mr = Join-Path $script:Base 'master-report.json'; Remove-Item -Force -ErrorAction SilentlyContinue $mr
  $wr = { param($o) [IO.File]::WriteAllText($mr, ($o | ConvertTo-Json -Depth 5), $Utf8) }
  $fzp = Join-Path $gw 'docs\vedett-karrier\release\RC_FREEZE.json'
  Ok ((Test-UatGate $gw) -match 'nincs korábbi') 'UAT-kapu: teljes futás nélkül zárva'
  & $wr @{ commit = $c2; overall = 'NEM TELJES'; results = @(@{ name = 'F8.4'; status = 'BLOCKED' }) }
  Ok ((Test-UatGate $gw) -match 'nem PASS') 'UAT-kapu: BLOCKED lépés mellett zárva (nincs FAIL, de nem PASS)'
  & $wr @{ commit = $c1; overall = 'PASS'; results = @(@{ name = 'x'; status = 'PASS' }) }
  Ok ((Test-UatGate $gw) -match 'más commitra') 'UAT-kapu: más commit PASS-a nem számít'
  & $wr @{ commit = $c2; overall = 'PASS'; results = @(@{ name = 'x'; status = 'PASS' }) }
  Ok ((Test-UatGate $gw) -match 'RC_FREEZE') 'UAT-kapu: befagyasztott RC nélkül zárva'
  [IO.File]::WriteAllText($fzp, '{"status":"FROZEN_RC","open_critical_items":["F12 hiányzik"]}', $Utf8)
  Ok ((Test-UatGate $gw) -match 'nyitott kritikus') 'UAT-kapu: nyitott kritikus tétellel zárva'
  [IO.File]::WriteAllText($fzp, '{"status":"FROZEN_RC","open_critical_items":[]}', $Utf8)
  Ok ((Test-UatGate $gw) -match 'belső eredménye.*nincs') 'UAT-kapu: a tesztcsoportok belső eredménye nélkül zárva (F25.5)'
  $intOk = @{ name = 'Belső eredmények (minden tesztcsoport)'; status = 'PASS' }
  & $wr @{ commit = $c2; overall = 'PASS'; results = @(@{ name = 'x'; status = 'PASS' }, $intOk) }
  Ok ((Test-UatGate $gw) -match 'referenciaadat.*hiányzó lépés') 'UAT-kapu: a futásban nem igazolt referenciaadat-feldolgozással zárva (a commitolt jelző nem elég)'
  $refOk = @(Get-UatRequiredSteps | ForEach-Object { @{ name = $_; status = 'PASS' } })
  & $wr @{ commit = $c2; overall = 'PASS'; results = @(@{ name = 'x'; status = 'PASS' }, $intOk) + $refOk[0..1] }
  Ok ((Test-UatGate $gw) -match 'E2E referenciaadat') 'UAT-kapu: a tényleges csomag E2E-je nélkül zárva'
  & $wr @{ commit = $c2; overall = 'PASS'; results = @(@{ name = 'x'; status = 'PASS' }) + $refOk }
  Ok ((Test-UatGate $gw) -match 'belső eredménye') 'UAT-kapu: belső eredmény-lépés hiányában zárva, még ha minden más PASS is'
  & $wr @{ commit = $c2; overall = 'PASS'; results = @(@{ name = 'x'; status = 'PASS' }, $intOk) + $refOk }
  Ok ((Test-UatGate $gw) -eq '') 'UAT-kapu: minden feltétel teljesül → nyitva'
  # F31: REUSED (bizonyítékkal átvett PASS) és CLEANUP_FAIL (külön lezárási jelzés) nem zárja a kaput; OUT_OF_SCOPE teljes módban igen
  & $wr @{ commit = $c2; overall = 'PASS'; results = @(@{ name = 'x'; status = 'REUSED' }, @{ name = 'c'; status = 'CLEANUP_FAIL' }, $intOk) + $refOk }
  Ok ((Test-UatGate $gw) -eq '') 'F31 UAT-kapu: REUSED + CLEANUP_FAIL mellett nyitva (teljes mód)'
  & $wr @{ commit = $c2; overall = 'PASS'; results = @(@{ name = 'x'; status = 'OUT_OF_SCOPE' }, $intOk) + $refOk }
  Ok ((Test-UatGate $gw) -match 'nem PASS') 'F31 UAT-kapu: teljes módban OUT_OF_SCOPE lépés mellett zárva'
  # F31: gyors kiadási kapu (FAST_RELEASE_GATE) mint elfogadási alap – csak FAST_GATE_PASS, azonos commit, belső eredmény PASS
  & $wr @{ commit = $c2; mode = 'FAST_RELEASE_GATE'; overall = 'PASS'; results = @(@{ name = 'x'; status = 'PASS' }, $intOk) }
  Ok ((Test-UatGate $gw) -match 'nem PASS') 'F31 UAT-kapu: gyors módban csak FAST_GATE_PASS nyit (a PASS felirat nem elég)'
  & $wr @{ commit = $c2; mode = 'FAST_RELEASE_GATE'; overall = 'FAST_GATE_PASS'; results = @(@{ name = 'x'; status = 'FAIL' }, $intOk) }
  Ok ((Test-UatGate $gw) -match 'nem PASS') 'F31 UAT-kapu: gyors módban FAIL lépés mellett zárva'
  & $wr @{ commit = $c2; mode = 'FAST_RELEASE_GATE'; overall = 'FAST_GATE_PASS'; results = @(@{ name = 'x'; status = 'PASS' }, @{ name = 'r'; status = 'OUT_OF_SCOPE' }) }
  Ok ((Test-UatGate $gw) -match 'belső eredménye') 'F31 UAT-kapu: gyors módban belső eredmény nélkül zárva'
  & $wr @{ commit = $c1; mode = 'FAST_RELEASE_GATE'; overall = 'FAST_GATE_PASS'; results = @(@{ name = 'x'; status = 'PASS' }, $intOk) }
  Ok ((Test-UatGate $gw) -match 'más commitra') 'F31 UAT-kapu: gyors kapu más commitra nem számít'
  & $wr @{ commit = $c2; mode = 'FAST_RELEASE_GATE'; overall = 'FAST_GATE_PASS'; results = @(@{ name = 'x'; status = 'PASS' }, @{ name = 'r'; status = 'OUT_OF_SCOPE' }, @{ name = 'u'; status = 'REUSED' }, $intOk) }
  Ok ((Test-UatGate $gw) -eq '') 'F31 UAT-kapu: FAST_GATE_PASS (OUT_OF_SCOPE + REUSED) azonos commiton → nyitva'
  Remove-Item -Force $mr

  # I–J. idegen munkaterületek
  Ok ((Throws { Remove-Worktree $repo $foreign } 'nem saját') -and (Test-Path $foreign)) 'idegen worktree-útvonal: elutasítva, nem törlődött'
  [void](Git @('-C', $repo, 'worktree', 'add', '--detach', $wt, $c1))   # idegen, REGISZTRÁLT wt-master tulajdonosi rekord nélkül
  Ok ((Throws { Remove-Worktree $repo $wt } 'hiányzó tulajdonosi rekord') -and (Test-Path $wt) -and (Get-WorktreeInfo $repo $wt).Registered) 'idegen, regisztrált wt-master (marker nélkül): STOP, nem törlődött'
  [void](Git @('-C', $repo, 'worktree', 'remove', '--force', $wt))
  New-Item -ItemType Directory (Join-Path $wt 'adat') -Force | Out-Null; Set-Content (Join-Path $wt 'adat\fontos.txt') 'f'
  Ok ((Throws { Remove-Worktree $repo $wt } 'hiányzó tulajdonosi rekord') -and (Test-Path (Join-Path $wt 'adat\fontos.txt'))) 'idegen, nem regisztrált wt-master: STOP, nem törlődött'
  Remove-Item -Recurse -Force $wt

  # L. útvonalbiztonság
  $real = Join-Path $tmp 'real'; New-Item -ItemType Directory $real | Out-Null; $lp = Join-Path $tmp 'linkparent'; New-Junction $lp $real
  Ok (Throws { Assert-SafePath (Join-Path $lp 'x\wt-master') } 'reparse point') 'reparse point a szülőkönyvtárban: elutasítva'
  Remove-Junction $lp $real
  Ok (Throws { Assert-SafePath (Join-Path $tmp 'a&calc') } 'nem biztonságos') 'cmd-metakarakter az útvonalban: elutasítva'
  Ok (Throws { Assert-SafePath 'relativ\ut' } 'nem abszolút') 'relatív útvonal: elutasítva'
  Ok (Throws { Assert-SafePath (Join-Path $tmp '..\x') } 'nem kanonikus') 'nem kanonikus (..) útvonal: elutasítva'

  # M. párhuzamos indítás
  $l1 = Open-RunLock $script:Base
  Ok (Throws { $l2 = Open-RunLock $script:Base; $l2.Dispose() } 'már fut') 'párhuzamos runner: a második indítás STOP'
  $l1.Dispose(); $l3 = Open-RunLock $script:Base; Ok ($null -ne $l3) 'a zár elengedése után új indítás lehetséges'; $l3.Dispose()

  Ok ((& $foreignState) -eq $foreignBefore -and (& $nmOk) -and (Git @('-C', $repo, 'rev-parse', 'HEAD')).Out.Trim() -eq $c2) 'végállapot: repo HEAD, node_modules és idegen worktree-k érintetlenek'
  # F25.7: élő, maszkolt kimenetközvetítés (Invoke-Native nem puffereli a teljes kimenetet; a napló soronként íródik)
  $js = Join-Path $tmp 'stream.js'
  [IO.File]::WriteAllText($js, "let i=0;const t=setInterval(()=>{i++;console.log('sor '+i+(i===2?' token eyJabcdefghijkl.abcdefghijkl.abcdefg':''));if(i===3){console.error('hiba-sor');}if(i===4){clearInterval(t);process.exitCode=5}},150)", $Utf8)
  $slog = Join-Path $tmp 'stream.log'
  $rc = Invoke-Native 'node' @($js) $tmp 60 $slog 'stream'
  $st = [IO.File]::ReadAllText($slog)
  Ok ($rc -eq 5) 'élő közvetítés: a gyermek kilépési kódja megmarad' "rc=$rc"
  # F28: a Job Object-felügyelő pipe nélkül, ugyanabba a fájlba irányítja a stdout-ot és a stderr-t (a pipe-lánc volt a blokkolási
  # kockázat) – a '[stderr]' előtag így nem állítható elő; helyette a stderr-sor megléte ÉS időrendi helye ellenőrzött
  $i3 = $st.IndexOf('sor 3'); $ie = $st.IndexOf('hiba-sor'); $i4 = $st.IndexOf('sor 4')
  Ok (($st -match 'sor 1') -and $i3 -ge 0 -and $ie -gt $i3 -and $i4 -gt $ie) 'élő közvetítés: stdout és stderr soronként, időrendben a naplóban' "sor3=$i3 stderr=$ie sor4=$i4"
  Ok (($st -notmatch 'eyJabcdefghijkl\.abcdefghijkl') -and ($st -match 'eyJ\*\*\*')) 'élő közvetítés: a token maszkolva (napló és konzol)'
  if ($env:OS -eq 'Windows_NT') {
    [IO.File]::WriteAllText($js, "setTimeout(()=>{},20000)", $Utf8)
    $t0 = Get-Date; $rc = Invoke-Native 'node' @($js) $tmp 3 $slog 'timeout'
    Ok (($rc -eq 124) -and (((Get-Date) - $t0).TotalSeconds -lt 15) -and ([IO.File]::ReadAllText($slog) -match 'IDOTULLEPES')) 'élő közvetítés: időkorlát okkal naplózva, csak a saját folyamatfa áll le'
  }
} finally {
  if ($sleeper -and -not $sleeper.HasExited) { try { $sleeper.Kill() } catch {} }
  Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
}
Write-Host ''; Write-Host "WORKTREE-BIZTONSÁG v5: $(if ($fail) { 'FAIL' } else { 'PASS' }) ($($n - $fail)/$n) · PowerShell $($PSVersionTable.PSVersion) · $(if ($env:OS -eq 'Windows_NT') { 'Windows junction' } else { 'nem Windows: szimbolikus link' })"
exit $(if ($fail) { 1 } else { 0 })
