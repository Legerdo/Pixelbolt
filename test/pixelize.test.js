import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { renderProject } from '../src/core.js';
import { encodePNG } from '../src/png.js';
import { importPNG } from '../src/import.js';
import { importAction } from '../src/actions.js';
import { pixelize } from '../src/pixelize.js';
import { goldens } from '../scripts/goldens.mjs';

// The recipes pixelize imports from enlarged sheets, in test/goldens/pixelize.json: node scripts/goldens.mjs pixelize
// draws them before and after a change, and --write updates them.
const golden = goldens(new URL('./goldens/pixelize.json', import.meta.url));
const sha = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const example = async name => renderProject(JSON.parse(await readFile(new URL(`../examples/${name}.json`, import.meta.url), 'utf8')));

// A project's frames side by side on one transparent canvas, `gap` empty columns between them and a margin round all.
function sheetOf(frames, width, height, gap = 6, margin = 4) {
  const w = margin * 2 + frames.length * width + (frames.length - 1) * gap, h = margin * 2 + height, data = new Uint8ClampedArray(w * h * 4);
  frames.forEach((frame, n) => {
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const from = (y * width + x) * 4;
      if (frame.data[from + 3]) data.set(frame.data.subarray(from, from + 4), ((y + margin) * w + margin + n * (width + gap) + x) * 4);
    }
  });
  return { data, width: w, height: h };
}
// The picture as an image model or a soft export delivers it: `pitch` screen pixels to each art pixel, a screen pixel
// that straddles two art pixels a blend of them (alpha too), and every drawn channel off by up to `noise` levels.
function enlarge(image, pitch, noise = 0) {
  const w = Math.round(image.width * pitch), h = Math.round(image.height * pitch), out = new Uint8ClampedArray(w * h * 4);
  let seed = 12345;
  const jitter = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return noise ? (seed >> 16) % (2 * noise + 1) - noise : 0; };
  const parts = (at, size) => {
    const from = at / pitch, to = (at + 1) / pitch, a = Math.min(size - 1, Math.floor(from)), b = Math.min(size - 1, Math.floor(to - 1e-9));
    return a === b ? [[a, 1]] : [[a, (b - from) * pitch], [b, (to - b) * pitch]];
  };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let r = 0, g = 0, b = 0, alpha = 0;
    for (const [cy, wy] of parts(y, image.height)) for (const [cx, wx] of parts(x, image.width)) {
      const from = (cy * image.width + cx) * 4, weight = wx * wy * image.data[from + 3] / 255;
      r += image.data[from] * weight; g += image.data[from + 1] * weight; b += image.data[from + 2] * weight; alpha += weight;
    }
    if (alpha > 0) out.set([r / alpha + jitter(), g / alpha + jitter(), b / alpha + jitter(), alpha * 255], (y * w + x) * 4);
  }
  return { data: out, width: w, height: h };
}
// What is drawn in frame n of a sheet of equal cells, from its top-left drawn pixel. Drawn is at least half opaque:
// pixelize makes alpha fully on or off, so a faint shadow under a sprite is left out.
function drawn(image, n, cellWidth) {
  const cells = [];
  for (let y = 0; y < image.height; y++) for (let x = 0; x < cellWidth; x++) {
    const at = (y * image.width + n * cellWidth + x) * 4;
    if (image.data[at + 3] >= 128) cells.push([x, y, image.data[at], image.data[at + 1], image.data[at + 2], image.data[at + 3]]);
  }
  const left = Math.min(...cells.map(c => c[0])), top = Math.min(...cells.map(c => c[1]));
  return { top, cells: cells.map(([x, y, ...colour]) => [x - left, y - top, ...colour]) };
}
function sameDrawing(actual, expected, within, label) {
  assert.equal(actual.cells.length, expected.cells.length, `${label}: drawn pixels`);
  actual.cells.forEach((cell, i) => {
    const want = expected.cells[i];
    assert.deepEqual(cell.slice(0, 2), want.slice(0, 2), `${label}: pixel ${i}`);
    assert.equal(cell[5], 255, `${label}: alpha is full`);
    for (let k = 2; k < 5; k++) assert.ok(Math.abs(cell[k] - want[k]) <= within, `${label}: colour at ${want[0]},${want[1]} is ${cell.slice(2, 5)}, drawn as ${want.slice(2, 5)}`);
  });
}

