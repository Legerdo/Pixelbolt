// Exercise the published work ceilings with actual admitted inputs. Keep these fixtures pinned when a
// ceiling rises so old and new implementations can still be compared on exactly the same work.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { example } from './bench-sources.mjs';

export function workSource(area) {
  if (area === 'fluid') {
    // 100 × 100 cells × 200 frames × 8 substeps × (15 pressure sweeps + 10 other updates).
    const source = example('campfire.fluid.json');
    const effect = Object.values(source.effects)[0];
    Object.assign(source, { width: 100, height: 100 });
    Object.assign(effect, { frames: 200, loop: false, substeps: 8, iterations: 15 });
    return source;
  }
  if (area === 'powder') {
    // A busy ordinary (drop) grid. The last of 100 sampled frames is tick 5,000.
    return { format: 'pixelforge-powder', version: 1, name: 'full-grid', base: 'sandbox', width: 200, height: 200,
      scene: [{ material: 'stone', rect: [0, 197, 200, 3] }, { material: 'sand', rect: [0, 0, 200, 85], fill: 0.45 },
        { material: 'water', rect: [0, 40, 200, 125], replace: false }],
      clips: { fall: { frames: 100, every: 50, start: 50 } } };
  }
  if (area === 'bodies') {
    // The meter includes crowd pairs, impulse iterations and each circle's swept picture. Its public
    // stats report 1,562,500 updates per frame at these dimensions.
    return { format: 'pixelforge-bodies', version: 1, name: 'full-crowd', width: 61, height: 52, palette: { y: '#ffdc40' },
      effects: { fall: { frames: 256, substeps: 15, iterations: 14, gravity: [0, 0.08], walls: ['left', 'right', 'bottom'],
        bodies: [{ name: 'dot', shape: 'circle', radius: 0.5, at: [4, 3], grid: { count: [14, 18], step: [3, 2] }, fill: 'y' }] } } };
  }
  if (area === 'fx') {
    // All 400 particles are alive for 200 frames. Thinning to eight delivered frames leaves the
    // simulation count unchanged and respects the separate 20,000 delivered-operation ceiling.
    return { format: 'pixelforge-fx', version: 1, name: 'full-burst', width: 40, height: 40,
      palette: { y: '#ffdc40' }, symbols: { dot: ['y'] }, effects: { glow: { frames: 200, loop: false, seed: 7,
        emitters: [{ name: 'lit', at: [20, 20], area: [16, 16], burst: 400, life: 200, speed: 0, shapes: ['dot'] }] } } };
  }
  throw new Error('unrecognized work meter ' + area);
}

export function workCases() {
  const limits = { fluid: 400000000, bodies: 400000000, powder: 200000000, fx: 80000 };
  const cases = Object.entries(limits).map(([area, limit]) => ({
    id: area + '/work-' + limit, what: area + ' at its original ' + limit + ' work limit', area, size: 'work limit',
    runs: 1, warmup: 0,
    setup: async load => {
      const source = workSource(area), { COMPILERS } = await load('src/presets.js');
      return { source, compile: COMPILERS[source.format] };
    },
    run: ({ compile, source }) => {
      const value = compile(source, area === 'fx' ? { frames: 8 } : area === 'bodies' ? { stats: true } : {});
      if (area === 'bodies' && value.work.estimatedUpdates !== limit) throw new Error('body fixture meters ' + value.work.estimatedUpdates + ' updates');
      if (area === 'fx' && value.metadata.effects.glow.operations !== limit) throw new Error('FX fixture must simulate ' + limit + ' operations');
      return { frames: value.recipe.frames.length, value };
    }
  }));
  cases.push({
    id: 'powder/work-210000000', area: 'powder', size: 'work limit', what: 'Powder at its 210-million-cell-step ceiling',
    runs: 1, warmup: 0,
    setup: async load => {
      const source = workSource('powder');
      // The last of the 100 frames at this start is tick 5,250 on the 200 × 200 grid.
      source.clips.fall.start = 300;
      return { source, compile: (await load('src/powder.js')).compilePowder };
    },
    run: ({ compile, source }) => {
      const value = compile(source);
      if (value.metadata.steps * source.width * source.height !== 210000000) throw new Error('the powder clip must run 210 million cell steps');
      return { frames: value.recipe.frames.length, value };
    },
    previousLimit: error => error.name === 'PixelError' && error.path === 'powder.clips' && error.message === 'powder.clips: the clips need about 210 million cell steps, more than 200 million; fewer steps or a smaller grid'
  });
  for (const burst of [420, 440]) {
    const limit = burst * 200, format = value => value.toLocaleString('en-US');
    // Keep the complete refusal from each earlier release that rejected this input.
    const refusals = [80000, 84000].filter(earlier => earlier < limit).map(earlier =>
      `fx.effects.glow: the effect simulates all 200 of its frames, kept or not, and needs about ${format(limit)} drawing operations (${burst} a frame) of the ${format(earlier)} a compile may simulate: lower burst, rate or trail, or the effect's frames (${Math.floor(earlier / burst)} fit)`);
    cases.push({
      id: 'fx/work-' + limit, area: 'fx', size: 'work limit', what: 'FX at its ' + format(limit) + ' simulated drawing-operation ceiling',
      runs: 1, warmup: 0,
      setup: async load => {
        const source = workSource('fx');
        source.effects.glow.emitters[0].burst = burst;
        return { source, compile: (await load('src/fx.js')).compileEffects };
      },
      run: ({ compile, source }) => {
        const value = compile(source, { frames: 8 });
        if (value.metadata.effects.glow.operations !== limit) throw new Error('the burst must simulate ' + format(limit) + ' operations');
        return { frames: value.recipe.frames.length, value };
      },
      previousLimit: error => error.name === 'PixelError' && error.path === 'fx.effects.glow' && refusals.includes(error.message)
    });
  }
  cases.push({
    id: 'fx/cropped-particles', area: 'fx', what: '80,000 spinning particle stamps clipped at the canvas edge',
    runs: 1, warmup: 0,
    setup: async load => {
      const source = workSource('fx');
      source.palette.b = '#5278ad';
      source.symbols.dot = ['...yyy...', '..yyyyy..', '.byyyyyb.', 'byyyyyyyb', 'byyyyyyyb', 'byyyyyyyb', '.byyyyyb.', '..byyyb..', '...bbb...'];
      Object.assign(source.effects.glow.emitters[0], { at: [2, 14], area: [1, 3], angle: 90, spin: 10 });
      return { compile: (await load('src/fx.js')).compileEffects, source };
    },
    run: ({ compile, source }) => {
      const value = compile(source, { frames: 8, stats: true });
      if (value.metadata.effects.glow.operations !== 80000) throw new Error('the clipped burst must simulate 80,000 particles');
      return { frames: value.recipe.frames.length, value };
    }
  });
  cases.push({
    id: 'sequence/bodies-500000000', area: 'bodies at video resolution', size: 'work limit',
    what: '250 body frames drawn at 2000 × 1000, including every PNG', runs: 1, warmup: 0,
    setup: async load => {
      const source = example('bouncing-pixel.bodies.json');
      Object.values(source.effects)[0].frames = 250;
      return { sequence: (await load('src/sequence.js')).createBodiesSequence, source };
    },
    run: ({ sequence, source }) => {
      const value = sequence(source, { fps: 25, size: [2000, 1000] }, { budget: 500000000 });
      if (value.info.differentFrames !== 250) throw new Error('the sequence must deliver all 250 different frames');
      return { frames: value.info.differentFrames, value };
    }
  });
  cases.push(largerBodySequence());
  return cases;
}

