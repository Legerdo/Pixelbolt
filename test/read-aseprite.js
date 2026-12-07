// Local format check, independent of the writer's implementation. Read little-endian
// records by their on-disk lengths, expand compressed or linked cels, and retain layer
// order, tag playback and both old RGB and named RGBA palette chunks for comparison.
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';

export function readAseprite(buffer) {
  let pos = 0;
  const bytes = n => {
    const p = pos;
    pos += n;
    assert.ok(pos <= buffer.length);
    return buffer.subarray(p, pos);
  };
  const u8 = () => bytes(1)[0], u16 = () => bytes(2).readUInt16LE(), u32 = () => bytes(4).readUInt32LE();
  const string = () => bytes(u16()).toString('utf8');
  assert.equal(u32(), buffer.length);
  assert.equal(u16(), 0xa5e0);
  const count = u16(), width = u16(), height = u16();
  assert.ok(count && width && height);
  assert.equal(u16(), 32);
  const flags = u32();
  assert.ok(flags & 1);
  bytes(14);
  const colors = u16();
  bytes(94);
  const layers = [], palette = [], tags = [], frames = [];
  for (let i = 0; i < count; i++) {
    const end = pos + u32();
    assert.equal(u16(), 0xf1fa);
    const old = u16(), duration = u16(), cels = [];
    assert.ok(duration > 0);
    bytes(2);
    const n = u32() || old;
    for (let j = 0; j < n; j++) {
      const stop = pos + u32(), type = u16();
      assert.ok(stop >= pos && stop <= end);
      if (type === 0x2004) {
        const bits = u16();
        assert.equal(u16(), 0);
        assert.equal(u16(), 0);
        bytes(4);
        assert.equal(u16(), 0);
        const opacity = u8();
        bytes(3);
        const name = string();
        if (flags & 4) bytes(16);
        layers.push({ name, visible: !!(bits & 1), opacity });
      } else if (type === 0x2005) {
        const index = u16(), x = bytes(2).readInt16LE(), y = bytes(2).readInt16LE(), opacity = u8(), kind = u16();
        assert.ok(index < layers.length && !cels[index]);
        assert.equal(u16(), 0);
        bytes(5);
        if (kind === 1) {
          const link = u16();
          assert.ok(link < i && frames[link].cels[index]);
          cels[index] = { ...frames[link].cels[index], link, x, y, opacity };
        } else {
          assert.ok(kind === 0 || kind === 2);
          const w = u16(), h = u16(), body = bytes(stop - pos), size = w * h * 4;
          assert.ok(size > 0 && size <= 67108864);
          const data = kind === 0 ? body : inflateSync(body, { maxOutputLength: size });
          assert.equal(data.length, size);
          cels[index] = { x, y, w, h, opacity, data };
        }
      } else if (type === 0x2018) {
        const total = u16();
        bytes(8);
        for (let t = 0; t < total; t++) {
          const from = u16(), to = u16(), direction = u8(), repeat = u16();
          assert.ok(from <= to && to < count && direction <= 3);
          bytes(10);
          tags.push({ name: string(), from, to, direction, repeat, loop: repeat === 0 });
        }
      } else if (type === 0x2019) {
        const size = u32(), start = u32(), last = u32();
        assert.ok(start <= last && last < size);
        bytes(8);
        for (let p = start; p <= last; p++) {
          const named = u16() & 1, rgba = [...bytes(4)];
          palette[p] = { rgba, name: named ? string() : '' };
        }
      } else if (type === 4) {
        const packets = u16();
        let p = 0;
        for (let k = 0; k < packets; k++) {
          p += u8();
          const total = u8() || 256;
          for (let c = 0; c < total; c++) palette[p++] = { rgba: [...bytes(3), 255], name: '' };
        }
      } else bytes(stop - pos);
      assert.equal(pos, stop);
    }
    assert.equal(pos, end);
    frames.push({ duration, cels });
  }
  assert.equal(pos, buffer.length);
  if (palette.length) assert.equal(palette.length, colors || 256);
  return { width, height, layers, frames, palette, tags };
}
