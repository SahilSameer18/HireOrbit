import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

// Test the shipped files, including the inlined canonical policy and recovery permission.
test('unpacked build is self-contained and keeps the canonical assisted policy', async () => {
  execFileSync(process.execPath, [fileURLToPath(new URL('../build.mjs', import.meta.url))]);
  const json = async (path) => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));
  const canonical = await json('../../server/src/config/platform-capabilities.json');
  assert.deepEqual(await json('../dist/platform-capabilities.json'), canonical);
  const manifest = await json('../dist/manifest.json');
  assert.equal(manifest.version, '0.2.0');
  assert.ok(manifest.permissions.includes('alarms'));
  const source = await readFile(
    new URL('../dist/adapters/capabilities.js', import.meta.url),
    'utf8',
  );
  assert.equal(source.includes('../../server/'), false);
  const adapter = await import('../dist/adapters/capabilities.js');
  assert.equal(adapter.canReadPage('https://www.linkedin.com/jobs/view/42'), false);
  assert.equal(adapter.canReadPage('http://localhost:4174/job?id=42'), true);
  assert.ok(
    (await readFile(new URL('../dist/assets/fonts/AspektaVF.woff2', import.meta.url))).length > 0,
  );
});
