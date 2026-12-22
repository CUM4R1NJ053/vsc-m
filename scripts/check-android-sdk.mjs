import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const gradlePath = resolve('android/variables.gradle');
const content = readFileSync(gradlePath, 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/\/\/.*$/gm, '');

const readInt = (key) => {
  const m = content.match(new RegExp(`\\b${key}\\s*=\\s*(\\d+)`));
  return m ? Number(m[1]) : null;
};

const minSdk = readInt('minSdkVersion');
const targetSdk = readInt('targetSdkVersion');
const errors = [];

if (minSdk !== 29) errors.push(`Expected minSdkVersion=29, got ${minSdk}`);
if (targetSdk !== 36) errors.push(`Expected targetSdkVersion=36, got ${targetSdk}`);

if (errors.length > 0) {
  console.error(errors.join('\n'));
  process.exit(1);
}

console.log(`Android SDK OK: minSdkVersion=${minSdk}, targetSdkVersion=${targetSdk}`);
