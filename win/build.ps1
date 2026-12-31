param(
  [string]$Version = "1.2.0.0",
  [string]$OutDir = "",
  [string]$SourceHash = "",
  [string]$CommitSha = ""
)

$ErrorActionPreference = 'Stop'
$winDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoRoot = Split-Path -Parent $winDir
if (-not $OutDir) { $OutDir = Join-Path $repoRoot "dist" }
New-Item -ItemType Directory -Force $OutDir | Out-Null

# Validate 4-part version for AssemblyVersion (e.g. 1.2.0 -> 1.2.0.0)
$cleanVer = $Version.TrimStart('v')
$parts = $cleanVer.Split('.')
while ($parts.Count -lt 4) { $parts += '0' }
$asmVer = ($parts[0..3] -join '.')
Write-Host "Building SwitchDesk v$asmVer ..."

Push-Location $winDir
try {
  # 1. Update AssemblyVersion in Update.cs if different
  $updateCs = [IO.File]::ReadAllText((Join-Path $winDir 'Update.cs'), [Text.Encoding]::UTF8)
  $updateCs = [Regex]::Replace($updateCs, '\[assembly:AssemblyVersion\("[^"]+"\)\]', "[assembly:AssemblyVersion(`"$asmVer`")]")
  $updateCs = [Regex]::Replace($updateCs, '\[assembly:AssemblyFileVersion\("[^"]+"\)\]', "[assembly:AssemblyFileVersion(`"$asmVer`")]")
  [IO.File]::WriteAllText((Join-Path $winDir 'Update.cs'), $updateCs, [Text.UTF8Encoding]::new($false))

  # 2. Generate app.ico
  Add-Type -AssemblyName System.Drawing
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $b = [Drawing.Bitmap]::new(64, 64)
  $g = [Drawing.Graphics]::FromImage($b)
  $g.SmoothingMode = 'AntiAlias'
  $g.Clear([Drawing.Color]::FromArgb(16, 35, 58))
  $pen = [Drawing.Pen]::new([Drawing.Color]::FromArgb(42, 224, 193), 6)
  $pen.StartCap = 'Round'; $pen.EndCap = 'Round'; $pen.LineJoin = 'Round'
  $g.DrawLines($pen, [Drawing.Point[]]@('12,21', '51,21', '41,11'))
  $g.DrawLine($pen, 51, 21, 41, 31)
  $pen.Color = [Drawing.Color]::White
  $g.DrawLines($pen, [Drawing.Point[]]@('52,43', '13,43', '23,53'))
  $g.DrawLine($pen, 13, 43, 23, 33)
  $icoPath = Join-Path $winDir 'app.ico'
  $f = [IO.File]::Create($icoPath)
  [Drawing.Icon]::FromHandle($b.GetHicon()).Save($f)
  $f.Close()

  # 3. Prepare app/ directory with Node.js runtime + production node_modules + WebView2 SDK
  $appDir = Join-Path $winDir 'app'
  if (Test-Path $appDir) { Remove-Item -LiteralPath $appDir -Recurse -Force }
  New-Item -ItemType Directory -Force $appDir | Out-Null

  # Copy node.exe and Node license
  $nodeExe = (Get-Command node.exe).Source
  $nodeDir = Split-Path -Parent $nodeExe
  Copy-Item -Path $nodeExe -Destination (Join-Path $appDir 'node.exe') -Force
  $nodeLic = Join-Path $nodeDir 'LICENSE'
  if (Test-Path $nodeLic) {
    Copy-Item -Path $nodeLic -Destination (Join-Path $appDir 'Node-LICENSE.txt') -Force
  }

  # Install production node_modules for SwitchDesk
  $srcDir = Join-Path $repoRoot 'src\switchdesk'
  Push-Location $srcDir
  try {
    & npm.cmd ci --omit=dev
    if ($LASTEXITCODE -ne 0) { throw "npm ci failed" }
  } finally { Pop-Location }
  Copy-Item -Path (Join-Path $srcDir 'node_modules') -Destination (Join-Path $appDir 'node_modules') -Recurse -Force

  # Fetch Microsoft.Web.WebView2 NuGet package
  $sdkDir = Join-Path $winDir 'sdk'
  if (-not (Test-Path (Join-Path $sdkDir 'lib\net462\Microsoft.Web.WebView2.Core.dll'))) {
    $wvZip = Join-Path $winDir 'wv.zip'
    Write-Host "Downloading Microsoft.Web.WebView2 NuGet package..."
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    Invoke-WebRequest -Uri 'https://www.nuget.org/api/v2/package/Microsoft.Web.WebView2/1.0.2903.40' -OutFile $wvZip -UseBasicParsing
    if (Test-Path $sdkDir) { Remove-Item -LiteralPath $sdkDir -Recurse -Force }
    [IO.Compression.ZipFile]::ExtractToDirectory($wvZip, $sdkDir)
    Remove-Item -LiteralPath $wvZip -Force
  }
  Copy-Item -Path (Join-Path $sdkDir 'lib\net462\Microsoft.Web.WebView2.Core.dll') -Destination $appDir -Force
  Copy-Item -Path (Join-Path $sdkDir 'lib\net462\Microsoft.Web.WebView2.WinForms.dll') -Destination $appDir -Force
  Copy-Item -Path (Join-Path $sdkDir 'runtimes\win-x64\native\WebView2Loader.dll') -Destination $appDir -Force
  if (Test-Path (Join-Path $sdkDir 'LICENSE.txt')) {
    Copy-Item -Path (Join-Path $sdkDir 'LICENSE.txt') -Destination (Join-Path $appDir 'WebView2-License.txt') -Force
  }

  # 4. Adapt SwitchDesk web/server into desktop bundle
  & node adapt.cjs
  if ($LASTEXITCODE -ne 0) { throw "adapt.cjs failed" }

  # 5. Zip app/ into bundle.zip
  $bundleZip = Join-Path $winDir 'bundle.zip'
  if (Test-Path $bundleZip) { Remove-Item -LiteralPath $bundleZip -Force }
  [IO.Compression.ZipFile]::CreateFromDirectory($appDir, $bundleZip, [IO.Compression.CompressionLevel]::Optimal, $false)

  # 6. Compile SwitchDesk.exe with .NET Framework 4.8 csc.exe
  $outExe = Join-Path $OutDir 'SwitchDesk.exe'
  $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
  & $csc /nologo /codepage:65001 /platform:x64 /target:winexe /optimize+ `
    /win32icon:app.ico `
    /resource:bundle.zip,bundle `
    /resource:public.xml,key `
    /reference:System.IO.Compression.dll `
    /reference:System.IO.Compression.FileSystem.dll `
    /reference:app/Microsoft.Web.WebView2.Core.dll `
    /reference:app/Microsoft.Web.WebView2.WinForms.dll `
    /out:$outExe Desktop.cs Update.cs
  if ($LASTEXITCODE -ne 0) { throw "csc.exe compile failed" }

  $item = Get-Item $outExe
  $hash = (Get-FileHash -Path $outExe -Algorithm SHA256).Hash.ToUpperInvariant()
  $size = $item.Length
  $sizeMiB = [Math]::Round($size / 1MB, 1)
  Write-Host "Built: $outExe ($size bytes / $sizeMiB MiB, SHA256: $hash)"

  # 7. Write SHA256SUMS.txt
  [IO.File]::WriteAllText((Join-Path $OutDir 'SHA256SUMS.txt'), "$hash  SwitchDesk.exe`n", [Text.Encoding]::ASCII)

  # 8. Sign release manifest if SWITCHDESK_SIGNING_KEY_XML is set
  if ($env:SWITCHDESK_SIGNING_KEY_XML) {
    $rsa = [Security.Cryptography.RSACryptoServiceProvider]::new(3072)
    $rsa.PersistKeyInCsp = $false
    $rsa.FromXmlString($env:SWITCHDESK_SIGNING_KEY_XML.Trim())
    $pubExpected = ([IO.File]::ReadAllText((Join-Path $winDir 'public.xml'), [Text.Encoding]::ASCII)).Trim()
    if ($rsa.ToXmlString($false) -ne $pubExpected) {
      $rsa.Dispose()
      throw "Signing private key does not match win/public.xml!"
    }
    $body = "$asmVer|$size|$hash"
    $sig = $rsa.SignData([Text.Encoding]::ASCII.GetBytes($body), [Security.Cryptography.CryptoConfig]::MapNameToOID('SHA256'))
    $rsa.Dispose()
    $signedPath = Join-Path $OutDir 'latest.signed'
    [IO.File]::WriteAllText($signedPath, "$body|" + [Convert]::ToBase64String($sig), [Text.Encoding]::ASCII)
    Write-Host "Signed manifest written: $signedPath"

    # Verify with SwitchDesk.exe --verify
    $verifyLog = Join-Path $env:LOCALAPPDATA 'SwitchDesk\verify.log'
    New-Item -ItemType Directory -Force (Split-Path $verifyLog) | Out-Null
    if (Test-Path $verifyLog) { Remove-Item $verifyLog -Force }
    $p = Start-Process -FilePath $outExe -ArgumentList @('--verify', $signedPath, $outExe) -Wait -PassThru
    $verifyOut = if (Test-Path $verifyLog) { (Get-Content $verifyLog -Raw).Trim() } else { "MISSING" }
    Write-Host "Signature verification result: $verifyOut"
    if ($verifyOut -ne 'signature + hash + tamper test OK') {
      throw "Signature self-verification failed: $verifyOut"
    }
  } else {
    Write-Warning "SWITCHDESK_SIGNING_KEY_XML is not set; skipping latest.signed generation."
  }

  # 9. Write latest.json metadata for the distribution web site
  $meta = [ordered]@{
    version      = $asmVer
    tag          = "v$($parts[0..2] -join '.')"
    fileName     = "SwitchDesk.exe"
    size         = $size
    sizeMiB      = $sizeMiB
    sha256       = $hash
    sourceSha256 = $SourceHash
    commitSha    = $CommitSha
    builtAt      = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
    signed       = [bool]$env:SWITCHDESK_SIGNING_KEY_XML
    repository   = "https://github.com/kakusan0/switchdesk"
  }
  $json = $meta | ConvertTo-Json -Depth 3
  [IO.File]::WriteAllText((Join-Path $OutDir 'latest.json'), $json, [Text.UTF8Encoding]::new($false))
} finally {
  Pop-Location
}
