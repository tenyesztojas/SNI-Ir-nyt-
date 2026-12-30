# F27: a Windows-konzol QuickEdit módja (egy kattintás az ablakba) felfüggeszti a konzolírást → a Write-Host blokkol, a
# gyermekfolyamatok csöve megtelik, a futás kimenet nélkül „megáll”. A futás idejére kikapcsoljuk (a végén visszaáll).
function Disable-VkQuickEdit {
  if ($env:OS -ne 'Windows_NT') { return $null }
  try {
    if (-not ('VkConsoleMode' -as [type])) {
      Add-Type -Namespace '' -Name 'VkConsoleMode' -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("kernel32.dll", SetLastError = true)] public static extern System.IntPtr GetStdHandle(int nStdHandle);
[System.Runtime.InteropServices.DllImport("kernel32.dll", SetLastError = true)] public static extern bool GetConsoleMode(System.IntPtr h, out uint mode);
[System.Runtime.InteropServices.DllImport("kernel32.dll", SetLastError = true)] public static extern bool SetConsoleMode(System.IntPtr h, uint mode);
'@
    }
    $h = [VkConsoleMode]::GetStdHandle(-10); $m = [uint32]0
    if (-not [VkConsoleMode]::GetConsoleMode($h, [ref]$m)) { return $null }   # nincs konzol (átirányított bemenet) – nincs teendő
    if ([VkConsoleMode]::SetConsoleMode($h, (($m -band (-bnot [uint32]0x40)) -bor [uint32]0x80))) { return $m }
  } catch {}
  return $null
}
function Restore-VkQuickEdit($orig) { if ($null -ne $orig) { try { [void][VkConsoleMode]::SetConsoleMode([VkConsoleMode]::GetStdHandle(-10), [uint32]$orig) } catch {} } }
