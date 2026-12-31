# F30 – az RC-indító folyamatindító blokkjának natív Windows PowerShell 5.1 regressziós tesztje.
# A sablon (scripts/vk-release/rc-launch-template.ps1) VK-INVOKE-BEGIN/END közötti blokkját futtatja – ugyanazt a kódot, ami a
# kiadott indítóba kerül. Ellenőrzi: a visszatérési érték MINDIG egyetlen [int] (a gyermek kimenete nem keveredik bele), többsoros
# stdout, stderr, kilépési kódok 0/1/3/124, időkorlát (saját folyamatfa leáll), külső megszakítás, interaktív gyermek (stdin),
# szóközös/idézőjeles argumentumok, és az UAT-kapu (csak 0 nyit; nem numerikus érték soha).
# Futtatás (CI, cmd): (echo igen&echo nem) | powershell -NoProfile -ExecutionPolicy Bypass -File scripts\vk-test-env\test\launch-invoke.test.ps1
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent (Split-Path -Parent $PSScriptRoot))
$tpl = [IO.File]::ReadAllText((Join-Path $root 'scripts\vk-release\rc-launch-template.ps1'))
$m = [regex]::Match($tpl, '(?s)#>>> VK-INVOKE-BEGIN[^\n]*\n(.*?)\n\s*#<<< VK-INVOKE-END')
if (-not $m.Success) { Write-Host 'FAIL: a sablonban nincs VK-INVOKE-BEGIN/END blokk'; exit 1 }
. ([scriptblock]::Create($m.Groups[1].Value))

