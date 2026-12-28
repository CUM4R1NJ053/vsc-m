#!/usr/bin/env node
/**
 * Script para empaquetar e instalar la extensión VSC Mobile Bridge
 * Ejecutar desde la raíz del proyecto vsc-m: node scripts/package-vsix.mjs
 */

const fs = require('fs');
const path = require('path');
const { ZipArchive } = require('zip-a');

const VERSION = "0.3.1";
const PROJECT_ROOT = process.cwd();
const COMPANION_EXT = path.join(PROJECT_ROOT, 'companion-ext');
const DIST_DIR = path.join(PROJECT_ROOT, 'dist');

// Limpiar VSIX previo
const vsixPath = path.join(DIST_DIR, `vsc-mobile-bridge-${VERSION}.vsix`);
if (fs.existsSync(vsixPath)) {
    fs.rmSync(vsixPath, { recursive: true, force: true });
}

// Crear estructura temporal
const stageDir = path.join(DIST_DIR, `.vsix-stage-${VERSION}`);
if (fs.existsSync(stageDir)) {
    fs.rmSync(stageDir, { recursive: true, force: true });
}
fs.mkdirSync(path.join(stageDir, 'extension'), { recursive: true });

// Copiar archivos de companion-ext
const packageJsonPath = path.join(COMPANION_EXT, 'package.json');
const extensionJsPath = path.join(COMPANION_EXT, 'extension.js');

if (fs.existsSync(packageJsonPath)) {
    fs.copyFileSync(packageJsonPath, path.join(stageDir, 'extension', 'package.json'));
}
if (fs.existsSync(extensionJsPath)) {
    fs.copyFileSync(extensionJsPath, path.join(stageDir, 'extension', 'extension.js'));
}

// Crear [Content_Types].xml
const contentTypesPath = path.join(stageDir, '[Content_Types].xml');
const contentTypesXml = `<?xml version="1.0" encoding="utf-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension=".json" ContentType="application/json"/>
  <Default Extension=".js" ContentType="application/javascript"/>
  <Default Extension=".vsixmanifest" ContentType="text/xml"/>
</Types>`;
fs.writeFileSync(contentTypesPath, contentTypesXml, 'utf8');

// Crear extension.vsixmanifest
const manifestPath = path.join(stageDir, 'extension.vsixmanifest');
const manifestXml = `<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011">
  <Metadata>
    <Identity Language="en-US" Id="vsc-mobile-bridge" Version="${VERSION}" Publisher="local"/>
    <DisplayName>VSC Mobile Bridge</DisplayName>
    <Description xml:space="preserve">1-click controller and local loopback bridge for VSC Mobile.</Description>
    <Categories>Other</Categories>
  </Metadata>
  <Installation>
    <InstallationTarget Id="Microsoft.VisualStudio.Code"/>
  </Installation>
  <Dependencies/>
  <Assets>
    <Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/>
  </Assets>
</PackageManifest>`;
fs.writeFileSync(manifestPath, manifestXml, 'utf8');

// Crear VSIX usando zip-a library
// Nota: Usando require dinámico para zip-a, en producción asegurarse de tener la dependencia
try {
    const zip = new ZipArchive(vsixPath, 'CREATE');

    const entries = [
        ['[Content_Types].xml', contentTypesPath],
        ['extension.vsixmanifest', manifestPath],
        ['extension/package.json', path.join(stageDir, 'extension', 'package.json')],
        ['extension/extension.js', path.join(stageDir, 'extension', 'extension.js')]
    ];

    for (const [entryName, entryPath] of entries) {
        const entry = zip.createEntry(entryName);
        const content = fs.readFileSync(entryPath);
        entry.write(content);
    }

    zip.close();

    console.log(`✓ VSIX creado: ${vsixPath}`);
    console.log(`\nPara instalar manualmente:`);
    console.log(`  code --install-extension "${vsixPath}" --force`);
} catch (error) {
    console.error('✗ Error al crear el VSIX:', error.message);
    console.log('\nFallback: usando creación manual de zip...');

    // Fallback: crear VSIX manualmente usando node:zip-omni o similar
    // Por ahora, informamos al usuario
    process.exit(1);
}