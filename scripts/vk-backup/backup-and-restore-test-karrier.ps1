<#
Védett Karrier – KARRIER release (F1–F5) előtti mentés és izolált visszaállítási próba (Windows PowerShell 5.1+ / PowerShell 7, Docker Desktop).
  Az eredeti hotfix-változat (backup-and-restore-test.ps1) változatlan; ez a másolat csak az azonosító-előtagban
  ('vk-karrier-') és a bizonyíték release-sorában tér el. Mag: ugyanaz a backup-core.sh. Hatókör: KARRIER_BACKUP_SCOPE.md.

  Production:  .\backup-and-restore-test-karrier.ps1 -CaCert C:\path\prod-ca-2021.crt
  Öntesztelés: .\backup-and-restore-test-karrier.ps1 -SelfTest        (szintetikus adat, production nélkül; SELFTEST_EVIDENCE.txt,
               'vk-selftest-' azonosító, selftest-out mappa – soha nem release-bizonyíték)

Hatókör: public + supabase_migrations séma (a hotfix visszaállításához szükséges). NEM teljes Supabase
katasztrófa-helyreállítás – lásd MENTES-HATOKOR.md. A BACKUP_EVIDENCE.txt csak akkor jön létre, ha MINDEN lépés
(előellenőrzés, dump, titkosítás, visszafejtés, izolált visszaállítás, manifest-egyezés) hibátlan.
A kapcsolati URI-t és a jelmondatot rejtett beviteli mezőben kéri; ezek csak a folyamat környezetében élnek, a végén törlődnek.
#>
[CmdletBinding()]
param(
  [string]$CaCert,
  [string]$OutDir,
  [string]$PgImage = 'public.ecr.aws/supabase/postgres:17.6.1.127',
  [string]$CryptoImage = 'postgres:17',
  [switch]$SelfTest,
  [string]$LegacyBackupId,                                # korábbi (v1 manifestű) production mentés újraellenőrzése, új dump nélkül
  [string]$LegacySearchPath = '"$user", public, extensions'
)
Set-StrictMode -Version 2
$ErrorActionPreference = 'Stop'
$Ref = 'swrhxhbjkrbjrhlcepjb'
$CoreSrc = Join-Path $PSScriptRoot 'backup-core.sh'
$CoreSha = '8b5ea48e29e4a646ee8948ddace6143647a5466bcdad5549d897a97a5fc8ccd5'   # az eredeti backup-core.sh (LF) – LOCAL_FIXES_SHA256
$Tag = 'vkbk' + [guid]::NewGuid().ToString('N').Substring(0, 8)
$Vol = "$Tag-work"; $Net = "$Tag-net"; $Src = "$Tag-src"; $Rst = "$Tag-rst"
# Az öntesztnek külön előtagja, mappája és bizonyítékfájlja van: release-bizonyítékként nem használható.
$Stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
if ($SelfTest) { $F = "vk-selftest-$Stamp"; $EvName = 'SELFTEST_EVIDENCE.txt'; if (-not $OutDir) { $OutDir = Join-Path $PSScriptRoot 'selftest-out' } }
elseif ($LegacyBackupId) { if ($LegacyBackupId -notmatch '^vk-karrier-\d{8}-\d{6}$') { throw 'STOP: érvénytelen -LegacyBackupId' }; $F = $LegacyBackupId; $EvName = 'BACKUP_EVIDENCE.txt'; if (-not $OutDir) { $OutDir = Join-Path $PSScriptRoot 'backup-out' } }
else { $F = "vk-karrier-$Stamp"; $EvName = 'BACKUP_EVIDENCE.txt'; if (-not $OutDir) { $OutDir = Join-Path $PSScriptRoot 'backup-out' } }
$bstr = [IntPtr]::Zero
$Core = Join-Path ([IO.Path]::GetTempPath()) "$Tag-core.sh"   # futásonkénti LF-másolat (Windows autocrlf: CRLF → bash 'pipefail\r' hiba)
$OutputEncoding = New-Object System.Text.UTF8Encoding $false   # PS 5.1: natív stdin alapból ASCII

