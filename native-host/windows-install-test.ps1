param([string]$SourceRoot, [string]$Directory, [ValidateSet('install', 'uninstall', 'cleanup')][string]$Action)
$ErrorActionPreference = 'Stop'
$roots = @('Microsoft\Edge', 'Google\Chrome', 'Chromium', 'Mozilla')
$keys = @($roots | ForEach-Object { "HKCU:\Software\$_\NativeMessagingHosts\com.dsh.browser_host" })
$manifest = Join-Path $Directory 'native-host\com.dsh.browser_host.json'
$foreign = Join-Path $Directory 'other-install.json'

if ($Action -eq 'install') {
  foreach ($key in $keys) {
    if (Test-Path -LiteralPath $key) { throw "Native host registry key is already in use: $key" }
  }
  $native = New-Item -ItemType Directory -Path (Join-Path $Directory 'native-host')
  foreach ($name in @('DshNativeHost.cs', 'host.mjs', 'com.dsh.browser_host.json.template')) {
    Copy-Item -LiteralPath (Join-Path $SourceRoot "native-host\$name") -Destination $native.FullName
  }
  $tokens = $null
  $errors = $null
  $ast = [System.Management.Automation.Language.Parser]::ParseFile((Join-Path $SourceRoot 'scripts\install.ps1'), [ref]$tokens, [ref]$errors)
  if ($errors.Count) { throw ($errors | Out-String) }
  $names = @('Get-ExtensionId', 'Build-NativeHostShim', 'Install-NativeMessagingHost')
  $functions = $ast.FindAll({ param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $names -contains $node.Name }, $true)
  foreach ($function in $functions) { Invoke-Expression $function.Extent.Text }
  $NativeHostName = 'com.dsh.browser_host'
  $extension = New-Item -ItemType Directory -Path (Join-Path $Directory 'home\browser-extension') -Force
  $homePath = Join-Path $Directory 'home'
  Install-NativeMessagingHost -Root $Directory -ExtensionDir $extension.FullName -DshHome $homePath | Out-Null
  $info = @{ application = 'dsh-browser'; schemaVersion = 1; mode = 'checkout'; sourceRoot = $Directory; dshHome = $homePath }
  [System.IO.File]::WriteAllText((Join-Path $extension.FullName 'install-info.json'), ($info | ConvertTo-Json), (New-Object System.Text.UTF8Encoding $false))
  foreach ($key in $keys) {
    if ((Get-Item -LiteralPath $key).GetValue('') -ne $manifest) { throw "Registration mismatch: $key" }
  }
} elseif ($Action -eq 'uninstall') {
  Set-ItemProperty -LiteralPath $keys[0] -Name '(Default)' -Value $foreign
  $engine = Join-Path $Directory 'uninstall.mjs'
  Copy-Item -LiteralPath (Join-Path $SourceRoot 'scripts\uninstall.mjs') -Destination $engine
  & node $engine --home (Join-Path $Directory 'home')
  if ($LASTEXITCODE -ne 0) { throw 'Uninstall failed' }
  if ((Get-Item -LiteralPath $keys[0]).GetValue('') -ne $foreign) { throw 'Another installation registration changed' }
  foreach ($key in $keys[1..3]) {
    if (Test-Path -LiteralPath $key) { throw "Registration survived uninstall: $key" }
  }
} else {
  foreach ($key in $keys) {
    if (Test-Path -LiteralPath $key) {
      $value = (Get-Item -LiteralPath $key).GetValue('')
      if ($value -eq $manifest -or $value -eq $foreign) { Remove-Item -LiteralPath $key }
    }
  }
}
