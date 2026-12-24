# The entry for the folder "bin" in the PATH, for the installer, the
# uninstaller and the app's button. It reads and writes the raw value: names
# such as %USERPROFILE% in it stay, and so do all other entries.
#   default    add it, unless the person removed it with the app's button
#   add        add it (the button)
#   remove     remove it and remember that (the button)
#   update     remove it, for an old version that is being replaced
#   uninstall  remove it and forget the choice
#   state      prints user, machine or off
param(
  [Parameter(Mandatory = $true)][ValidateSet('default', 'add', 'remove', 'update', 'uninstall', 'state')][string]$Do,
  [Parameter(Mandatory = $true)][string]$Dir,
  [ValidateSet('user', 'machine')][string]$For = 'user'
)
$ErrorActionPreference = 'Stop'
$choice = 'Software\com.gahingwoo.MaskromStudio'
$raw = [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames
function Open-Environment([string]$Which, [bool]$Write) {
  if ($Which -eq 'machine') {
    return [Microsoft.Win32.Registry]::LocalMachine.OpenSubKey('SYSTEM\CurrentControlSet\Control\Session Manager\Environment', $Write)
  }
  if ($Write) { return [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment') }
  return [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $false)
}
function Test-Same([string]$Entry) {
  $e = [Environment]::ExpandEnvironmentVariables($Entry.Trim().Trim('"')).TrimEnd('\')
  return $e -ieq $Dir.TrimEnd('\')
}
function Get-Entries($Key) {
  if ($null -eq $Key) { return @() }
  return @(([string]$Key.GetValue('Path', '', $raw)) -split ';')
}
if ($Do -eq 'state') {
  foreach ($w in 'machine', 'user') {
    if (@(Get-Entries (Open-Environment $w $false) | Where-Object { Test-Same $_ }).Count) { Write-Output $w; exit 0 }
  }
  Write-Output 'off'
  exit 0
}
# A semicolon would make two entries of it.
if ($Dir.Contains(';')) { Write-Output 'The folder has a semicolon in its name.'; exit 3 }
# Everybody's PATH takes only a folder that needs administrator rights to change.
if ($For -eq 'machine' -and $Do -eq 'default') {
  $safe = @($env:ProgramFiles, $env:ProgramW6432, ${env:ProgramFiles(x86)} | Where-Object { $_ -and [IO.Path]::GetFullPath($Dir).StartsWith($_.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase) })
  if (-not $safe.Count) { Write-Output 'For all users only a folder in Program Files goes onto the PATH.'; exit 3 }
}
$user = [Microsoft.Win32.Registry]::CurrentUser
if ($Do -eq 'default') {
  $k = $user.OpenSubKey($choice)
  if ($null -ne $k -and $k.GetValue('CommandLine') -eq 0) { exit 0 }
}
if ($Do -eq 'remove') { $user.CreateSubKey($choice).SetValue('CommandLine', 0, [Microsoft.Win32.RegistryValueKind]::DWord) }
if ($Do -eq 'add' -or $Do -eq 'uninstall') { $user.DeleteSubKeyTree($choice, $false) }

$key = Open-Environment $For $true
$kind = [Microsoft.Win32.RegistryValueKind]::ExpandString
if ($key.GetValueNames() -contains 'Path') { $kind = $key.GetValueKind('Path') }
if ($kind -ne 'String' -and $kind -ne 'ExpandString') { Write-Output 'The PATH in the registry is not text.'; exit 3 }
$old = [string]$key.GetValue('Path', '', $raw)
$entries = Get-Entries $key
$there = @($entries | Where-Object { Test-Same $_ }).Count -gt 0
if ($Do -eq 'default' -or $Do -eq 'add') {
  if ($there) { exit 0 }
  $new = if ($old.TrimEnd(';')) { $old.TrimEnd(';') + ';' + $Dir } else { $Dir }
} else {
  if (-not $there) { exit 0 }
  $new = @($entries | Where-Object { -not (Test-Same $_) }) -join ';'
}
$key.SetValue('Path', $new, $kind)
$key.Close()
# .NET tells the running programs about it, so that a new terminal knows it.
[Environment]::SetEnvironmentVariable('MaskromStudioPathChanged', $null, 'User')
exit 0
