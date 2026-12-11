// A compile under another name (compile --name, a build entry's compile.name): a preset in another theme's colours
// is a thing of its own, and its sheet, atlas, animation and frames all say so. Asked for a poison nova, agents
// compiled frost-nova and then renamed frost-nova.png and edited the atlas by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, readdir, mkdtemp, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import { renderProject, PixelError } from '../src/core.js';
import { compileAction } from '../src/actions.js';
import { findPreset, loadPreset, presetEntries } from '../src/presets.js';
import { build } from '../src/build.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const cli = (cwd, ...args) => spawnSync(process.execPath, [path.join(root, 'bin/pixelbolt.js'), ...args], { cwd, encoding: 'utf8' });
const temp = async t => { const dir = await mkdtemp(path.join(os.tmpdir(), 'pixelbolt-name-')); t.after(() => rm(dir, { recursive: true, force: true })); return dir; };
const compiled = async (preset, options = {}) => compileAction((await loadPreset(await findPreset(preset))).source, { preset, call: 'cli', ...options }).recipe;
const pixels = recipe => renderProject(recipe).frames.map(frame => [frame.duration, Buffer.from(frame.data).toString('base64')]);

test('a name names the recipe, the animation that was named for it and its frames, and draws the same', async () => {
  const plain = await compiled('frost-nova'), named = await compiled('frost-nova', { name: 'poison-nova' });
  assert.deepEqual([plain.name, Object.keys(plain.animations), plain.frames[0].name, plain.frames.at(-1).name], ['frost-nova', ['frost-nova'], 'frost-nova-0', 'frost-nova-23']);
  assert.deepEqual([named.name, Object.keys(named.animations), named.frames[0].name, named.frames.at(-1).name], ['poison-nova', ['poison-nova'], 'poison-nova-0', 'poison-nova-23']);
  assert.deepEqual(named.animations['poison-nova'].frames, named.frames.map(frame => frame.name));
  assert.deepEqual(pixels(named), pixels(plain));
  // Everything else is as it was: only names changed.
  const unnamed = value => JSON.stringify(value).replaceAll('poison-nova', 'frost-nova');
  assert.equal(unnamed(named), JSON.stringify(plain));
  // What has a name of its own keeps it: a set's animations, a rig's poses, a stack's headings.
  for (const [preset, animations, frame] of [['fire-spells', 11, 'projectile-0-0'], ['hero', 6, 'idle-rest'], ['iso-crate', 1, 'heading-0'], ['coin', 1, 'turn-0']]) {
    const set = await compiled(preset, { name: 'mine' }), was = await compiled(preset);
    assert.deepEqual([set.name, Object.keys(set.animations), set.frames[0].name], ['mine', Object.keys(was.animations), frame], preset);
    assert.equal(Object.keys(set.animations).length, animations, preset);
    assert.deepEqual(pixels(set), pixels(was), preset);
  }
  // A name too long for its frames to carry names the recipe alone.
  const long = 'n'.repeat(63), kept = await compiled('frost-nova', { name: long });
  assert.deepEqual([kept.name, Object.keys(kept.animations), kept.frames[0].name], [long, ['frost-nova'], 'frost-nova-0']);
  // It goes with the other fittings, and is refused where it is given.
  const fitted = await compiled('frost-nova', { name: 'small-nova', frames: 6, size: '96x64', recolor: 'poison' });
  assert.deepEqual([fitted.name, fitted.width, fitted.height, fitted.frames.length, fitted.frames.every(frame => /^small-nova-\d+$/.test(frame.name)), Object.keys(fitted.animations)], ['small-nova', 96, 64, 6, true, ['small-nova']]);
  for (const [name, call, where] of [['poison nova', 'cli', '--name'], ['9lives', 'mcp', 'name'], ['con', 'cli', '--name'], [7, 'cli', '--name']]) {
    await assert.rejects(compiled('frost-nova', { name, call }), error => error instanceof PixelError && error.path === where && /1–64 letters|reserved filename/.test(error.message), String(name));
  }
});

