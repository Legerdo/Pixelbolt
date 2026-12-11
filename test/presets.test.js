import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { skillFiles } from '../src/skill.js';
import { presetEntries, listPresets, briefListing, findListing, namedLike, presetWords, PRESET_MEANINGS, FIND_NOTE } from '../src/presets.js';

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
  assert.deepEqual(names('wall, gas'), ['campfire', 'torch']);
  // A word is found as written or without a plural or -ing ending, in a name as the start or end of a compound too,
  // and never inside another word: a wheel is no heel, and a splash is no ash.
  assert.deepEqual([names('Flames'), names('walls'), names('camp'), names('splashing'), names('the wheels')], [['torch'], ['torch'], ['campfire'], ['splash'], ['water-wheel']]);
  assert.deepEqual([names('heel'), names('ash'), names('lam')], [[], [], []]);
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

// Asked for a poison nova, an arcane meteor and a blue torch, agents searched for those words, read "No preset
// matches" and drew each from nothing, small and flat, beside a shipped effect that a theme recolours pixel for pixel.
test('a search finds what its words mean, and a colour beside them is how to compile what it finds', async () => {
  const listing = await listPresets({ budget: Infinity }), find = query => findListing(listing, query), names = query => Object.keys(find(query).presets ?? {});
  const recolor = (preset, word) => `pixel_compile {"preset": "${preset}", "recolor": "${word}"} (pixelbolt compile --preset ${preset} --recolor ${word} --out <new.json>), the same effect pixel for pixel in that theme.`;
  // Another word for what a preset shows finds it, beside any preset of that name.
  assert.deepEqual([names('shockwave'), names('comet'), names('barrier'), names('tornado'), names('candle'), names('thunder')],
    [['frost-nova', 'dust-wave', 'fluid-blast', 'quarry-blast'], ['meteor'], ['shield'], ['vortex', 'magic-swirl'], ['torch', 'wall-torch'], ['lightning', 'lightning-pond', 'lightning-spells', 'lightning-strike', 'electric-arc']]);
  assert.deepEqual(names('ring'), ['ring-escape', 'frost-nova', 'shield', 'healing-circle']);
  // A ground zone is what the spell sets call an area: the set of that element, and the animation in it.
  assert.deepEqual([names('poison zone'), find('poison zone').animations], [['poison-spells'], 'Animations by that name: area in poison-spells. "animation": "<name>" on the compile (--animation <name>) keeps one alone.']);
  assert.ok(names('zone').includes('healing-circle') && names('aoe').includes('fire-spells') && names('hazard').length === names('zone').length);
  // Such a word is in a name only whole: light is not lightning, wind no windmill or window, and ash no splash.
  assert.deepEqual([names('light'), names('wind'), names('ash')], [['wall-torch', 'campfire-stones', 'lantern', 'teleport-in'], ['vortex', 'dust-wave', 'effects', 'flag'], ['quarry-blast']]);
  // A word that says nothing of which preset is left out: "level up" is no chimney smoke curling up.
  assert.deepEqual(names('a level up effect'), names('level'));
  assert.ok(names('level').includes('holy-spells') && !names('level').includes('chimney-smoke'));
  // A colour or an element beside a thing: the thing is found, and the reply says how to compile it so.
  const nova = find('poison nova');
  assert.deepEqual([nova.guide, Object.keys(nova.presets), nova.recolor], [FIND_NOTE, ['frost-nova'], `In poison colours: ${recolor('frost-nova', 'poison')}`]);
  assert.deepEqual([names('blue torch'), find('blue torch').recolor], [['torch', 'wall-torch'], `In blue colours: ${recolor('<name>', 'blue')}`]);
  assert.deepEqual([names('Torch, BLUE'), find('Torch, BLUE').recolor], [names('blue torch'), find('blue torch').recolor]);
  assert.deepEqual([names('arcane meteor'), find('arcane meteor').recolor], [['meteor'], `In arcane colours: ${recolor('meteor', 'arcane')}`]);
  // Only an effect takes a theme, so the reply names the ones that do when others are found beside them.
  assert.deepEqual([names('green slime'), find('green slime').recolor], [['slime', 'slime-burst', 'slime-idle'], `In green colours (slime, slime-burst: a theme recolours effects): ${recolor('<name>', 'green')}`]);
  // Made in that element already, those are the ones; said to be of it, they are found as they ship.
  assert.deepEqual([names('ice bolt'), find('ice bolt').recolor], [['ice-spells'], undefined]);
  assert.deepEqual([names('stone portal'), names('fire explosion'), names('frost shockwave')], [['stone-portal'], ['fire-explosion', 'fireball-explosion'], ['frost-nova']]);
  assert.deepEqual([names('water splash'), find('water splash').recolor, find('blue splash').recolor], [['crate-splash', 'splash'], undefined, undefined]);
  // With only such words the thing is the last that is in a name, else the last.
  assert.deepEqual([names('green fire'), names('holy light'), names('blue flame')], [names('fire'), ['holy-spells'], names('flame')]);
  assert.match(find('green fire').recolor, /^In green colours \(campfire, .*: a theme recolours effects\): pixel_compile \{"preset": "<name>", "recolor": "green"\}/);
  assert.equal(find('holy light').recolor, undefined);
  // One alone that is in a name is the thing, with nothing about colour.
  for (const word of ['fire', 'ice', 'smoke', 'poison', 'water', 'magic']) assert.deepEqual([names(word).length > 0, find(word).recolor], [true, undefined], word);
  // Otherwise a theme or a colour is one to compile in: what it means, any effect, or the presets of its element.
  assert.deepEqual([names('blood'), find('blood').recolor], [['crate-splash', 'splash', 'slime-burst', 'drip'], `In blood colours: ${recolor('<name>', 'blood')}`]);
  assert.deepEqual([names('blue'), find('blue').recolor], [names('water'), `Any effect preset compiles in blue colours: ${recolor('<name>', 'blue')}`]);
  assert.deepEqual([names('acid'), find('acid').recolor], [['poison-spells'], `Any effect preset compiles in acid colours: ${recolor('<name>', 'acid')}`]);
  const purple = find('purple');
  assert.deepEqual([Object.keys(purple), purple.recolor], [['guide', 'recolor'], `Any effect preset compiles in purple colours: ${recolor('<name>', 'purple')}`]);
  assert.match(purple.guide, /^No preset is named or described by "purple", a colour to compile an effect in\. Find the effect by what it shows/);
  // Nothing by the other words: every word is one to find, and a colour finds no character.
  assert.deepEqual([names('ice wizard'), find('ice wizard').recolor], [names('ice'), undefined]);
  const wizard = find('purple wizard');
  assert.deepEqual([wizard.presets, wizard.recolor], [undefined, undefined]);
  assert.match(wizard.guide, /^No preset matches "purple wizard".*start from a rig and redraw it/);
  // An animation inside a set is found by its name, and the reply says how to compile it alone.
  assert.deepEqual([names('leaves'), find('leaves').animations], [['effects'], 'Animations by that name: leaves in effects. "animation": "<name>" on the compile (--animation <name>) keeps one alone.']);
  assert.match(find('bolt').animations, /^Animations by that name: projectile-0 to projectile-315 in fire-spells, holy-spells, .*water-spells\./);
  assert.match(find('level up').animations, /buff in fire-spells, .*; buff, buff-back in holy-spells, ice-spells; aura in hero-magic\./);
  assert.equal(find('torch').animations, undefined);
  // Every reply a search word may bring is one an agent reads in passing.
  for (const query of ['bolt', 'level up', 'poison nova', 'a liquid', 'fire']) assert.ok(Buffer.byteLength(JSON.stringify(find(query))) < 4096, query);
});

