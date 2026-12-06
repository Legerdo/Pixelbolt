// The grid audit and the review census walk even nested examples and non-standalone inputs.
// Resolve each change list, overlay, metadata file or PNG to the artwork it accompanies. A written
// brief has a row but no image. Refuse an unclassified attachment rather than silently dropping it.
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { importPNG } from '../src/import.js';
import { patchAction } from '../src/actions.js';
import { resolveReferences } from '../src/resolve.js';
import { COMPILERS } from '../src/presets.js';

const root = fileURLToPath(new URL('../examples/', import.meta.url));
const read = name => readFile(path.join(root, name));
const json = async name => JSON.parse(await read(name));
export async function exampleNames(dir = '') {
  const names = [];
  for (const item of await readdir(path.join(root, dir), { withFileTypes: true })) {
    const name = dir + item.name;
    if (item.isDirectory()) names.push(...await exampleNames(name + '/'));
    else if (item.isFile()) names.push(name);
    else throw Error('Unexpected example entry ' + name);
  }
  return names.sort();
}

export async function exampleSource(name) {
  if (name.endsWith('.md')) return { kind: 'brief' };
  if (name === 'sprite-walk.png') return { kind: 'PNG', document: importPNG(await read(name), { name: 'sprite-walk' }).recipe };
  let source = await json(name), kind;
  if (name === 'quality/skink.meta.json') {
    source = await json('quality/skink.poses.json');
    kind = 'pose metadata';
  } else if (name === 'quality/fern-correction.json') {
    source = patchAction(await json('quality/fern-base.json'), { overlay: source }).recipe;
    kind = 'overlay';
  } else if (name === 'fix-one-frame/base-edit.json' || name === 'fix-one-frame/blink-fix.json') {
    let base = await json('fix-one-frame/mossling.json');
    if (name.endsWith('blink-fix.json')) base = patchAction(base, { changes: await json('fix-one-frame/base-edit.json') }).recipe;
    source = patchAction(base, { changes: source }).recipe;
    kind = 'patch';
  }
  const { document } = await resolveReferences(source, { baseDir: path.dirname(path.join(root, name)), compilers: COMPILERS });
  return { document, kind: kind ?? document.format?.replace(/^pixelforge-/, '') ?? 'recipe' };
}
