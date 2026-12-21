<#
  Védett Karrier – állandó, újrafelhasználható Windows-frissítő (Windows PowerShell 5.1; UTF-8 BOM-mal mentve).

  Használat (bármely mappából):
    powershell -NoProfile -ExecutionPolicy Bypass -File <repo>\scripts\vk-release\vk-update.ps1
  Paraméterek (mind opcionális):
    -Bundle <út>      alapból a Letöltések legújabb vedett-karrier-update-*.bundle fájlja
    -Sha256 <hex>     alapból a bundle mellett lévő <bundle>.sha256 (vagy .sha256.txt) fájl bundle-re vonatkozó sora (kötelező valamelyik)
    -RepoPath <út>    alapból: aktuális mappa → a szkript saját repója → Asztal\Projekt\* (pontosan egy találat)
    -NoReadiness      csak frissít, readiness nélkül
    -DevServer        E2E `next dev` módban (összehasonlító méréshez)
    -Production       TULAJDONOSI INDÍTÁS: hibátlan frissítés + readiness (kód 0) után a production mentés, izolált
                      visszaállítási próba, bizonyíték-ellenőrzés és READ-ONLY preflight (prod-backup-preflight.ps1).
                      A kapcsolati URI-t és a jelmondatot rejtetten kéri; production-írás és funkciókapu-nyitás nincs.

  Garanciák: csak fast-forward; piszkos munkakönyvtárnál STOP; npm ci csak változott lockfile vagy hiányzó függőség esetén;
  csak a saját gyermekfolyamatát kezeli; nincs törlés a repón kívül (a saját diagnosztikai staging mappán kívül); nem kér
  production jelszót (-Production nélkül); hiba esetén egyetlen maszkolt diagnosztikai ZIP a Letöltésekben. Kilépési kód: a readiness kódja
  (0 = nincs FAIL), frissítési hiba esetén 2.
#>
param([string]$Bundle, [string]$Sha256, [string]$RepoPath, [switch]$NoReadiness, [switch]$DevServer, [switch]$Production)
$ErrorActionPreference = 'Stop'
$PrevEnc = [Console]::OutputEncoding; [Console]::OutputEncoding = [Text.Encoding]::UTF8
$Dl = Join-Path $env:USERPROFILE 'Downloads'
$Branch = 'release/karrier-rc-next15'; $SecBranch = 'security/next15-standalone'
function Say([string]$m, [string]$c = 'Gray') { Write-Host ("[{0}] {1}" -f (Get-Date).ToString('HH:mm:ss'), $m) -ForegroundColor $c }
# NB: a függvény neve nem lehet „Git”: PowerShellben a függvény elfedné a git parancsot (végtelen rekurzió)
# PS 5.1: Stop mellett a natív stderr (pl. fetch-állapot) 2>&1-gyel kivételt dobna – itt a kilépési kód dönt
function GitOk {
  $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try { $o = @(& git @args 2>&1 | ForEach-Object { "$_" }) } finally { $ErrorActionPreference = $prev }
  if ($LASTEXITCODE -ne 0) { throw "git $($args -join ' '): $($o -join ' ')" }; $o
}
function Get-EolStale {
  # eol=lf-re rögzített, de a munkapéldányban CRLF fájlok (pl. a szabály előtti checkoutból maradtak; a git status ezt nem jelzi)
  @(& git ls-files --eol | Where-Object { $_ -match '^i/lf\s+w/crlf\s+attr/[^\t]*\beol=lf\b' } | ForEach-Object { ($_ -split "`t", 2)[1] })
}
function Is-Repo([string]$p) { $p -and (Test-Path (Join-Path $p '.git')) -and (Test-Path (Join-Path $p 'scripts\vk-release\readiness.ps1')) }

