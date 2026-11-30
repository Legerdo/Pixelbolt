// Exercise option mistakes through the public CLI and MCP interfaces. Each rejection must name
// the option under test, so a missing file or an unrelated validation failure cannot pass the case.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, realpath, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { encodePNG } from '../src/png.js';
import { runCLI, rejectedPreview, mcpRequest } from './check-cli.mjs';

const dir = await mkdtemp(path.join(await realpath(os.tmpdir()), 'pixelbolt-options-'));
const failures = [];
let count = 0;

async function check(label, verify) {
  count++;
  try { await verify(); }
  catch (error) { failures.push(label + '\n' + error.message); }
}

async function cliError(args, ...details) {
  const reply = args[0] === 'preview' ? await rejectedPreview(args, dir) : runCLI(args, dir);
  assert.equal(reply.status, 1, args.join(' ') + ' returned ' + reply.status);
  assert.equal(reply.stdout, '');
  const problem = JSON.parse(reply.stderr);
  for (const detail of details) assert.ok(problem.error.includes(detail), problem.error);
}

async function cliOptions() {
  const help = runCLI(['help'], dir);
  assert.equal(help.status, 0, help.stderr);
  const commands = new Set([...help.stdout.matchAll(/^  pixelbolt ([a-z][a-z-]*)\b/gm)].map(match => match[1]));
  assert.ok(commands.has('help') && commands.has('render') && commands.has('mcp'));
  for (const command of commands) {
    const foreign = command === 'presets' ? '--port' : '--find';
    await check(command + ' unknown option', () => cliError([command, '--scalle'], '--scalle'));
    await check(command + ' option belonging to another command', () =>
      cliError(command === 'help' ? ['help', foreign] : [command, foreign, '1'], foreign));
    await check(command + ' short option', () => cliError([command, '-f'], '-f', ...(command === 'help' ? [] : ['Unknown option'])));
  }
  await check('init suggests --force and leaves the directory empty', async () => {
    await cliError(['init', '-f'], '-f', '--force', './-f');
    assert.deepEqual(await readdir(dir), []);
  });
  await check('an explicit path still names a file beginning with a dash', async () => {
    const created = runCLI(['init', './-f'], dir);
    assert.equal(created.status, 0, created.stderr);
    const project = JSON.parse(await readFile(path.join(dir, '-f'), 'utf8'));
    const valid = runCLI(['validate', '-'], dir, JSON.stringify(project));
    assert.equal(valid.status, 0, valid.stderr);
  });
  await check('CLI presence flag with a value', () => cliError(['init', '--force=false'], '--force=false'));
}

const project = { version: 1, name: 'dot', width: 2, height: 2, palette: { k: '#234' },
  frames: [{ name: 'one', ops: [{ op: 'pixel', x: 0, y: 0, color: 'k' }] }] };
const scene = { format: 'pixelforge-scene', version: 1, name: 'room', width: 4, height: 4,
  assets: { dot: project }, instances: [{ asset: 'dot', at: [0, 0] }] };
const inputs = {
  pixel_help: {}, pixel_validate: { project }, pixel_inspect: { project }, pixel_render: { project },
  pixel_patch: { project, changes: [{ set: 'frames[one].duration', value: 120 }] },
  pixel_compile: { preset: 'coin' }, pixel_scene: { scene },
  pixel_import: { data: Buffer.from(encodePNG(Uint8Array.of(34, 51, 68, 255), 1, 1)).toString('base64') }
};

function call(name, args) {
  return mcpRequest('tools/call', { name, arguments: args }, dir);
}

function toolError(name, args, key) {
  const reply = call(name, args);
  assert.equal(reply.error, undefined, JSON.stringify(reply.error));
  assert.equal(reply.result?.isError, true, name + ' accepted ' + key);
  const problem = JSON.parse(reply.result.content[0].text);
  assert.ok(problem.path === key || problem.path?.endsWith('.' + key), 'expected ' + key + ': ' + problem.error);
}

async function mcpOptions() {
  const tools = mcpRequest('tools/list', {}, dir).result.tools;
  assert.deepEqual(tools.map(tool => tool.name).sort(), Object.keys(inputs).sort(), 'provide a valid control for every tool');
  for (const { name, inputSchema } of tools) {
    await check(name + ' valid control', () => {
      const reply = call(name, inputs[name]);
      assert.equal(reply.error, undefined, JSON.stringify(reply.error));
      assert.ok(reply.result?.content.length && !reply.result.isError, reply.result?.content[0]?.text);
    });
    await check(name + ' unknown option', () => {
      const reply = call(name, { ...inputs[name], scalle: 2 });
      assert.equal(reply.error?.code, -32602);
      assert.ok(reply.error.message.includes('scalle'), reply.error.message);
    });
    if (inputSchema.properties.gif?.additionalProperties === false) {
      await check(name + ' misspelled GIF scale', () => toolError(name, { ...inputs[name], gif: { scle: 2 } }, 'gif.scle'));
    }
    if (name === 'pixel_scene') {
      await check('scene GIF refuses a sheet option', () => toolError(name, { ...inputs[name], gif: { sheet: true } }, 'gif.sheet'));
      await check('scene GIF uses the requested scale', () => {
        const reply = call(name, { ...inputs[name], gif: { scale: 2 } });
        assert.equal(reply.result?.isError, undefined, reply.result?.content[0]?.text);
        const { gif } = JSON.parse(reply.result.content[0].text);
        assert.deepEqual([gif.width, gif.height], [scene.width * 2, scene.height * 2]);
      });
    }
    for (const [key, schema] of Object.entries(inputSchema.properties)) {
      if (schema.type === 'boolean') await check(name + ' ' + key + ' as text', () =>
        toolError(name, { ...inputs[name], [key]: 'true' }, key));
    }
  }
}

try {
  await cliOptions();
  await mcpOptions();
  if (failures.length) {
    process.stderr.write(failures.join('\n\n') + '\n');
    process.exitCode = 1;
  }
  console.log((count - failures.length) + ' of ' + count + ' strict option cases passed.');
} finally {
  await rm(dir, { recursive: true, force: true });
}
