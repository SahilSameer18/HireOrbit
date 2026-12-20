import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(fileURLToPath(import.meta.url));
const destination = path.join(root, 'dist');
await mkdir(path.join(destination, 'assets/fonts'), { recursive: true });
for (const name of ['manifest.json', 'config.js', 'background', 'capture', 'popup']) {
  await cp(path.join(root, name), path.join(destination, name), {
    recursive: true,
  });
}
const theme = await readFile(path.join(root, '../client/src/styles/theme.css'), 'utf8');
await writeFile(
  path.join(destination, 'assets/theme.css'),
  theme.split('/* Tailwind')[0].replace('../assets/fonts/', './fonts/'),
);
for (const name of ['AspektaVF.woff2', 'OFL.txt']) {
  await cp(
    path.join(root, '../client/src/assets/fonts', name),
    path.join(destination, 'assets/fonts', name),
  );
}
console.log(
  'Built unpacked extension at extension/dist with local Aspekta and shared theme tokens.',
);
