import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const rootPkg = JSON.parse(readFileSync(resolve('package.json'), 'utf8'));
const extPkg = JSON.parse(readFileSync(resolve('companion-ext/package.json'), 'utf8'));
const extJs = readFileSync(resolve('companion-ext/extension.js'), 'utf8');
const gradle = readFileSync(resolve('android/app/build.gradle'), 'utf8');
const clientTs = readFileSync(resolve('src/client.ts'), 'utf8');

const versionNameMatch = gradle.match(/\bversionName\s+"([^"]+)"/);
const versionCodeMatch = gradle.match(/\bversionCode\s+(\d+)/);
const extFallbackMatches = [...extJs.matchAll(/package\.json['"]\),\s*['"]utf8['"]\)\)\.version\s*\|\|\s*['"]([^'"]+)['"]|catch\s*\{\s*return\s*['"]([^'"]+)['"]/g)];
const clientFallbackMatch = clientTs.match(/const\s+DEFAULT_APP_VERSION\s*=\s*['"]([^'"]+)['"]/);

const expected = rootPkg.version;
const errors = [];

if (!expected || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(expected)) {
  errors.push(`Invalid SemVer in package.json: ${expected}`);
}
if (extPkg.version !== expected) {
  errors.push(`companion-ext/package.json version (${extPkg.version}) != package.json (${expected})`);
}
const androidVersionName = versionNameMatch?.[1] ?? null;
if (androidVersionName !== expected) {
  errors.push(`android/app/build.gradle versionName (${androidVersionName}) != package.json (${expected})`);
}
const androidVersionCode = versionCodeMatch ? Number(versionCodeMatch[1]) : 0;
if (!Number.isInteger(androidVersionCode) || androidVersionCode < 1) {
  errors.push(`Invalid android/app/build.gradle versionCode: ${versionCodeMatch?.[1] ?? 'missing'}`);
}
for (const m of extFallbackMatches) {
  const found = m[1] || m[2];
  if (found && found !== expected) {
    errors.push(`companion-ext/extension.js fallback (${found}) != package.json (${expected})`);
  }
}
if (clientFallbackMatch && clientFallbackMatch[1] !== expected) {
  errors.push(`src/client.ts DEFAULT_APP_VERSION (${clientFallbackMatch[1]}) != package.json (${expected})`);
}

if (errors.length > 0) {
  console.error(errors.join('\n'));
  process.exit(1);
}

console.log(`Versions OK: app=${expected}, ext=${extPkg.version}, android=${androidVersionName} (code ${androidVersionCode})`);
