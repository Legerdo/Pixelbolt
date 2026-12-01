import test from 'node:test';
import assert from 'node:assert/strict';
import fs, { mkdtemp, readdir, readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { createRevisionStore, revisionFile } from '../src/revisions.js';

async function assertSingleSnapshot(dir, id) {
  const entries = await readdir(path.join(dir, '.revisions'));
  assert.equal(entries.length, 1);
  assert.ok([id, id + '.json'].includes(entries[0]), entries[0]);
}

async function directory(t) {
  const root = path.resolve(os.tmpdir()), dir = await mkdtemp(path.join(root, 'pixelbolt-revisions-'));
  t.after(async () => { assert.ok(dir.startsWith(root + path.sep)); await rm(dir, { recursive: true, force: true }); });
  return dir;
}
const recipe = { version: 1, name: 'sprite', width: 1, height: 1, frames: [{ name: 'idle' }] };

test('revisions persist across store instances and concurrent saves do not overwrite snapshots', async t => {
  const dir = await directory(t), one = createRevisionStore(dir), two = createRevisionStore(dir);
  const ids = await Promise.all([one.remember(recipe), two.remember(recipe), one.remember(recipe)]);
  assert.equal(new Set(ids).size, 1);
  assert.deepEqual(await createRevisionStore(dir).read(ids[0]), recipe);
  await assertSingleSnapshot(dir, ids[0]);
  const changed = { ...recipe, width: 2 }, next = await two.remember(changed);
  assert.notEqual(next, ids[0]);
  assert.deepEqual(await one.read(ids[0]), recipe);
  assert.deepEqual(await one.read(next), changed);
});

test('a store without hard links publishes complete revisions and preserves earlier snapshots', async t => {
  const dir = await directory(t), root = path.join(dir, '.revisions'), text = JSON.stringify(recipe);
  const id = createHash('sha256').update(text).digest('hex').slice(0, 12);
  const nativeRename = fs.rename, prepared = [];
  const link = t.mock.method(fs, 'link', async () => { throw Object.assign(new Error('hard links unavailable'), { code: 'ENOTSUP' }); });
  const rename = t.mock.method(fs, 'rename', async (from, to) => {
    if (to === path.join(root, id)) prepared.push(await readFile(path.join(from, 'recipe.json'), 'utf8'));
    return nativeRename(from, to);
  });
  syncBuiltinESMExports();
  t.after(() => { link.mock.restore(); rename.mock.restore(); syncBuiltinESMExports(); });
  const ids = await Promise.all(Array.from({ length: 8 }, () => createRevisionStore(dir).remember(recipe)));
  assert.deepEqual([...new Set(ids)], [id]);
  assert.ok(prepared.length > 0, 'a complete directory was presented for atomic publication');
  assert.ok(prepared.every(bytes => bytes === text));
  assert.deepEqual(await readdir(root), [id]);
  assert.deepEqual(await createRevisionStore(dir).read(id), recipe);
  const legacy = { ...recipe, name: 'legacy' }, oldText = JSON.stringify(legacy);
  const oldId = createHash('sha256').update(oldText).digest('hex').slice(0, 12);
  const flat = path.join(root, oldId + '.json');
  await writeFile(flat, oldText);
  const reopened = createRevisionStore(dir);
  assert.deepEqual(await reopened.read(oldId), legacy);
  assert.equal(await reopened.remember(legacy), oldId);
  assert.equal(await readFile(flat, 'utf8'), oldText);
  const saved = path.join(root, id, 'recipe.json');
  await writeFile(saved, 'damaged');
  await assert.rejects(createRevisionStore(dir).remember(recipe), /refusing to overwrite/);
  assert.equal(await readFile(saved, 'utf8'), 'damaged');
});

test('revision reads reject traversal and corruption, and never overwrite damaged files', async t => {
  const dir = await directory(t), store = createRevisionStore(dir), id = await store.remember(recipe);
  for (const bad of ['../recipe', '/absolute', '..\\recipe', {}, null, 1]) await assert.rejects(store.read(bad), /12-character revision/);
  await assert.rejects(store.read('000000000000'), /same MCP --out directory/);
  const file = await revisionFile(dir, id);
  await writeFile(file, 'damaged');
  await assert.rejects(store.read(id), /damaged/);
  await assert.rejects(store.remember(recipe), /refusing to overwrite/);
  assert.equal(await readFile(file, 'utf8'), 'damaged');
});

test('older rendered recipes recover the same revision id without modifying the bundle', async t => {
  const dir = await directory(t), bundle = path.join(dir, 'sprite-legacy');
  await mkdir(bundle);
  const text = JSON.stringify(recipe, null, 2) + '\n', file = path.join(bundle, 'sprite.pixel.json');
  await writeFile(file, text);
  await writeFile(path.join(bundle, 'broken.pixel.json'), '{');
  const id = createHash('sha256').update(JSON.stringify(recipe)).digest('hex').slice(0, 12);
  assert.deepEqual(await createRevisionStore(dir).read(id), recipe);
  assert.equal(await readFile(file, 'utf8'), text);
  await assertSingleSnapshot(dir, id);
  assert.deepEqual(await createRevisionStore(dir).read(id), recipe);
});
