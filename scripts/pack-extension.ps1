# Script para empaquetar e instalar la extensión VSC Mobile Bridge
# Ejecutar desde la raíz del proyecto vsc-m

param(
    [switch]$Install = $false,
    [switch]$Force = $false
)

$pkg = Get-Content -LiteralPath "companion-ext\package.json" -Raw | ConvertFrom-Json
$version = $pkg.version
$vsix = "$env:TEMP\vsc-mobile-bridge-$version.vsix"
$stage = "$env:TEMP\vsc-mobile-bridge-stage"

Write-Host "Preparando extensión VSC Mobile Bridge v$version..." -ForegroundColor Cyan

# Limpiar staging previo
Remove-Item -Recurse -Force $stage, $vsix -ErrorAction SilentlyContinue

# Crear estructura temporal
New-Item -ItemType Directory -Force "$stage\extension" | Out-Null

# Copiar archivos
Copy-Item companion-ext\package.json, companion-ext\extension.js, companion-ext\README.md "$stage\extension\"
if (Test-Path "LICENSE.txt") { Copy-Item "LICENSE.txt" "$stage\extension\" }

# Crear [Content_Types].xml
$utf8 = New-Object System.Text.UTF8Encoding($false)
[IO.File]::WriteAllText("$stage\[Content_Types].xml", '<?xml version="1.0" encoding="utf-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension=".json" ContentType="application/json"/><Default Extension=".js" ContentType="application/javascript"/><Default Extension=".md" ContentType="text/markdown"/><Default Extension=".txt" ContentType="text/plain"/><Default Extension=".vsixmanifest" ContentType="text/xml"/></Types>', $utf8)

# Crear extension.vsixmanifest
[IO.File]::WriteAllText("$stage\extension.vsixmanifest", "<?xml version=`"1.0`" encoding=`"utf-8`"?><PackageManifest Version=`"2.0.0`" xmlns=`"http://schemas.microsoft.com/developer/vsx-schema/2011`"><Metadata><Identity Language=`"en-US`" Id=`"vsc-mobile-bridge`" Version=`"$version`" Publisher=`"local`"/><DisplayName>VSC Mobile Bridge</DisplayName><Description xml:space=`"preserve`">1-click controller and local loopback bridge for VSC Mobile.</Description><Categories>Other</Categories></Metadata><Installation><InstallationTarget Id=`"Microsoft.VisualStudio.Code`"/></Installation><Dependencies/><Assets><Asset Type=`"Microsoft.VisualStudio.Code.Manifest`" Path=`"extension/package.json`" Addressable=`"true`"/><Asset Type=`"Microsoft.VisualStudio.Services.Content.Details`" Path=`"extension/README.md`" Addressable=`"true`"/></Assets></PackageManifest>", $utf8)

# Crear VSIX usando .NET ZipArchive
Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
$fs = [IO.File]::Open($vsix, [IO.FileMode]::Create)
$zip = New-Object IO.Compression.ZipArchive($fs, 'Create')

$entries = @(
    @('[Content_Types].xml', "$stage\[Content_Types].xml"),
    @('extension.vsixmanifest', "$stage\extension.vsixmanifest"),
    @('extension/package.json', "$stage\extension\package.json"),
    @('extension/extension.js', "$stage\extension\extension.js"),
    @('extension/README.md', "$stage\extension\README.md")
)
if (Test-Path "$stage\extension\LICENSE.txt") {
    $entries += , @('extension/LICENSE.txt', "$stage\extension\LICENSE.txt")
}

foreach ($pair in $entries) {
    $e = $zip.CreateEntry($pair[0])
    $s = $e.Open()
    $b = [IO.File]::ReadAllBytes($pair[1])
    $s.Write($b, 0, $b.Length)
    $s.Close()
}

$zip.Dispose()
$fs.Close()

Write-Host "[OK] VSIX creado: $vsix" -ForegroundColor Green

# Instalar si se solicita
if ($Install) {
    $installArgs = @("--install-extension", $vsix)
    if ($Force) {
        $installArgs += "--force"
    }
    code $installArgs
    Write-Host "[OK] Extension instalada. Recarga VS Code: Ctrl+Shift+P -> Developer: Reload Window" -ForegroundColor Yellow
}
else {
    Write-Host "Para instalar manualmente:" -ForegroundColor Yellow
    Write-Host "  code --install-extension `"$vsix`" --force" -ForegroundColor White
}

# Limpieza
Remove-Item -Recurse -Force $stage -ErrorAction SilentlyContinue