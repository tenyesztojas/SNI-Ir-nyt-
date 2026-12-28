<#
Védett Karrier – F8 referenciaforrás-kereső (natív Windows PowerShell 5.1; pwsh 7 alatt is fut).
  powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\vk-test-env\find-reference-sources.ps1 [-RepoRoot <eredeti repó>] [-ExtraDir <mappa>] [-Report <json>]
Csak ELŐRE MEGHATÁROZOTT mappákban és ISMERT fájlnevek (és „ (1)”-típusú másolatnevek) alapján keres: a felhasználói mappák
legfelső szintjén, a Letöltések és a Desktop\Projekt mappában legfeljebb 3 szint mélyen (node_modules, .git, AppData kihagyva,
linkeket nem követ), valamint az eredeti repó .vk-test-env\reference mappájában. Teljes lemezszkennelés nincs; nem tölt le,
hálózatot és adatbázist nem használ. A már feldolgozott v0.5 JSON-t (vk-reference-data-v1.json) újrahasznosítja, de az eredeti
ZIP hiányát külön jelzi (PROCESSED, nem OK). Ellenőrzés: méret, SHA256 (ahol ismert), ZIP-épség és elvárt belső fájlok, PDF-fejléc.
A megtalált forrásokat a gitignore-olt .vk-test-env\reference\sources\ mappába másolja (repóba, bundle-be NEM kerül).
Nyers KSH/O*NET/ESCO forrás commitolása és publikálása TILOS. Kilépés: 0 mind megvan · 3 BLOCKED (hiányzik) · 1 FAIL (sérült/eltérő).
#>
[CmdletBinding()]
param([string[]]$ExtraDir = @(), [string]$Report, [string]$RepoRoot)
Set-StrictMode -Version 2
$ErrorActionPreference = 'Stop'
# UTF-8 kimenet: a master runner a gyermek stdout-ját UTF-8-ként olvassa (PS 5.1 alapból OEM-kódlappal írna → hibás ékezetek)
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false; $OutputEncoding = [Console]::OutputEncoding
Add-Type -AssemblyName System.IO.Compression.FileSystem
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$Dest = Join-Path $Root '.vk-test-env\reference\sources'
if (-not $Report) { $Report = Join-Path $Root '.vk-test-env\reference\sources-report.json' }

