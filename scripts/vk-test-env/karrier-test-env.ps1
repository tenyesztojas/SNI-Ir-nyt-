<#
.SYNOPSIS
  Védett Karrier – elkülönített teszt-Supabase telepítése és tesztelése (F1.4).

.DESCRIPTION
  Lépések (külön is futtathatók a -Step paraméterrel):
    verify  – manifest- és hash-ellenőrzés, célvédelem (semmit nem módosít)
    plan    – adatbázis-telepítési terv (semmit nem módosít)
    apply   – a manifest alkalmazása az ÚJ Karrier tesztprojektre (megerősítést kér)
    users   – szintetikus tesztfiókok (megerősítést kér)
    fixture – szintetikus régi munkáltató + archiválandó munkakör, majd az F1 atomi csomag
    rls     – PostgREST/RLS jogosultsági tesztek valódi API-n
    dev     – helyi Next.js szerver indítása a teszt-Supabase-zel (új ablakban)
    e2e     – böngészős E2E asztali és mobil nézetben (a dev szerver fusson)
    all     – verify → apply → users → fixture → rls (az E2E-t külön indítsd)

  A titkok (adatbázis-jelszó, service_role kulcs) csak ebben a PowerShell-munkamenetben,
  környezeti változóként élnek; a szkript nem írja ki őket, és nem menti fájlba.
  Production (swrhxhbjkrbjrhlcepjb) és a Védett Család teszt (csyjctsgmmxubibwrapv) tiltólistán.

.EXAMPLE
  .\scripts\vk-test-env\karrier-test-env.ps1 -Step verify
#>
[CmdletBinding()]
param(
  [ValidateSet('verify','plan','apply','users','fixture','rls','dev','e2e','all')]
  [string]$Step = 'verify'
)
$ErrorActionPreference = 'Stop'
Set-Location (Resolve-Path "$PSScriptRoot\..\..")

$Denied = @{ 'swrhxhbjkrbjrhlcepjb' = 'production'; 'csyjctsgmmxubibwrapv' = 'Védett Család teszt' }

function Need([string]$Name) {
  $v = [Environment]::GetEnvironmentVariable($Name, 'Process')
  if ([string]::IsNullOrWhiteSpace($v)) { throw "Hiányzó környezeti változó: $Name (lásd docs/vedett-karrier/F1_4_KARRIER_TEST_ENV_POWERSHELL.md)" }
  return $v
}
function NeedSecret([string]$Name, [string]$Prompt) {
  if ([string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable($Name, 'Process'))) {
    $s = Read-Host -AsSecureString $Prompt
    $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s))
    [Environment]::SetEnvironmentVariable($Name, $plain, 'Process')
  }
}
function Confirm-Target {
  $ref = Need 'VK_TEST_PROJECT_REF'
  if ($Denied.ContainsKey($ref)) { throw "MEGTAGADVA: $ref tiltólistán van ($($Denied[$ref]))." }
  if ($ref -notmatch '^[a-z0-9]{20}$') { throw 'MEGTAGADVA: a VK_TEST_PROJECT_REF nem 20 karakteres projektazonosító.' }
  $url = Need 'VK_TEST_SUPABASE_URL'
  if ($url -notmatch "^https://$ref\.supabase\.co/?$") { throw 'MEGTAGADVA: a VK_TEST_SUPABASE_URL nem a VK_TEST_PROJECT_REF projekté.' }
  Write-Host "Cél: Karrier tesztprojekt $ref" -ForegroundColor Cyan
}
function Ask([string]$What) {
  $a = Read-Host "$What  Írd be a projektazonosítót a folytatáshoz"
  if ($a -ne $env:VK_TEST_PROJECT_REF) { throw 'Megszakítva (nem egyező megerősítés).' }
}
function Run([string[]]$NodeArgs) {
  & node @NodeArgs
  if ($LASTEXITCODE -ne 0) { throw "Sikertelen: node $($NodeArgs -join ' ') (kód: $LASTEXITCODE)" }
}
function Ensure-Pg { if (-not (Test-Path 'node_modules\pg')) { npm i --no-save pg@8 | Out-Null } }

