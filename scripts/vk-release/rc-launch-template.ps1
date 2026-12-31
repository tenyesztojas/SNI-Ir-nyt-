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
        function Invoke-Ps([string]$file, [string[]]$argv) {
            $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
            # F28: pipe nélkül – a gyermek közvetlenül a konzolt örökli (a b8b2197-ben a pipe-lánc blokkolási kockázat volt)
            try { & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $file @argv; $code = $LASTEXITCODE } finally { $ErrorActionPreference = $prev }
            [int]$code
        }
        function Invoke-PsInteractive([string]$file, [string[]]$argv) {   # az UAT a konzolt örökli (kérdések láthatók, válaszok beírhatók)
            $all = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $file) + $argv
            $p = Start-Process -FilePath 'powershell.exe' -ArgumentList (($all | ForEach-Object { if ($_ -match '\s') { '"' + $_ + '"' } else { $_ } }) -join ' ') -NoNewWindow -Wait -PassThru
            [int]$p.ExitCode
        }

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
        $rc = Invoke-Ps (Join-Path $dir 'master-runner-worktree.test.ps1') @('-Runner', $runner)
        if ($rc -ne 0) { throw "STOP: a worktree-önteszt sikertelen (kód $rc) – a master runner NEM indult" }

        # 4–15. Teljes automatizált futás: izolált stack, v0.5 felderítés, O*NET 31.0 (hivatalos, CC BY 4.0), valódi v0.6, licenc,
        #        import, Docker-integráció, referencia-E2E, biztonság, böngészős regresszió, UAT-füstpróba, RC_FREEZE-integritás
        $rc = Invoke-Ps $runner @('-Repo', $repo, '-ExpectedHead', $head, '-Bundle', $bundle, '-FetchOnet')
        $report = Join-Path $repo '.vk-test-env\master-report.md'
        if ($rc -eq 3) { Write-Host "NEM TELJES: nincs FAIL, de BLOCKED/SKIP lépés van (ez NEM PASS) – UAT NEM indul. Jelentés: $report · diagnosztika: $(Join-Path $repo '.vk-test-env\diag')" -ForegroundColor Yellow; return }
        if ($rc -ne 0) { Write-Host "FAIL (kilépési kód $rc) – UAT NEM indul. Jelentés: $report · diagnosztika: $(Join-Path $repo '.vk-test-env\diag')" -ForegroundColor Red; return }
        Write-Host "Automatizált futás: minden lépés PASS – $report" -ForegroundColor Green

        # 16. Tulajdonosi UAT – automatikusan indul (szigorú kapu: azonos commit, teljes PASS, RC_FREEZE, referenciaadat a futásból igazolva)
        Write-Host "UAT indul (45–60 perc). Ellenőrzőlista: $(Join-Path $dir 'OWNER_UAT_CHECKLIST.md')" -ForegroundColor Cyan
        $rc = Invoke-PsInteractive $runner @('-Repo', $repo, '-ExpectedHead', $head, '-Bundle', $bundle, '-Uat')
        $uat = Join-Path $repo '.vk-test-env\uat-report.md'
        # 17. Összegzés
        if ($rc -eq 0) { Write-Host "UAT: ELFOGADVA – jegyzőkönyv: $uat · jelentés: $report (ez NEM production-telepítési engedély; szakmai és jogi jóváhagyás külön)" -ForegroundColor Green }
        elseif ($rc -eq 3) { Write-Host "UAT: NEM ELFOGADVA / ZÁRT KAPU – $uat · $report" -ForegroundColor Yellow }
        else { Write-Host "UAT: hiba (kód $rc) – $report · diagnosztika: $(Join-Path $repo '.vk-test-env\diag')" -ForegroundColor Red }
    } finally { Restore-VkQuickEdit $qeOrig; [Console]::OutputEncoding = $prevEnc }
}