function Stop-Run([string]$m) { throw "STOP: $m" }
function Invoke-Docker {
  # minden natív hívás kilépési kódja ellenőrizve
  & docker @args
  if ($LASTEXITCODE -ne 0) { Stop-Run "docker $($args[0]) sikertelen (kód: $LASTEXITCODE)" }
}
function Read-Secret([string]$prompt) {
  $s = Read-Host -AsSecureString $prompt
  $script:bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
  try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($script:bstr) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($script:bstr); $script:bstr = [IntPtr]::Zero; $s.Dispose() }
}
function Test-ProdUri([string]$u) {
  $uri = $null
  if (-not [Uri]::TryCreate($u, [UriKind]::Absolute, [ref]$uri)) { Stop-Run 'érvénytelen URI' }
  if ($uri.Scheme -notin @('postgresql', 'postgres')) { Stop-Run 'a séma nem postgresql://' }
  $user = [Uri]::UnescapeDataString(($uri.UserInfo -split ':', 2)[0])
  $h = $uri.Host.ToLowerInvariant()
  $direct = ($h -eq "db.$Ref.supabase.co") -and ($user -eq 'postgres') -and ($uri.Port -eq 5432)
  $pooler = ($h -match '^aws-[0-9]+-[a-z0-9-]+\.pooler\.supabase\.com$') -and ($user -eq "postgres.$Ref") -and ($uri.Port -in @(5432, 6543))
  if (-not ($direct -or $pooler)) { Stop-Run "a host/felhasználó/port nem a(z) $Ref production projekté" }
  if ($uri.AbsolutePath -ne '/postgres') { Stop-Run 'az adatbázis neve nem postgres' }
  if ($uri.Query -and $uri.Query -notmatch '^\?sslmode=verify-full$') { Stop-Run 'URI-paraméter nem engedélyezett (TLS: verify-full kötelező)' }
}
function Invoke-Core([string]$step, [string[]]$dockerArgs, [string]$image) {
  $a = @('run', '--rm') + $dockerArgs + @('-v', "${Vol}:/work", '-v', "${OutDir}:/out", '-v', "${Core}:/core.sh:ro", '--entrypoint', 'bash', $image, '/core.sh', $step)
  Invoke-Docker @a
}