test('an enlarged sheet comes back as the pixels it was drawn in, at whole and half-pixel pitches, soft and noisy', async () => {
  const spirit = await example('forest-spirit'), sheet = sheetOf(spirit.frames, spirit.width, spirit.height);
  const originals = spirit.frames.map(frame => drawn({ data: frame.data, width: spirit.width, height: spirit.height }, 0, spirit.width));
  for (const [pitch, noise] of [[2, 0], [3, 0], [3.5, 0], [4, 3], [5.25, 3], [8, 0], [10.5, 3]]) {
    const result = pixelize(enlarge(sheet, pitch, noise)), label = `pitch ${pitch}, noise ${noise}`;
    assert.equal(result.grid.pitch, pitch, label);
    assert.deepEqual(result.grid.canvas, [sheet.width, sheet.height], label);
    assert.equal(result.frames, spirit.frames.length, label);
    assert.equal(result.image.width, result.frame[0] * result.frames, label);
    const tops = [];
    spirit.frames.forEach((frame, n) => {
      const found = drawn(result.image, n, result.frame[0]);
      sameDrawing(found, originals[n], noise ? 2 : 0, `${label}, frame ${n}`);
      tops.push(found.top - originals[n].top);
    });
    // Frames keep their heights against each other: the spirit still bobs.
    assert.equal(new Set(tops).size, 1, `${label}: frames moved against each other`);
    if (!noise) assert.equal(result.grid.colors.kept, result.grid.colors.found, `${label}: clean colours are kept as they are`);
  }
});

test('pixelize refuses a picture with no pixel grid and names the nearest pitch, and takes a given one', async () => {
  const coin = await example('coin'), sheet = sheetOf(coin.frames, coin.width, coin.height);
  // Art at its own size has no grid coarser than its pixels, and a sprite 15 pixels tall is too small to look in.
  const shrine = await example('shrine');
  assert.throws(() => pixelize({ data: shrine.frames[0].data, width: shrine.width, height: shrine.height }), /found no clear pixel grid \(the nearest, [\d.]+ pixels to an art pixel, scores [\d.]+, under 1\).*Give pitch \(--pitch\)/s);
  assert.throws(() => pixelize(sheet), /what is drawn is 160×15 pixels, too small to find a pixel grid in \(it takes 16 each way\)\. Give pitch \(--pitch\)/);
  const kept = pixelize(sheet, { pitch: 1 });
  assert.deepEqual([kept.grid.pitch, kept.grid.canvas, kept.frames], [1, [sheet.width, sheet.height], coin.frames.length]);
  assert.equal(kept.grid.sure, undefined);
  // A smooth ramp steps one way only, and a blank picture has nothing to find.
  const ramp = { width: 240, height: 160, data: new Uint8ClampedArray(240 * 160 * 4) };
  for (let y = 0; y < 160; y++) for (let x = 0; x < 240; x++) ramp.data.set([x, y, 128, 255], (y * 240 + x) * 4);
  assert.throws(() => pixelize(ramp), /found no clear pixel grid/);
  assert.throws(() => pixelize({ width: 8, height: 8, data: new Uint8ClampedArray(256) }), /nothing drawn/);
  // A given pitch is used as it is, and the grid's place is still found.
  const given = pixelize(enlarge(sheet, 6), { pitch: 6 });
  assert.deepEqual([given.grid.pitch, given.grid.canvas, given.frames], [6, [sheet.width, sheet.height], coin.frames.length]);
  for (const [options, message] of [[{ colors: 1 }, /colors: expected the most colours to keep, a whole number from 2 to 256/], [{ colors: 2.5 }, /colors:/], [{ pitch: 0.5 }, /pitch: expected .* a number from 1 to 64/], [{ pitch: '4' }, /pitch:/], [{ frames: 0 }, /frames: expected a whole number from 1 to 256/]]) assert.throws(() => pixelize(sheet, options), message);
});

test('pixelize keeps at most the colours asked for, gathering the near-equal ones first', async () => {
  const spirit = await example('forest-spirit'), sheet = sheetOf(spirit.frames, spirit.width, spirit.height), noisy = enlarge(sheet, 4, 3);
  const colours = image => { const seen = new Set(); for (let at = 0; at < image.data.length; at += 4) if (image.data[at + 3] >= 128) seen.add(image.data.subarray(at, at + 3).join()); return seen.size; };
  const drawnIn = colours(sheet), full = pixelize(noisy), few = pixelize(noisy, { colors: 3 });
  // Noise made hundreds of colours of the six it was drawn in; sixteen are allowed and six come back.
  assert.ok(full.grid.colors.found > 100, `${full.grid.colors.found} colours before`);
  assert.deepEqual([full.grid.colors.kept, colours(full.image)], [drawnIn, drawnIn]);
  assert.deepEqual([few.grid.colors.kept, colours(few.image)], [3, 3]);
});