# Ismert források. Sha256: csak ahol a tulajdonos igazolt értéket adott; máshol a hash-t rögzítjük, nem találjuk ki.
$Known = @(
  @{ Id = 'v05';   Name = 'vedett-karrier-referencia-v0.5.zip'; Kind = 'zip'; Size = 358169; Sha256 = '9CEFDC9BDB7E36BBD62290499E637CE2F04FDA0D78D1534F82E13BE2C4176C8A'; Expect = @('vk-reference-data-v1.json', 'vk-skills-description-hu.json') },
  @{ Id = 'onet';  Name = 'db_31_0_text.zip'; Kind = 'zip'; Expect = @('Work Context.txt', 'Abilities.txt', 'Occupation Data.txt') },
  @{ Id = 'esco';  Name = 'ESCO dataset - v1.2.1 - classification - hu - csv.zip'; Kind = 'zip'; Expect = @('occupations_hu.csv', 'ISCOGroups_hu.csv') },
  @{ Id = 'f3';    Name = 'vedett-karrier-f3-chatgpt-csomag.zip'; Kind = 'zip'; Expect = @() },
  @{ Id = 'feor_utmutato'; Name = 'feor_isco_modsz_utmut_2013_12_19.pdf'; Kind = 'pdf' },
  @{ Id = 'feor_isco';     Name = 'fordkulcs_feor_isco_hu.pdf'; Kind = 'pdf' },
  @{ Id = 'isco_feor';     Name = 'fordkulcs_isco_feor_hu.pdf'; Kind = 'pdf' }
)
$base = @()
foreach ($v in @($env:USERPROFILE, $env:HOME)) { if ($v) { $base += @((Join-Path $v 'Downloads'), (Join-Path $v 'Desktop'), (Join-Path $v 'Documents'), (Join-Path $v 'OneDrive\Desktop'), (Join-Path $v 'OneDrive\Documents'), (Join-Path $v 'Desktop\Projekt'), (Join-Path $v 'Downloads\vedett-karrier')) } }
$repoDirs = @((Join-Path $Root '.vk-test-env\reference'), $Dest)
if ($RepoRoot) { $repoDirs += @((Join-Path $RepoRoot '.vk-test-env\reference'), (Join-Path $RepoRoot '.vk-test-env\reference\sources')) }
$Dirs = @($base + $repoDirs + $ExtraDir) | Where-Object { $_ -and (Test-Path -LiteralPath $_ -PathType Container) } | Select-Object -Unique
# korlátos mélységű keresés (legfeljebb 3 szint), linkek követése és nagy fejlesztői mappák nélkül
$Deep = @(foreach ($v in @($env:USERPROFILE, $env:HOME)) { if ($v) { (Join-Path $v 'Downloads'), (Join-Path $v 'Desktop\Projekt') } }) | Where-Object { Test-Path -LiteralPath $_ -PathType Container } | Select-Object -Unique
$Skip = @('node_modules', '.git', '.next', 'AppData', 'ms-playwright', 'wt-master')
function Get-DeepFiles([string]$root, [int]$maxDepth) {
  $q = New-Object System.Collections.Queue; $q.Enqueue(@($root, 0)); $out = New-Object System.Collections.ArrayList
  while ($q.Count) {
    $it = $q.Dequeue(); $d = $it[0]; $lvl = $it[1]
    try { $items = @(Get-ChildItem -LiteralPath $d -Force -ErrorAction Stop) } catch { continue }
    foreach ($x in $items) {
      if ($x.PSIsContainer) {
        if ($lvl -lt $maxDepth -and -not ($x.Attributes -band [IO.FileAttributes]::ReparsePoint) -and $Skip -notcontains $x.Name) { $q.Enqueue(@($x.FullName, ($lvl + 1))) }
      } elseif ($x.Extension -in '.zip', '.pdf', '.json') { [void]$out.Add($x) }
    }
  }
  $out
}
$deepFiles = @(foreach ($d in $Deep) { Get-DeepFiles $d 3 })
$Searched = @($Dirs | ForEach-Object { "$_ (legfelső szint)" }) + @($Deep | ForEach-Object { "$_ (max. 3 szint)" })
function Get-AltPattern([string]$name) { $b = [IO.Path]::GetFileNameWithoutExtension($name); $e = [IO.Path]::GetExtension($name); '^' + [regex]::Escape($b) + '( \(\d+\)| - (Másolat|Copy)( \(\d+\))?)?' + [regex]::Escape($e) + '$' }

