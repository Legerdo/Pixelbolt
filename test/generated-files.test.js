// Run the generator entry points in a disposable checkout. A check must report every stale or missing file while
// preserving the tree, including a directory that has never been generated.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const run = (dir, script, ...args) => spawnSync(process.execPath, [path.join('scripts', script), ...args], { cwd: dir, encoding: 'utf8' });

test('schema and example generators check drift without writing it away', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'pixelbolt-generators-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const name of ['src', 'scripts', 'package.json', 'showcase/four-way-walk/knight.poses.json', 'playground/characters/presets']) {
    await mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await cp(path.join(root, name), path.join(dir, name), { recursive: true });
  }
  const cases = [
    ['generate-schema.js', 'schema.json', 'poses.schema.json'],
    ['generate-examples.js', 'examples/ember.json', 'examples/coin.json'],
    ['stack-presets.mjs', 'examples/copper-rally.stack.json', 'examples/iso-crate.stack.json']
  ];
  for (const [script, existing, missing] of cases) {
    const a = path.join(dir, existing), b = path.join(dir, missing);
    let result = run(dir, script, '--check');
    assert.equal(result.status, 1, script + ' should detect missing files: ' + result.stderr);
    assert.match(result.stderr, new RegExp(path.basename(missing)));
    await assert.rejects(stat(b), { code: 'ENOENT' });
    if (script === 'generate-examples.js') await assert.rejects(stat(path.dirname(a)), { code: 'ENOENT' });

    result = run(dir, script);
    assert.equal(result.status, 0, result.stderr);
    if (script === 'generate-examples.js') for (const file of ['examples/four-way-mage.poses.json', 'examples/four-way-ranger.poses.json', 'examples/camp-clearing.scene.json']) {
      assert.deepEqual(await readFile(path.join(dir, file)), await readFile(path.join(root, file)), file);
    }
    const cleanBytes = await readFile(a);
    assert.deepEqual(cleanBytes, await readFile(path.join(root, existing)));
    assert.equal(run(dir, script, '--check').status, 0);
    await writeFile(a, 'local edits');
    await rm(b);
    for (const flag of ['--check', '--chek']) {
      result = run(dir, script, flag);
      assert.equal(result.status, 1, script + ' ' + flag);
      if (flag === '--check') for (const file of [existing, missing]) assert.ok(result.stderr.includes(path.basename(file)), result.stderr);
      assert.equal(await readFile(a, 'utf8'), 'local edits');
      await assert.rejects(stat(b), { code: 'ENOENT' });
    }
  }
});