test('pixelize cuts sprites apart by their gaps, joins a thin frame in pieces, and takes a count', () => {
  // Four frames at even steps, the last one two wisps four columns apart; 4 screen pixels to an art pixel.
  const canvas = { width: 72, height: 14, data: new Uint8ClampedArray(72 * 14 * 4) };
  const block = (x0, y0, w, h, colour) => { for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) canvas.data.set([...colour, 255], (y * canvas.width + x) * 4); };
  for (const x of [2, 20, 38]) { block(x, 2, 10, 10, [200, 60, 40]); block(x + 2, 4, 6, 6, [250, 220, 90]); }
  block(56, 3, 3, 3, [120, 120, 130]); block(63, 8, 3, 3, [120, 120, 130]);
  const sheet = enlarge(canvas, 4), found = pixelize(sheet);
  assert.equal(found.frames, 4);
  assert.equal(pixelize(sheet, { frames: 2 }).frames, 2);
  assert.throws(() => pixelize(sheet, { frames: 6 }), /frames: expected at most 5; the picture has 5 separate sprites/);
  assert.equal(pixelize(sheet, { frames: 5 }).frames, 5);
  // Two rows of sprites read left to right, top to bottom, and a count cannot join one row to the next.
  const rows = { width: 30, height: 30, data: new Uint8ClampedArray(30 * 30 * 4) };
  // Each a square with a darker checker inside: a flat block has no pixels to find a grid by.
  const dot = (x0, y0, colour) => { for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) rows.data.set([...(x && y && x < 7 && y < 7 && (x + y) % 2 ? colour.map(v => v >> 1) : colour), 255], ((y0 + y) * 30 + x0 + x) * 4); };
  dot(2, 2, [255, 0, 0]); dot(18, 2, [0, 255, 0]); dot(2, 18, [0, 0, 255]); dot(18, 18, [255, 255, 0]);
  const grid = pixelize(enlarge(rows, 5)), firstOf = n => [...grid.image.data.subarray((grid.image.width + n * grid.frame[0] + 1) * 4, (grid.image.width + n * grid.frame[0] + 1) * 4 + 3)];
  assert.deepEqual([grid.frames, grid.frame], [4, [10, 10]]);
  assert.deepEqual([0, 1, 2, 3].map(firstOf), [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0]]);
  assert.throws(() => pixelize(enlarge(rows, 5), { frames: 1 }), /frames: 1 would join sprites on different rows of the sheet; the picture has 2 rows of sprites/);
});

golden.test('import with pixelize makes an ordinary recipe of an enlarged sheet and says what it found', async () => {
  const spirit = await example('forest-spirit'), sheet = sheetOf(spirit.frames, spirit.width, spirit.height);
  for (const [name, pitch, noise] of [['spirit-3.5', 3.5, 0], ['spirit-5.25-noisy', 5.25, 3]]) {
    const big = enlarge(sheet, pitch, noise), bytes = encodePNG(big.data, big.width, big.height);
    const imported = importAction(bytes, { name: 'spirit', pixelize: true }), project = renderProject(imported.recipe);
    golden.equal(name, sha(imported.recipe), { recipe: imported.recipe });
    assert.deepEqual([project.frames.length, project.frames[0].name, Object.keys(imported.recipe.palette).length], [6, 'spirit-0', 6]);
    assert.equal(imported.provenance.lossless, false);
    assert.deepEqual([imported.provenance.width, imported.provenance.height], [big.width, big.height]);
    assert.deepEqual(imported.provenance.pixelize, { pitch, canvas: [sheet.width, sheet.height], colors: { found: imported.provenance.pixelize.colors.found, kept: 6 }, sure: imported.provenance.pixelize.sure, frames: 6, frame: [project.width, project.height] });
    assert.match(imported.notes[0], new RegExp(`^pixelize: ${pitch} pixels to an art pixel, a ${sheet.width}×${sheet.height} canvas; 6 frames of ${project.width}×${project.height}; \\d+ colours made 6\\. Look at the frames`));
    assert.equal(imported.notes.length, 1);
  }
  const big = enlarge(sheet, 4), bytes = encodePNG(big.data, big.width, big.height);
  // One sprite is one frame at its own size, and a plain import stays exact.
  assert.equal(importPNG(bytes, { pixelize: true, frames: 1 }).recipe.frames.length, 1);
  assert.equal(importPNG(bytes).provenance.lossless, true);
  assert.equal(importPNG(bytes, { pixelize: false }).recipe.width, big.width);
  for (const [options, message] of [
    [{ colors: 8 }, /colors: goes with pixelize/], [{ pitch: 4 }, /pitch: goes with pixelize/], [{ pixelize: 'yes' }, /pixelize: expected true or false/],
    [{ pixelize: true, frame: [24, 24] }, /frame: pixelize finds the frames itself/], [{ pixelize: true, atlas: { frames: {} } }, /atlas: pixelize finds the frames itself/], [{ pixelize: true, padding: 1 }, /padding: pixelize finds the frames itself/]
  ]) assert.throws(() => importPNG(bytes, options), message);
});
