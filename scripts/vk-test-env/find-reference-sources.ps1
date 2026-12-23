<#
Védett Karrier – F8 referenciaforrás-kereső (natív Windows PowerShell 5.1; pwsh 7 alatt is fut).
  powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\vk-test-env\find-reference-sources.ps1 [-ExtraDir <mappa>] [-Report <json>]
Csak ELŐRE MEGHATÁROZOTT mappákban (rekurzió nélkül) és ISMERT fájlnevek alapján keres; mást nem olvas, nem tölt le,
hálózatot és adatbázist nem használ. Ellenőrzés: méret, SHA256 (ahol ismert), ZIP-épség és elvárt belső fájlok, PDF-fejléc.
A megtalált forrásokat a gitignore-olt .vk-test-env\reference\sources\ mappába másolja (repóba, bundle-be NEM kerül).
Nyers KSH/O*NET/ESCO forrás commitolása és publikálása TILOS. Kilépés: 0 mind megvan · 3 BLOCKED (hiányzik) · 1 FAIL (sérült/eltérő).
#>
[CmdletBinding()]
param([string[]]$ExtraDir = @(), [string]$Report)
Set-StrictMode -Version 2
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$Dest = Join-Path $Root '.vk-test-env\reference\sources'
if (-not $Report) { $Report = Join-Path $Root '.vk-test-env\reference\sources-report.json' }

# Ismert források. Sha256: csak ahol a tulajdonos igazolt értéket adott; máshol a hash-t rögzítjük, nem találjuk ki.
$Known = @(
  @{ Id = 'v05';   Name = 'vedett-karrier-referencia-v0.5.zip'; Kind = 'zip'; Size = 358169; Sha256 = '9CEFDC9BDB7E36BBD62290499E637CE2F04FDA0D78D1534F82E13BE2C4176C8A'; Expect = @('vk-reference-data-v1.json', 'vk-skills-description-hu.json') },
  @{ Id = 'onet';  Name = 'db_31_0_text.zip'; Kind = 'zip'; Expect = @('Work Context.txt', 'Occupation Data.txt') },
  @{ Id = 'esco';  Name = 'ESCO dataset - v1.2.1 - classification - hu - csv.zip'; Kind = 'zip'; Expect = @('occupations_hu.csv', 'ISCOGroups_hu.csv') },
  @{ Id = 'f3';    Name = 'vedett-karrier-f3-chatgpt-csomag.zip'; Kind = 'zip'; Expect = @() },
  @{ Id = 'feor_utmutato'; Name = 'feor_isco_modsz_utmut_2013_12_19.pdf'; Kind = 'pdf' },
  @{ Id = 'feor_isco';     Name = 'fordkulcs_feor_isco_hu.pdf'; Kind = 'pdf' },
  @{ Id = 'isco_feor';     Name = 'fordkulcs_isco_feor_hu.pdf'; Kind = 'pdf' }
)
$base = @()
foreach ($v in @($env:USERPROFILE, $env:HOME)) { if ($v) { $base += @((Join-Path $v 'Downloads'), (Join-Path $v 'Desktop'), (Join-Path $v 'Documents'), (Join-Path $v 'OneDrive\Desktop'), (Join-Path $v 'OneDrive\Documents'), (Join-Path $v 'Desktop\Projekt'), (Join-Path $v 'Downloads\vedett-karrier')) } }
$Dirs = @($base + @((Join-Path $Root '.vk-test-env\reference'), $Dest) + $ExtraDir) | Where-Object { $_ -and (Test-Path -LiteralPath $_ -PathType Container) } | Select-Object -Unique

$results = New-Object System.Collections.ArrayList
$anyFail = $false; $anyMissing = $false
foreach ($k in $Known) {
  $hits = @(foreach ($d in $Dirs) { $p = Join-Path $d $k.Name; if (Test-Path -LiteralPath $p -PathType Leaf) { (Get-Item -LiteralPath $p) } })
  $r = [ordered]@{ id = $k.Id; name = $k.Name; status = 'MISSING'; path = $null; size = $null; sha256 = $null; detail = '' }
  if ($hits.Count -eq 0) { $anyMissing = $true; $r.detail = "nem található a $($Dirs.Count) előre meghatározott mappában"; [void]$results.Add($r); continue }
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
foreach ($r in $results) { Write-Host ("{0,-8} {1,-55} {2}" -f $r.status, $r.name, $r.detail) }
Write-Host "Keresett mappák: $($Dirs.Count) · F8 forrásállapot: $overall"
if ($overall -ne 'PASS') { Write-Host 'Az F8.4 (v0.6 valódi forrásokból) a hiányzó/hibás források miatt BLOCKED marad; mesterséges érték nem készül.' }
New-Item -ItemType Directory -Force -Path (Split-Path $Report) | Out-Null
$json = [ordered]@{ at = (Get-Date).ToUniversalTime().ToString('o'); overall = $overall; searched_dirs = $Dirs.Count; sources = $results } | ConvertTo-Json -Depth 4
[System.IO.File]::WriteAllText($Report, $json, (New-Object System.Text.UTF8Encoding $false))
exit $(if ($anyFail) { 1 } elseif ($anyMissing) { 3 } else { 0 })
