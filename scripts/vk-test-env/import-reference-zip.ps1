<#
Védett Karrier – az eredeti v0.5 referenciacsomag (ZIP) biztonságos helyi importja, natív Windows PowerShell 5.1.
  powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\vk-test-env\import-reference-zip.ps1 [-Zip <útvonal>] [-ExpectVersion X.Y.Z] [-ExpectSha256 <a ZIP SHA256-ja>]
-Zip nélkül a Letöltések mappában pontosan egy *referen*.zip fájlt keres; több vagy nulla találat esetén megáll.
Lépések: kicsomagolás ideiglenes, gitignore-olt mappába → a két szükséges fájl azonosítása (pontosan egy-egy) →
offline ellenőrzés (séma, verzió, duplikációk, ismeretlen értékek, forrás- és licencmetaadatok) → másolás a
.vk-test-env\reference\ mappába (gitignore-olt; repóba, bundle-be nem kerül) → szakértői validációs export (CSV).
Adatbázist, hálózatot nem használ; szakmai jóváhagyást nem ad. Kilépés: 0 PASS, 1 FAIL, 3 BLOCKED (nincs ZIP/fájl).
#>
[CmdletBinding()]
param([string]$Zip, [string]$ExpectVersion, [string]$ExpectSha256)
Set-StrictMode -Version 2
$ErrorActionPreference = 'Stop'
$Utf8 = New-Object System.Text.UTF8Encoding $false
$PrevConsoleEnc = [Console]::OutputEncoding; [Console]::OutputEncoding = $Utf8; $OutputEncoding = $Utf8
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$Dest = Join-Path $Root '.vk-test-env\reference'
$Need = @('vk-reference-data-v1.json', 'vk-skills-description-hu.json')
$Tmp = Join-Path $Root (".vk-test-env\reference-unzip-" + [guid]::NewGuid().ToString('N'))
$script:rc = 1
function Run-Node([string[]]$argv) {
  $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try { & node @argv | Out-Host; return $LASTEXITCODE } finally { $ErrorActionPreference = $prev }
}
try { & {
  Set-Location $Root
  if (-not $Zip) {
    $dl = Join-Path $env:USERPROFILE 'Downloads'
    $c = @(Get-ChildItem $dl -Filter '*.zip' -ErrorAction SilentlyContinue | Where-Object { $_.Name -match 'referen' })
    if ($c.Count -ne 1) { Write-Host "BLOCKED: a Letöltések mappában $($c.Count) *referen*.zip található – add meg: -Zip <a v0.5 csomag ZIP-je>"; $script:rc = 3; return }
    $Zip = $c[0].FullName
  }
  if (-not (Test-Path $Zip)) { Write-Host "BLOCKED: nincs ilyen fájl: $Zip"; $script:rc = 3; return }
  $zipHash = (Get-FileHash $Zip -Algorithm SHA256).Hash
  Write-Host "ZIP: $Zip  ·  SHA256: $zipHash"
  if ($ExpectSha256 -and $zipHash -ne $ExpectSha256.Trim().ToUpperInvariant()) { Write-Host "FAIL: a ZIP SHA256-ja nem egyezik a várt értékkel ($ExpectSha256) – nem importáltam." -ForegroundColor Red; $script:rc = 1; return }
  New-Item -ItemType Directory -Force -Path $Tmp | Out-Null
  Expand-Archive -LiteralPath $Zip -DestinationPath $Tmp -Force
  # útvonal-bejárás ellen: minden kicsomagolt fájlnak a saját ideiglenes mappán belül kell lennie
  $tmpFull = (Resolve-Path $Tmp).Path
  foreach ($f in Get-ChildItem $Tmp -Recurse -File) { if (-not $f.FullName.StartsWith($tmpFull, [StringComparison]::OrdinalIgnoreCase)) { throw "gyanús útvonal a ZIP-ben: $($f.FullName)" } }
  $found = @{}
  foreach ($n in $Need) {
    $m = @(Get-ChildItem $Tmp -Recurse -File -Filter $n)
    if ($m.Count -ne 1) { Write-Host "BLOCKED: a ZIP-ben $($m.Count) db $n található (pontosan 1 kell)"; $script:rc = 3; return }
    $found[$n] = $m[0].FullName
  }
  $argv = @('scripts/vk-test-env/reference-package-check.mjs', "--dir=$(Split-Path $found[$Need[0]])")
  if ($ExpectVersion) { $argv += "--expect-version=$ExpectVersion" }
  if ((Split-Path $found[$Need[0]]) -ne (Split-Path $found[$Need[1]])) {   # külön mappában vannak: közös ellenőrzési mappa
    $chk = Join-Path $Tmp '_check'; New-Item -ItemType Directory -Force -Path $chk | Out-Null
    foreach ($n in $Need) { Copy-Item $found[$n] (Join-Path $chk $n) -Force }
    $argv[1] = "--dir=$chk"
  }
  $c = Run-Node $argv
  if ($c -ne 0) { Write-Host 'FAIL: a csomag ellenőrzése nem PASS – nem másoltam be.' -ForegroundColor Red; $script:rc = 1; return }
  New-Item -ItemType Directory -Force -Path $Dest | Out-Null
  foreach ($n in $Need) { Copy-Item $found[$n] (Join-Path $Dest $n) -Force }
  $csv = Join-Path $Dest 'szakertoi-validacio.csv'
  $e = Run-Node @('scripts/vk-test-env/reference-validation-export.mjs', "--dir=$Dest", "--out=$csv")
  if ($e -ne 0) { Write-Host 'FAIL: a szakértői validációs export nem készült el' -ForegroundColor Red; $script:rc = 1; return }
  Write-Host "PASS: bemásolva ide: $Dest (gitignore-olt) · szakértői export: $csv"
  Write-Host 'Szakmai jóváhagyás: NINCS megadva (a jovahagyasi_statusz oszlop „NEM VALIDÁLT”). Következő: a CSV szakértői átnézése.'
  $script:rc = 0
} } catch {
  Write-Host "MEGSZAKÍTVA: $($_.Exception.Message)" -ForegroundColor Red; $script:rc = 1
} finally {
  Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $Tmp
  [Console]::OutputEncoding = $PrevConsoleEnc
}
exit $rc
