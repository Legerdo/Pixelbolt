// Use real browser pixels, including the compositor. A backing buffer alone cannot reveal a
// canvas enlarged to alternating widths at fractional devicePixelRatio. The opaque pattern makes
// every boundary observable. Test the shipped Canvas runtime on a second surface in the same tab.
import assert from 'node:assert/strict';
import { decodePNG } from '../src/import.js';

const rows = ['ababababab', 'bababababa', 'ababababab', 'bababababa', 'ababababab', 'bababababa'];
const recipe = { name: 'grid-check', version: 1, width: 10, height: 6, palette: { a: '#f13355', b: '#1199ee' },
  frames: [{ name: 'sample', ops: [{ op: 'grid', rows }] }] };
const colors = { a: [241, 51, 85], b: [17, 153, 238] };

function compare(image, x, y, pitch, flip = false) {
  for (let j = 0; j < recipe.height * pitch; j++) for (let i = 0; i < recipe.width * pitch; i++) {
    const u = Math.floor(i / pitch), v = Math.floor(j / pitch);
    const expected = colors[rows[v][flip ? recipe.width - 1 - u : u]];
    const at = ((y + j) * image.width + x + i) * 4;
    if (image.data[at + 3] !== 255 || expected.some((c, k) => c !== image.data[at + k])) return false;
  }
  return true;
}

export async function checkCanvasGrid(openPage, url, ready, playground = false) {
  const tab = await openPage(), { evaluate, page } = tab;
  try {
    await tab.size(1440, 900);
    await tab.goto(url);
    await ready(tab);
    const editor = playground ? 'recipe' : 'source', id = playground ? 'preview' : 'canvas';
    await evaluate(`(() => { const t = document.getElementById('${editor}');
      t.value = ${JSON.stringify(JSON.stringify(recipe))}; t.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await tab.until(`document.getElementById('${id}').width === 10 && document.getElementById('${id}').height === 6`, 'the grid fixture');
    const results = [];
    for (const ratio of [1, 1.25, 1.5, 2]) {
      await page('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: ratio, mobile: false });
      assert.equal(await tab.choose('zoom', '3'), '3');
      const box = await evaluate(`(async () => {
        const c = document.getElementById('${id}');
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        c.scrollIntoView({ block: 'center' });
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        const b = c.getBoundingClientRect(), d = devicePixelRatio;
        return { x: b.x*d, y: b.y*d, width: b.width*d, height: b.height*d, d, rendering: getComputedStyle(c).imageRendering };
      })()`);
      assert.equal(box.d, ratio);
      assert.equal(box.rendering, 'pixelated');
      const pitch = Math.round(3 * ratio);
      assert.ok(Math.abs(box.width - 10 * pitch) < 0.05 && Math.abs(box.height - 6 * pitch) < 0.05, JSON.stringify(box));
      const shot = await page('Page.captureScreenshot', { format: 'png', fromSurface: true });
      const image = decodePNG(Buffer.from(shot.data, 'base64'));
      assert.equal(image.width, 1440 * ratio);
      // Layout and the compositor round the origin separately. Locate the exact pattern
      // within one CSS pixel of the reported origin. No tolerance on any cell or edge.
      const near = v => [-1, 0, 1].map(offset => Math.round(v) + offset);
      const found = near(box.x).some(x => near(box.y).some(y => compare(image, x, y, pitch)));
      assert.ok(found, 'screen cells at ' + ratio + ' DPR ' + JSON.stringify(box));
      if (playground) {
        const runtime = await evaluate(`(async () => {
          const { SpritePlayer, drawFrame, drawStack } = await import('/src/runtime.js');
          const image = document.getElementById('preview'), frame = { x: 0, y: 0, w: 10, h: 6 };
          const atlas = { frames: { a: { frame } }, animations: { slices: { frames: ['a'] } } };
          const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d');
          const read = () => ({ width: canvas.width, data: [...ctx.getImageData(0, 0, canvas.width, canvas.height).data] });
          new SpritePlayer(canvas, image, atlas, { scale: 3 }).drawFrame('a');
          const player = read();
          canvas.width = 100; canvas.height = 80;
          ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
          drawFrame(ctx, { image, atlas }, 'a', 40, 0, { scale: 3, flipX: true });
          const flipped = read(), after = ctx.getTransform().a;
          const turn = drawFrame(ctx, { image, atlas }, 'a', 12, 12, { rotate: 0.4 });
          const stack = drawStack(ctx, { image, atlas }, 22, 22, { heading: 15 });
          return { player, flipped, after, turn, stack };
        })()`);
        assert.ok(compare(runtime.player, 0, 0, 3));
        assert.ok(compare(runtime.flipped, Math.round(40 * ratio) - pitch * 10, 0, pitch, true), 'flipped frame at ' + ratio);
        assert.equal(runtime.after, ratio);
        assert.equal(runtime.turn.code, 'mixed-size');
        assert.equal(runtime.stack.code, 'mixed-size');
      }
      results.push(ratio + ' DPR → ' + pitch + ' px');
    }
    return results.join(', ');
  } finally { await tab.close(); }
}
