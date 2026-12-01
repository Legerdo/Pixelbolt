import test from 'node:test';
import childProcess from 'node:child_process';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { PassThrough } from 'node:stream';
import os from 'node:os';
import path from 'node:path';
import { startMCP } from '../src/mcp.js';

const temp = async (t, label) => {
  const base = path.resolve(os.tmpdir()), dir = await mkdtemp(path.join(base, `pixelbolt-${label}-`));
  t.after(async () => { assert.ok(dir.startsWith(base + path.sep)); await rm(dir, { recursive: true, force: true }); });
  return dir;
};
// A client that keeps every message the server sends, so a test can show that a request was never answered.
function session(options) {
  const input = new PassThrough(), output = new PassThrough(), received = [], waiting = new Map(); let buffer = '', next = 0;
  output.on('data', chunk => { buffer += chunk; for (let end; (end = buffer.indexOf('\n')) !== -1; buffer = buffer.slice(end + 1)) { const message = JSON.parse(buffer.slice(0, end)); received.push(message); waiting.get(message.id)?.(message); } });
  const running = startMCP({ input, output, ...options });
  const send = message => input.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
  const request = (method, params) => { const id = ++next, answered = new Promise(resolve => waiting.set(id, resolve)); send({ id, method, params }); return { id, answered }; };
  const call = (name, args) => request('tools/call', { name, arguments: args });
  const cancel = requestId => send({ method: 'notifications/cancelled', params: { requestId, reason: 'no longer needed' } });
  const init = () => request('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  return { received, request, call, cancel, init, end: async () => { input.end(); await running; } };
}
const strip = { version: 1, name: 'strip', width: 4, height: 2, palette: { k: '#000' }, frames: [{ name: 'a', ops: [{ op: 'pixel', x: 3, y: 1, color: 'k' }] }, { name: 'b', duration: 90 }] };
const info = reply => JSON.parse(reply.result.content[0].text);

test('MCP rejects malformed method params at the request boundary, including ping', async t => {
  const mcp = session({ directory: await temp(t, 'param-types') });
  t.after(mcp.end);
  await mcp.init().answered;
  for (const method of ['tools/list', 'ping', 'tools/call', 'server/discover']) {
    for (const params of [37, 'options', false, null, []]) {
      const { id, answered } = mcp.request(method, params);
      const reply = await answered;
      assert.equal(reply.id, id);
      assert.equal(reply.error?.code, -32602, method);
      assert.match(reply.error.message, /params.*object/i);
      assert.equal(Object.hasOwn(reply, 'result'), false);
    }
  }
  assert.deepEqual((await mcp.request('ping', {}).answered).result, {});
  assert.deepEqual((await mcp.request('ping').answered).result, {});
});

// Observe the production child, including the order in which it exits and its replacement starts.
function watchWorkers(t, onStart) {
  const workers = [], fork = childProcess.fork;
  t.mock.method(childProcess, 'fork', (...args) => {
    const child = fork(...args);
    workers.push(child);
    onStart?.(child);
    return child;
  });
  return workers;
}

test('closing a client after a completed call lets its isolated tool worker exit normally', async t => {
  const workers = watchWorkers(t), mcp = session({ directory: await temp(t, 'idle-exit') });
  t.after(mcp.end);
  await mcp.init().answered;
  assert.equal(info(await mcp.call('pixel_validate', { project: strip }).answered).ok, true);
  assert.equal(workers.length, 1, 'a native worker failure must be isolated from the MCP process');
  assert.notEqual(workers[0].pid, process.pid);
  await mcp.end();
  assert.equal(workers[0].exitCode, 0);
  assert.equal(workers[0].signalCode, null);
});

test('losing an active tool process returns a diagnostic and the next call gets a fresh worker', async t => {
  let interrupt = true;
  const workers = watchWorkers(t, child => {
    const send = child.send.bind(child);
    t.mock.method(child, 'send', (message, ...args) => {
      if (message.name === 'pixel_validate' && interrupt) {
        interrupt = false;
        child.kill();
        return true;
      }
      return send(message, ...args);
    });
  });
  const mcp = session({ directory: await temp(t, 'worker-exit') });
  t.after(mcp.end);
  await mcp.init().answered;
  const ended = await mcp.call('pixel_validate', { project: strip }).answered;
  assert.equal(ended.result.isError, true);
  assert.match(info(ended).error, /pixel_validate.*(?:exit code|signal)/i);
  assert.deepEqual((await mcp.request('ping').answered).result, {});
  assert.equal(info(await mcp.call('pixel_validate', { project: strip }).answered).ok, true);
  assert.equal(workers.length, 2);
  assert.notEqual(workers[0].pid, workers[1].pid);
});

// Hold the first ordinary call at the worker IPC boundary. The server has dispatched it and owns
// its cancellation signal. The test decides exactly when the worker is allowed to answer.
function holdCall(t) {
  let entered, deliver;
  const started = new Promise(resolve => { entered = resolve; });
  const calls = [];
  watchWorkers(t, child => {
    const send = child.send.bind(child);
    t.mock.method(child, 'send', (message, ...args) => {
      if (message.name) {
        calls.push(message.name);
        if (calls.length === 1) {
          deliver = () => { if (child.connected) send(message, ...args); };
          entered(child);
          return true;
        }
      }
      return send(message, ...args);
    });
  });
  return { started, calls, release() { const pending = deliver; deliver = undefined; pending?.(); } };
}

test('only ping and cancellation bypass an outstanding tool request', async t => {
  const hold = holdCall(t), mcp = session({ directory: await temp(t, 'cancel') });
  t.after(async () => { hold.release(); await mcp.end(); });
  await mcp.init().answered;
  const active = mcp.call('pixel_validate', { project: strip });
  const child = await hold.started;
  const queued = mcp.call('pixel_validate', { project: strip }), list = mcp.request('tools/list'), missing = mcp.request('unknown-method');
  const ping = mcp.request('ping');
  assert.deepEqual((await ping.answered).result, {});
  assert.deepEqual(mcp.received.slice(1).map(reply => reply.id), [ping.id]);
  mcp.cancel(queued.id); mcp.cancel(active.id);
  const next = mcp.call('pixel_validate', { project: strip });
  assert.equal(info(await next.answered).ok, true);
  assert.ok((await list.answered).result.tools.length);
  assert.equal((await missing.answered).error.code, -32601);
  assert.deepEqual(mcp.received.slice(1).map(reply => reply.id), [ping.id, list.id, missing.id, next.id]);
  assert.deepEqual(hold.calls, ['pixel_validate', 'pixel_validate'], 'a cancelled queued job was never sent to a worker');
  assert.ok(child.exitCode !== null || child.signalCode !== null, 'the cancelled worker exited before its replacement answered');
});

test('an unknown MCP tool names the requested spelling and points to a tool the client can discover', async t => {
  const mcp = session({ directory: await temp(t, 'tool-spelling') });
  t.after(() => mcp.end());
  await mcp.init().answered;
  const typo = (await mcp.call('pixel_rendr', {}).answered).error;
  assert.equal(typo.code, -32602);
  assert.match(typo.message, /"pixel_rendr".*"pixel_render"/);
  const other = (await mcp.call('absent', {}).answered).error;
  assert.equal(other.code, -32602);
  assert.match(other.message, /"absent".*tools\/list/);
  const response = await mcp.request('tools/list').answered;
  assert.ok(response.result.tools.some(tool => tool.name === 'pixel_render'));
});

test('MCP ignores cancelling initialize, an unknown request or one already answered', async t => {
  const dir = await temp(t, 'cancel-ignored'), mcp = session({ directory: dir });
  t.after(mcp.end);
  try {
    const init = mcp.init(); mcp.cancel(init.id);
    assert.equal((await init.answered).result.serverInfo.name, 'pixelbolt');
    mcp.cancel(999); mcp.cancel('unknown');
    const done = mcp.call('pixel_validate', { project: strip });
    assert.equal(info(await done.answered).ok, true);
    mcp.cancel(done.id);
    assert.deepEqual((await mcp.request('ping').answered).result, {});
    assert.equal(info(await mcp.call('pixel_validate', { project: strip }).answered).ok, true);
    assert.equal(mcp.received.filter(message => message.id === done.id).length, 1);
  } finally { await mcp.end(); }
});

test('MCP answers every request queued behind a long call, in order, past the point where it stops reading', async t => {
  const hold = holdCall(t), mcp = session({ directory: await temp(t, 'queue') });
  t.after(async () => { hold.release(); await mcp.end(); });
  await mcp.init().answered;
  const first = mcp.call('pixel_validate', { project: strip });
  await hold.started;
  // More requests than the server holds before it pauses reading; the rest wait in the pipe.
  const many = Array.from({ length: 300 }, () => mcp.call('no_such_tool', {}));
  hold.release();
  const replies = await Promise.all(many.map(request => request.answered));
  assert.ok(replies.every(reply => reply.error?.code === -32602 && reply.error.message.includes('"no_such_tool"') && reply.error.message.includes('tools/list')));
  const ids = new Set(many.map(request => request.id));
  assert.deepEqual(mcp.received.filter(message => ids.has(message.id)).map(message => message.id), many.map(request => request.id));
  assert.equal(info(await first.answered).ok, true);
  assert.deepEqual(hold.calls, ['pixel_validate']);
});
