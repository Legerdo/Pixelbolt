// Run a public CLI call in the harness's project and capture the actual process result.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../bin/pixelbolt.js', import.meta.url));
export function runCLI(args, cwd, input = '') {
  const child = spawnSync(process.execPath, [cli, ...args], { cwd, input, encoding: 'utf8', windowsHide: true });
  if (child.error) throw child.error;
  assert.equal(child.signal, null, 'the CLI must exit normally');
  return child;
}

// A regression can turn a rejected preview into a live server. Stop it as soon as it announces itself.
export async function rejectedPreview(args, cwd) {
  const child = spawn(process.execPath, [cli, ...args], { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const closed = once(child, 'close');
  let stdout = '', stderr = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; child.kill(); });
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  const [status] = await closed;
  return { status, stdout, stderr };
}
