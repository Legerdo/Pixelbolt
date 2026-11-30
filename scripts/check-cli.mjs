// Run a public CLI call in the harness's project and capture the actual process result.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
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

export function mcpRequest(method, params, cwd) {
  const messages = [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'interface-check', version: '1' } } },
    { jsonrpc: '2.0', id: 2, method, params }
  ];
  const child = runCLI(['mcp', '--root', cwd, '--out', path.join(cwd, 'output')], cwd, messages.map(line => JSON.stringify(line)).join('\n') + '\n');
  assert.equal(child.status, 0, child.stderr);
  assert.equal(child.stderr, '');
  const replies = child.stdout.trim().split(/\r?\n/).map(line => JSON.parse(line));
  assert.equal(replies.find(reply => reply.id === 1)?.result?.protocolVersion, '2025-11-25');
  const reply = replies.find(reply => reply.id === 2);
  assert.ok(reply, method + ' must get a response');
  return reply;
}
