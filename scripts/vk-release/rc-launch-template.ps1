# Védett Karrier – végleges Release Candidate @@SH@@ – egyetlen indítóblokk (natív Windows PowerShell 5.1)
# Másold be egyben egy PowerShell-ablakba. A ZIP legyen a Letöltések mappában: vk-karrier-rc-@@SH@@.zip
& {
    $ErrorActionPreference = 'Stop'
    $prevEnc = [Console]::OutputEncoding
    [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
    # F27: QuickEdit ki a futás idejére (egy kattintás az ablakba különben megállítja a konzolírást és vele a futást)
    function Disable-VkQuickEdit {
      if ($env:OS -ne 'Windows_NT') { return $null }
      try {
        if (-not ('VkConsoleMode' -as [type])) {
          Add-Type -Namespace '' -Name 'VkConsoleMode' -MemberDefinition ('[System.Runtime.InteropServices.DllImport("kernel32.dll", SetLastError = true)] public static extern System.IntPtr GetStdHandle(int nStdHandle); [System.Runtime.InteropServices.DllImport("kernel32.dll", SetLastError = true)] public static extern bool GetConsoleMode(System.IntPtr h, out uint mode); [System.Runtime.InteropServices.DllImport("kernel32.dll", SetLastError = true)] public static extern bool SetConsoleMode(System.IntPtr h, uint mode);')
        }
        $h = [VkConsoleMode]::GetStdHandle(-10); $m = [uint32]0
        if (-not [VkConsoleMode]::GetConsoleMode($h, [ref]$m)) { return $null }   # nincs konzol (átirányított bemenet) – nincs teendő
        if ([VkConsoleMode]::SetConsoleMode($h, (($m -band (-bnot [uint32]0x40)) -bor [uint32]0x80))) { return $m }
      } catch {}
      return $null
    }
    function Restore-VkQuickEdit($orig) { if ($null -ne $orig) { try { [void][VkConsoleMode]::SetConsoleMode([VkConsoleMode]::GetStdHandle(-10), [uint32]$orig) } catch {} } }
    $qeOrig = Disable-VkQuickEdit
    try {
        $zip  = Join-Path $env:USERPROFILE 'Downloads\vk-karrier-rc-@@SH@@.zip'
        $head = '@@HEAD@@'
        $dir  = Join-Path $env:USERPROFILE ('Downloads\vk-rc-@@SH@@-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
        $hashes = [ordered]@{
@@HASHES@@
        }
        #>>> VK-DISCOVERY-BEGIN (a tesztelt blokk: scripts/vk-test-env/test/launch-discovery.test.ps1)
        function Invoke-Exe([string]$exe, [string[]]$argv) {
            $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
            try { $out = (& $exe @argv 2>&1 | Out-String).Trim(); $code = $LASTEXITCODE } finally { $ErrorActionPreference = $prev }
            [pscustomobject]@{ Code = $code; Out = $out }
        }
        #>>> VK-INVOKE-BEGIN (a tesztelt blokk: scripts/vk-test-env/test/launch-invoke.test.ps1)
        # F30: a gyermek PowerShell-folyamat a konzolt ÖRÖKLI (nincs pipe, nincs kimenet-gyűjtés), a visszatérési érték KIZÁRÓLAG
        # a numerikus kilépési kód. A 19c79d1 indítójában a `& powershell.exe …` teljes stdout-ja is a függvény kimenetébe került,
        # így az $rc tömb lett. Start-Process -Wait helyett WaitForExit(): csak a saját folyamatra vár, a leszármazottakra nem
        # (egy háttérben maradt folyamat nem akaszthatja meg az indítót). Időkorlát esetén a saját folyamatfa leáll, kód 124.
        function Join-VkArgs([string[]]$argv) {
            ($argv | ForEach-Object {
                $a = [string]$_
                if ($a -eq '') { '""' }
                elseif ($a -notmatch '[\s"]') { $a }
                else { '"' + (($a -replace '(\\*)"', '$1$1\"') -replace '(\\+)$', '$1$1') + '"' }
            }) -join ' '
        }
        function Invoke-Ps([string]$file, [string[]]$argv, [int]$TimeoutSec = 0) {
            $all = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $file) + @($argv)
            $p = Start-Process -FilePath 'powershell.exe' -ArgumentList (Join-VkArgs $all) -NoNewWindow -PassThru
            [void]$p.Handle   # PS 5.1: a Handle lekérése nélkül az ExitCode üres maradhat
            if ($TimeoutSec -gt 0) {
                if (-not $p.WaitForExit($TimeoutSec * 1000)) {
                    Write-Host "IDŐTÚLLÉPÉS ($TimeoutSec mp): $([IO.Path]::GetFileName($file)) – a saját folyamatfa leáll" -ForegroundColor Red
                    & taskkill.exe /PID $p.Id /T /F 2>&1 | Out-Null
                    [void]$p.WaitForExit(30000)
                    return 124
                }
            } else { $p.WaitForExit() }
            $p.WaitForExit()   # a kilépési kód véglegesítése
            if ($null -eq $p.ExitCode) { return -1 }
            [int]$p.ExitCode
        }
        function Invoke-PsInteractive([string]$file, [string[]]$argv) { Invoke-Ps $file $argv 0 }   # az UAT a konzolt örökli: a kérdések láthatók, a válaszok beírhatók
        # A futás eredménye alapján: indulhat-e a tulajdonosi UAT (csak teljes technikai PASS-nál)
        function Get-VkUatGate($rc) {
            if (-not ($rc -is [int])) { return 'HIBA' }   # nem numerikus visszatérési érték (pl. kimenet-tömb) soha nem nyit kaput
            if ($rc -eq 0) { 'UAT' } elseif ($rc -eq 3) { 'NEM_TELJES' } else { 'FAIL' }
        }
        #<<< VK-INVOKE-END

        # 0. Repository-felderítés (F25.7): nincs merev útvonal. Jelölt = git munkakönyvtár (saját .git MAPPÁVAL, nem worktree),
        #    amelyben megvan a production alapcommit (0a57e17…). Keresés: $env:VK_REPO (ha megadod), különben rögzített, korlátos
        #    helyeken (Desktop\Projekt, OneDrive\Desktop\Projekt, Desktop, Documents; legfeljebb 2 szint, .vk-test-env/node_modules nélkül).
        #    Egy jelölt → azt használjuk. Több jelölt → az egyetlen, amelyben már van helyi tesztkörnyezet (.vk-test-env);
        #    ha ez sem egyértelmű: STOP (a jelöltek listájával; $env:VK_REPO-val választható).
        $base = '0a57e17a65cead2ac80b9f82a557ed6786d29d18'
        function Test-VkRepo([string]$d) {
            if (-not (Test-Path -LiteralPath (Join-Path $d '.git') -PathType Container)) { return $false }
            $t = Invoke-Exe 'git' @('-C', $d, 'rev-parse', '--show-toplevel')
            $norm = { param($x) ("$x" -replace '\\', '/').TrimEnd('/') }
            if ($t.Code -ne 0 -or -not ((& $norm $t.Out) -ieq (& $norm ([IO.Path]::GetFullPath($d))))) { return $false }
            (Invoke-Exe 'git' @('-C', $d, 'cat-file', '-e', "$base^{commit}")).Code -eq 0
        }
        if ($env:VK_REPO) {
            if (-not (Test-VkRepo $env:VK_REPO)) { throw "STOP: a VK_REPO ($env:VK_REPO) nem a Védett Sarok repository (nincs benne a $($base.Substring(0,7)) production-commit, vagy nem saját .git mappás munkakönyvtár)" }
            $repo = [IO.Path]::GetFullPath($env:VK_REPO).TrimEnd('\', '/'); Write-Host "Repository (VK_REPO): $repo"
        } else {
            $roots = @('Desktop\Projekt', 'OneDrive\Desktop\Projekt', 'Desktop', 'Documents') | ForEach-Object { Join-Path $env:USERPROFILE $_ } | Where-Object { Test-Path -LiteralPath $_ -PathType Container } | Select-Object -Unique
            $skip = @('node_modules', '.vk-test-env', '.git', '.next', 'AppData')
            $cand = New-Object System.Collections.ArrayList
            foreach ($r in $roots) {
                $l1 = @(Get-ChildItem -LiteralPath $r -Directory -Force -ErrorAction SilentlyContinue | Where-Object { $skip -notcontains $_.Name -and -not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) })
                $l2 = @($l1 | ForEach-Object { Get-ChildItem -LiteralPath $_.FullName -Directory -Force -ErrorAction SilentlyContinue | Where-Object { $skip -notcontains $_.Name -and -not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) } })
                foreach ($d in @($l1 + $l2)) { $full = [IO.Path]::GetFullPath($d.FullName).TrimEnd('\', '/'); if ($cand -notcontains $full -and (Test-VkRepo $full)) { [void]$cand.Add($full) } }
            }
            if ($cand.Count -eq 0) { throw "STOP: nem található a Védett Sarok repository (vizsgált helyek: $($roots -join '; ')). Add meg: `$env:VK_REPO = '<repo mappa>' és futtasd újra." }
            if ($cand.Count -gt 1) {
                $withEnv = @($cand | Where-Object { Test-Path -LiteralPath (Join-Path $_ '.vk-test-env') -PathType Container })
                if ($withEnv.Count -ne 1) { throw "STOP: több jelölt repository – nem választok önkényesen:`n  $($cand -join "`n  ")`nAdd meg: `$env:VK_REPO = '<a megfelelő mappa>' és futtasd újra." }
                Write-Host "Repository: $($cand.Count) jelölt közül az egyetlen meglévő helyi tesztkörnyezettel (.vk-test-env): $($withEnv[0])"
                $repo = $withEnv[0]
            } else { $repo = $cand[0]; Write-Host "Repository (automatikusan felderítve): $repo" }
        }
        #<<< VK-DISCOVERY-END

        # 1. Csomag- és integritásellenőrzés
        if (-not (Test-Path -LiteralPath $zip)) { throw "STOP: nincs meg a ZIP: $zip" }
        # F29: a TELJES ZIP SHA256-a a kicsomagolás ELŐTT ellenőrzött (eltérésnél semmi nem bomlik ki, semmi nem indul)
        $zipSha = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash
        if ($zipSha -ne '@@ZIPSHA@@') { throw "STOP: a ZIP SHA256-a eltér (kapott $zipSha, várt @@ZIPSHA@@) – nem csomagolom ki" }
        Write-Host "ZIP SHA256: egyezik ($zipSha)"
        Expand-Archive -LiteralPath $zip -DestinationPath $dir
        foreach ($k in $hashes.Keys) {
            $p = Join-Path $dir $k
            if (-not (Test-Path -LiteralPath $p)) { throw "STOP: hiányzó fájl: $k" }
            if ((Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash -ne $hashes[$k]) { throw "STOP: SHA256 eltérés: $k" }
        }
        Write-Host "Integritás: @@N@@ belső fájl SHA256 egyezik · kicsomagolva: $dir" -ForegroundColor Green

        # 2. Előfeltételek: Docker fut, a repository tiszta (a meglévő helyi tesztkörnyezetet a runner saját ellenőrzőpontjai kezelik)
        $d = Invoke-Exe 'docker' @('info', '--format', '{{.ServerVersion}}')
        if ($d.Code -ne 0) { throw "STOP: a Docker nem fut (docker info, kód $($d.Code)) – indítsd el a Docker Desktopot" }
        Write-Host "Docker: $($d.Out)"
        if (-not (Test-Path -LiteralPath (Join-Path $repo '.git'))) { throw "STOP: nem git repository: $repo" }
        $s = Invoke-Exe 'git' @('-C', $repo, 'status', '--porcelain', '--untracked-files=no')
        if ($s.Code -ne 0) { throw "STOP: git status sikertelen (kód $($s.Code))" }
        if ($s.Out) { throw "STOP: a repository nem tiszta:`n$($s.Out)" }
        Write-Host 'Repository: tiszta'

        # 3. Worktree-biztonsági önteszt (korábbi maradványok, karantén, idegen worktree-k) – csak PASS után indul a runner
        $runner = Join-Path $dir 'vk-master-runner.ps1'; $bundle = Join-Path $dir 'vk-karrier-rc-@@SH@@.bundle'
        $rc = Invoke-Ps (Join-Path $dir 'master-runner-worktree.test.ps1') @('-Runner', $runner) 900
        if ($rc -ne 0) { throw "STOP: a worktree-önteszt sikertelen (kód $rc) – a master runner NEM indult" }

        # 4. F32: alapértelmezés az UAT-KIPRÓBÁLÁS – a tulajdonos ELŐBB kipróbálhatja a teljes rendszert: telepítés (saját stack,
        #    migrációk, build), szintetikus fiókok, füstpróba és MENÜNAVIGÁCIÓS előellenőrzés után nyílik a böngésző. Ez NEM elfogadás
        #    és NEM release-bizonyíték (a jegyzőkönyv FELFEDEZŐ módú). Elfogadási UAT: $env:VK_GATE = '1' (előtte FAST_RELEASE_GATE).
        #    F31: teljes regresszió (minden csoport, O*NET, v0.6): $env:VK_FULL = '1'
        $full = "$env:VK_FULL" -eq '1'; $gated = $full -or ("$env:VK_GATE" -eq '1')
        $report = Join-Path $repo '.vk-test-env\master-report.md'; $diag = Join-Path $repo '.vk-test-env\diag'
        $explore = $false
        if (-not $gated) {
            Write-Host "UAT-KIPRÓBÁLÁS indul (F32): telepítés + menünavigációs előellenőrzés kb. 15–25 perc, utána megnyílik a böngésző. NEM elfogadás, NEM release-bizonyíték. Elfogadási UAT-hoz: `$env:VK_GATE = '1'" -ForegroundColor Cyan
            $explore = $true
        } else {
          if ($full) {
            Write-Host 'TELJES REGRESSZIÓ indul (több óra lehet) – VK_FULL=1' -ForegroundColor Cyan
            $rc = Invoke-Ps $runner @('-Repo', $repo, '-ExpectedHead', $head, '-Bundle', $bundle, '-FetchOnet')
          } else {
            Write-Host 'FAST_RELEASE_GATE indul (VK_GATE=1; becslés: 30–40 perc; RELEASE_CRITICAL tesztek + előfeltételek, NEM teljes regresszió)' -ForegroundColor Cyan
            $rc = Invoke-Ps $runner @('-Repo', $repo, '-ExpectedHead', $head, '-Bundle', $bundle, '-Fast')
          }
          $gate = Get-VkUatGate $rc
          $label = if ($full) { 'Teljes regresszió' } else { 'FAST_RELEASE_GATE' }
          if ($gate -eq 'HIBA') { Write-Host "HIBA: a futtató nem numerikus kilépési kódot adott ($rc) – UAT NEM indul" -ForegroundColor Red; return }
          if ($gate -ne 'UAT') {
            $what = if ($gate -eq 'NEM_TELJES') { 'NEM TELJES (nincs FAIL, de BLOCKED/SKIP/NOT_RUN/INTERRUPTED lépés – nem PASS)' } else { "FAIL (kilépési kód $rc)" }
            Write-Host "$label`: $what – elfogadási UAT NEM indul. Jelentés: $report · diagnosztika: $diag" -ForegroundColor $(if ($gate -eq 'NEM_TELJES') { 'Yellow' } else { 'Red' })
            Write-Host 'Kérlek, küldd el a diagnosztikai ZIP-et. Kipróbálhatod a felületet felfedező módban is: ez NEM elfogadás és NEM release-bizonyíték.' -ForegroundColor Yellow
            $a = Read-Host 'Felfedező kipróbálás indítása? (igen/nem)'
            if ("$a".Trim().ToLowerInvariant() -ne 'igen') { return }
            $explore = $true
          } else { Write-Host "$label`: PASS – $report$(if (-not $full) { ' (NEM teljes regressziós PASS)' })" -ForegroundColor Green }
        }

        # 5. Tulajdonosi UAT (izolált saját stack, szintetikus fiókok; 20–30 perc). Elfogadási kapu: azonos commit + gyors kapu vagy teljes PASS.
        Write-Host "UAT indul$(if ($explore) { ' – FELFEDEZŐ MÓD, nem elfogadás' }). Ellenőrzőlista: $(Join-Path $dir 'OWNER_UAT_CHECKLIST.md') · menüút-jelentés: $(Join-Path $repo '.vk-test-env\uat-nav-check.md')" -ForegroundColor Cyan
        $ua = @('-Repo', $repo, '-ExpectedHead', $head, '-Bundle', $bundle, '-Uat'); if ($explore) { $ua += '-Explore' }
        $rc = Invoke-PsInteractive $runner $ua
        $uat = Join-Path $repo '.vk-test-env\uat-report.md'
        # 6. Összegzés
        if ($explore) { Write-Host "FELFEDEZŐ kipróbálás vége (kód $rc) – NEM elfogadás. Jegyzőkönyv: $uat" -ForegroundColor Yellow }
        elseif ($rc -eq 0) { Write-Host "UAT: ELFOGADVA – jegyzőkönyv: $uat · jelentés: $report (ez NEM production-telepítési engedély; szakmai és jogi jóváhagyás külön)" -ForegroundColor Green }
        elseif ($rc -eq 3) { Write-Host "UAT: NEM ELFOGADVA / ZÁRT KAPU – $uat · $report" -ForegroundColor Yellow }
        else { Write-Host "UAT: hiba (kód $rc) – $report · diagnosztika: $diag" -ForegroundColor Red }
    } finally { Restore-VkQuickEdit $qeOrig; [Console]::OutputEncoding = $prevEnc }
}
