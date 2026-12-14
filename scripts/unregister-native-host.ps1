param([Parameter(Mandatory = $true)][string]$ManifestPath)
$ErrorActionPreference = 'Stop'
$expected = [System.IO.Path]::GetFullPath($ManifestPath)
$roots = @(
  'HKCU:\Software\Microsoft\Edge\NativeMessagingHosts',
  'HKCU:\Software\Google\Chrome\NativeMessagingHosts',
  'HKCU:\Software\Chromium\NativeMessagingHosts',
  'HKCU:\Software\Mozilla\NativeMessagingHosts'
)
foreach ($root in $roots) {
  $keyPath = Join-Path $root 'com.dsh.browser_host'
  if (-not (Test-Path -LiteralPath $keyPath)) { continue }
  $registered = (Get-Item -LiteralPath $keyPath).GetValue('')
  # 其他安装已经接管的注册项不属于本次卸载。
  if ($registered -and [System.IO.Path]::GetFullPath($registered) -eq $expected) {
    Remove-Item -LiteralPath $keyPath
  }
}
