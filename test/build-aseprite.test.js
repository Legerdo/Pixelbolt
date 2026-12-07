// Aseprite delivery and ownership invariants on authored fixtures. Read the on-disk
// stream without importing the writer and compare each independent drawing directly.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { build } from '../src/build.js';
import { readAseprite } from './read-aseprite.js';

const dot = (x, color) => ({ op: 'pixel', x, y: 1, color });
const art = { version: 1, name: 'sign', width: 4, height: 3, palette: { a: '#223344', b: '#f0802080' },
  frames: ['a', 'b', 'c'].map((name, i) => ({ name, duration: 80 + i, layers: [
    { name: 'ink', ops: [dot(i, 'a')] }, { name: 'guide', visible: false, ops: [dot(3, 'b')] }
  ] })), animations: { once: { frames: ['a', 'b'], loop: false }, back: { frames: ['a', 'b'], direction: 'reverse' },
    bounce: { frames: ['a', 'b', 'c'], direction: 'pingpong', loop: false }, hold: { frames: ['a', 'a', 'c'] } } };
const file = 'art.aseprite';
async function fixture(t, output = {}, more = []) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'build-layers-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const put = (name, obj) => writeFile(path.join(dir, name), typeof obj === 'string' ? obj : JSON.stringify(obj));
  const read = (name = file) => readFile(path.join(dir, name));
  await put('art.json', art);
  await put('pixelbolt.build.json', { entries: [{ name: 'art', file: 'art.json',
    outputs: [{ still: 'art.png' }, { aseprite: file, ...output }] }, ...more] });
  return { dir, put, read, run: options => build(dir, options) };
}
const pixel = (cel, x) => [...cel.data.subarray((4 + x) * 4, (5 + x) * 4)];

test('editable RGBA layers retain hidden ink, swatches, durations, tag ranges and linked holds', async t => {
  const f = await fixture(t);
  assert.equal((await f.run()).ok, true);
  const doc = readAseprite(await f.read());
  assert.deepEqual([doc.width, doc.height], [4, 3]);
  assert.deepEqual(doc.palette, [{ name: 'a', rgba: [34, 51, 68, 255] }, { name: 'b', rgba: [240, 128, 32, 128] }]);
  assert.deepEqual(doc.layers.map(l => [l.name, l.visible]), [['ink', true], ['guide', false]]);
  assert.deepEqual(doc.frames.map(f => f.duration), [80, 81, 82, 80, 80, 82]);
  assert.deepEqual(doc.frames.slice(3).map(f => f.cels[1].link), [0, 0, 2]);
  assert.deepEqual(doc.tags.map(t => [t.name, t.from, t.to, t.direction, t.repeat]), [
    ['once', 0, 1, 0, 1], ['back', 0, 1, 1, 0], ['bounce', 0, 2, 2, 2], ['hold', 3, 5, 0, 0]
  ]);
  for (const [i, frame] of doc.frames.slice(0, 3).entries()) {
    assert.deepEqual(pixel(frame.cels[0], i), [34, 51, 68, 255]);
    assert.deepEqual(pixel(frame.cels[1], 3), [240, 128, 32, 128]);
    assert.deepEqual(pixel(frame.cels[0], 3), [0, 0, 0, 0]);
  }
  assert.ok((await f.run({ check: true })).ok);
});

test('a layered delivery maps another entry by name, retains transparent references and splits local ink', async t => {
  const f = await fixture(t, { layers: [
    { name: 'reference', entry: 'pose', frames: ['c', 'b', 'a'] },
    { name: 'line', layers: ['ink'], keepColors: ['a'] }, { name: 'empty', omitColors: ['a'] }
  ], swatches: ['#abcdef'] }, [{ name: 'pose', file: 'other.json', outputs: [{ still: 'unused.png' }] }]);
  const other = structuredClone(art);
  other.frames[1].layers[0].ops = [];
  await f.put('other.json', other);
  const result = await f.run({ only: 'art' });
  assert.ok(result.ok, JSON.stringify(result.failed));
  const doc = readAseprite(await f.read());
  assert.equal(doc.layers[0].visible, false);
  assert.deepEqual(doc.palette[0].rgba, [171, 205, 239, 255]);
  assert.deepEqual(pixel(doc.frames[0].cels[0], 2), [34, 51, 68, 255]);
  assert.deepEqual(pixel(doc.frames[0].cels[1], 0), [34, 51, 68, 255]);
  assert.equal(doc.frames[0].cels[2], undefined);
  assert.ok(doc.frames[1].cels[0].data.every(v => !v));
  other.palette.a = '#ffffff';
  await f.put('other.json', other);
  assert.equal((await f.run({ check: true, only: 'art' })).problems[0].output, 'aseprite ' + file);
  assert.deepEqual((await f.run({ only: 'art' })).written, [file]);
});

test('edited and unrecorded working drawings survive check, adoption, force and source changes', async t => {
  const f = await fixture(t);
  assert.ok((await f.run()).ok);
  await f.put(file, 'hand finished');
  for (const options of [{ check: true }, {}, { force: true }, { adopt: true }]) {
    const reply = await f.run(options);
    assert.equal(reply.ok, true);
    assert.deepEqual(reply.kept, [file]);
    assert.equal(String(await f.read()), 'hand finished');
  }
  await f.put('art.json', { ...art, palette: { ...art.palette, a: '#aabbcc' } });
  assert.deepEqual((await f.run({ force: true })).written, ['art.png']);
  assert.ok((await f.run({ check: true })).ok);
  await rm(path.join(f.dir, 'pixelbolt.build.lock.json'));
  assert.deepEqual((await f.run({ force: true })).kept, [file]);
  assert.deepEqual((await f.run({ check: true })).kept, [file]);
  assert.equal(String(await f.read()), 'hand finished');
});

test('invalid layer maps or swatches leave the sibling PNG and lock unwritten', async t => {
  for (const options of [{ layers: [] }, { layers: [{ name: 'x', layers: ['none'] }] },
    { layers: [{ name: 'x', keepColors: ['not-ink'] }] }, { layers: [{ name: 'x', entri: 'missing' }] },
    { layers: [{ name: 'x', entry: 'missing' }] }, { layers: [{ name: 'x', visible: 1 }] }, { swatches: ['#zzz'] }]) {
    const f = await fixture(t, options);
    const result = await f.run().catch(e => ({ ok: false, failed: [e.message] }));
    assert.equal(result.ok, false);
    assert.match(JSON.stringify(result.failed), /entries\.art\.outputs/);
    assert.deepEqual((await readdir(f.dir)).sort(), ['art.json', 'pixelbolt.build.json']);
  }
});
