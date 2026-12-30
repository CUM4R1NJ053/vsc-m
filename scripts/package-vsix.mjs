#!/usr/bin/env node
/**
 * Empaqueta la extensión VSC Mobile Bridge en formato .vsix (pure ESM, sin dependencias externas).
 * Uso: npm run package:vsix
 */
import fs from 'node:fs';
import path from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';

const PROJECT_ROOT = process.cwd();
const COMPANION_EXT = path.join(PROJECT_ROOT, 'companion-ext');
const DIST_DIR = path.join(PROJECT_ROOT, 'dist');

const pkgPath = path.join(COMPANION_EXT, 'package.json');
const extPath = path.join(COMPANION_EXT, 'extension.js');
if (!fs.existsSync(pkgPath) || !fs.existsSync(extPath)) {
  console.error('Faltan companion-ext/package.json o companion-ext/extension.js.');
  process.exit(1);
}

const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
const version = String(pkg.version || '').trim();
if (!version) {
  console.error('companion-ext/package.json no define "version".');
  process.exit(1);
}

function buildZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const uncompressed = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8');
    const compressed = deflateRawSync(uncompressed);
    const checksum = crc32(uncompressed) >>> 0;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8
    localHeader.writeUInt16LE(8, 8); // deflate
    localHeader.writeUInt16LE(0, 10); // time
    localHeader.writeUInt16LE(0, 12); // date
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(uncompressed.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8
    centralHeader.writeUInt16LE(8, 10); // deflate
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(uncompressed.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const endRecord = Buffer.alloc(22);
  endRecord.writeUInt32LE(0x06054b50, 0);
  endRecord.writeUInt16LE(0, 4);
  endRecord.writeUInt16LE(0, 6);
  endRecord.writeUInt16LE(entries.length, 8);
  endRecord.writeUInt16LE(entries.length, 10);
  endRecord.writeUInt32LE(centralDir.length, 12);
  endRecord.writeUInt32LE(offset, 16);
  endRecord.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, endRecord]);
}

const contentTypesXml = `<?xml version="1.0" encoding="utf-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension=".json" ContentType="application/json"/>
  <Default Extension=".js" ContentType="application/javascript"/>
  <Default Extension=".md" ContentType="text/markdown"/>
  <Default Extension=".txt" ContentType="text/plain"/>
  <Default Extension=".vsixmanifest" ContentType="text/xml"/>
</Types>`;

const manifestXml = `<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011">
  <Metadata>
    <Identity Language="en-US" Id="vsc-mobile-bridge" Version="${version}" Publisher="local"/>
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
    <Asset Type="Microsoft.VisualStudio.Services.Content.Details" Path="extension/README.md" Addressable="true"/>
  </Assets>
</PackageManifest>`;

fs.mkdirSync(DIST_DIR, { recursive: true });
const vsixPath = path.join(DIST_DIR, `vsc-mobile-bridge-${version}.vsix`);

const entries = [
  { name: '[Content_Types].xml', data: contentTypesXml },
  { name: 'extension.vsixmanifest', data: manifestXml },
  { name: 'extension/package.json', data: fs.readFileSync(pkgPath) },
  { name: 'extension/extension.js', data: fs.readFileSync(extPath) }
];

const readmePath = path.join(COMPANION_EXT, 'README.md');
if (fs.existsSync(readmePath)) {
  entries.push({ name: 'extension/README.md', data: fs.readFileSync(readmePath) });
}
const licensePath = path.join(PROJECT_ROOT, 'LICENSE.txt');
if (fs.existsSync(licensePath)) {
  entries.push({ name: 'extension/LICENSE.txt', data: fs.readFileSync(licensePath) });
}

const archive = buildZip(entries);

fs.writeFileSync(vsixPath, archive);
console.log(`[OK] VSIX creado: ${vsixPath}`);
console.log(`Para instalar manualmente:\n  code --install-extension "${vsixPath}" --force`);
