// Load the chosen checkout by absolute URL. Each execution gets its own document.
// File-producing interfaces run in disposable empty projects. Do not write in either engine.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { workCases } from './bench-work.mjs';
import { resultHash } from './bench-hash.mjs';
import { filesIn, failure } from './output-result.mjs';

export function engine(root) {
  root = path.resolve(root);
  const load = file => import(pathToFileURL(path.join(root, file)).href);
  const { version } = JSON.parse(readFileSync(path.join(root, 'package.json')));
  return { root, version, load };
}

async function boundary(side, kind) {
  const id = { powder: 'powder/work-210000000', fx: 'fx/work-88000', sequence: 'sequence/bodies-550000000' }[kind];
  const spec = workCases().find(c => c.id === id);
  const state = await spec.setup(side.load, side.root);
  try { return await spec.run(spec.fresh ? await spec.fresh(state) : state); }
  finally { spec.cleanup?.(state); }
}

async function live(side, kind, doc, steps) {
  const { width, height, palette } = doc, trace = [];
  if (kind === 'fluid' || kind === 'powder') {
    const fluid = kind === 'fluid';
    const runner = fluid ? (await side.load('src/fluid.js')).createLiveFluid(doc, { warmup: 0 })
      : (await side.load('src/powder.js')).createLivePowder(doc, { record: true });
    for (const [a, b, c] of steps) {
      const spot = { x: a % width, y: b % height, radius: 1 };
      if (c % 4 === 0) runner.push({ ...spot, vx: a % 5 - 2, vy: b % 5 - 2 });
      if (c % 4 === 1) {
        if (fluid) runner.puff({ ...spot, density: 0.5 });
        else runner.paint({ ...spot, material: 'sand' });
      }
      if (!fluid && c % 4 === 2) runner.erase(spot);
      runner.step();
      trace.push(resultHash([runner.frame, runner.render(), runner.measure(), fluid ? runner.bodies : runner.cells]));
    }
  } else {
    const { createBodyWorld, readBodies } = await side.load('src/bodies.js');
    const context = { width, height, palette, symbols: {}, subpixels: 1 };
    const e = doc.effects.play;
    const territory = e.territory && (await side.load('src/territory.js')).readTerritory(e.territory, 'territory', context);
    const bodies = readBodies(e.bodies, 'bodies', { ...context, teams: territory?.teams, breakable: true });
    const world = createBodyWorld({ ...e, bodies, territory, walls: Object.fromEntries(e.walls.map(k => [k, true])),
      obstacles: [], pickups: [], events: [], strikes: [], hud: [] }, context);
    for (const [a, b, c] of steps) {
      if (c % 9 === 0) {
        const body = world.bodies[0];
        body.vx = a % 5 - 2;
        body.vy = b % 5 - 2;
        body.asleep = false;
        body.sleepy = 0;
      }
      world.advance(trace.length);
      trace.push(resultHash([world.bodies, world.stats, world.gravity, world.turf?.stats, world.joints, world.ropes, world.cloths]));
    }
  }
  return trace;
}

function inspection(mode, doc, project, metadata) {
  const first = doc.frames[0].name, clip = Object.keys(project.animations)[0];
  const settings = { layers: { layers: ['ink'] }, walks: { walks: true, metadata }, motion: { motion: { animation: clip }, metadata },
    palette: { palette: true }, reference: { reference: doc }, beside: { beside: [{ recipe: doc }] } };
  if (settings[mode]) return settings[mode];
  const options = { guides: { guides: { horizon: 2 } }, onion: { animation: clip, view: 'onion', step: 40 }, stack: { stack: [[first, first]] },
    region: { region: { x: 0, y: 0, w: 2, h: 2 } }, under: { under: { width: project.width, height: project.height, data: project.frames[0].data } },
    native: { native: true }, grid: { grid: true }, diagnostics: { diagnostics: true } };
  return { inspection: options[mode] ?? { view: mode } };
}

