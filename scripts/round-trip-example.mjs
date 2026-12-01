// Check editing, moving and PNG import against the frames the original rendered. A move is
// reversible where the whole original fits; compare the original rectangle after moving it.
import assert from 'node:assert/strict';
import { renderProject, frameAreaProblem, frameTotalProblem } from '../src/core.js';
import { patchRecipe } from '../src/patch.js';
import { resizeRecipe } from '../src/resize.js';
import { importPNG } from '../src/import.js';
import { createBundle } from '../src/export.js';
import { sha } from './example-delivery.mjs';
import { engineInputs } from './read-delivery-engines.mjs';

export function checkEdit(recipe, project, restrictions) {
  const original = JSON.stringify(recipe);
  const newName = recipe.name === 'delivery-edited' ? 'delivery-edited-again' : 'delivery-edited';
  const changed = patchRecipe(recipe, [{ set: 'name', value: newName }]).recipe;
  assert.equal(changed.name, newName);
  const restored = patchRecipe(changed, [{ set: 'name', value: recipe.name }]).recipe;
  assert.deepEqual(restored, recipe);
  const first = project.frames[0].data, originalPixel = [...first.slice(0, 4)];
  const ink = originalPixel[0] === 255 && originalPixel[3] === 255 ? '#00ff00ff' : '#ff00ffff';
  const paint = color => [{ paint: 'frames[0]', scope: 'frame', value: [{ x: 0, y: 0, color }] }];
  const painted = patchRecipe(recipe, paint(ink)).recipe, edited = renderProject(painted);
  assert.deepEqual([...edited.frames[0].data.slice(0, 4)], [...Buffer.from(ink.slice(1), 'hex')]);
  const unpainted = patchRecipe(painted, paint('#' + Buffer.from(originalPixel).toString('hex'))).recipe;
  const back = renderProject(unpainted);
  for (let i = 0; i < project.frames.length; i++) {
    assert.equal(sha(back.frames[i].data), sha(project.frames[i].data), 'undo paint: ' + project.frames[i].name);
    if (i > 0) assert.equal(sha(edited.frames[i].data), sha(project.frames[i].data), 'frame-scoped paint: ' + project.frames[i].name);
  }
  assert.equal(JSON.stringify(recipe), original);
  const { width, height } = project;
  const size = [width + 1, height + 1];
  let moved;
  try { moved = resizeRecipe(recipe, size); }
  catch (error) {
    // readSize, fixed canvas operations and a new frame total each have a documented refusal.
    assert.equal(error.path, 'size');
    assert.ok(size.some(n => n > 1024) || frameAreaProblem(...size) || frameTotalProblem(project.frames.length, ...size)
      || /reads the whole canvas|tied to the canvas size|sorted layer cannot clear/.test(error.message), error.message);
    restrictions.set('resize', error.message);
    return;
  }
  const output = renderProject(moved.recipe), [ox, oy] = moved.resized.offset;
  assert.deepEqual([output.width, output.height], size);
  assert.equal(moved.resized.cut, 0);
  for (const [i, originalFrame] of project.frames.entries()) {
    const frame = Buffer.from(output.frames[i].data.buffer, output.frames[i].data.byteOffset, output.frames[i].data.byteLength);
    const old = Buffer.from(originalFrame.data.buffer, originalFrame.data.byteOffset, originalFrame.data.byteLength);
    for (let y = 0; y < height; y++) {
      const at = ((y - oy) * size[0] - ox) * 4;
      assert.ok(frame.subarray(at, at + width * 4).equals(old.subarray(y * width * 4, (y + 1) * width * 4)), originalFrame.name + ' row ' + y);
    }
  }
}

export async function checkImport(delivery, recipe, bundle, engines, id) {
  let input = bundle;
  const { project } = bundle, { name } = project;
  if (project.sheet.scale !== 1 || project.sheet.trim) {
    const options = { name, atlas: bundle.atlas.metadata };
    if (project.sheet.scale !== 1 || Object.values(options.atlas.frames).some(f => f.trimmed)) {
      assert.throws(() => importPNG(bundle.files.get(name + '.png'), options), /unscaled source pixels|untrimmed/);
      delivery.restrictions.set('import-authored-atlas', 'The importer needs a scale-one grid of untrimmed frames.');
    }
    input = await createBundle({ ...recipe, sheet: { ...recipe.sheet, scale: 1, trim: false } });
  }
  const imported = importPNG(input.files.get(name + '.png'), { name, atlas: input.atlas.metadata });
  const again = await createBundle(imported.recipe);
  assert.deepEqual([again.project.width, again.project.height], [project.width, project.height]);
  assert.deepEqual(again.project.frames.map(f => [f.name, f.duration]), project.frames.map(f => [f.name, f.duration]));
  for (const [i, frame] of project.frames.entries()) {
    assert.equal(sha(again.project.frames[i].data), sha(frame.data), name + '/' + frame.name);
  }
  const atlas = again.atlas, originalAtlas = input.atlas.metadata;
  assert.deepEqual(atlas.metadata.animations, originalAtlas.animations);
  assert.deepEqual(atlas.metadata.meta.frameTags, originalAtlas.meta.frameTags);
  assert.deepEqual(atlas.metadata.meta.headings, originalAtlas.meta.headings);
  for (const frame of project.frames) {
    for (const key of ['anchorPx', 'points', 'tile']) {
      assert.deepEqual(atlas.metadata.frames[frame.name][key], originalAtlas.frames[frame.name][key], frame.name + '.' + key);
    }
  }
  await delivery.image('round-trip/imported.png', again.files.get(name + '.png'), {
    size: [atlas.width, atlas.height], frames: [{ rgba: sha(atlas.data) }]
  });
  return engineInputs(engines, id + '-imported', again.files);
}
