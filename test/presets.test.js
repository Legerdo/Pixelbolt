import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { skillFiles } from '../src/skill.js';
import { presetEntries, listPresets, briefListing, findListing } from '../src/presets.js';

const root = fileURLToPath(new URL('../', import.meta.url));

test('past its time budget the listing names the remaining presets without measuring them', async () => {
  const listing = await listPresets({ budget: -1 }), { presets, note } = listing, entries = await presetEntries();
  assert.deepEqual(presets, entries.map(entry => ({ name: entry.name, kind: entry.kind, file: `examples/${entry.file}`, unmeasured: true })));
  assert.match(note, new RegExp(`^${entries.length} presets were listed without measuring them`));
  // A line each, they say so, and the note stays; a preset that fails to compile says why.
  const brief = briefListing(listing);
  assert.deepEqual(brief.presets, Object.fromEntries(entries.map(entry => [entry.name, `${entry.kind}; not measured, to keep this call short`])));
  assert.equal(brief.note, note);
  assert.deepEqual(briefListing({ guide: 'g', presets: [{ name: 'broken', kind: 'fx', file: 'examples/broken.fx.json', error: 'fx.width: expected 1 to 256' }] }).presets, { broken: 'fx; fails to compile: fx.width: expected 1 to 256' });
});

test('finding presets by words lists the names that hold the most of them, else the lines that do, else every name', () => {
  const entry = (name, about) => ({ name, kind: 'fluid', file: `examples/${name}.fluid.json`, for: about, size: '8x8', frames: 2, plays: 'loop', colors: 3, animations: { main: '2 frames, loop' } });
  const listing = { guide: 'g', presets: [entry('campfire', 'Campfire: gas.'), entry('torch', 'Torch: a flame on a wall.'), entry('water-wheel', 'Water wheel.'), entry('splash', 'Splash: water.')] };
  const names = query => Object.keys(findListing(listing, query).presets ?? {});
  assert.deepEqual(names('fire'), ['campfire']);
  assert.deepEqual(names('a water WHEEL'), ['water-wheel']);
  assert.deepEqual(names('water'), ['water-wheel']);
  assert.deepEqual(names('flame'), ['torch']);
  assert.deepEqual(names('flame, gas'), ['campfire', 'torch']);
  assert.equal(findListing(listing, 'torch').presets.torch, briefListing(listing).presets.torch);
  assert.deepEqual(findListing(listing, 'knight'), { guide: 'No preset matches "knight". Presets are effects, simulations, tile sets and character rigs; an icon, a prop or a piece of UI is drawn by hand (the quick start says how). Every preset by name:', names: 'campfire, torch, water-wheel, splash' });
  assert.equal(findListing({ ...listing, note: 'n' }, 'torch').note, 'n');
  assert.throws(() => findListing(listing, '--'), /find: expected words/);
});

// A one-word search lists a bare preset beside the finished one whose name holds it. Asked for a wall torch, three of
// four agent jobs compiled `torch` from "Torch: gas." (PIXELBOLT-BUGS P-224), so the bare one says what it lacks and
// names the one to use.
test('a bare torch or campfire found by its name says what it lacks and names the finished preset', async () => {
  const shipped = ['torch', 'wall-torch', 'campfire', 'campfire-stones'];
  const listing = await listPresets({ only: entry => shipped.includes(entry.name), concurrency: 1, budget: Infinity });
  for (const [bare, finished] of [['torch', 'wall-torch'], ['campfire', 'campfire-stones']]) {
    const found = findListing(listing, bare).presets;
    assert.deepEqual(Object.keys(found), [bare, finished]);
    assert.match(found[bare], new RegExp(`; for a .+, use ${finished}\\.$`));
    assert.doesNotMatch(found[bare], /: gas\./);
    // Both words of the finished one's name still find it alone.
    assert.deepEqual(Object.keys(findListing(listing, finished.replace('-', ' ')).presets), [finished]);
  }
  assert.match(findListing(listing, 'torch').presets.torch, /no bracket, smoke or wall light/);
});

test('a search word that names a kind of preset has that kind\'s presets named beside the name matches', () => {
  const entry = (name, kind) => ({ name, kind, size: '8x8', frames: 4, plays: 'loop', colors: 3, for: `${name}.`, animations: { [name]: 4 } });
  const listing = { guide: 'g', presets: [entry('sand-gate', 'fluid'), entry('hut-fire', 'powder'), entry('lava-falls', 'powder'), entry('portal', 'wave'), entry('campfire', 'fluid')] };
  const sand = findListing(listing, 'sand');
  assert.deepEqual([Object.keys(sand.presets), sand.also], [['sand-gate'], 'Kinds of preset those words also name: powder: hut-fire, lava-falls.']);
  // A kind already among the matches is not named again, and a word that names no kind adds nothing.
  assert.equal(findListing(listing, 'portal').also, undefined);
  assert.equal(findListing(listing, 'campfire').also, undefined);
  // The shell measures only the presets a name matches; every preset's name and kind is passed beside them.
  assert.equal(findListing({ ...listing, presets: [listing.presets[0]] }, 'sand', 'find', listing.presets).also, sand.also);
});

test('finding a character lists the rigs, never the liquids that say they are not one, and a miss names the rigs to redraw', () => {
  const entry = (name, kind, about) => ({ name, kind, file: `examples/${name}.${kind}.json`, for: about, size: '8x8', frames: 2, plays: 'loop', colors: 3, animations: { main: '2 frames, loop' } });
  const listing = { guide: 'g', presets: [entry('honey', 'fluid', 'Honey: viscous liquid. A liquid, not a character.'), entry('pool', 'fluid', 'A simulated liquid, not a character.'),
    entry('hero', 'poses', 'A character rig whose motion templates make idle, walk.'), entry('fox', 'poses', 'A four-legged animal rig whose motion templates make walk, trot.'), entry('swing', 'poses', 'Posed parts: swing.')] };
  assert.deepEqual(Object.keys(findListing(listing, 'character').presets), ['hero']);
  assert.deepEqual(Object.keys(findListing(listing, 'a liquid').presets), ['honey', 'pool']);
  // The line an agent reads still says a liquid is not a character.
  assert.match(findListing(listing, 'honey').presets.honey, /not a character/);
  const miss = findListing(listing, 'wizard');
  assert.match(miss.guide, /^No preset matches "wizard".*start from a rig and redraw it \(hero, fox; .*help craft "Characters"\)\. Every preset by name:$/);
  assert.equal(miss.names, 'honey, pool, hero, fox, swing');
});

test('the standalone skill reaches the presets through the command line and its copied examples', async () => {
  const { version } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')), copies = await skillFiles(version), command = `npx -y pixelbolt@${version}`;
  const quick = copies.get('docs/agent-quick-start.md').toString('utf8'), skill = copies.get('SKILL.md').toString('utf8');
  assert.ok(quick.includes(`${command} compile --preset smoke-puff --out smoke.json`) && quick.includes(`${command} presets`));
  assert.ok(skill.includes('`compile --preset <name> --out <recipe.json>`') && skill.includes('`presets <name>`'));
  for (const entry of await presetEntries()) assert.ok(copies.has(`examples/${entry.file}`), entry.file);
});