try {
  if (-not (Test-Path $CoreSrc)) { Stop-Run 'backup-core.sh hiányzik a szkript mappájából' }
  # LF-normalizálás + integritás: csak a bájtazonos eredeti mag futhat (CRLF/BOM eltávolítva, utána SHA256 = rögzített)
  $cb = [IO.File]::ReadAllBytes($CoreSrc)
  $ct = (New-Object System.Text.UTF8Encoding $false).GetString($cb).TrimStart([char]0xFEFF) -replace "`r`n", "`n"
  $cb = (New-Object System.Text.UTF8Encoding $false).GetBytes($ct)
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try { $h0 = -join ($sha.ComputeHash($cb) | ForEach-Object { $_.ToString('x2') }) } finally { $sha.Dispose() }
  if ($h0 -ne $CoreSha) { Stop-Run "backup-core.sh tartalma eltér az eredetitől (SHA256 $h0)" }
  [IO.File]::WriteAllBytes($Core, $cb)
  # korábbi, megszakított futás saját maradványai: csak jelzés (párhuzamos futást nem szakítunk meg), idegen erőforrás nem érintett
  $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'   # PS 5.1: natív stderr + Stop = hamis kivétel
  try { $old = @(& docker ps -a --format '{{.Names}}' 2>$null) + @(& docker volume ls --format '{{.Name}}' 2>$null) + @(& docker network ls --format '{{.Name}}' 2>$null) |
    Where-Object { $_ -match '^vkbk[0-9a-f]{8}-(src|rst|work|net)$' } } finally { $ErrorActionPreference = $prev }
  if ($old) { Write-Host "figyelem: korábbi futás maradványa ($($old -join ', ')) – kézzel törölhető, ha nem fut más mentés" -ForegroundColor Yellow }
  New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
  $OutDir = (Resolve-Path $OutDir).Path
  if ($SelfTest -and (Test-Path (Join-Path $OutDir 'BACKUP_EVIDENCE.txt'))) { Stop-Run 'az önteszt nem futhat production bizonyítékot tartalmazó mappába' }
  Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path $OutDir $EvName)
  Invoke-Docker version --format '{{.Server.Version}}' | Out-Null

  if ($SelfTest) {
    $PgImage = 'public.ecr.aws/supabase/postgres:17.6.1.127'
    Invoke-Docker network create --internal $Net | Out-Null
    $srcPw = [guid]::NewGuid().ToString('N')
    Invoke-Docker run -d --name $Src --network $Net -e "POSTGRES_PASSWORD=$srcPw" $PgImage | Out-Null
    $ok = $false
    for ($i = 0; $i -lt 60 -and -not $ok; $i++) { Start-Sleep 2; $prev = $ErrorActionPreference; try { $ErrorActionPreference = 'Continue'; & docker exec $Src pg_isready -U supabase_admin -h localhost -d postgres *> $null; $ok = ($LASTEXITCODE -eq 0) } finally { $ErrorActionPreference = $prev } }
    Start-Sleep 3
    if (-not $ok) { Stop-Run 'a szintetikus forrás nem indult' }
    $seed = @'
create schema supabase_migrations; create table supabase_migrations.schema_migrations(version text primary key, statements text[], name text);
insert into supabase_migrations.schema_migrations(version, name) values ('20261027000400','szintetikus');
create table public.job_role_env_values(id int primary key, value text, employer_note text);
insert into public.job_role_env_values values (1, 'v', 'privat');
revoke all on public.job_role_env_values from anon, authenticated; grant select (id, value) on public.job_role_env_values to anon, authenticated;
create table public.employers(id uuid primary key default gen_random_uuid(), user_id uuid references auth.users(id), status text default 'pending', admin_note text);
alter table public.employers enable row level security;
create policy "vk_job_roles: employer_write_own" on public.employers for update to authenticated using (user_id = auth.uid());
create function public.is_admin() returns boolean language sql security definer set search_path='' as $$ select false $$;
grant select on public.employers to authenticated;
insert into auth.users(id) values ('11111111-1111-1111-1111-111111111111'),('22222222-2222-2222-2222-222222222222'),('33333333-3333-3333-3333-333333333333');
insert into public.employers(status) select 'pending' from generate_series(1,25);
insert into public.employers(user_id,status) values ('11111111-1111-1111-1111-111111111111','approved'),('22222222-2222-2222-2222-222222222222','pending');
create function public.vk_secdef_probe() returns int language sql security definer set search_path='' as $$ select 1 $$;
alter function public.vk_secdef_probe() owner to postgres; revoke execute on function public.vk_secdef_probe() from public, anon;
alter table public.employers owner to postgres;
alter role supabase_admin set search_path = public, extensions;
'@
    $seed | & docker exec -i $Src psql -q -U supabase_admin -h localhost -d postgres -v ON_ERROR_STOP=1
    if ($LASTEXITCODE -ne 0) { Stop-Run 'szintetikus adatok betöltése' }
    $env:VK_U = "postgresql://supabase_admin:$srcPw@${Src}:5432/postgres"
    $env:VK_P = [guid]::NewGuid().ToString('N')
    $env:VK_SELFTEST = '1'; $env:VK_SELFTEST_WRITE = '1'   # párhuzamos írás a snapshot után: nem kerülhet a mentésbe
    $dumpNet = @('--network', $Net, '-e', 'VK_U', '-e', 'VK_SELFTEST', '-e', 'VK_SELFTEST_WRITE')
  } elseif ($LegacyBackupId) {
    foreach ($x in 'enc', 'enc.hmac', 'sha256', 'manifest.json') { if (-not (Test-Path (Join-Path $OutDir "$F.$x"))) { Stop-Run "hiányzó fájl: $F.$x" } }
    $env:VK_P = Read-Secret 'A mentés jelmondata (rejtett)'
    $env:VK_LEGACY_SP = $LegacySearchPath
  } else {
    if (-not $CaCert -or -not (Test-Path $CaCert)) { Stop-Run '-CaCert: a Supabase projekt CA-tanúsítványa (Dashboard > Database > SSL) kötelező' }
    $u = Read-Secret 'Production kapcsolati URI (rejtett)'
    Test-ProdUri $u
    $env:VK_U = $u; $u = $null
    $p1 = Read-Secret 'Mentési jelmondat (min. 16 karakter, rejtett)'
    $p2 = Read-Secret 'Jelmondat újra'
    if ($p1 -ne $p2 -or $p1.Length -lt 16) { Stop-Run 'a jelmondat nem egyezik vagy túl rövid' }
    $env:VK_P = $p1; $p1 = $null; $p2 = $null
    $dumpNet = @('--network', 'host', '-e', 'VK_U', '-v', "$((Resolve-Path $CaCert).Path):/ca/root.crt:ro")
  }
  $env:VK_F = $F

  if (-not $LegacyBackupId) {
    Invoke-Docker volume create $Vol | Out-Null
    Invoke-Core 'dump' $dumpNet $PgImage                     # olvasó előellenőrzés (TLS verify-full, read-only) + manifest + pg_dump, egy snapshotban
    Remove-Item Env:VK_U
    Invoke-Core 'encrypt' @('--network', 'none', '-e', 'VK_P', '-e', 'VK_F') $CryptoImage
    Invoke-Docker volume rm $Vol | Out-Null                  # a titkosítatlan dump megszűnik
  }
  Invoke-Docker volume create $Vol | Out-Null
  Invoke-Core 'decrypt' @('--network', 'none', '-e', 'VK_P', '-e', 'VK_F') $CryptoImage   # HMAC + visszafejtés + sha256
  Remove-Item Env:VK_P
  $rpw = [guid]::NewGuid().ToString('N')
  Invoke-Docker run -d --name $Rst --network none -e "POSTGRES_PASSWORD=$rpw" -v "${Vol}:/work:ro" -v "${OutDir}:/out" -v "${Core}:/core.sh:ro" $PgImage | Out-Null
  if ($SelfTest) {   # eltérő search_path a visszaállító szerepkörnél (a forrásé: public, extensions)
    $ok = $false
    for ($i = 0; $i -lt 60 -and -not $ok; $i++) { Start-Sleep 2; $prev = $ErrorActionPreference; try { $ErrorActionPreference = 'Continue'; & docker exec $Rst pg_isready -U supabase_admin -h localhost -d postgres *> $null; $ok = ($LASTEXITCODE -eq 0) } finally { $ErrorActionPreference = $prev } }
    Start-Sleep 3
    Invoke-Docker exec $Rst psql -q -U supabase_admin -h localhost -d postgres -c 'alter role supabase_admin set search_path = auth, public, extensions'
  }
  Invoke-Docker exec -e "VK_F=$F" -e VK_LEGACY_SP $Rst bash /core.sh restore    # --exit-on-error, naplóértékelés, manifest-összevetés
  # Karrier-kiegészítés: a manifest v2 oszlopszintű jogokat nem rögzít, ezért a hotfix (20261211000050) invariánsa
  # a visszaállított példányon közvetlenül ellenőrzött: employer_note nem olvasható anon/authenticated szerepkörrel.
  $colQ = "select case when to_regclass('public.job_role_env_values') is null then 'MISSING' when has_column_privilege('anon','public.job_role_env_values','employer_note','SELECT') or has_column_privilege('authenticated','public.job_role_env_values','employer_note','SELECT') then 'OPEN' when not has_column_privilege('anon','public.job_role_env_values','id','SELECT') then 'NOGRANT' else 'OK' end"
  function Test-ColumnAcl { $r = (& docker exec $Rst psql -qtA -U supabase_admin -h localhost -d postgres -c $colQ); if ($LASTEXITCODE -ne 0) { Stop-Run 'oszlopjog-lekérdezés' }; "$r".Trim() }
  $col = Test-ColumnAcl
  if ($col -ne 'OK') { Stop-Run "oszlopjog-ellenőrzés: $col (elvárt: OK – employer_note zárt, a többi oszlop olvasható)" }
  Write-Host 'OK oszlopjog: employer_note zárt (anon/authenticated), a többi oszlop olvasható'
  if ($SelfTest) {   # negatív próba: kinyitott oszlopjogot az ellenőrzésnek jeleznie kell
    Invoke-Docker exec $Rst psql -q -U supabase_admin -h localhost -d postgres -c 'grant select (employer_note) on public.job_role_env_values to anon'
    if ((Test-ColumnAcl) -ne 'OPEN') { Stop-Run 'negatív próba hibás: kinyitott oszlopjog nem észlelve' }
    Invoke-Docker exec $Rst psql -q -U supabase_admin -h localhost -d postgres -c 'revoke select (employer_note) on public.job_role_env_values from anon'
    if ((Test-ColumnAcl) -ne 'OK') { Stop-Run 'oszlopjog visszavonása után nem OK' }
    Write-Host 'OK próba: kinyitott employer_note oszlopjog -> STOP (várt)'
  }
  if ($SelfTest) {   # negatív próbák: tényleges RLS- vagy FK-módosításnál a verify-nak meg kell állnia
    $pn = '"vk_job_roles: employer_write_own"'
    $cases = @(
      @(1, "alter policy $pn on public.employers using (user_id = auth.uid() or false)", 'RLS USING módosítva'),
      @(0, "alter policy $pn on public.employers using (user_id = auth.uid())", 'RLS visszaállítva'),
      @(1, "alter policy $pn on public.employers with check (true)", 'RLS WITH CHECK hozzáadva'),
      @(0, "drop policy $pn on public.employers; create policy $pn on public.employers for update to authenticated using (user_id = auth.uid())", 'policy újra létrehozva'),
      @(1, 'alter table public.employers drop constraint employers_user_id_fkey, add constraint employers_user_id_fkey foreign key (user_id) references auth.users(id) on delete cascade', 'FK ON DELETE módosítva'),
      @(0, 'alter table public.employers drop constraint employers_user_id_fkey, add constraint employers_user_id_fkey foreign key (user_id) references auth.users(id)', 'FK visszaállítva'))
    foreach ($c in $cases) {
      $c[1] | docker exec -i $Rst psql -q -U supabase_admin -h localhost -d postgres -v ON_ERROR_STOP=1
      if ($LASTEXITCODE -ne 0) { Stop-Run "SQL test failed" }
      $prev = $ErrorActionPreference; try { $ErrorActionPreference = 'Continue'; & docker exec -e "VK_F=$F" $Rst bash /core.sh verify *> $null; $rc = [int]($LASTEXITCODE -ne 0) } finally { $ErrorActionPreference = $prev }
      if ($rc -ne $c[0]) { Stop-Run "negatív/pozitív próba hibás: $($c[2])" }
      Write-Host "OK próba: $($c[2]) -> $(if ($rc) { 'STOP (várt)' } else { 'egyezik' })"
    }
  }

  $h = @('enc', 'enc.hmac', 'sha256', 'manifest.json', 'restored.json') | ForEach-Object {
    "$_  " + (Get-FileHash -Algorithm SHA256 (Join-Path $OutDir "$F.$_")).Hash.ToLower() }
  $digest = (& docker image inspect --format '{{index .RepoDigests 0}}' $PgImage)
  $ev = @(
    $(if ($SelfTest) { 'Mód: SELFTEST – szintetikus adat. NEM RELEASE-BIZONYÍTÉK.' } else { "Mód: PRODUCTION $Ref" }),
    "Mentésazonosító: $F",
    'Release: Védett Karrier F1–F5 ELŐTTI állapot (a release csak public + supabase_migrations sémát és egy új VK Vault-kulcsot érint)',
    $(if ($LegacyBackupId -and -not ((Get-Content (Join-Path $OutDir "$F.manifest.json") -Raw -Encoding UTF8 | ConvertFrom-Json).PSObject.Properties.Name -contains "manifest_version")) { "Ellenőrzés: v1 manifest újraellenőrzése a forrás search_path-jával ($LegacySearchPath)" } else { 'Ellenőrzés: manifest v2 (sématudatos FK/RLS, rögzített search_path)' }),
    "Időpont (UTC): $((Get-Date).ToUniversalTime().ToString('s'))Z", "Fájl: $F.enc (AES-256-CBC + HMAC-SHA256, PBKDF2 300k)",
    "Hatókör: public + supabase_migrations séma (táblák, sorok, RLS, tulajdonosok, ACL-ek, policyk, SECURITY DEFINER függvények search_path/EXECUTE-joggal, triggerek, GRANT-ok, FK-k, migrációs napló) + hivatkozott auth.users azonosítók.",
    'Oszlopjog-ellenőrzés: OK (job_role_env_values.employer_note zárt anon/authenticated számára a visszaállított példányon)',
    "Igazolva: egy konzisztens snapshot (manifest+dump), izolált (--network none) visszaállítás --exit-on-error, üres hibanapló, manifest bájtazonos egyezés, minden FK érvényesítve, visszafejthetőség.",
    "NEM igazolt: teljes Supabase katasztrófa-helyreállítás (auth/storage/vault adatok, szerepkör-jelszavak, platformbeállítások).",
    "Visszaállító image: $digest") + $h
  $tmp = Join-Path $OutDir "$EvName.tmp"
  $ev | Set-Content -Encoding UTF8 $tmp
  Move-Item -Force $tmp (Join-Path $OutDir $EvName)
  Write-Host "PASS – bizonyíték: $(Join-Path $OutDir $EvName)"
  if (-not $SelfTest) { Write-Host "VK_RELEASE_BACKUP_ID=$F  (a titkosított mentést és a jelmondatot külön, biztonságos helyen őrizd)" }
  exit 0
} catch {
  Write-Host $_.Exception.Message -ForegroundColor Red
  if ($OutDir) { Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path $OutDir $EvName), (Join-Path $OutDir "$EvName.tmp") }
  exit 1
} finally {
  if ($bstr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
  foreach ($v in 'VK_U', 'VK_P', 'VK_F', 'VK_SELFTEST', 'VK_SELFTEST_WRITE', 'VK_LEGACY_SP') { Remove-Item "Env:$v" -ErrorAction SilentlyContinue }
  $ErrorActionPreference = 'Continue'
  & docker rm -f $Rst $Src *> $null
  & docker volume rm -f $Vol *> $null
  & docker network rm $Net *> $null
  Remove-Item -Force -ErrorAction SilentlyContinue $Core
}