async function api(side, item, dir) {
  const { load, version } = side, { doc, options = {} } = item;
  const [op, mode] = item.kind.split('/');
  if (op === 'limit') return boundary(side, mode);
  if (op === 'live') return live(side, mode, doc, item.steps);
  const lib = await load('src/index.js'), actions = await load('src/actions.js');
  switch (op) {
    case 'compile': return actions.compileAction(doc, options);
    case 'render': return lib.renderProject(doc, options);
    case 'atlas': return lib.buildAtlas(lib.renderProject(doc));
    case 'inspect': {
      if (['pin', 'rotate', 'poseSheet'].includes(mode)) {
        const study = (await load('src/stack.js')).prepareStack(doc);
        const poseSheet = mode === 'poseSheet' ? { poses: ['rest', 'bend'], headings: [0, 90], ...options } : undefined;
        const recipe = poseSheet ? study.poseStudy(poseSheet) : mode === 'rotate'
          ? study.rotationStudy(options.heading ?? 0, 'bit').recipe(options.degrees ?? [0, 45, 90])
          : study.comparison('south', [0, 0], options.heading ?? 0);
        return actions.inspectAction(recipe, { poseSheet });
      }
      const made = doc.format ? actions.compileAction(doc) : { recipe: doc };
      const project = made.project ?? lib.renderProject(made.recipe);
      const params = inspection(mode, made.recipe, project, made.metadata);
      return (actions.inspectCommand ?? actions.inspectAction)(made.recipe, { ...params, ...options });
    }
    case 'patch': return lib.patchRecipe(doc, item.changes ?? [{ set: 'frames[0].duration', value: 170 }]);
    case 'resize': return (await load('src/resize.js')).resizeRecipe(doc, item.size ?? [24, 24]);
    case 'import': return lib.importPNG(Buffer.from(item.png, 'base64'), options);
    case 'cutout': return lib.importCutoutPNG(Buffer.from(item.png, 'base64'), { ...options, cutout: item.cutout });
    case 'folder': return lib.folderGIF(dir, { fps: 12, ...options });
    case 'presets':
    case 'search': {
      const p = await load('src/presets.js');
      const listing = await p.listPresets({ concurrency: 1, budget: Infinity, only: entry => entry.name === (item.name ?? 'coin') });
      return op === 'presets' ? listing : p.findListing(listing, item.query);
    }
    case 'help': return (await load('src/help.js')).helpText(item.topic, item.name);
    case 'export': break;
    default: throw Error('unknown case ' + item.kind);
  }
  if (mode === 'scene') return lib.createSceneBundle(doc, options);
  if (mode === 'share') return (await load('src/share.js')).shareLink(doc, version);
  if (mode === 'bundle') return lib.createBundle(doc, options);
  if (mode === 'zip') return lib.createZip((await lib.createBundle(doc, options)).files);
  const recipe = doc.format ? actions.compileAction(doc).recipe : doc;
  const project = lib.renderProject(recipe), { frames, width, height } = project;
  switch (mode) {
    case 'gif': return lib.animationGIF(project, options.animation ?? Object.keys(project.animations)[0], options);
    case 'apng': return lib.encodeAPNG(frames, width, height, options.loop ?? true);
    case 'sequence': return lib.createSequence(project, { fps: 12, ...options });
    case 'godot': return lib.spriteFrames(lib.buildAtlas(project).metadata);
    case 'tiled': {
      const source = (await load('src/export.js')).tileSource(recipe, project, lib.buildAtlas(project));
      return (await load('src/tiled.js')).tiledTileset(source);
    }
    case 'embedded': return (await load('src/share.js')).embedRecipe(lib.encodePNG(frames[0].data, width, height), doc, version);
    case 'still': return lib.encodePNG(frames[item.frame ?? 0].data, width, height);
    default: throw Error('unknown export ' + mode);
  }
}

async function execute(side, item, dir) {
  if (item.via === 'cli' || item.via === 'stdio') {
    const stdio = item.via === 'stdio';
    const argv = stdio ? ['mcp', '--root', '.', '--out', 'out', '--no-skill'] : item.argv;
    const input = stdio ? [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'compare', version: '1' } } },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: item.tool, arguments: item.args } }
    ].map(row => JSON.stringify(row)).join('\n') + '\n' : undefined;
    const r = spawnSync(process.execPath, [path.join(side.root, 'bin/pixelbolt.js'), ...argv],
      { cwd: dir, input, maxBuffer: 256 * 1024 * 1024, timeout: 120000, windowsHide: true });
    if (r.error) throw r.error;
    return { status: r.status, signal: r.signal, stdout: r.stdout, stderr: r.stderr };
  }
  if (item.via === 'mcp') {
    const { createToolRunner } = await side.load('src/mcp.js');
    const run = createToolRunner({ root: dir, directory: dir, version: side.version, openExport: async () => {
      mkdirSync('delivery');
      return 'delivery';
    } });
    return run(item.tool, item.args);
  }
  return api(side, item, dir);
}

// Some public replies include the absolute project folder. Supply exactly the same
// argument on both sides, recreating it empty for each call without stripping any paths.
let workspace;
function freshProject() {
  if (!workspace) {
    workspace = mkdtempSync(path.join(tmpdir(), 'pixelbolt-result-'));
    process.once('exit', () => rmSync(workspace, { recursive: true, force: true, maxRetries: 5 }));
  }
  const project = path.join(workspace, 'project');
  mkdirSync(project);
  return project;
}

export async function capture(side, original) {
  const item = structuredClone(original), disk = item.via || item.kind === 'folder';
  const cwd = process.cwd(), dir = disk ? freshProject() : null;
  try {
    if (dir) {
      process.chdir(dir);
      if (item.doc && item.via === 'cli') writeFileSync('input.json', JSON.stringify(item.doc));
      if (item.kind === 'folder') {
        for (const i of [2, 1]) writeFileSync('frame_' + i + '.png', Buffer.from(item.png, 'base64'));
      }
    }
    let value, error;
    try { value = await execute(side, item, dir); }
    catch (e) {
      if (!(e instanceof Error) || ['ERR_MODULE_NOT_FOUND', 'ENOENT'].includes(e.code)) throw e;
      error = failure(e);
    }
    const files = dir ? filesIn(dir) : value?.files ?? value?.value?.files;
    return { ...(error ? { error } : { value }), files: files instanceof Map ? files : new Map() };
  } finally {
    if (dir) {
      process.chdir(cwd);
      rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    }
  }
}
