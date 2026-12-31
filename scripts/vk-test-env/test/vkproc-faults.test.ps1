# F28 – hibainjektálás a Windows-folyamatfelügyelőre (_vkproc.ps1). Natív Windows PowerShell 5.1 (Windows CI).
# Rövidített időkorlátokkal bizonyítja, hogy a leállítás a megadott időhatáron belül ténylegesen megtörténik, és hogy
# idegen folyamat érintetlen marad. Kilépési kód: 0 = minden eset PASS.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '..\_vkproc.ps1')
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
$Tmp = Join-Path ([IO.Path]::GetTempPath()) ("vkproc-" + [guid]::NewGuid().ToString('N')); New-Item -ItemType Directory -Force -Path $Tmp | Out-Null
$script:Fails = 0; $script:Passes = 0
function Ok([bool]$c, [string]$name, [string]$detail = '') {
  if ($c) { $script:Passes++; Write-Host "PASS  $name" } else { $script:Fails++; Write-Host "FAIL  $name – $detail" -ForegroundColor Red }
}
function NodeCmd([string]$js) { $f = Join-Path $Tmp ("s" + [guid]::NewGuid().ToString('N') + '.js'); [IO.File]::WriteAllText($f, $js); "node `"$f`"" }
function Alive([int]$id) { try { $p = Get-Process -Id $id -ErrorAction Stop; -not $p.HasExited } catch { $false } }

# idegen folyamat (NEM a felügyelő indítja): a teljes teszt alatt életben kell maradnia
$foreign = Start-Process -FilePath 'ping.exe' -ArgumentList '-n 600 127.0.0.1' -PassThru -WindowStyle Hidden
try {
  # 1. végtelen ciklus (a Node eseményhurka blokkolt – a belső watchdog-időzítő sem futhatna)
  $sw = [Diagnostics.Stopwatch]::StartNew()
  $r = Invoke-VkSupervised 'végtelen ciklus' (NodeCmd 'for(;;){}') $Tmp (Join-Path $Tmp 'loop.log') 3 -Quiet
  Ok ($r.Status -eq 'TIMEOUT' -and $r.ExitCode -eq 124) 'végtelen ciklus → TIMEOUT (124)' "$($r.Status) $($r.ExitCode)"
  Ok ($sw.Elapsed.TotalSeconds -le 8 -and $r.Remaining -eq 0 -and $r.KillSec -le 3) 'végtelen ciklus: leállítás a határidőn belül, nincs maradék' "$([int]$sw.Elapsed.TotalSeconds) mp, maradék $($r.Remaining), kill $($r.KillSec) mp"

  # 2–3. folyamatos stdout / stderr áradat (pipe nincs: fájlba megy; a megjelenítés korlátos)
  foreach ($s in 'stdout', 'stderr') {
    $sw = [Diagnostics.Stopwatch]::StartNew()
    $r = Invoke-VkSupervised "$s áradat" (NodeCmd "const b='x'.repeat(65536)+'\n';setInterval(()=>{for(let i=0;i<64;i++)process.$s.write(b)},1)") $Tmp (Join-Path $Tmp "$s.log") 4 -MaxLogBytes 2097152
    Ok ($r.Status -eq 'TIMEOUT' -and $sw.Elapsed.TotalSeconds -le 14 -and $r.Remaining -eq 0) "$s áradat: a határidő érvényesül a kimenet ellenére" "$($r.Status) $([int]$sw.Elapsed.TotalSeconds) mp"
    Ok ((Get-Item (Join-Path $Tmp "$s.log")).Length -le 2200000) "$s áradat: a napló a méretkorláton belül (közepe jelölve kihagyva)" "$((Get-Item (Join-Path $Tmp "$s.log")).Length) bájt"
  }

  # 4. nagy mennyiségű párhuzamos kimenet, normál befejezéssel (két folyamat egyszerre ír)
  $w = NodeCmd "const b='y'.repeat(1000)+'\n';for(let i=0;i<20000;i++)process.stdout.write(b);console.error('kesz')"
  $sw = [Diagnostics.Stopwatch]::StartNew()
  $r = Invoke-VkSupervised 'párhuzamos kimenet' "start /b $w & $w" $Tmp (Join-Path $Tmp 'par.log') 60
  Ok ($r.Status -eq 'PASS' -and $sw.Elapsed.TotalSeconds -le 45) 'párhuzamos nagy kimenet (2×20 MB) holtpont nélkül befejeződik' "$($r.Status) $([int]$sw.Elapsed.TotalSeconds) mp"

  # 5. beragadt unokafolyamat: a fő folyamat kilép, a leválasztott unoka tovább futna
  $pidFile = Join-Path $Tmp 'grandchild.pid'
  $r = Invoke-VkSupervised 'beragadt unoka' (NodeCmd "const c=require('child_process').spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{detached:true,stdio:'ignore'});require('fs').writeFileSync(String.raw``$pidFile``,String(c.pid));c.unref();") $Tmp (Join-Path $Tmp 'gc.log') 30 -OrphanGraceSec 2
  $gpid = [int](Get-Content $pidFile -Raw)
  Ok ($r.Status -eq 'PASS' -and $r.Orphans -ge 1 -and -not (Alive $gpid)) 'leválasztott unoka: a fő folyamat után korlátos idő alatt leállítva' "$($r.Status) árva=$($r.Orphans) él=$(Alive $gpid)"

  # 6. leállításnak ellenálló gyermek (SIGINT/SIGTERM/SIGBREAK figyelmen kívül, saját gyermekkel)
  $sw = [Diagnostics.Stopwatch]::StartNew()
  $r = Invoke-VkSupervised 'ellenálló gyermek' (NodeCmd "for(const s of ['SIGINT','SIGTERM','SIGBREAK'])process.on(s,()=>{});require('child_process').spawn(process.execPath,['-e','for(const s of [\'SIGINT\',\'SIGTERM\',\'SIGBREAK\'])process.on(s,()=>{});setInterval(()=>{},1000)'],{stdio:'inherit'});setInterval(()=>{},1000)") $Tmp (Join-Path $Tmp 'resist.log') 3 -Quiet
  Ok ($r.Status -eq 'TIMEOUT' -and $r.Remaining -eq 0 -and $sw.Elapsed.TotalSeconds -le 10) 'jelzéseket figyelmen kívül hagyó fa: a job-leállítás korlátos időn belül' "$($r.Status) maradék=$($r.Remaining) $([int]$sw.Elapsed.TotalSeconds) mp"

  # 7. örökölt pipe: a felügyelőt futtató PowerShell kimenete pipe (mint a master alatt); az unoka NEM tarthatja nyitva
  $inner = Join-Path $Tmp 'inner.ps1'
  [IO.File]::WriteAllText($inner, @"
. '$((Join-Path $PSScriptRoot '..\_vkproc.ps1'))'
`$r = Invoke-VkSupervised 'pipe-próba' 'node -e "require(''child_process'').spawn(process.execPath,[''-e'',''setInterval(()=>{},1000)''],{detached:true,stdio:''ignore''}).unref()"' '$Tmp' '$(Join-Path $Tmp 'pipe.log')' 30 -OrphanGraceSec 1 -Quiet
Write-Output "inner:`$(`$r.Status)"
"@)
  $psi = New-Object Diagnostics.ProcessStartInfo 'powershell.exe', "-NoProfile -ExecutionPolicy Bypass -File `"$inner`""
  $psi.UseShellExecute = $false; $psi.RedirectStandardOutput = $true; $psi.RedirectStandardError = $true
  $sw = [Diagnostics.Stopwatch]::StartNew(); $pp = [Diagnostics.Process]::Start($psi)
  $outT = $pp.StandardOutput.ReadToEndAsync(); $errT = $pp.StandardError.ReadToEndAsync()
  $eof = $outT.Wait(40000) -and $errT.Wait(5000)
  if (-not $eof) { try { $pp.Kill() } catch {} }
  Ok ($eof -and "$($outT.Result)" -match 'inner:PASS' -and $sw.Elapsed.TotalSeconds -le 40) 'örökölt pipe: a szülő pipe-ja EOF-ot kap (az unoka nem örökli)' "eof=$eof $([int]$sw.Elapsed.TotalSeconds) mp $($outT.Result) $($errT.Result)"

  # 8. a hívó szál blokkolása sem akadályozza a határidőt (időzítőszál): a hívó 6 mp-ig nem foglalkozik a felügyelővel
  $sup = Start-VkProc (NodeCmd 'setInterval(()=>{},1000)') $Tmp (Join-Path $Tmp 'timer.log') 2
  Start-Sleep -Seconds 6
  $exited = $sup.HasExited; $kill = $sup.KillAtMs; $left = $sup.WaitGone(10000); $sup.Dispose()
  Ok ($exited -and $sup.TimedOut -and $kill -ge 1500 -and $kill -le 3500 -and $left -eq 0) 'időzítőszál: a határidő a hívó ciklusa nélkül is érvényesül' "kilépett=$exited kill=$kill ms maradék=$left"

  # 9. stdin = NUL: interaktív kérdés nem akaszthat meg
  $r = Invoke-VkSupervised 'stdin' (NodeCmd "process.stdin.on('data',()=>{});process.stdin.on('end',()=>process.exit(0))") $Tmp (Join-Path $Tmp 'stdin.log') 10 -Quiet
  Ok ($r.Status -eq 'PASS') 'stdin NUL: azonnali EOF, nincs várakozás' "$($r.Status) $($r.ElapsedSec) mp"

  # 10. maszkolás a felügyelt naplóban
  $r = Invoke-VkSupervised 'maszk' 'echo postgres://u:titok@h/db eyJabc.def' $Tmp (Join-Path $Tmp 'mask.log') 10 -Quiet
  $t = [IO.File]::ReadAllText((Join-Path $Tmp 'mask.log'))
  Ok ($t -notmatch 'titok' -and $t -notmatch 'eyJabc' -and $t -match '\*\*\*') 'maszkolás: jelszó és JWT nem marad a naplóban' $t

  # 12. rövid parancs kimenettel (a master Exec / a futtató Capture helyett): stdout és stderr külön, kilépési kód, pipe nélkül
  $c = Invoke-VkCapture (NodeCmd "process.stdout.write('KI-OUT');process.stderr.write('KI-ERR');process.exit(7)") $Tmp 20
  Ok ($c.Code -eq 7 -and $c.Out -eq 'KI-OUT' -and $c.Err -eq 'KI-ERR') 'Invoke-VkCapture: stdout/stderr külön, kilépési kód' "$($c.Code) [$($c.Out)] [$($c.Err)]"
  # 13. rövid parancs, amelynek leválasztott unokája tovább fut: a hívó nem vár rá (nincs öröklött pipe), az unoka leáll
  $sw = [Diagnostics.Stopwatch]::StartNew()
  $gp = Join-Path $Tmp 'cap-gc.pid'
  $c = Invoke-VkCapture (NodeCmd "const c=require('child_process').spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{detached:true,stdio:'ignore'});require('fs').writeFileSync(String.raw``$gp``,String(c.pid));c.unref();console.log('kesz')") $Tmp 20 -OrphanGraceSec 1
  $gpid = [int](Get-Content -LiteralPath $gp -Raw)
  Ok ($c.Code -eq 0 -and $c.Out.Trim() -eq 'kesz' -and $sw.Elapsed.TotalSeconds -le 20 -and -not (Alive $gpid)) 'Invoke-VkCapture: leválasztott unoka nem tartja fel a hívót, és leáll' "$($c.Code) $([int]$sw.Elapsed.TotalSeconds) s, unoka él: $(Alive $gpid)"
  # 14. rövid parancs időtúllépése
  $sw = [Diagnostics.Stopwatch]::StartNew(); $c = Invoke-VkCapture (NodeCmd 'for(;;){}') $Tmp 2
  Ok ($c.Code -eq 124 -and $sw.Elapsed.TotalSeconds -le 8) 'Invoke-VkCapture: időtúllépés → 124, korlátos' "$($c.Code) $([int]$sw.Elapsed.TotalSeconds) s"

  # 15. shell nélküli indítás: cmd-metakarakterek és idézőjel/backslash szó szerint jutnak el (nincs injektálás)
  $args15 = @('-e', 'console.log(JSON.stringify(process.argv.slice(1)))', 'a & echo INJ', 'b"c', 'd e\', '%PATH%', '')
  $c = Invoke-VkCapture (ConvertTo-VkArgv 'node' $args15) $Tmp 20 -NoShell
  # PS 5.1: a ConvertFrom-Json a JSON-tömböt EGY objektumként adja tovább – a ForEach-Object bontja elemekre
  $got = $null; try { $got = @(($c.Out | ConvertFrom-Json) | ForEach-Object { $_ }) } catch {}
  Ok ($c.Code -eq 0 -and $got -and ($got -join '|') -eq (@('a & echo INJ', 'b"c', 'd e\', '%PATH%', '') -join '|') -and $c.Out -notmatch '^INJ') 'shell nélküli indítás: argumentumok szó szerint, nincs injektálás' "$($c.Code) $($c.Out.Trim())"

  # 16. felfüggesztés-mérés és alvás elleni kérés (valódi alvás CI-ben nem idézhető elő: a mérés nullpontja és a kérés ellenőrzött)
  $sup = Start-VkProc (NodeCmd 'setTimeout(()=>{},1500)') $Tmp (Join-Path $Tmp 'susp.log') 10
  [void]$sup.WaitExit(10000); $sm = $sup.SuspendedMs; $aw = $sup.AwakeMs; $el = $sup.ElapsedMs; $sup.Dispose()
  Ok ($sm -lt 1000 -and [math]::Abs($el - $aw) -lt 1000) 'felfüggesztés-mérés: ébren töltött idő ≈ eltelt idő (nincs alvás)' "susp $sm ms, eltelt $el, ébren $aw"
  $ka = Enable-VkKeepAwake; Disable-VkKeepAwake
  Ok ([bool]$ka) 'alvás elleni kérés (SetThreadExecutionState) elfogadva és visszaállítva' "$ka"

  # 11. idegen folyamat érintetlen
  Ok (Alive $foreign.Id) 'idegen folyamat (ping) a teljes teszt után is fut' ''
} finally {
  try { if (-not $foreign.HasExited) { $foreign.Kill() } } catch {}   # csak a saját, ebben a tesztben indított idegen-próba
  Remove-Item -Recurse -Force $Tmp -ErrorAction SilentlyContinue
}
Write-Host "VKPROC-HIBAINJEKTÁLÁS: $script:Passes PASS, $script:Fails FAIL"
if ($script:Fails) { exit 1 } else { exit 0 }
