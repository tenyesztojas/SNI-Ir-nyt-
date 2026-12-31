# Védett Karrier – F28: Windows-folyamatfelügyelő (Windows PowerShell 5.1 és PowerShell 7)
#
# Miért: a b8b2197 natív futásban az F11/F16/F19 csoport 1800 mp-es korlát mellett 4012 mp-ig futott. Bizonyított okok a régi
# kódban: (1) az időkorlátot ugyanaz az egyszálú PowerShell-ciklus ellenőrizte, amely a kimenetet soronként a master pipe-jára és
# a konzolra írta – ha az írás blokkolt (betelt pipe / elakadt konzol), az ellenőrzés sem futott; (2) a gyermekek az ÖSSZES
# örökölhető handle-t örökölték (köztük a master pipe-ját), így egy unokafolyamat a pipe-ot / naplót nyitva tarthatta;
# (3) a taskkill /T a szülő nélkül maradt unokákat nem találja meg.
#
# Megoldás:
#   • minden saját folyamat egy saját Job Objectben fut (KILL_ON_JOB_CLOSE, kiszakadás nélkül) – a leállítás a teljes saját
#     folyamatfát (unokákat, árvákat, böngészőket) éri, IDEGEN folyamatot soha;
#   • a határidőt egy .NET időzítőszál kényszeríti ki (TerminateJobObject), a PowerShell-ciklustól függetlenül;
#   • kimenet pipe nélkül, közvetlenül fájlba (nincs pipe-holtpont); a gyermek CSAK két handle-t örököl (NUL + napló:
#     PROC_THREAD_ATTRIBUTE_HANDLE_LIST);
#   • a leállításnak is felső korlátja van (TerminateJobObject + az aktív folyamatszám figyelése korlátos ideig);
#   • a napló megjelenítése és maszkolása korlátos (iterációnként max. bájt/sor; maszkolás sorfolyamként, méretkorláttal).
Set-StrictMode -Version 2