// The MCP worker owns this limit. Run its public tool with the same folder callback its coordinator supplies.
// Every call gets a fresh working directory so the complete reply, including its export path, can be hashed.
function largerBodySequence() {
  return {
    id: 'sequence/bodies-550000000', area: 'bodies at video resolution', size: 'work limit',
    what: 'MCP tool worker writes and reads all 250 body frames at 2200 × 1000', runs: 1, warmup: 0,
    setup: async (load, root) => {
      const { createToolRunner } = await load('src/mcp.js');
      const { version } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
      const source = example('bouncing-pixel.bodies.json');
      Object.values(source.effects)[0].frames = 250;
      const directory = mkdtempSync(path.join(tmpdir(), 'pixelbolt-bench-sequence-'));
      const openExport = async () => {
        mkdirSync('delivery');
        return 'delivery';
      };
      return { directory, originalCwd: process.cwd(), source, version,
        runTool: createToolRunner({ directory, root: directory, version, openExport }) };
    },
    fresh: state => {
      process.chdir(mkdtempSync(path.join(state.directory, 'run-')));
      return state;
    },
    run: async ({ runTool, source }) => {
      const reply = await runTool('pixel_compile', { source, sequence: { fps: 25, size: '2200x1000' } });
      const result = JSON.parse(reply.content[0].text);
      if (reply.isError) throw Object.assign(new Error(result.error), { path: result.path, reply });
      const info = result.sequence;
      if (!result.ok || result.directory !== 'delivery' || info.directory !== 'sequence' ||
          info.frames !== 250 || info.width !== 2200 || info.height !== 1000) throw new Error('unexpected body sequence reply');
      const folder = path.join(result.directory, info.directory);
      const names = readdirSync(folder).sort();
      if (names.length !== 252 || names.filter(name => name.endsWith('.png')).length !== info.frames) throw new Error('incomplete body sequence');
      const files = new Map(names.map(name => [name, readFileSync(path.join(folder, name))]));
      return { frames: info.frames, value: { reply, files } };
    },
    previousLimit: (error, { version }) => error.path === 'sequence' && error.reply?.isError === true &&
      error.message === `sequence: the match shows 250 different frames at 2200×1000, more than one call draws in its time (about 227 at that size). Run it on the command line, which has no time limit: npx -y pixelbolt@${version} sequence <source.json> --out <new folder> --fps 25 --size 2200x1000; or use a smaller size, a lower frame rate or fewer frames`,
    cleanup: ({ directory, originalCwd }) => {
      process.chdir(originalCwd);
      rmSync(directory, { recursive: true, force: true });
    }
  };
}