try {
  # ---- repó felismerése ----
  if (-not $RepoPath) {
    $cand = @((Get-Location).Path, (Split-Path (Split-Path $PSScriptRoot -Parent) -Parent)) | Where-Object { Is-Repo $_ }
    if (-not $cand) {
      $proj = Join-Path $env:USERPROFILE 'Desktop\Projekt'
      # két szint mélyen (pl. Projekt\0624\_karrier_parity_1216)
      if (Test-Path $proj) { $cand = @(Get-ChildItem $proj -Directory -Recurse -Depth 1 -ErrorAction SilentlyContinue | Where-Object { Is-Repo $_.FullName } | ForEach-Object { $_.FullName }) }
      if (@($cand).Count -gt 1) { throw "több Karrier-repó található – add meg: -RepoPath (`n  $(@($cand) -join "`n  "))" }
    }
    $RepoPath = @($cand)[0]
  }
  if (-not (Is-Repo $RepoPath)) { throw "nem Védett Karrier repó: '$RepoPath' – add meg: -RepoPath" }
  Set-Location $RepoPath; Say "Repó: $RepoPath"

  # ---- bundle + SHA256 ----
  if (-not $Bundle) {
    $Bundle = (Get-ChildItem $Dl -Filter 'vedett-karrier-update-*.bundle' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1).FullName
    if (-not $Bundle) { throw "nincs vedett-karrier-update-*.bundle a Letöltésekben ($Dl)" }
  }
  if (-not (Test-Path $Bundle)) { throw "hiányzik: $Bundle" }
  if (-not $Sha256) {
    # elfogadott nevek (a böngésző .txt-t fűzhet a letöltéshez): <bundle>.sha256, <bundle>.sha256.txt, <bundle név .bundle nélkül>.sha256.txt
    $bn = [IO.Path]::GetFileName($Bundle)
    $cand = @("$Bundle.sha256", "$Bundle.sha256.txt", ($Bundle -replace '\.bundle$', '.sha256.txt')) | Where-Object { Test-Path $_ }
    if (-not $cand) { throw "nincs SHA256: add meg -Sha256, vagy tedd mellé: $Bundle.sha256" }
    $sf = @($cand)[0]
    # a fájlban a bundle saját sora számít (több fájl hash-e is lehet benne); egyetlen mező esetén az első sor
    $lines = @(Get-Content $sf -Encoding UTF8 | ForEach-Object { $_.Trim().TrimStart([char]0xFEFF) } | Where-Object { $_ })
    $Sha256 = $null
    foreach ($l in $lines) {   # „<hash>  <fájlnév>” sor (sha256sum-formátum)
      $f = $l -split '\s+', 2
      if ($f.Count -eq 2 -and ($f[1].TrimStart('*') -replace '^.*[\\/]', '') -eq $bn) { $Sha256 = $f[0]; break }
    }
    if (-not $Sha256) {
      if ($lines.Count -eq 1 -and ($lines[0] -split '\s+').Count -eq 1) { $Sha256 = $lines[0] }
      else { throw "a SHA256-fájlban ($([IO.Path]::GetFileName($sf))) nincs sor ehhez: $bn" }
    }
    if ($Sha256 -notmatch '^[0-9a-fA-F]{64}$') { throw "érvénytelen SHA256 a fájlban: $([IO.Path]::GetFileName($sf))" }
  }
  $h = (Get-FileHash $Bundle -Algorithm SHA256).Hash.ToLower()
  if ($h -ne $Sha256.Trim().ToLower()) { throw "SHA256 ELTÉR ($([IO.Path]::GetFileName($Bundle))): $h" }
  Say "Bundle: $([IO.Path]::GetFileName($Bundle)) · SHA256: PASS" Green

  # ---- tisztaság, kiinduló commit, cél ----
  # Egyetlen engedett kivétel: a korábban (tévesen) követett, generált TypeScript-gyorsítótár. A célcommit már nem követi,
  # így tartalma semmilyen ellenőrzött állapotot nem hordoz; minden más változás továbbra is STOP.
  $dirty = @(GitOk status --porcelain)
  if ($dirty.Count -eq 1 -and $dirty[0] -match '^ M tsconfig\.tsbuildinfo$') {
    [void](GitOk checkout -- tsconfig.tsbuildinfo); Say 'tsconfig.tsbuildinfo (generált gyorsítótár) visszaállítva – a célcommit már nem követi' Yellow
  }
  if (GitOk status --porcelain) { throw 'a munkakönyvtár nem tiszta – STOP (semmit nem módosítottam)' }
  # Repó-azonosság: a production hotfix commitja (65ab770) jelen van; release-vonal: a kivett ág neve szabad, de nem lehet
  # main/master/production/security/*, és a HEAD-nek a bundle release-ágának ősének kell lennie (lent: fast-forward ellenőrzés).
  $prevE = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  & git cat-file -e '65ab770e340fe57aa4c45a26e270d4ec423a952f^{commit}' 2>$null; $idRc = $LASTEXITCODE
  $ErrorActionPreference = $prevE
  if ($idRc -ne 0) { throw 'nem az SNI/Védett Karrier repó (hiányzik a 65ab770 production commit) – STOP' }
  $cur = (& git symbolic-ref -q --short HEAD)
  if (-not $cur) { throw 'leválasztott HEAD – válts a helyi release-ágra – STOP' }
  $cur = "$cur".Trim()
  if ($cur -match '^(main|master|production|prod|security/.*)$') { throw "a kivett ág ('$cur') nem release-ág – a frissítő ezt nem módosítja – STOP" }
  [void](GitOk bundle verify $Bundle)
  $heads = @(GitOk bundle list-heads $Bundle)
  $to = (($heads | Where-Object { $_ -match " refs/heads/$([regex]::Escape($Branch))$" }) -split ' ')[0]
  $sec = (($heads | Where-Object { $_ -match " refs/heads/$([regex]::Escape($SecBranch))$" }) -split ' ')[0]
  if (-not $to) { throw "a bundle nem tartalmazza: $Branch" }
  $from = (GitOk rev-parse HEAD).Trim()
  if ($from -eq $to) { Say "Már telepítve: $to" }
  else {
    [void](GitOk fetch -q $Bundle "refs/heads/${Branch}:refs/remotes/vkb/rc" --tags)
    & git merge-base --is-ancestor $from $to; if ($LASTEXITCODE -ne 0) { throw "a jelenlegi HEAD ($from) nem őse a célnak ($to) – nincs fast-forward, STOP" }
    [void](GitOk merge --ff-only -q vkb/rc)   # a kivett ág ($cur) fast-forwardja
    Say "Fast-forward: $($from.Substring(0,7)) → $($to.Substring(0,7)) PASS" Green
  }
  if ($sec) {
    [void](GitOk fetch -q $Bundle "refs/heads/${SecBranch}:refs/remotes/vkb/sec")
    $old = (& git for-each-ref --format='%(objectname)' "refs/heads/$SecBranch")
    if (-not $old) { [void](GitOk branch $SecBranch $sec) }
    else { & git merge-base --is-ancestor $old $sec; if ($LASTEXITCODE -eq 0) { [void](GitOk branch -f $SecBranch $sec) } else { Say "$SecBranch nem fast-forward – változatlanul hagyva" Yellow } }
  }
  # ---- eol=lf rögzített fájlok: a már kint lévő CRLF-példányok újrakivétele (csak ezek a fájlok) ----
  # `git ls-files --eol` sor: "i/lf    w/crlf  attr/text eol=lf      <TAB>út" – az attr mező szóközt tartalmaz
  $fix = @(Get-EolStale)
  if ($fix.Count) { foreach ($f in $fix) { Remove-Item -Force -LiteralPath $f }; [void](GitOk checkout -- @fix); Say "eol=lf újrakivétel: $($fix.Count) fájl" }
  if ((Get-FileHash scripts\vk-backup\backup-and-restore-test.ps1 -Algorithm SHA256).Hash -ne '5CFCB7D973E9C39D74085EADCE1E5CA4EE92F49B49147E177F7FC936BEC203BB') { throw 'az eredeti mentőszkript nem bájtazonos – STOP' }
  if (GitOk status --porcelain) { throw 'a munkakönyvtár a frissítés után nem tiszta – STOP' }

  # ---- függőségek ----
  $lockChanged = ($from -ne $to) -and [bool](& git diff --name-only $from $to -- package.json package-lock.json)
  if ($lockChanged -or -not (Test-Path node_modules\next\package.json) -or -not (Test-Path node_modules\.package-lock.json)) {
    Say 'npm ci (változott lockfile vagy hiányzó függőség)' Cyan
    & npm ci --no-audit --no-fund; if ($LASTEXITCODE -ne 0) { throw 'npm ci FAIL' }
  } else { Say 'Függőségek: változatlan lockfile – npm ci kihagyva' }
} catch {
  Say "FRISSÍTÉS MEGÁLLT: $($_.Exception.Message)" Red
  [Console]::OutputEncoding = $PrevEnc; exit 2
}
# ---- v0.5 referenciacsomag: ha az EREDETI ZIP a Letöltésekben van és még nincs importálva, automatikus helyi import ----
# (import-reference-zip.ps1: SHA256, séma/provenance, offline validálás, gitignore-olt cél; szakmai validálás külön kapu marad)
$refZip = @(Get-ChildItem $Dl -Filter '*.zip' -ErrorAction SilentlyContinue | Where-Object { $_.Name -match 'referen' })
$refDst = Join-Path $RepoPath '.vk-test-env\reference\vk-reference-data-v1.json'
if ($refZip.Count -eq 1 -and (-not (Test-Path $refDst) -or (Get-Item $refDst).LastWriteTime -lt $refZip[0].LastWriteTime)) {
  Say "Referenciacsomag: $($refZip[0].Name) – helyi import" Cyan
  & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $RepoPath 'scripts\vk-test-env\import-reference-zip.ps1') -Zip $refZip[0].FullName
  if ($LASTEXITCODE -ne 0) { Say "Referenciacsomag importja nem sikerült (kód $LASTEXITCODE) – a reference-kapu BLOCKED marad, a többi ellenőrzés fut" Yellow }
} elseif ($refZip.Count -gt 1) { Say "Referenciacsomag: $($refZip.Count) *referen*.zip a Letöltésekben – nem választok; futtasd: scripts\vk-test-env\import-reference-zip.ps1 -Zip <fájl>" Yellow }
elseif (-not (Test-Path $refDst)) { Say 'Referenciacsomag: nincs (vedett-karrier-referencia-v0.5.zip) – a Karrieriránytű képességleírás-ellenőrzése SKIP, a B/C kapu BLOCKED' }
# lefedettségi audit (offline, csak olvas; a kimenet a gitignore-olt .vk-test-env\reference\audit mappába kerül; nem kapu)
if (Test-Path $refDst) {
  Push-Location $RepoPath
  try { $prevA = $ErrorActionPreference; $ErrorActionPreference = 'Continue'; & node scripts/vk-test-env/reference-coverage-audit.mjs 2>$null | Out-Host; $ErrorActionPreference = $prevA
    if ($LASTEXITCODE -ne 0) { Say "Lefedettségi audit nem készült el (kód $LASTEXITCODE) – a kiadási kapukat nem érinti" Yellow } }
  finally { Pop-Location }
}
if ($NoReadiness -and $Production) { Say 'STOP: a -Production readiness nélkül nem futhat' Red; [Console]::OutputEncoding = $PrevEnc; exit 2 }
if ($NoReadiness) { Say 'Readiness kihagyva (-NoReadiness).'; [Console]::OutputEncoding = $PrevEnc; exit 0 }

# ---- readiness: élő kimenet + 30 mp-es életjel; csak a saját gyermekfolyamat ----
$head = (& git rev-parse --short HEAD).Trim()
$RunStart = Get-Date
$logDir = Join-Path $RepoPath '.vk-release'; New-Item -ItemType Directory -Force $logDir | Out-Null
$out = Join-Path $logDir 'vk-update-readiness.log'; $err = Join-Path $logDir 'vk-update-readiness.err.log'
Remove-Item -Force -ErrorAction SilentlyContinue $out, $err
$argList = "-NoProfile -ExecutionPolicy Bypass -File `"$RepoPath\scripts\vk-release\readiness.ps1`" -E2E"
if ($DevServer) { $env:VK_E2E_DEV_SERVER = '1' }
$p = Start-Process powershell -ArgumentList $argList -WorkingDirectory $RepoPath -NoNewWindow -PassThru -RedirectStandardOutput $out -RedirectStandardError $err
[void]$p.Handle   # PS 5.1: enélkül az ExitCode üres maradhat
$seen = 0; $last = Get-Date; $sw = [Diagnostics.Stopwatch]::StartNew()
while (-not $p.HasExited) {
  Start-Sleep -Seconds 2
  if (Test-Path $out) {
    $all = @(Get-Content $out -Encoding UTF8 -ErrorAction SilentlyContinue)
    if ($all.Count -gt $seen) { $all[$seen..($all.Count - 1)] | ForEach-Object { Write-Host $_ }; $seen = $all.Count; $last = Get-Date }
  }
  if (((Get-Date) - $last).TotalSeconds -ge 30) { Say ("… fut ({0:mm\:ss}), utolsó kimenet óta {1} mp" -f $sw.Elapsed, [int]((Get-Date) - $last).TotalSeconds) DarkGray; $last = Get-Date }
}
$p.WaitForExit()
if (Test-Path $out) { $all = @(Get-Content $out -Encoding UTF8); if ($all.Count -gt $seen) { $all[$seen..($all.Count - 1)] | ForEach-Object { Write-Host $_ } } }
if ((Test-Path $err) -and (Get-Item $err).Length) { Get-Content $err -Encoding UTF8 -Tail 20 | ForEach-Object { Write-Host $_ -ForegroundColor DarkYellow } }
Remove-Item Env:VK_E2E_DEV_SERVER -ErrorAction SilentlyContinue
$rc = [int]$p.ExitCode

if ($rc -ne 0) {
  # ---- egyetlen maszkolt diagnosztikai ZIP (szintetikus helyi adatok; kulcs/jelszó/.env nélkül) ----
  $zip = Join-Path $Dl "vk-diag-$head.zip"
  $stg = Join-Path $env:TEMP "vk-diag-$head-$PID"; New-Item -ItemType Directory $stg | Out-Null
  try {
    $items = @('.vk-release\readiness.json', '.vk-release\vk-update-readiness.log', '.vk-release\vk-update-readiness.err.log', '.vk-test-env\diag\karrier-unit.json', '.vk-test-env\e2e-report.md', '.vk-test-env\parity-report.md')
    # csak a MOSTANI futás fájljai (korábbi diagnosztikai ZIP-ek és régi naplók nem kerülnek bele)
    $items = @($items | Where-Object { (Test-Path $_) -and (Get-Item $_).LastWriteTime -ge $RunStart })
    $items += @(Get-ChildItem '.vk-test-env\logs' -Filter 'e2e-*.log' -ErrorAction SilentlyContinue | Where-Object { $_.LastWriteTime -ge $RunStart } | ForEach-Object { $_.FullName })
    foreach ($i in $items) { Copy-Item $i $stg }
    foreach ($f in Get-ChildItem $stg -File | Where-Object { $_.Extension -ne '.zip' }) {
      $t = [IO.File]::ReadAllText($f.FullName)
      if ($f.Length -gt 2MB) { $t = $t.Substring($t.Length - 2MB) }   # nagy napló: csak a vége
      $t = $t -replace 'eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+', '[JWT]' -replace '(?i)(password|passwd|secret|token|apikey|api_key|service_role_key)(["'':=\s]+)[^\s"'',]+', '$1$2[MASZK]' -replace 'postgres(ql)?://[^\s"'']+', 'postgres://[MASZK]' -replace '[A-Za-z0-9._%+-]+@(?!e2e\.invalid)[A-Za-z0-9.-]+\.[A-Za-z]{2,}', '[EMAIL]'
      [IO.File]::WriteAllText($f.FullName, $t, (New-Object Text.UTF8Encoding($true)))
    }
    Get-ChildItem $stg -Include 'credentials*', '.env*' -Recurse | Remove-Item -Force
    Remove-Item -Force -ErrorAction SilentlyContinue $zip
    Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::CreateFromDirectory($stg, $zip)
    Say "Maszkolt diagnosztikai csomag: $zip" Yellow
  } finally { Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $stg }   # csak a saját staging mappa
}
Say ("Összesítés: HEAD {0} · readiness kilépési kód {1} (0 = nincs FAIL; A/B/C a .vk-release\readiness.json-ban) · {2:mm\:ss}" -f $head, $rc, $sw.Elapsed) $(if ($rc) { 'Yellow' } else { 'Green' })
if ($Production) {
  # ---- tulajdonosi indítás: production mentés + izolált visszaállítás + READ-ONLY preflight (csak hibátlan technikai állapotból) ----
  if ($rc -ne 0) { Say 'Production mentés/preflight NEM indul: a technikai readiness nem hibátlan (kód ≠ 0)' Red; [Console]::OutputEncoding = $PrevEnc; exit $rc }
  Say 'Production mentés + preflight indul (tulajdonosi indítás, -Production)…' Cyan
  & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $RepoPath 'scripts\vk-release\prod-backup-preflight.ps1')
  $rc = $LASTEXITCODE
  Say ("Production mentés + preflight kilépési kód: {0} (0 = PASS · 3 = kézi tételekkel · 1 = STOP)" -f $rc) $(if ($rc -eq 0) { 'Green' } else { 'Yellow' })
}
[Console]::OutputEncoding = $PrevEnc
exit $rc
