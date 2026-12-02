// Three sizes at each public delivery and editing operation. Untimed setup constructs the exact input for
// that operation. The timed call returns the complete result, including metadata, diagnostics and file maps.
import { coin, example, sizes, sourceAt, sourceFile } from './bench-sources.mjs';

function cases(id, area, what, setup, run, sourceFiles) {
  return sizes.map(size => ({
    id: id + '/size-' + size, area, size, what: what + ' (' + size + ')',
    setup: (load, root) => setup(load, size, root), run, ...(sourceFiles && { sourceFiles })
  }));
}

function singleFrame(size) {
  const recipe = coin(size);
  if (size !== 'limit') return recipe;
  // A single still may fill 4,194,304 source pixels. Enlarge the coin's original geometry as well.
  const frame = recipe.frames[0];
  for (const op of frame.ops) {
    for (const key of ['x', 'y', 'x2', 'y2', 'w', 'h']) if (key in op) op[key] *= 4;
  }
  return { ...recipe, width: 2048, height: 2048, frames: [frame], animations: {}, sheet: { columns: 1 } };
}

const project = async (load, size) => (await load('src/core.js')).renderProject(coin(size));
const still = async (load, size) => (await load('src/core.js')).renderProject(singleFrame(size));

export function operationCases(read) {
  const definitions = [
    ...cases('render', 'render', 'renderProject, including every frame and its metadata',
      async (load, size) => ({ render: (await load('src/core.js')).renderProject, recipe: singleFrame(size) }),
      ({ render, recipe }) => ({ frames: recipe.frames.length, value: render(recipe) })),
    ...cases('export/bundle', 'exports', 'createBundle, all exported files',
      async (load, size) => ({ bundle: (await load('src/export.js')).createBundle, recipe: coin(size) }),
      async ({ bundle, recipe }) => ({ frames: recipe.frames.length, value: await bundle(recipe) })),
    ...cases('export/png', 'exports', 'encode the first frame as PNG',
      async (load, size) => ({ png: (await load('src/png.js')).encodePNG, project: await still(load, size) }),
      ({ png, project }) => ({ frames: 1, value: png(project.frames[0].data, project.width, project.height) })),
    ...cases('export/apng', 'exports', 'encodeAPNG, complete rotating coin',
      async (load, size) => ({ apng: (await load('src/png.js')).encodeAPNG, project: await project(load, size) }),
      ({ apng, project }) => ({ frames: project.frames.length, value: apng(project.frames, project.width, project.height) })),
    ...cases('export/gif', 'exports', 'animationGIF, complete rotating coin',
      async (load, size) => ({ gif: (await load('src/gif.js')).animationGIF, project: await project(load, size) }),
      ({ gif, project }) => ({ frames: project.frames.length, value: gif(project, 'spin') })),
    ...cases('sequence', 'exports', 'createSequence, all video frame files and timing',
      async (load, size) => ({
        sequence: (await load('src/sequence.js')).createSequence, project: await project(load, size),
        options: { fps: 12, ...(size === 'limit' && { size: [4096, 4096] }) }
      }),
      ({ sequence, project, options }) => {
        const value = sequence(project, options);
        return { frames: value.info.differentFrames, value };
      }),
    ...cases('export/godot', 'exports', 'Godot SpriteFrames resource from full atlas',
      async (load, size) => ({
        godot: (await load('src/godot.js')).spriteFrames,
        atlas: (await load('src/core.js')).buildAtlas(await project(load, size)).metadata
      }),
      ({ godot, atlas }) => ({ frames: Object.keys(atlas.frames).length, value: godot(atlas) })),
    ...cases('export/tiled', 'exports', 'Tiled tileset with terrain and collision',
      async (load, size) => {
        const recipe = (await load('src/authoring.js')).compileAutotile(await sourceAt('tiles', size, { read })).recipe;
        const { renderProject, buildAtlas } = await load('src/core.js'), tiles = renderProject(recipe);
        return { tiled: (await load('src/tiled.js')).tiledTileset, source: (await load('src/export.js')).tileSource(recipe, tiles, buildAtlas(tiles)) };
      },
      ({ tiled, source }) => {
        const value = tiled(source);
        if (!value.text) throw new Error('the benchmark must export a usable Tiled tileset');
        return { frames: source.tiles.length, value };
      }, [sourceFile('tiles')]),
    ...cases('export/scene', 'exports', 'scene bundle including lighting, assets and engine resources',
      async (load, size) => {
        const source = example('forest-spirit-lit.scene.json');
        for (const asset of Object.values(source.assets)) for (const kind of ['recipe', 'normal']) asset[kind] = example(asset[kind]);
        if (size !== 'shipped') {
          source.width = size === 'double' ? source.width * 2 : 512;
          source.height = size === 'double' ? source.height * 2 : 512;
        }
        return { bundle: (await load('src/scene-export.js')).createSceneBundle, source };
      },
      async ({ bundle, source }) => ({ frames: 1, value: await bundle(source) })),
    ...cases('import', 'import and inspect', 'importPNG, recover editable pixels',
      async (load, size) => {
        const image = await still(load, size);
        return { read: (await load('src/import.js')).importPNG, bytes: (await load('src/png.js')).encodePNG(image.frames[0].data, image.width, image.height) };
      },
      ({ read, bytes }) => ({ frames: 1, value: read(bytes) })),
    ...cases('inspect', 'import and inspect', 'inspectProject, sheet, cells and every diagnostic',
      async (load, size) => ({ inspect: (await load('src/core.js')).inspectProject, project: await still(load, size) }),
      ({ inspect, project }) => ({ frames: project.frames.length, value: inspect(project, { scale: 1 }) })),
    ...cases('patch', 'patch', 'paint two pixels into a frame',
      async (load, size) => ({ patch: (await load('src/patch.js')).patchRecipe, recipe: singleFrame(size) }),
      ({ patch, recipe }) => ({
        frames: recipe.frames.length, value: patch(recipe, [{ paint: 'frames[turn-0]', value: [{ x: 2, y: 2, color: 'gold' }, { x: 3, y: 2, color: 'light' }] }])
      })),
    ...cases('resize', 'resize', 'crop a rotating coin and count the pixels cut',
      async (load, size) => ({ resize: (await load('src/resize.js')).resizeRecipe, recipe: coin(size) }),
      ({ resize, recipe }) => ({ frames: recipe.frames.length, value: resize(recipe, [recipe.width - 2, recipe.height - 2]) }))
  ];
  for (const area of ['fluid', 'powder']) {
    for (const size of sizes) definitions.push({
      id: 'live/' + area + '/size-' + size, area, size, sourceFiles: [sourceFile(area)], what: 'step and draw eight live ' + area + ' frames (' + size + ')',
      setup: async load => {
        const source = await sourceAt(area, size, { live: true, read });
        const module = await load('src/' + area + '.js');
        return { create: module[area === 'fluid' ? 'createLiveFluid' : 'createLivePowder'], source };
      },
      fresh: ({ create, source }) => create(source),
      run: (live, observe) => {
        for (let frame = 0; frame < 8; frame++) { live.step(); observe(frame, live.render()); }
        return { frames: 8, value: 8 };
      }
    });
  }
  return definitions;
}