test('every preset compiles under another name to the same pixels', async () => {
  let moved = 0;
  for (const entry of await presetEntries()) {
    const plain = await compiled(entry.name), named = await compiled(entry.name, { name: 'renamed-thing' });
    assert.deepEqual(pixels(named), pixels(plain), entry.name);
    assert.equal(named.name, 'renamed-thing');
    assert.ok(!named.frames.some(frame => frame.name === entry.name || frame.name.startsWith(`${entry.name}-`)) || Object.hasOwn(named, 'headings'), `${entry.name} keeps frames of the old name`);
    if (Object.hasOwn(named.animations ?? {}, 'renamed-thing')) moved++;
  }
  assert.ok(moved >= 80, `${moved} presets hold an animation of their own name`);
});

test('compile --name names every file a render writes', async t => {
  const dir = await temp(t);
  const made = cli(dir, 'compile', '--preset', 'frost-nova', '--recolor', 'poison', '--name', 'poison-nova', '--out', 'nova.json');
  assert.equal(made.status, 0, made.stderr);
  const reply = JSON.parse(made.stdout);
  assert.deepEqual([reply.name, Object.keys(reply.animations), reply.recolored.theme], ['poison-nova', ['poison-nova'], 'poison']);
  const rendered = cli(dir, 'render', 'nova.json', '--out', 'out', '--gif');
  assert.equal(rendered.status, 0, rendered.stderr);
  const files = (await readdir(path.join(dir, 'out'), { recursive: true })).map(file => file.replaceAll('\\', '/'));
  for (const file of ['poison-nova.png', 'poison-nova.atlas.json', 'poison-nova.tres', 'animations/poison-nova.png', 'gifs/poison-nova.gif', 'frames/poison-nova-0.png']) assert.ok(files.includes(file), `${file} of ${files.join(', ')}`);
  assert.deepEqual(files.filter(file => file.includes('frost')), []);
  const atlas = JSON.parse(await readFile(path.join(dir, 'out', 'poison-nova.atlas.json'), 'utf8'));
  assert.deepEqual([atlas.meta.image, Object.keys(atlas.frames)[0]], ['poison-nova.png', 'poison-nova-0']);
  for (const [args, pattern] of [
    [['compile', '--preset', 'frost-nova', '--name', 'poison nova', '--out', 'no.json'], /--name: use 1–64 letters, digits, underscores or hyphens, starting with a letter/],
    [['compile', '--preset', 'hero', '--name', 'mine', '--expand'], /--animation, --slices, --recolor and --name go with a compile that writes a recipe/]
  ]) {
    const refused = cli(dir, ...args);
    assert.equal(refused.status, 1);
    assert.match(JSON.parse(refused.stderr).error, pattern);
  }
});

test('a build entry compiles under a name, and its bundle is named for it', async t => {
  const dir = await temp(t);
  const manifest = entries => writeFile(path.join(dir, 'pixelbolt.build.json'), JSON.stringify({ entries }));
  await manifest([{ name: 'nova', preset: 'frost-nova', compile: { recolor: 'poison', name: 'poison-nova', frames: 4 }, outputs: [{ bundle: 'out/nova' }, { sheet: 'out/sheets' }] }]);
  const result = await build(dir, {});
  assert.deepEqual(result.failed ?? [], []);
  const files = (await readdir(path.join(dir, 'out'), { recursive: true })).map(file => file.replaceAll('\\', '/'));
  for (const file of ['nova/poison-nova.png', 'nova/poison-nova.atlas.json', 'nova/poison-nova.pixel.json', 'nova/animations/poison-nova.png']) assert.ok(files.includes(file), `${file} of ${files.join(', ')}`);
  assert.deepEqual(files.filter(file => file.includes('frost')), []);
  // Built again, nothing is stale; checked, nothing is missing.
  const again = await build(dir, {});
  assert.deepEqual([again.failed ?? [], again.rendered ?? []], [[], []]);
  await manifest([{ name: 'bad', preset: 'frost-nova', compile: { name: 'poison nova' }, outputs: [{ bundle: 'out/bad' }] }]);
  await assert.rejects(build(dir, {}), error => error.path === 'entries.bad.compile.name' && /1–64 letters/.test(error.message));
});