if (-not ('VkProc.Supervisor' -as [type])) {
  # C# 5 (a Windows PowerShell 5.1 .NET Framework-fordítója): nincs string-interpoláció, ?. és kifejezéstörzsű tag
  Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.Text;
using System.Threading;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;

namespace VkProc {
  public sealed class Supervisor : IDisposable {
    [StructLayout(LayoutKind.Sequential)] struct IO_COUNTERS { public ulong a, b, c, d, e, f; }
    [StructLayout(LayoutKind.Sequential)] struct BASIC_LIMIT {
      public long PerProcessUserTimeLimit; public long PerJobUserTimeLimit; public uint LimitFlags;
      public UIntPtr MinimumWorkingSetSize; public UIntPtr MaximumWorkingSetSize; public uint ActiveProcessLimit;
      public UIntPtr Affinity; public uint PriorityClass; public uint SchedulingClass;
    }
    [StructLayout(LayoutKind.Sequential)] struct EXT_LIMIT {
      public BASIC_LIMIT Basic; public IO_COUNTERS Io; public UIntPtr ProcessMemoryLimit; public UIntPtr JobMemoryLimit;
      public UIntPtr PeakProcessMemoryUsed; public UIntPtr PeakJobMemoryUsed;
    }
    [StructLayout(LayoutKind.Sequential)] struct ACCOUNTING {
      public long TotalUserTime; public long TotalKernelTime; public long ThisPeriodTotalUserTime; public long ThisPeriodTotalKernelTime;
      public uint TotalPageFaultCount; public uint TotalProcesses; public uint ActiveProcesses; public uint TotalTerminatedProcesses;
    }
    [StructLayout(LayoutKind.Sequential)] struct SECURITY_ATTRIBUTES { public int nLength; public IntPtr lpSecurityDescriptor; public int bInheritHandle; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct STARTUPINFO {
      public int cb; public string lpReserved; public string lpDesktop; public string lpTitle; public int dwX, dwY, dwXSize, dwYSize,
      dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags; public short wShowWindow, cbReserved2; public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError;
    }
    [StructLayout(LayoutKind.Sequential)] struct STARTUPINFOEX { public STARTUPINFO StartupInfo; public IntPtr lpAttributeList; }
    [StructLayout(LayoutKind.Sequential)] struct PROCESS_INFORMATION { public IntPtr hProcess, hThread; public int dwProcessId, dwThreadId; }

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr CreateJobObject(IntPtr sa, string name);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetInformationJobObject(IntPtr job, int cls, ref EXT_LIMIT info, int len);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool QueryInformationJobObject(IntPtr job, int cls, ref ACCOUNTING info, int len, IntPtr ret);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr proc);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool TerminateJobObject(IntPtr job, uint code);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool CloseHandle(IntPtr h);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr CreateFile(string name, uint access, uint share, ref SECURITY_ATTRIBUTES sa, uint disp, uint flags, IntPtr tmpl);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool InitializeProcThreadAttributeList(IntPtr list, int count, int flags, ref IntPtr size);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool UpdateProcThreadAttribute(IntPtr list, uint flags, IntPtr attr, IntPtr value, IntPtr size, IntPtr prev, IntPtr retSize);
    [DllImport("kernel32.dll", SetLastError = true)] static extern void DeleteProcThreadAttributeList(IntPtr list);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool CreateProcess(string app, StringBuilder cmd, IntPtr pa, IntPtr ta, bool inherit,
      uint flags, IntPtr env, string cwd, ref STARTUPINFOEX si, out PROCESS_INFORMATION pi);
    [DllImport("kernel32.dll", SetLastError = true)] static extern uint ResumeThread(IntPtr thread);
    [DllImport("kernel32.dll", SetLastError = true)] static extern uint WaitForSingleObject(IntPtr h, uint ms);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool GetExitCodeProcess(IntPtr h, out uint code);
    [DllImport("kernel32.dll")] static extern bool QueryUnbiasedInterruptTime(out ulong t100ns);   // alvás/hibernálás NÉLKÜL
    [DllImport("kernel32.dll")] static extern ulong GetTickCount64();                              // alvással együtt
    [DllImport("kernel32.dll")] static extern uint SetThreadExecutionState(uint flags);
    /// A hívó szál idejére kéri, hogy a rendszer ne aludjon el tétlenségből (fedél lecsukása / kézi alvás ellen nem véd);
    /// rendszerbeállítást nem módosít. KeepAwake(false) visszaállítja.
    public static bool KeepAwake(bool on) { return SetThreadExecutionState(on ? 0x80000001u : 0x80000000u) != 0; }
    long tick0; ulong unb0; int timeoutMsAwake;
    /// A felügyelt futás alatt a gép felfüggesztve (alvás/hibernálás) töltött ideje, ms.
    public long SuspendedMs { get { ulong u; QueryUnbiasedInterruptTime(out u); long wall = (long)(GetTickCount64() - (ulong)tick0); long awake = (long)((u - unb0) / 10000UL); return Math.Max(0, wall - awake); } }
    /// Ébren töltött idő (a határidő ehhez mér: egy alvás nem „fogyasztja” a csoport idejét).
    public long AwakeMs { get { return Math.Max(0, ElapsedMs - SuspendedMs); } }

    const uint KILL_ON_JOB_CLOSE = 0x2000, CREATE_SUSPENDED = 0x4, CREATE_NO_WINDOW = 0x08000000, EXTENDED_STARTUPINFO_PRESENT = 0x80000,
      CREATE_UNICODE_ENVIRONMENT = 0x400, STARTF_USESTDHANDLES = 0x100, GENERIC_WRITE = 0x40000000, GENERIC_READ = 0x80000000,
      SHARE_ALL = 0x7, CREATE_ALWAYS = 2, OPEN_EXISTING = 3, OPEN_ALWAYS = 4, FILE_APPEND_DATA = 0x4, SYNCHRONIZE = 0x100000;
    static readonly IntPtr HANDLE_LIST = (IntPtr)0x20002;

    IntPtr job, proc, thread; readonly object gate = new object();
    Timer deadlineTimer; readonly Stopwatch sw = new Stopwatch();
    public int Pid { get; private set; }
    public bool TimedOut { get; private set; }
    public string KillReason { get; private set; }
    public long KillAtMs { get; private set; }
    public string LogPath { get; private set; }
    public long ElapsedMs { get { return sw.ElapsedMilliseconds; } }

    Supervisor() { KillAtMs = -1; }

    static void Check(bool ok, string what) { if (!ok) throw new InvalidOperationException(what + " (Win32 " + Marshal.GetLastWin32Error() + ")"); }

    /// cmdline: a teljes parancssor (pl. cmd.exe /d /s /c "..."); a kimenet (stdout+stderr) a log fájlba megy; stdin = NUL.
    /// timeoutMs > 0: a határidőt egy időzítőszál kényszeríti ki (a hívó szálától függetlenül). append: a naplót folytatja.
    public static Supervisor Start(string cmdline, string cwd, string logPath, int timeoutMs, bool append) { return Start(cmdline, cwd, logPath, null, timeoutMs, append); }

    /// errPath != null: a stderr külön fájlba megy (a stdout a logPath-ba).
    public static Supervisor Start(string cmdline, string cwd, string logPath, string errPath, int timeoutMs, bool append) {
      Supervisor s = new Supervisor(); s.LogPath = logPath;
      s.job = CreateJobObject(IntPtr.Zero, null); Check(s.job != IntPtr.Zero, "CreateJobObject");
      EXT_LIMIT lim = new EXT_LIMIT(); lim.Basic.LimitFlags = KILL_ON_JOB_CLOSE;   // nincs BREAKAWAY_OK: a gyermek nem léphet ki
      Check(SetInformationJobObject(s.job, 9, ref lim, Marshal.SizeOf(typeof(EXT_LIMIT))), "SetInformationJobObject");

      SECURITY_ATTRIBUTES sa = new SECURITY_ATTRIBUTES(); sa.nLength = Marshal.SizeOf(typeof(SECURITY_ATTRIBUTES)); sa.bInheritHandle = 1;
      IntPtr hNul = CreateFile("NUL", GENERIC_READ, SHARE_ALL, ref sa, OPEN_EXISTING, 0, IntPtr.Zero);
      Check(hNul != (IntPtr)(-1), "CreateFile NUL");
      IntPtr hLog = append ? CreateFile(logPath, FILE_APPEND_DATA | SYNCHRONIZE, SHARE_ALL, ref sa, OPEN_ALWAYS, 0x80, IntPtr.Zero)
                           : CreateFile(logPath, GENERIC_WRITE, SHARE_ALL, ref sa, CREATE_ALWAYS, 0x80, IntPtr.Zero);
      if (hLog == (IntPtr)(-1)) { CloseHandle(hNul); Check(false, "CreateFile log"); }
      IntPtr hErr = hLog;
      if (errPath != null) {
        hErr = CreateFile(errPath, GENERIC_WRITE, SHARE_ALL, ref sa, CREATE_ALWAYS, 0x80, IntPtr.Zero);
        if (hErr == (IntPtr)(-1)) { CloseHandle(hNul); CloseHandle(hLog); Check(false, "CreateFile err"); }
      }
      int nh = errPath != null ? 3 : 2;

      IntPtr size = IntPtr.Zero; InitializeProcThreadAttributeList(IntPtr.Zero, 1, 0, ref size);
      IntPtr attrs = Marshal.AllocHGlobal(size); IntPtr handles = Marshal.AllocHGlobal(IntPtr.Size * 3);
      try {
        Check(InitializeProcThreadAttributeList(attrs, 1, 0, ref size), "InitializeProcThreadAttributeList");
        Marshal.WriteIntPtr(handles, 0, hNul); Marshal.WriteIntPtr(handles, IntPtr.Size, hLog); if (nh == 3) Marshal.WriteIntPtr(handles, IntPtr.Size * 2, hErr);
        // CSAK ezek a handle-ök öröklődnek (a hívó többi örökölhető handle-je – pl. a master pipe-ja – NEM)
        Check(UpdateProcThreadAttribute(attrs, 0, HANDLE_LIST, handles, (IntPtr)(IntPtr.Size * nh), IntPtr.Zero, IntPtr.Zero), "UpdateProcThreadAttribute");
        STARTUPINFOEX si = new STARTUPINFOEX(); si.StartupInfo.cb = Marshal.SizeOf(typeof(STARTUPINFOEX)); si.lpAttributeList = attrs;
        si.StartupInfo.dwFlags = (int)STARTF_USESTDHANDLES; si.StartupInfo.hStdInput = hNul; si.StartupInfo.hStdOutput = hLog; si.StartupInfo.hStdError = hErr;
        PROCESS_INFORMATION pi;
        bool ok = CreateProcess(null, new StringBuilder(cmdline), IntPtr.Zero, IntPtr.Zero, true,
          CREATE_SUSPENDED | CREATE_NO_WINDOW | EXTENDED_STARTUPINFO_PRESENT, IntPtr.Zero, cwd, ref si, out pi);
        Check(ok, "CreateProcess");
        s.proc = pi.hProcess; s.thread = pi.hThread; s.Pid = pi.dwProcessId;
        // a felfüggesztett folyamat a jobba kerül, MIELŐTT bármilyen gyermeket indíthatna (nincs versenyhelyzet)
        if (!AssignProcessToJobObject(s.job, s.proc)) { int e = Marshal.GetLastWin32Error(); TerminateProcessSafe(s); throw new InvalidOperationException("AssignProcessToJobObject (Win32 " + e + ")"); }
        s.sw.Start();
        ResumeThread(s.thread);
      } finally {
        DeleteProcThreadAttributeList(attrs); Marshal.FreeHGlobal(attrs); Marshal.FreeHGlobal(handles);
        CloseHandle(hNul); CloseHandle(hLog); if (nh == 3) CloseHandle(hErr);   // a szülő nem tartja nyitva a naplót – csak a job folyamatai
      }
      s.tick0 = (long)GetTickCount64(); QueryUnbiasedInterruptTime(out s.unb0); s.timeoutMsAwake = timeoutMs;
      if (timeoutMs > 0) s.deadlineTimer = new Timer(delegate { s.OnDeadline(); }, null, timeoutMs, Timeout.Infinite);
      return s;
    }

    static void TerminateProcessSafe(Supervisor s) { try { Process.GetProcessById(s.Pid).Kill(); } catch { } }

    /// A teljes saját folyamatfa leállítása (idempotens). Nem vár – a várakozás a WaitGone-ban korlátos.
    // a határidő az ÉBREN töltött időhöz mér: ha a gép közben aludt, a maradékra újraütemez (legalább 1 s), különben leállít
    void OnDeadline() {
      try {
        long left = timeoutMsAwake - AwakeMs;
        if (left > 1000 && deadlineTimer != null) { deadlineTimer.Change(left, Timeout.Infinite); return; }
      } catch { }
      Kill("időtúllépés");
    }
    public void Kill(string reason) {
      lock (gate) {
        if (job == IntPtr.Zero || KillAtMs >= 0) return;
        KillReason = reason; KillAtMs = sw.ElapsedMilliseconds; if (reason == "időtúllépés") TimedOut = true;
        TerminateJobObject(job, 124);
      }
    }

    public bool HasExited { get { return proc == IntPtr.Zero || WaitForSingleObject(proc, 0) == 0; } }
    public bool WaitExit(int ms) { return proc == IntPtr.Zero || WaitForSingleObject(proc, (uint)Math.Max(0, ms)) == 0; }
    public int ExitCode { get { uint c; if (proc == IntPtr.Zero || !GetExitCodeProcess(proc, out c)) return -1; return unchecked((int)c); } }

    public int ActiveProcesses {
      get {
        lock (gate) {
          if (job == IntPtr.Zero) return 0;
          ACCOUNTING a = new ACCOUNTING();
          if (!QueryInformationJobObject(job, 1, ref a, Marshal.SizeOf(typeof(ACCOUNTING)), IntPtr.Zero)) return -1;
          return (int)a.ActiveProcesses;
        }
      }
    }

    /// Korlátos várakozás, amíg a job üres lesz. Visszaad: a megmaradt folyamatok száma (0 = mind leállt).
    public int WaitGone(int ms) {
      Stopwatch w = Stopwatch.StartNew();
      while (true) { int n = ActiveProcesses; if (n == 0) return 0; if (w.ElapsedMilliseconds >= ms) return n; Thread.Sleep(50); }
    }

    /// A fő folyamat kilépése után: korlátos türelmi idő a maradék (árva) folyamatoknak, utána a job leállítása.
    /// Visszaad: a türelmi idő után leállított árvák száma.
    public int Finish(int graceMs, int killWaitMs) {
      int left = WaitGone(graceMs); if (left == 0) return 0;
      Kill("árva folyamatok a fő folyamat után"); WaitGone(killWaitMs); return left;
    }

    public void Dispose() {
      lock (gate) {
        if (deadlineTimer != null) { deadlineTimer.Dispose(); deadlineTimer = null; }
        if (thread != IntPtr.Zero) { CloseHandle(thread); thread = IntPtr.Zero; }
        if (proc != IntPtr.Zero) { CloseHandle(proc); proc = IntPtr.Zero; }
        if (job != IntPtr.Zero) { CloseHandle(job); job = IntPtr.Zero; }   // KILL_ON_JOB_CLOSE: ami még él, leáll
      }
    }
  }

  public static class LogTools {
    static readonly Regex[] Pat = new Regex[] {
      new Regex("(eyJ|sb_secret_|sb_publishable_)[A-Za-z0-9._-]+", RegexOptions.Compiled),
      new Regex("(postgres(ql)?://[^:\\s]+:)[^@\\s]+@", RegexOptions.Compiled),
      new Regex("(\"?E2E_[A-Z0-9_]*PASSWORD\"?\\s*[:=]\\s*)\"?[^\\s\",]+", RegexOptions.Compiled) };
    static readonly string[] Rep = new string[] { "$1***", "$1***@", "$1***" };

    public static string MaskLine(string l) {
      if (l == null) return "";
      if (l.Length > 8192) l = l.Substring(0, 8192) + " …[sor csonkolva]";
      for (int i = 0; i < Pat.Length; i++) l = Pat[i].Replace(l, Rep[i]);
      return l;
    }

    /// Korlátos olvasás a napló végéről: legfeljebb maxBytes új bájt; csak teljes sorok (a maradék a következő hívásig marad).
    public static string[] ReadNew(string path, ref long pos, ref string rest, int maxBytes) {
      try {
        using (FileStream fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete)) {
          long len = fs.Length; if (len <= pos) return new string[0];
          int n = (int)Math.Min((long)maxBytes, len - pos); byte[] buf = new byte[n];
          fs.Seek(pos, SeekOrigin.Begin); int got = fs.Read(buf, 0, n); pos += got;
          string t = rest + Encoding.UTF8.GetString(buf, 0, got);
          string[] parts = t.Split('\n'); rest = parts[parts.Length - 1];
          if (rest.Length > 65536) rest = rest.Substring(rest.Length - 65536);
          string[] lines = new string[parts.Length - 1];
          for (int i = 0; i < lines.Length; i++) lines[i] = parts[i].TrimEnd('\r');
          return lines;
        }
      } catch (IOException) { return new string[0]; } catch (UnauthorizedAccessException) { return new string[0]; }
    }

    /// Maszkolás sorfolyamként, méretkorláttal (a túl nagy napló közepe kimarad, jelölve). Megosztott olvasás.
    public static long MaskFile(string path, long maxBytes) {
      if (!File.Exists(path)) return 0;
      string tmp = path + ".mask.tmp"; long skipped = 0;
      using (FileStream fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete)) {
        long len = fs.Length, head = len, tailStart = len;
        if (len > maxBytes) { head = maxBytes / 2; tailStart = len - maxBytes / 2; skipped = tailStart - head; }
        using (StreamReader r = new StreamReader(fs, new UTF8Encoding(false), true, 65536))
        using (StreamWriter w = new StreamWriter(tmp, false, new UTF8Encoding(false), 65536)) {
          string line; bool noted = false;
          while ((line = r.ReadLine()) != null) {
            long p = fs.Position;
            if (skipped > 0 && p > head && p < tailStart) { if (!noted) { w.WriteLine("…[" + skipped + " bájt kihagyva a napló közepéből – méretkorlát]…"); noted = true; fs.Seek(tailStart, SeekOrigin.Begin); r.DiscardBufferedData(); } continue; }
            w.WriteLine(MaskLine(line));
          }
        }
      }
      File.Copy(tmp, path, true); File.Delete(tmp);
      return skipped;
    }
  }
}
'@
}

