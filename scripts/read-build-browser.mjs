// Test-only Chromium reader for image and atlas exports. All inputs are data. A fresh profile
// and a local document isolate each run. The optional engine bundles are checked before loading.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export async function browserRead(program, task, inputs, scripts = []) {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'pixelbolt-reader-'));
  try {
    const page = path.join(folder, 'check.html');
    const data = JSON.stringify(inputs).replaceAll('<', '\\u003c');
    const tags = scripts.map(file => '<script src="' + pathToFileURL(file).href + '"></script>').join('');
    await writeFile(page, `<!doctype html><meta charset="utf-8"><body>${tags}<script>
      Promise.resolve().then(() => (${task})(${data})).then(
        value => document.body.textContent = 'RESULT=' + encodeURIComponent(JSON.stringify(value)),
        error => document.body.textContent = 'ERROR=' + error.stack
      );
    </script></body>`);
    const run = spawnSync(program, ['--headless=new', '--no-first-run', '--disable-extensions', '--disable-background-networking',
      '--user-data-dir=' + path.join(folder, 'profile'), '--virtual-time-budget=20000', '--dump-dom', pathToFileURL(page).href],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 90000, windowsHide: true });
    if (run.error) throw run.error;
    assert.equal(run.status, 0, run.stderr);
    const result = /<body>RESULT=([^<]+)/.exec(run.stdout);
    assert.ok(result, run.stdout.slice(-1200));
    return JSON.parse(decodeURIComponent(result[1].trim()));
  } finally {
    await rm(folder, { recursive: true, force: true, maxRetries: 5 });
  }
}

// Exercise the real, versioned JSON readers without making them runtime or build dependencies.
// Phaser 3.90.0 stores playback in customData. PixiJS 8.9.2 expects a simple list of names
// per animation, so pass the atlas as-is for textures and project the lists for playback.
export async function readAtlasEngines(directory, program, atlases) {
  const scripts = [];
  for (const [name, hash] of [
    ['phaser.min.js', 'e92ddef111ba42e92d316979c732311757093688ea1810591cb7aa2858eba7a7'],
    ['pixi.min.js', '06457df66f800f6110133a9f03deddc4bd9865d4117667891c28712fec70ed9b']
  ]) {
    const file = path.resolve(directory, name);
    assert.equal(createHash('sha256').update(await readFile(file)).digest('hex'), hash, file);
    scripts.push(file);
  }
  const result = await browserRead(program, async values => {
    const { document, Phaser, PIXI } = globalThis;
    let frames = 0, clips = 0;
    for (const data of values) {
      const canvas = document.createElement('canvas');
      canvas.width = data.meta.size.w;
      canvas.height = data.meta.size.h;
      const texture = new Phaser.Textures.Texture({ game: { renderer: null, config: { antialias: false } }, removeKey() {} }, 'art', canvas);
      Phaser.Textures.Parsers.JSONHash(texture, 0, data);
      const animations = Object.fromEntries(Object.entries(data.animations ?? {}).map(([k, a]) => [k, a.frames]));
      const source = new PIXI.CanvasSource({ resource: canvas });
      const sheet = new PIXI.Spritesheet(source, data);
      await sheet.parse();
      const player = new PIXI.Spritesheet(source, { ...data, animations });
      await player.parse();
      for (const [key, f] of Object.entries(data.frames)) {
        const a = texture.get(key), b = sheet.textures[key], scale = Number(data.meta.scale);
        if (!a || !b || a.cutX !== f.frame.x || a.cutY !== f.frame.y || a.cutWidth !== f.frame.w || a.cutHeight !== f.frame.h ||
            b.frame.x * scale !== f.frame.x || b.frame.y * scale !== f.frame.y ||
            b.frame.width * scale !== f.frame.w || b.frame.height * scale !== f.frame.h) throw Error('frame ' + key);
        if (f.anchor && (a.pivotX !== f.anchor.x || a.pivotY !== f.anchor.y ||
            b.defaultAnchor.x !== f.anchor.x || b.defaultAnchor.y !== f.anchor.y)) throw Error('anchor ' + key);
        frames++;
      }
      for (const [key, a] of Object.entries(data.animations ?? {})) {
        if (texture.customData.animations[key].loop !== a.loop ||
            a.frames.some((k, i) => player.animations[key][i] !== player.textures[k])) throw Error('animation ' + key);
        clips++;
      }
      texture.destroy();
      player.destroy(false);
      sheet.destroy(true);
    }
    return { frames, clips };
  }, atlases, scripts);
  assert.ok(result.frames > 0);
  console.log('Phaser and PixiJS read', result.frames, 'frames and', result.clips, 'animations.');
}
