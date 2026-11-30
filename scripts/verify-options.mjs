// Exercise option mistakes through the public CLI and MCP interfaces. Each rejection must name
// the option under test, so a missing file or an unrelated validation failure cannot pass the case.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, realpath, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { runCLI, rejectedPreview } from './check-cli.mjs';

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

try {
  await cliOptions();
  if (failures.length) {
    process.stderr.write(failures.join('\n\n') + '\n');
    process.exitCode = 1;
  }
  console.log((count - failures.length) + ' of ' + count + ' strict option cases passed.');
} finally {
  await rm(dir, { recursive: true, force: true });
}