# Windows-parancssor argumentumlistából, shell NÉLKÜL (CommandLineToArgvW-szabályok: idézőjel → \", záró backslash-ek duplázva).
# A master ezt használja: argumentuminjektálás kizárva (nincs cmd.exe-értelmezés).
# A futás idejére: a gép ne aludjon el tétlenségből (SetThreadExecutionState – csak ez a folyamat; rendszerbeállítás nem változik)
function Enable-VkKeepAwake { try { [VkProc.Supervisor]::KeepAwake($true) } catch { $false } }
function Disable-VkKeepAwake { try { [void][VkProc.Supervisor]::KeepAwake($false) } catch {} }
function ConvertTo-VkArgv([string]$File, [string[]]$Argv) {
  $q = {
    param([string]$a)
    if ($a -ne '' -and $a -notmatch '[\s"]') { return $a }
    $o = New-Object System.Text.StringBuilder; [void]$o.Append('"'); $bs = 0
    foreach ($ch in $a.ToCharArray()) {
      if ($ch -eq '\') { $bs++; continue }
      if ($ch -eq '"') { [void]$o.Append('\' * (2 * $bs + 1)); [void]$o.Append('"') } else { [void]$o.Append('\' * $bs); [void]$o.Append($ch) }
      $bs = 0
    }
    [void]$o.Append('\' * (2 * $bs)); [void]$o.Append('"'); $o.ToString()
  }
  ((@($File) + @($Argv)) | ForEach-Object { & $q "$_" }) -join ' '
}
function Start-VkProc([string]$CmdLine, [string]$Cwd, [string]$Log, [int]$TimeoutSec, [switch]$Append, [switch]$NoShell) {
  # alapértelmezés: cmd.exe – PATH-feloldás (npx/docker .cmd) és a meglévő parancssorok (&&, ||) változatlan szemantikája.
  # -NoShell: a parancssor közvetlenül a CreateProcess-nek (ConvertTo-VkArgv) – nincs shell-értelmezés.
  $cl = if ($NoShell) { $CmdLine } else { "cmd.exe /d /s /c `"$CmdLine`"" }
  [VkProc.Supervisor]::Start($cl, $Cwd, $Log, [Math]::Max(0, $TimeoutSec) * 1000, [bool]$Append)
}

# Korlátos élő megjelenítés: iterációnként legfeljebb $MaxBytes bájt és $MaxLines sor; a többi összegezve.
function Show-VkNew($Sup, [ref]$Pos, [ref]$Rest, [int]$MaxBytes = 65536, [int]$MaxLines = 40, [string]$Prefix = '    │') {
  $p = $Pos.Value; $r = $Rest.Value
  $lines = [VkProc.LogTools]::ReadNew($Sup.LogPath, [ref]$p, [ref]$r, $MaxBytes)
  $Pos.Value = $p; $Rest.Value = $r
  $shown = 0; $last = $null
  foreach ($l in $lines) {
    if (-not $l.Trim()) { continue }
    $last = $l
    if ($shown -lt $MaxLines) { $m = [VkProc.LogTools]::MaskLine($l); if ($m.Length -gt 220) { $m = $m.Substring(0, 220) + '…' }; Write-Host ("{0} {1,5}s {2}" -f $Prefix, [int]($Sup.ElapsedMs / 1000), $m); $shown++ }
  }
  $more = @($lines | Where-Object { $_.Trim() }).Count - $shown
  if ($more -gt 0) { Write-Host ("{0} … további {1} sor (teljes napló: {2})" -f $Prefix, $more, $Sup.LogPath) -ForegroundColor DarkGray }
  [pscustomobject]@{ Count = @($lines).Count; Last = $last }
}

# Egy parancs teljes, korlátos felügyelete. Visszaad: objektum (ExitCode, Status PASS/FAIL/TIMEOUT, ElapsedSec, Orphans, KillSec, LastLine).
# A határidőt az időzítőszál kényszeríti ki; ez a ciklus csak megjelenít és életjelet ír – ha bármi miatt lassú, a határidő akkor is érvényes.
function Invoke-VkSupervised([string]$Name, [string]$CmdLine, [string]$Cwd, [string]$Log, [int]$TimeoutSec, [scriptblock]$OnTick = $null,
                             [int]$KillWaitSec = 30, [int]$OrphanGraceSec = 10, [int]$MaxLogBytes = 67108864, [string]$Prefix = '    │', [switch]$Quiet, [switch]$NoShell) {
  $sup = Start-VkProc $CmdLine $Cwd $Log $TimeoutSec -NoShell:$NoShell
  $pos = [long]0; $rest = ''; $lastOutSec = 0; $lastLine = ''
  try {
    while (-not $sup.WaitExit(1000)) {
      if (-not $Quiet) { $r = Show-VkNew $sup ([ref]$pos) ([ref]$rest) -Prefix $Prefix; if ($r.Count) { $lastOutSec = [int]($sup.ElapsedMs / 1000); if ($r.Last) { $lastLine = $r.Last } } }
      if ($OnTick) { try { & $OnTick ([int]($sup.ElapsedMs / 1000)) $lastOutSec $lastLine } catch {} }
      # tartalék: ha az időzítőszál valamiért nem ért volna célba, a ciklus is leállít (a korlát kétszeresen kikényszerített)
      if ($TimeoutSec -gt 0 -and $sup.AwakeMs -ge ($TimeoutSec * 1000 + 5000)) { $sup.Kill('időtúllépés') }
    }
    $orphans = 0
    if ($sup.KillAtMs -ge 0) { $left = $sup.WaitGone($KillWaitSec * 1000) } else { $orphans = $sup.Finish($OrphanGraceSec * 1000, $KillWaitSec * 1000); $left = $sup.ActiveProcesses }
    if (-not $Quiet) { [void](Show-VkNew $sup ([ref]$pos) ([ref]$rest) 1048576 200 $Prefix) }
    $killSec = if ($sup.KillAtMs -ge 0) { [math]::Round(($sup.ElapsedMs - $sup.KillAtMs) / 1000, 1) } else { 0 }
    $suspSec = [math]::Round($sup.SuspendedMs / 1000)
    # F28: a gép felfüggesztése (alvás/hibernálás) alatt a teszt saját időkorlátai (Playwright, Node) lejárhatnak – ilyenkor a
    # nem-PASS eredmény KÖRNYEZETI megszakítás (INTERRUPTED), nem alkalmazáshiba; nem PASS, a következő futás újra lefuttatja
    $status = if ($sup.ExitCode -eq 0 -and -not $sup.TimedOut) { 'PASS' } elseif ($suspSec -ge 30) { 'INTERRUPTED' } elseif ($sup.TimedOut) { 'TIMEOUT' } else { 'FAIL' }
    $code = if ($sup.TimedOut) { 124 } else { $sup.ExitCode }
    [pscustomobject]@{ Name = $Name; ExitCode = $code; Status = $status; ElapsedSec = [math]::Round($sup.ElapsedMs / 1000, 1); Orphans = $orphans
      Remaining = $left; KillSec = $killSec; LastOutSec = $lastOutSec; LastLine = $lastLine; Log = $Log; SuspendedSec = $suspSec }
  } finally {
    $sup.Dispose()
    try { [void][VkProc.LogTools]::MaskFile($Log, $MaxLogBytes) } catch { Write-Host "    (napló-maszkolás sikertelen: $($_.Exception.Message))" -ForegroundColor Yellow }
  }
}

# Rövid natív parancs kimenettel (stdout és stderr külön), pipe nélkül: a kimenetet egy unoka sem tarthatja nyitva.
# Visszaad: [pscustomobject] Code/Out/Err (a régi Exec-tel azonos alakban). Időtúllépés: Code 124.
function Invoke-VkCapture([string]$CmdLine, [string]$Cwd, [int]$TimeoutSec = 120, [int]$OrphanGraceSec = 3, [switch]$NoShell) {
  $id = [guid]::NewGuid().ToString('N'); $tmpDir = [IO.Path]::GetTempPath()
  $out = Join-Path $tmpDir "vkcap-$id.out"; $err = Join-Path $tmpDir "vkcap-$id.err"
  $sup = $null
  try {
    $sup = [VkProc.Supervisor]::Start($(if ($NoShell) { $CmdLine } else { "cmd.exe /d /s /c `"$CmdLine`"" }), $(if ($Cwd) { $Cwd } else { (Get-Location).Path }), $out, $err, [Math]::Max(1, $TimeoutSec) * 1000, $false)
    while (-not $sup.WaitExit(500)) { }
    if ($sup.KillAtMs -ge 0) { [void]$sup.WaitGone(15000) } else { [void]$sup.Finish($OrphanGraceSec * 1000, 15000) }
    $code = if ($sup.TimedOut) { 124 } else { $sup.ExitCode }
    $o = if (Test-Path -LiteralPath $out) { [IO.File]::ReadAllText($out, [Text.Encoding]::UTF8) } else { '' }
    $e = if (Test-Path -LiteralPath $err) { [IO.File]::ReadAllText($err, [Text.Encoding]::UTF8) } else { '' }
    if ($sup.TimedOut) { $e = "időtúllépés ($TimeoutSec mp): $CmdLine`n$e" }
    [pscustomobject]@{ Code = $code; Out = $o; Err = $e }
  } catch { [pscustomobject]@{ Code = 127; Out = ''; Err = "nem indítható: $($_.Exception.Message)" } }
  finally { if ($sup) { $sup.Dispose() }; Remove-Item -LiteralPath $out, $err -Force -ErrorAction SilentlyContinue }
}