function Step-Verify { Confirm-Target; Run @('scripts/vk-test-env/manifest.mjs','--check'); Run @('scripts/vk/build-f1-atomic-deploy.mjs','--check') }
function Step-Plan   { Confirm-Target; Ensure-Pg; NeedSecret 'VK_TEST_DB_URL' 'Adatbázis-kapcsolat (Session pooler URI, jelszóval)'; Run @('scripts/vk-test-env/apply-db.mjs') }
function Step-Apply  {
  Step-Plan
  Ask 'Az alapséma, a VK-migrációk és a hotfix alkalmazása következik (az F1 atomi csomag a fixture után).'
  Run @('scripts/vk-test-env/apply-db.mjs','--apply','--stop-before=fixture-legacy')
}
function Step-Users {
  Confirm-Target; Need 'VK_TEST_ANON_KEY' | Out-Null
  NeedSecret 'VK_TEST_SERVICE_ROLE_KEY' 'service_role kulcs (csak ebben a munkamenetben marad)'
  Ask 'Öt szintetikus, megerősített tesztfiók létrehozása következik (Auth Admin API).'
  Run @('scripts/vk-test-env/create-test-users.mjs','--confirm-emails')
}
function Step-Fixture {
  Confirm-Target; Ensure-Pg; NeedSecret 'VK_TEST_DB_URL' 'Adatbázis-kapcsolat (Session pooler URI, jelszóval)'
  $creds = Get-Content '.vk-test-env\credentials.local.json' -Raw | ConvertFrom-Json
  $env:VK_TEST_LEGACY_USER_ID = $creds.E2E_LEGACY_ID
  Ask 'A szintetikus régi fixture és az F1 atomi csomag alkalmazása következik.'
  Run @('scripts/vk-test-env/apply-db.mjs','--apply','--with-fixture')
  NeedSecret 'VK_TEST_SERVICE_ROLE_KEY' 'service_role kulcs (csak ebben a munkamenetben marad)'
  Run @('scripts/vk-test-env/create-test-users.mjs','--confirm-emails','--register-b')
}
function Step-Rls { Confirm-Target; Need 'VK_TEST_ANON_KEY' | Out-Null; Run @('scripts/vk-test-env/postgrest-rls-test.mjs') }
function Step-Dev {
  Confirm-Target
  $anon = Need 'VK_TEST_ANON_KEY'
  NeedSecret 'VK_TEST_SERVICE_ROLE_KEY' 'service_role kulcs (csak ebben a munkamenetben marad)'
  # A gyermekfolyamat örökli ezt a környezetet: a kulcs nem kerül parancssorba, fájlba vagy naplóba.
  $env:NEXT_PUBLIC_SUPABASE_URL      = $env:VK_TEST_SUPABASE_URL
  $env:NEXT_PUBLIC_SUPABASE_ANON_KEY = $anon
  $env:SUPABASE_SERVICE_ROLE_KEY     = $env:VK_TEST_SERVICE_ROLE_KEY
  $env:VK_EMPLOYER_REGISTRATION_OPEN = 'true'
  $env:NEXT_PUBLIC_SITE_URL          = 'http://localhost:3000'
  Start-Process powershell -ArgumentList '-NoExit','-Command','npm run dev' | Out-Null
  Write-Host 'A helyi szerver új ablakban indul: http://localhost:3000 (Ctrl+C-vel állítható le).'
}
function Step-E2e {
  Confirm-Target
  if (-not (Test-Path 'node_modules\playwright')) { npm i --no-save playwright@1 | Out-Null; npx playwright install chromium }
  $creds = Get-Content '.vk-test-env\credentials.local.json' -Raw | ConvertFrom-Json
  $env:E2E_BASE_URL = 'http://localhost:3000'
  foreach ($k in 'EMPLOYER','EMPLOYER2','ADMIN') {
    Set-Item "Env:E2E_${k}_EMAIL" $creds."E2E_${k}_EMAIL"
    Set-Item "Env:E2E_${k}_PASSWORD" $creds."E2E_${k}_PASSWORD"
  }
  try {
    foreach ($vp in 'desktop','mobile') {
      $env:E2E_VIEWPORT = $vp
      & node scripts/e2e/vedett-karrier-employer-e2e.mjs
      Write-Host "E2E ($vp) kilépési kód: $LASTEXITCODE – eredmény: e2e-results\$vp\results.json"
    }
  } finally {
    foreach ($k in 'EMPLOYER','EMPLOYER2','ADMIN') { Remove-Item "Env:E2E_${k}_PASSWORD" -ErrorAction SilentlyContinue }
  }
}

switch ($Step) {
  'verify'  { Step-Verify }
  'plan'    { Step-Plan }
  'apply'   { Step-Apply }
  'users'   { Step-Users }
  'fixture' { Step-Fixture }
  'rls'     { Step-Rls }
  'dev'     { Step-Dev }
  'e2e'     { Step-E2e }
  'all'     { Step-Verify; Step-Apply; Step-Users; Step-Fixture; Step-Rls }
}