$results = New-Object System.Collections.ArrayList
$anyFail = $false; $anyMissing = $false
foreach ($k in $Known) {
  $pat = Get-AltPattern $k.Name
  $hits = @(@(foreach ($d in $Dirs) { Get-ChildItem -LiteralPath $d -File -Force -ErrorAction SilentlyContinue | Where-Object { $_.Name -match $pat } }) + @($deepFiles | Where-Object { $_.Name -match $pat }))
  $seen = @{}; $hits = @($hits | Where-Object { $key = $_.FullName.ToLowerInvariant(); if ($seen.ContainsKey($key)) { $false } else { $seen[$key] = 1; $true } })
  $r = [ordered]@{ id = $k.Id; name = $k.Name; status = 'MISSING'; path = $null; size = $null; sha256 = $null; detail = '' }
  if ($hits.Count -eq 0) {
    # a v0.5 eredeti ZIP helyett a már feldolgozott, importált JSON (forráskövetéssel) újrahasznosítható – a ZIP hiánya látszik
    $proc = @($repoDirs | ForEach-Object { Join-Path $_ 'vk-reference-data-v1.json' } | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1)
    if ($k.Id -eq 'v05' -and $proc.Count) {
      $r.status = 'PROCESSED'; $r.path = $proc[0]; $r.size = (Get-Item -LiteralPath $proc[0]).Length; $r.sha256 = (Get-FileHash -LiteralPath $proc[0] -Algorithm SHA256).Hash
      $r.detail = 'az eredeti ZIP nem található; a korábban importált vk-reference-data-v1.json újrahasznosítva (hash rögzítve)'
      [void]$results.Add($r); continue
    }
    $anyMissing = $true; $r.detail = "nem található ($($Searched.Count) vizsgált hely, alternatív nevekkel)"; [void]$results.Add($r); continue
  }
  $f = $hits[0]; $r.path = $f.FullName; $r.size = $f.Length
  $r.sha256 = (Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash
  $hashes = @($hits | ForEach-Object { (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash } | Select-Object -Unique)
  $problems = @()
  if ($hashes.Count -gt 1) { $problems += "$($hits.Count) eltérő példány található – nem választok önkényesen" }
  if ($k.ContainsKey('Size') -and $f.Length -ne $k.Size) { $problems += "méret $($f.Length) ≠ várt $($k.Size)" }
  if ($k.ContainsKey('Sha256') -and $r.sha256 -ne $k.Sha256) { $problems += 'SHA256 eltér a tulajdonos által igazolt értéktől' }
  if ($k.Kind -eq 'zip') {
    try {
      $z = [System.IO.Compression.ZipFile]::OpenRead($f.FullName)
      try {
        $names = @($z.Entries | ForEach-Object { $_.FullName })
        if (@($names | Where-Object { $_ -match '(^|[\\/])\.\.([\\/]|$)' -or $_ -match '^[\\/]' -or $_ -match '^[A-Za-z]:' }).Count) { $problems += 'veszélyes útvonal a ZIP-ben' }
        foreach ($e in $k.Expect) { if (-not @($names | Where-Object { ($_ -replace '\\', '/') -match ('(^|/)' + [regex]::Escape($e) + '$') }).Count) { $problems += "hiányzó belső fájl: $e" } }
        $r.detail = "$($names.Count) bejegyzés"
      } finally { $z.Dispose() }
    } catch { $problems += 'a ZIP nem olvasható (sérült?)' }
  } elseif ($k.Kind -eq 'pdf') {
    $fs = [System.IO.File]::OpenRead($f.FullName); try { $b = New-Object byte[] 5; [void]$fs.Read($b, 0, 5) } finally { $fs.Dispose() }
    if ([System.Text.Encoding]::ASCII.GetString($b) -ne '%PDF-') { $problems += 'nem PDF (fejléc)' }
  }
  if ($problems.Count) { $anyFail = $true; $r.status = 'FAIL'; $r.detail = ($problems -join '; ') }
  else {
    New-Item -ItemType Directory -Force -Path $Dest | Out-Null
    $target = Join-Path $Dest $k.Name
    if ((Resolve-Path -LiteralPath $f.DirectoryName).Path -ne (Resolve-Path -LiteralPath $Dest).Path) { Copy-Item -LiteralPath $f.FullName -Destination $target -Force }
    $r.status = 'OK'
  }
  [void]$results.Add($r)
}
$overall = if ($anyFail) { 'FAIL' } elseif ($anyMissing) { 'BLOCKED' } else { 'PASS' }
$st = @{}; foreach ($r in $results) { $st[$r.id] = $r.status }
$pipelineReady = ($st['v05'] -in 'OK', 'PROCESSED') -and $st['onet'] -eq 'OK'
foreach ($r in $results) { Write-Host ("{0,-8} {1,-55} {2}" -f $r.status, $r.name, $r.detail) }
Write-Host "Vizsgált helyek: $($Searched.Count) · F8 forrásállapot: $overall · v0.6 pipeline bemenete (v0.5 + O*NET): $(if ($pipelineReady) { 'TELJES' } else { 'HIÁNYOS' })"
if (-not $pipelineReady) { Write-Host 'Az F8.4 (v0.6 valódi forrásokból) a hiányzó/hibás v0.5 vagy O*NET forrás miatt BLOCKED marad; mesterséges érték nem készül.' }
elseif ($overall -ne 'PASS') { Write-Host 'A v0.6 pipeline bemenete teljes; a többi forrás (ESCO, KSH FEOR–ISCO, F3) hiánya a v0.6-ot nem blokkolja, de a forrásállapot nem PASS.' }
New-Item -ItemType Directory -Force -Path (Split-Path $Report) | Out-Null
$json = [ordered]@{ at = (Get-Date).ToUniversalTime().ToString('o'); overall = $overall; pipeline_ready = $pipelineReady; searched_dirs = $Searched.Count; searched = $Searched; sources = $results } | ConvertTo-Json -Depth 4
[System.IO.File]::WriteAllText($Report, $json, (New-Object System.Text.UTF8Encoding $true))   # BOM: PS 5.1 Get-Content is helyesen olvassa
exit $(if ($anyFail) { 1 } elseif ($anyMissing) { 3 } else { 0 })
