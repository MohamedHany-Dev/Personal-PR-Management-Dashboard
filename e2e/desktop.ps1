# What only Windows knows about a window, and what a hand does to it.
# One question in JSON per line on the way in, one answer in JSON per line on the way out.
$ErrorActionPreference = 'Stop'
$user32 = Add-Type -PassThru -Namespace PRFlow -Name User32 -MemberDefinition @'
public struct POINT { public int X, Y; }
public struct RECT { public int Left, Top, Right, Bottom; }
[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string type, string title);
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr window);
[DllImport("user32.dll")] public static extern bool IsIconic(IntPtr window);
[DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr window, out RECT area);
[DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr window, ref POINT point);
[DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] public static extern IntPtr GetWindowLongPtr(IntPtr window, int index);
[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT point);
[DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr window, uint which);
[DllImport("user32.dll")] public static extern bool PostMessage(IntPtr window, uint message, IntPtr what, IntPtr where);
[DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT point);
[DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
[DllImport("user32.dll")] public static extern void keybd_event(byte key, byte scan, uint what, IntPtr extra);
[DllImport("user32.dll")] public static extern void mouse_event(uint what, int x, int y, uint data, IntPtr extra);
[DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
'@
$native = $user32 | Where-Object Name -eq 'User32'
[void]$native::SetThreadDpiAwarenessContext(-4) # real pixels, as PRFlow counts them

# Windows tells whoever asks when a button in the taskbar starts to flash. That takes a window of our own.
Add-Type -ReferencedAssemblies System.Windows.Forms -TypeDefinition @'
using System; using System.Collections.Concurrent; using System.Runtime.InteropServices; using System.Threading; using System.Windows.Forms;
public class FlashWatcher : NativeWindow {
  [DllImport("user32.dll")] static extern bool RegisterShellHookWindow(IntPtr window);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int RegisterWindowMessage(string name);
  public static readonly ConcurrentDictionary<long, bool> Flashed = new ConcurrentDictionary<long, bool>();
  static FlashWatcher watcher; // held on to, or .NET would throw it away while it listens
  readonly int news = RegisterWindowMessage("SHELLHOOK");
  protected override void WndProc(ref Message message) {
    if (message.Msg == news && message.WParam.ToInt64() == 0x8006) Flashed[message.LParam.ToInt64()] = true;
    base.WndProc(ref message);
  }
  public static void Start() {
    var ready = new ManualResetEvent(false);
    var thread = new Thread(() => {
      watcher = new FlashWatcher();
      watcher.CreateHandle(new CreateParams());
      RegisterShellHookWindow(watcher.Handle);
      ready.Set();
      Application.Run();
    });
    thread.SetApartmentState(ApartmentState.STA);
    thread.IsBackground = true;
    thread.Start();
    ready.WaitOne();
  }
}
'@
[FlashWatcher]::Start()

# What the development build has in the notification center, the latest first.
[void][Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
$told = [Windows.UI.Notifications.ToastNotificationManager]::History
$sender = 'com.prflow.desktop.dev'
function Read-Notifications {
  foreach ($one in $told.GetHistory($sender)) {
    @{
      words = ($one.Content.GetElementsByTagName('text') | ForEach-Object InnerText) -join ' | '
      link = $one.Content.DocumentElement.GetAttribute('launch')
    }
  }
}

# By process as well, because your own PRFlow has windows with the same titles.
function Find-Window($process, $title) {
  $window = [IntPtr]::Zero
  while (($window = $native::FindWindowEx(0, $window, [NullString]::Value, $title)) -ne 0) {
    $owner = 0
    [void]$native::GetWindowThreadProcessId($window, [ref]$owner)
    if ($owner -eq $process) { return $window }
  }
}

function Read-Window($window) {
  $since = $false
  $area = New-Object 'PRFlow.User32+RECT'
  $corner = New-Object 'PRFlow.User32+POINT'
  [void]$native::GetClientRect($window, [ref]$area)
  [void]$native::ClientToScreen($window, [ref]$corner)
  @{
    x = $corner.X; y = $corner.Y; width = $area.Right; height = $area.Bottom
    isVisible = $native::IsWindowVisible($window)
    isMinimized = $native::IsIconic($window)
    isOnTop = ($native::GetWindowLongPtr($window, -20).ToInt64() -band 8) -ne 0
    isInFront = $native::GetForegroundWindow() -eq $window
    hasFlashed = [FlashWatcher]::Flashed.TryRemove($window.ToInt64(), [ref]$since)
  }
}

function Read-Pointer {
  $at = New-Object 'PRFlow.User32+POINT'
  [void]$native::GetCursorPos([ref]$at)
  $at
}

# You may be using the mouse yourself. Waits until it has not moved for a moment.
function Wait-ForMouse {
  $waited = [Diagnostics.Stopwatch]::StartNew()
  $rested = [Diagnostics.Stopwatch]::StartNew()
  $last = Read-Pointer
  while ($rested.ElapsedMilliseconds -lt 600) {
    if ($waited.Elapsed.TotalSeconds -gt 20) { throw 'The mouse is in use. Leave it alone and start the test again.' }
    Start-Sleep -Milliseconds 40
    $now = Read-Pointer
    if ($now.X -ne $last.X -or $now.Y -ne $last.Y) { $last = $now; $rested.Restart() }
  }
  $last
}

# Fails when you move the mouse as well, so that this never presses or pulls anywhere else.
function Move-Pointer($x, $y, $rest) {
  [void]$native::SetCursorPos($x, $y)
  Start-Sleep -Milliseconds $rest
  $now = Read-Pointer
  if ([Math]::Abs($now.X - $x) -gt 1 -or [Math]::Abs($now.Y - $y) -gt 1) {
    throw 'Somebody else moved the mouse. Leave it alone and start the test again.'
  }
}

# Takes hold of the window with the real mouse, moves it, lets go, and puts the pointer back. No distance makes a click.
function Use-Mouse($window, $x, $y, $dx, $dy) {
  $at = New-Object 'PRFlow.User32+POINT'
  $at.X = $x; $at.Y = $y
  [void]$native::ClientToScreen($window, [ref]$at)
  $before = Wait-ForMouse
  if ($native::GetAncestor($native::WindowFromPoint($at), 2) -ne $window) { throw 'Another window covers this place.' }
  Move-Pointer $at.X $at.Y 60
  $native::mouse_event(2, 0, 0, 0, 0)
  try {
    Move-Pointer $at.X $at.Y 60
    if ($dx -or $dy) {
      foreach ($part in 0.02, 0.1, 0.25, 0.4, 0.6, 0.8, 0.9, 1) { # slowly at first, like a hand
        Move-Pointer ($at.X + $dx * $part) ($at.Y + $dy * $part) 40
      }
    }
  }
  finally { $native::mouse_event(4, 0, 0, 0, 0) }
  Start-Sleep -Milliseconds 60
  [void]$native::SetCursorPos($before.X, $before.Y)
}

# Alt + Tab, as pressed on the keyboard: to the window that was used before this one, and back.
function Switch-Window($window) {
  if ($native::GetForegroundWindow() -ne $window) { throw 'Another window is in front. Leave the PC alone and start the test again.' }
  $native::keybd_event(0x12, 0, 0, 0)
  try {
    $native::keybd_event(0x09, 0, 0, 0)
    $native::keybd_event(0x09, 0, 2, 0)
    Start-Sleep -Milliseconds 60
  }
  finally { $native::keybd_event(0x12, 0, 2, 0) }
}

# Windows lets a program do this only right after a key press. F24 is on no keyboard, and does nothing.
function Set-InFront($window) {
  $native::keybd_event(0x87, 0, 0, 0)
  $native::keybd_event(0x87, 0, 2, 0)
  [void]$native::SetForegroundWindow($window)
}

# What the buttons in the title bar and in the taskbar send.
$commands = @{ minimize = 0xF020; restore = 0xF120; close = 0xF060 }

while ($null -ne ($line = [Console]::In.ReadLine())) {
  $ask = $line | ConvertFrom-Json
  $answer = try {
    $window = if ($ask.title) { Find-Window $ask.process $ask.title }
    if ($ask.do -eq 'notifications') { @{ notifications = @(Read-Notifications) } }
    elseif ($ask.do -eq 'forget') { $told.Clear($sender); $true }
    elseif (-not $window) { @{ isGone = $true } }
    elseif ($ask.do -eq 'mouse') { Use-Mouse $window $ask.x $ask.y $ask.dx $ask.dy; $true }
    elseif ($ask.do -eq 'switch') { Switch-Window $window; $true }
    elseif ($ask.do -eq 'front') { Set-InFront $window; $true }
    elseif ($ask.do) { $native::PostMessage($window, 0x112, $commands[$ask.do], 0) }
    else { Read-Window $window }
  }
  catch { @{ error = "$_" } }
  [Console]::Out.WriteLine((ConvertTo-Json $answer -Compress))
}
