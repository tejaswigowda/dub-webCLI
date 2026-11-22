import { copyFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

const source = 'node_modules/espeak-phonemizer';
const destination = 'docs/vendor/espeak';
for (const file of ['espeak.mjs', 'constants.mjs', 'version.mjs', 'wasm/espeak-ng.mjs', 'wasm/espeak-ng.wasm', 'data/manifest.json', 'data/data.data']) {
  const target = path.join(destination, 'dist', file);
  await mkdir(path.dirname(target), { recursive: true });
  await copyFile(path.join(source, 'dist', file), target);
}
for (const file of ['LICENSE', 'THIRD_PARTY_NOTICES.md']) {
  await copyFile(path.join(source, file), path.join(destination, file));
}