test('every other word for what presets show still finds a shipped preset, and none is a word a preset is named by alone', async () => {
  const listing = await listPresets({ budget: Infinity }), names = new Set(listing.presets.map(entry => entry.name));
  const searches = new Set([...PRESET_MEANINGS.values()].flat().map(search => search.join(' ')));
  for (const search of searches) assert.ok(Object.keys(findListing(listing, search).presets ?? {}).length, `"${search}" finds no preset`);
  for (const word of PRESET_MEANINGS.keys()) assert.ok(!names.has(word) || word === 'ember', `${word} is a preset's whole name`);
  assert.ok(PRESET_MEANINGS.size >= 100);
});

test('a shell measures only the presets a search lists by name, and every preset when a line or an animation decides', async () => {
  const every = await presetEntries(), named = query => namedLike(every, presetWords(query)).map(entry => entry.name);
  const listing = await listPresets({ budget: Infinity }), found = query => Object.keys(findListing(listing, query).presets ?? {});
  // Names settle these, so what is measured is what the full listing would have found.
  for (const query of ['torch', 'wall torch', 'poison nova', 'blue torch', 'comet', 'fire explosion', 'water wheel', 'tornado', 'stone portal', 'fire']) {
    const measured = named(query);
    assert.ok(measured.length > 0, query);
    assert.deepEqual(found(query).filter(name => !measured.includes(name)), [], query);
  }
  assert.deepEqual([named('poison nova'), named('comet'), named('blue torch')], [['frost-nova'], ['meteor'], ['torch', 'wall-torch']]);
  // A line or an animation's name decides these, and a miss has every name to list.
  for (const query of ['flame', 'bolt', 'ice bolt', 'leaves', 'a liquid', 'wizard', 'purple', 'blue']) assert.deepEqual(named(query), [], query);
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
