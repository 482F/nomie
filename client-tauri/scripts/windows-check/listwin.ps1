Add-Type -Namespace W2 -Name U -MemberDefinition '[DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr p); public delegate bool EnumProc(IntPtr h, IntPtr p); [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid); [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h); [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, System.Text.StringBuilder s, int n); [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, System.Text.StringBuilder s, int n);'
$p = [uint32](Get-Process nomie-dev -ErrorAction SilentlyContinue | Select-Object -First 1).Id
Write-Output "pid=$p"
$script:out = New-Object System.Collections.ArrayList
$cb = [W2.U+EnumProc]{ param($h,$x) $id=[uint32]0; [void][W2.U]::GetWindowThreadProcessId($h,[ref]$id); if ($id -eq $p) { $t=New-Object System.Text.StringBuilder 256; $c=New-Object System.Text.StringBuilder 256; [void][W2.U]::GetWindowText($h,$t,256); [void][W2.U]::GetClassName($h,$c,256); [void]$script:out.Add(("{0} visible={1} class={2} title={3}" -f $h, [W2.U]::IsWindowVisible($h), $c, $t)) }; return $true }
[void][W2.U]::EnumWindows($cb, [IntPtr]::Zero)
Write-Output "windows=$($script:out.Count)"
$script:out
