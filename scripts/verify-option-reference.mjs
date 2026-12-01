// Compare the published options with the live CLI and MCP, including defaults a client can observe.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { mcpRequests, runCLI } from './check-cli.mjs';

const dir = await mkdtemp(path.join(await realpath(os.tmpdir()), 'pixelbolt-option-reference-'));
const scene = { format: 'pixelforge-scene', version: 1, name: 'clock', width: 2, height: 2,
  assets: { dot: { version: 1, name: 'dot', width: 1, height: 1, palette: { k: '#123' },
    frames: [{ name: 'one', ops: [{ op: 'pixel', x: 0, y: 0, color: 'k' }] }] } },
  instances: [{ asset: 'dot', at: [0, 0] }] };
const call = (name, args) => ({ method: 'tools/call', params: { name, arguments: args } });

function checkDescriptions(tools) {
  const missing = [];
  function visit(schema, at) {
    for (const [key, child] of Object.entries(schema.properties ?? {})) {
      const field = at + '.' + key;
      if (!child.description?.trim()) missing.push(field);
      visit(child, field);
    }
    if (schema.items) visit(schema.items, at + '[]');
    if (typeof schema.additionalProperties === 'object') visit(schema.additionalProperties, at + '.*');
    for (const child of schema.oneOf ?? []) visit(child, at);
  }
  for (const tool of tools) visit(tool.inputSchema, tool.name);
  assert.deepEqual(missing, [], 'Describe the following named options in tools/list');
}

function forceHelp() {
  const usage = runCLI(['help'], dir).stdout;
  const commands = new Set([...usage.matchAll(/^  pixelbolt ([a-z][a-z-]*)\b/gm)].map(match => match[1]));
  for (const command of commands) {
    if (command === 'help') continue;
    const help = runCLI([command, '--help'], dir);
    assert.equal(help.status, 0, help.stderr);
    const supported = !['validate', 'preview', 'mcp', 'schema', 'share', 'version'].includes(command);
    assert.equal(help.stdout.includes('--force allows overwriting'), supported, command + ' force guidance');
  }
}

async function sceneTime() {
  await writeFile(path.join(dir, 'scene.json'), JSON.stringify(scene));
  const times = [undefined, 0, 0.5, -1, 60000, 60001];
  const [listing, ...calls] = mcpRequests([{ method: 'tools/list', params: {} }, ...times.map(time =>
    call('pixel_scene', { scene, time, scale: 1 }))], dir);
  checkDescriptions(listing.result.tools);
  const declared = listing.result.tools.find(tool => tool.name === 'pixel_scene').inputSchema.properties.time;
  assert.equal(declared.type, 'integer');
  assert.equal(declared.minimum, 0);
  assert.equal(declared.maximum, undefined, 'scene time has no upper limit at 60,000 ms');
  assert.equal(declared.default, 0);
  const help = runCLI(['scene', '--help'], dir);
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /--time whole milliseconds \(0 by default\)/);
  const guide = runCLI(['help', 'guide', 'Sources, scenes and imports'], dir);
  assert.equal(guide.status, 0, guide.stderr);
  assert.match(guide.stdout, /nonnegative whole milliseconds from the start\. It defaults to 0/);
  for (const [i, time] of times.entries()) {
    const file = 'frame-' + i + '.png', args = ['scene', 'scene.json', '--image', file, '--scale', '1'];
    if (time !== undefined) args.push('--time', String(time));
    const cli = runCLI(args, dir), reply = calls[i].result;
    if (time !== undefined && (!Number.isInteger(time) || time < 0)) {
      assert.equal(cli.status, 1);
      assert.match(JSON.parse(cli.stderr).error, /time/);
      assert.equal(reply.isError, true);
      assert.match(reply.content[0].text, /time/);
    } else {
      assert.equal(cli.status, 0, cli.stderr);
      assert.ok(!reply.isError, reply.content[0].text);
      assert.equal(JSON.parse(cli.stdout).time, time ?? 0);
      assert.equal(JSON.parse(reply.content[0].text).time, time ?? 0);
      assert.deepEqual(await readFile(path.join(dir, file)), Buffer.from(reply.content.find(item => item.type === 'image').data, 'base64'));
    }
  }
}

try {
  forceHelp();
  await sceneTime();
  console.log('Scene time agrees across the CLI, MCP schema and rendered output.');
} finally { await rm(dir, { recursive: true, force: true }); }
