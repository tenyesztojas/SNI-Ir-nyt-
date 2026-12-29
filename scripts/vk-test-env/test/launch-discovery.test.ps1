# Védett Karrier – F25.7: az RC-indítóblokk repository-felderítésének önálló tesztje. A blokkot KÖZVETLENÜL a sablonból
# (scripts/vk-release/rc-launch-template.ps1, VK-DISCOVERY-BEGIN/END jelölők között) futtatja, ideiglenes USERPROFILE-lal:
# 1 jelölt · 0 jelölt (STOP) · 2 jelölt egy .vk-test-env-vel · 2 egyenértékű jelölt (STOP, lista) · worktree-.git fájl nem jelölt ·
# VK_REPO felülírás · rossz VK_REPO (STOP). Valós felhasználói könyvtárat nem érint; csak saját ideiglenes mappát töröl.
$ErrorActionPreference = 'Stop'
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
$tpl = [IO.File]::ReadAllText((Join-Path $repoRoot 'scripts/vk-release/rc-launch-template.ps1'))
$m = [regex]::Match($tpl, '(?s)#>>> VK-DISCOVERY-BEGIN[^\n]*\n(.*?)\n\s*#<<< VK-DISCOVERY-END')
if (-not $m.Success) { Write-Host 'FAIL: a sablonban nincs VK-DISCOVERY-BEGIN/END blokk'; exit 1 }
$block = $m.Groups[1].Value
$tmp = Join-Path ([IO.Path]::GetTempPath()) ("vk-disc-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
$pass = 0; $fail = 0
function Check([bool]$c, [string]$name, [string]$why) { if ($c) { $script:pass++; Write-Host "PASS: $name" } else { $script:fail++; Write-Host "FAIL: $name – $why" } }
function Run-Disc([string]$home_, [string]$vkRepo) {
  $old = $env:USERPROFILE; $oldR = $env:VK_REPO
  try {
    $env:USERPROFILE = $home_; if ($vkRepo) { $env:VK_REPO = $vkRepo } else { Remove-Item Env:VK_REPO -ErrorAction SilentlyContinue }
    $sb = [scriptblock]::Create("`$ErrorActionPreference='Stop'; try {`n$block`n'EREDMÉNY: ' + `$repo } catch { `$_.Exception.Message }")
    ((& $sb 6>$null) | Out-String).Trim()
  } finally { $env:USERPROFILE = $old; if ($oldR) { $env:VK_REPO = $oldR } else { Remove-Item Env:VK_REPO -ErrorAction SilentlyContinue } }
}
function New-Clone([string]$dst) { & git clone -q --no-checkout $repoRoot $dst 2>&1 | Out-Null; if ($LASTEXITCODE -ne 0) { throw "git clone: $dst" } }
try {
  New-Item -ItemType Directory -Force -Path $tmp | Out-Null
  $h1 = Join-Path $tmp 'h1'; New-Clone (Join-Path $h1 'Desktop\Projekt\0624_karrier_parity_1216')
  $r = Run-Disc $h1 $null; Check ($r -like 'EREDMÉNY:*0624_karrier_parity_1216') 'egy jelölt: automatikusan felderítve (Desktop\Projekt\…)' $r
  $h0 = Join-Path $tmp 'h0'; New-Item -ItemType Directory -Force -Path (Join-Path $h0 'Desktop\Projekt\masik') | Out-Null
  $r = Run-Disc $h0 $null; Check ($r -like 'STOP: nem található*') 'nincs jelölt: STOP, vizsgált helyekkel' $r
  $h2 = Join-Path $tmp 'h2'; New-Clone (Join-Path $h2 'Desktop\Projekt\a'); New-Clone (Join-Path $h2 'Documents\b')
  New-Item -ItemType Directory -Force -Path (Join-Path $h2 'Documents\b\.vk-test-env') | Out-Null
  $r = Run-Disc $h2 $null; Check ($r -like 'EREDMÉNY:*Documents*b') 'két jelölt, egy .vk-test-env-vel: azt választja' $r
  New-Item -ItemType Directory -Force -Path (Join-Path $h2 'Desktop\Projekt\a\.vk-test-env') | Out-Null
  $r = Run-Disc $h2 $null; Check ($r -like 'STOP: több jelölt*' -and $r -match '[\\/]a' -and $r -match '[\\/]b') 'két egyenértékű jelölt: STOP a listával (nincs önkényes választás)' $r
  $h3 = Join-Path $tmp 'h3'; $wt = Join-Path $h3 'Desktop\Projekt\wt'; New-Item -ItemType Directory -Force -Path $wt | Out-Null
  [IO.File]::WriteAllText((Join-Path $wt '.git'), "gitdir: $repoRoot/.git/worktrees/x")
  $r = Run-Disc $h3 $null; Check ($r -like 'STOP: nem található*') 'worktree (.git FÁJL) nem jelölt' $r
  $r = Run-Disc $h2 (Join-Path $h2 'Desktop\Projekt\a'); Check ($r -like 'EREDMÉNY:*Projekt*a') 'VK_REPO felülírás: a megadott repository' $r
  $r = Run-Disc $h0 (Join-Path $h0 'Desktop\Projekt\masik'); Check ($r -like 'STOP: a VK_REPO*') 'rossz VK_REPO: STOP' $r
} finally { if (Test-Path -LiteralPath $tmp) { Remove-Item -Recurse -Force -LiteralPath $tmp } }
Write-Host "FELDERÍTÉS-ÖNTESZT: $pass PASS, $fail FAIL"
exit $(if ($fail) { 1 } else { 0 })
