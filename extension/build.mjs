import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(fileURLToPath(import.meta.url));
const destination = path.join(root, 'dist');
const registry = JSON.parse(
  await readFile(path.join(root, '../server/src/config/platform-capabilities.json'), 'utf8'),
);
for (const entry of registry.platforms) {
  // Even a registry edit cannot extend the owned test reader to a real host.
  if (
    entry.id === 'local-fixture' &&
    (JSON.stringify(entry.hosts) !== JSON.stringify(['localhost']) ||
      JSON.stringify(entry.origins) !== JSON.stringify(['http://localhost:4174']) ||
      entry.reader !== 'generic-jsonld')
  ) {
    throw new Error('The test reader is restricted to its owned localhost fixture.');
  }
  if (
    entry.mode === 'AUTO_CONFIRMED' ||
    (entry.mode === 'USER_INITIATED' && entry.id !== 'local-fixture')
  ) {
    throw new Error('A registry change cannot enable an unimplemented reader/automatic adapter.');
  }
}

await mkdir(path.join(destination, 'assets/fonts'), { recursive: true });
for (const name of ['manifest.json', 'config.js', 'background', 'capture', 'popup', 'adapters']) {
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

await writeFile(
  path.join(destination, 'platform-capabilities.json'),
  JSON.stringify(registry, null, 2),
);
const adapterPath = path.join(destination, 'adapters/capabilities.js');
const adapter = await readFile(adapterPath, 'utf8');
await writeFile(
  adapterPath,
  adapter.replace(/^import registry .*;$/m, `const registry = ${JSON.stringify(registry)};`),
);

console.log(
  'Built unpacked extension at extension/dist with local Aspekta and shared capabilities.',
);