$tmp = Join-Path ([IO.Path]::GetTempPath()) ("vk-invoke-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Path $tmp | Out-Null
$pass = 0; $fail = 0
function Check([string]$name, [bool]$ok, [string]$why = '') {
    if ($ok) { $script:pass++; Write-Host "PASS  $name" } else { $script:fail++; Write-Host "FAIL  $name $why" }
}
function Child([string]$name, [string]$body) { $f = Join-Path $tmp "$name.ps1"; [IO.File]::WriteAllText($f, $body, (New-Object Text.UTF8Encoding $true)); $f }
function IsInt($v) { ($v -is [int]) -and -not ($v -is [array]) }

try {
    # 1. interaktív gyermek: a konzol/stdin öröklődik (a CI a tesztnek két sort ad a bemenetén) – ELSŐKÉNT, hogy a bemenet érintetlen
    $c = Child 'interactive' @'
$a = Read-Host 'Elfogadod?'; $b = Read-Host 'Biztos?'
Write-Host "valaszok: $a / $b"
if ($a -eq 'igen' -and $b -eq 'nem') { exit 0 } else { exit 7 }
'@
    $rc = Invoke-PsInteractive $c @()
    Check 'interaktív gyermek: a válaszok a gyermekhez jutnak (stdin öröklés), kód 0' ((IsInt $rc) -and $rc -eq 0) "(kód: $rc)"

    # 2. többsoros stdout + exit 0: a visszatérési érték egyetlen int, nem a kimenet
    $c = Child 'multi' "1..200 | ForEach-Object { Write-Output (`"sor `$_`") }; [Console]::Out.WriteLine('közvetlen'); exit 0"
    $rc = Invoke-Ps $c @()
    Check 'többsoros stdout (200 sor): visszatérés egyetlen [int] 0' ((IsInt $rc) -and $rc -eq 0) "(típus: $($rc.GetType().FullName), érték: $(@($rc).Count) elem)"

    # 3. stderr + exit 1
    $c = Child 'stderr' "[Console]::Error.WriteLine('hiba a stderr-en'); Write-Error 'nem végzetes' -ErrorAction Continue; exit 1"
    $rc = Invoke-Ps $c @()
    Check 'stderr + exit 1: kód 1, int' ((IsInt $rc) -and $rc -eq 1) "(kód: $rc)"

    # 4. exit 3 és 124
    foreach ($code in 3, 124) {
        $c = Child "exit$code" "Write-Output 'kimenet'; exit $code"
        $rc = Invoke-Ps $c @()
        Check "exit $code`: kód $code, int" ((IsInt $rc) -and $rc -eq $code) "(kód: $rc)"
    }

    # 5. időkorlát: 3 mp-es korlát egy 60 mp-ig futó (unokát is indító) gyermekre → 124, a saját folyamatfa leáll
    $pidFile = Join-Path $tmp 'grand.pid'
    $c = Child 'slow' "`$g = Start-Process powershell.exe -ArgumentList '-NoProfile','-Command','Start-Sleep 60' -NoNewWindow -PassThru; [IO.File]::WriteAllText('$pidFile', [string]`$g.Id); Start-Sleep 60; exit 0"
    $sw = [Diagnostics.Stopwatch]::StartNew()
    $rc = Invoke-Ps $c @() 3
    $sw.Stop()
    Start-Sleep -Milliseconds 500
    $grand = if (Test-Path $pidFile) { [int][IO.File]::ReadAllText($pidFile) } else { 0 }
    $alive = $grand -and (Get-Process -Id $grand -ErrorAction SilentlyContinue)
    Check 'időkorlát: kód 124, 20 mp-en belül' ((IsInt $rc) -and $rc -eq 124 -and $sw.Elapsed.TotalSeconds -lt 20) "(kód: $rc, $([int]$sw.Elapsed.TotalSeconds) mp)"
    Check 'időkorlát: az unoka folyamat is leállt (saját folyamatfa)' (-not $alive) "(unoka PID $grand él)"

    # 6. külső megszakítás: a gyermeket kívülről leállítjuk → nem 0, int, az UAT-kapu zárva
    $pidFile2 = Join-Path $tmp 'self.pid'
    $c = Child 'killed' "[IO.File]::WriteAllText('$pidFile2', [string]`$PID); Start-Sleep 60; exit 0"
    $killer = Start-Job -ScriptBlock { param($f) for ($i = 0; $i -lt 100 -and -not (Test-Path $f); $i++) { Start-Sleep -Milliseconds 100 }; Start-Sleep 1; Stop-Process -Id ([int][IO.File]::ReadAllText($f)) -Force } -ArgumentList $pidFile2
    $rc = Invoke-Ps $c @() 30
    Receive-Job $killer -Wait -AutoRemoveJob | Out-Null
    Check 'külső megszakítás: nem 0 int kód, UAT-kapu zárva' ((IsInt $rc) -and $rc -ne 0 -and (Get-VkUatGate $rc) -ne 'UAT') "(kód: $rc)"

    # 7. szóközös és idézőjeles argumentumok változatlanul érkeznek
    $argsOut = Join-Path $tmp 'args.json'
    $c = Child 'args' "param([string]`$A, [string]`$B, [string]`$C) [IO.File]::WriteAllText('$argsOut', (@(`$A, `$B, `$C) | ConvertTo-Json -Compress)); exit 0"
    $want = @('C:\Users\Kovács Anna\Projekt mappa', 'idéző"jel', 'vég\')
    $rc = Invoke-Ps $c @('-A', $want[0], '-B', $want[1], '-C', $want[2])
    $got = if (Test-Path $argsOut) { @([IO.File]::ReadAllText($argsOut) | ConvertFrom-Json | ForEach-Object { $_ }) } else { @() }
    Check 'argumentumok: szóköz, idézőjel, záró backslash változatlan' ((IsInt $rc) -and $rc -eq 0 -and $got.Count -eq 3 -and $got[0] -eq $want[0] -and $got[1] -eq $want[1] -and $got[2] -eq $want[2]) "(kapott: $($got -join ' | '))"

    # 8. UAT-kapu: csak a numerikus 0 nyit
    Check 'UAT-kapu: 0 → UAT' ((Get-VkUatGate 0) -eq 'UAT')
    Check 'UAT-kapu: 3 → NEM_TELJES' ((Get-VkUatGate 3) -eq 'NEM_TELJES')
    Check 'UAT-kapu: 1 és 124 → FAIL' ((Get-VkUatGate 1) -eq 'FAIL' -and (Get-VkUatGate 124) -eq 'FAIL')
    Check 'UAT-kapu: nem numerikus (kimenet-tömb, szöveg) → HIBA' ((Get-VkUatGate @('sor', 0)) -eq 'HIBA' -and (Get-VkUatGate '0') -eq 'HIBA' -and (Get-VkUatGate $null) -eq 'HIBA')

    # 9. a 19c79d1-es hiba reprodukciója: a régi alak tömböt adott vissza, amit a kapu elutasít
    function Old-Invoke([string]$file) { & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $file; $code = $LASTEXITCODE; [int]$code }
    $old = Old-Invoke (Join-Path $tmp 'multi.ps1')
    Check 'regresszió: a régi alak nem int (tömb) – a kapu HIBA-t ad' ((-not (IsInt $old)) -and (Get-VkUatGate $old) -eq 'HIBA') "(típus: $($old.GetType().FullName))"
} finally {
    Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
}
Write-Host ''
Write-Host "INDÍTÓ-FOLYAMATKEZELÉS (PS $($PSVersionTable.PSVersion)): $pass PASS, $fail FAIL"
if ($fail) { exit 1 } else { exit 0 }
