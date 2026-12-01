// Wire transcripts include unsolicited replies and notifications. End the input on every path so a
// failed assertion cannot leave the server waiting for its client or an idle tool worker behind.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startMCP } from '../src/mcp.js';

const rpc = (id, method, params) => ({ jsonrpc: '2.0', id, method, params });
const notification = (method, params) => ({ jsonrpc: '2.0', method, params });
const init = protocolVersion => rpc('init', 'initialize', { protocolVersion, capabilities: {}, clientInfo: { name: 'client', version: '1' } });
const ping = id => rpc(id, 'ping');

async function transcript(t, messages, options) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pixelbolt-wire-'));
  const input = new PassThrough(), output = new PassThrough();
  let text = '';
  output.setEncoding('utf8').on('data', chunk => { text += chunk; });
  const running = startMCP({ input, output, root, directory: root, ...options });
  t.after(async () => { input.end(); try { await running; } finally { await rm(root, { recursive: true, force: true }); } });
  input.end(messages.map(message => typeof message === 'string' ? message : JSON.stringify(message)).join('\n') + '\n');
  await running;
  return text.trim() ? text.trim().split('\n').map(line => JSON.parse(line)) : [];
}

const legacy = ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25'];
const stateless = '2026-07-28';
const meta = { 'io.modelcontextprotocol/protocolVersion': stateless, 'io.modelcontextprotocol/clientCapabilities': {} };
const dot = { version: 1, name: 'wire-dot', width: 2, height: 2, palette: { ink: '#024' },
  frames: [{ name: 'pose', ops: [{ op: 'pixel', x: 0, y: 0, color: 'ink' }] }] };

test('the conformance cases cover every version advertised by stateless discovery', async t => {
  const [reply] = await transcript(t, [rpc('versions', 'server/discover', { _meta: meta })]);
  assert.equal(reply.result.resultType, 'complete');
  assert.deepEqual([...reply.result.supportedVersions].sort(), [...legacy, stateless]);
});

for (const version of [...legacy, stateless]) test(`MCP ${version} lists tools, runs a recipe and identifies its nested error`, async t => {
  const modern = version === stateless;
  const request = (id, method, params = {}) => rpc(id, method, modern ? { ...params, _meta: meta } : params);
  const bad = structuredClone(dot);
  bad.frames[0].ops[0].x = 'left';
  const replies = await transcript(t, [...(modern ? [] : [init(version), notification('notifications/initialized')]),
    request('list', 'tools/list'), request(7, 'tools/call', { name: 'pixel_validate', arguments: { project: dot } }),
    request(8, 'tools/call', { name: 'pixel_validate', arguments: { project: bad } })]);
  const result = new Map(replies.map(reply => {
    assert.equal(reply.jsonrpc, '2.0');
    assert.ok(Object.hasOwn(reply, 'result') && !Object.hasOwn(reply, 'error'));
    assert.equal(reply.result.resultType, modern ? 'complete' : undefined);
    return [reply.id, reply.result];
  }));
  assert.equal(result.size, modern ? 3 : 4);
  if (!modern) assert.equal(result.get('init').protocolVersion, version);
  assert.ok(result.get('list').tools.some(tool => tool.name === 'pixel_validate'));
  const good = JSON.parse(result.get(7).content[0].text);
  assert.equal(good.ok, true);
  assert.match(good.revision, /^[a-f0-9]{12}$/);
  assert.equal(result.get(8).isError, true);
  assert.match(JSON.parse(result.get(8).content[0].text).path, /frames\[0\]\.ops\[0\]\.x$/);
});

test('malformed lines and envelopes get one error each and the next ordinary request succeeds', async t => {
  const replies = await transcript(t, ['{', 'null', rpc(false, 'ping'), { jsonrpc: '2.0', id: 8, method: 5 },
    notification('notifications/initialized'), ping('next')]);
  assert.equal(replies.length, 5);
  const errors = replies.filter(reply => reply.error);
  assert.deepEqual(errors.map(reply => reply.error.code), [-32700, -32600, -32600, -32600]);
  assert.ok(errors.every(reply => reply.id === null && !Object.hasOwn(reply, 'result')));
  assert.deepEqual(replies.find(reply => reply.id === 'next').result, {});
});

test('a request ID is text or a whole number in every negotiated version', async t => {
  for (const version of ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25']) {
    const replies = await transcript(t, [init(version), ping(1.5), ping(0), ping('1.5')]);
    const invalid = replies.find(reply => reply.id === null);
    assert.equal(invalid?.error?.code, -32600, version);
    assert.match(invalid.error.message, /id.*integer|string.*id/i);
    assert.deepEqual(replies.find(reply => reply.id === 0).result, {});
    assert.deepEqual(replies.find(reply => reply.id === '1.5').result, {});
  }
  const params = { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} } };
  const replies = await transcript(t, [rpc(2.5, 'ping', params), rpc(2, 'ping', params)]);
  assert.equal(replies.find(reply => reply.id === null).error.code, -32600);
  assert.equal(replies.find(reply => reply.id === 2).result.resultType, 'complete');
});

test('an explicit null tool argument object is refused, but optional arguments can be omitted', async t => {
  const replies = await transcript(t, [init('2025-11-25'), rpc(1, 'tools/call', { name: 'pixel_help', arguments: null }),
    rpc(2, 'tools/call', { name: 'pixel_help' }), rpc(3, 'tools/call', { name: 'pixel_help', arguments: {} })]);
  const rejected = replies.find(reply => reply.id === 1);
  assert.equal(rejected.error?.code, -32602);
  assert.match(rejected.error.message, /arguments.*object/i);
  const omitted = replies.find(reply => reply.id === 2);
  assert.ok(omitted.result.content[0].text.length > 0);
  assert.deepEqual(replies.find(reply => reply.id === 3).result, omitted.result);
});

test('declared initialize fields are checked before settling a session, with a valid retry', async t => {
  const fields = [[{ capabilities: [] }, 'capabilities'], [{ capabilities: false }, 'capabilities'],
    [{ clientInfo: null }, 'clientInfo'], [{ clientInfo: { version: '1' } }, 'clientInfo.name'],
    [{ clientInfo: { name: 'client', version: 1 } }, 'clientInfo.version']];
  const requests = fields.map(([extra], id) => rpc(id, 'initialize', { protocolVersion: '2025-03-26', ...extra }));
  const replies = await transcript(t, [...requests, rpc('gate', 'tools/list'), init('2025-06-18'), rpc('ready', 'tools/list')]);
  for (const [id, [, field]] of fields.entries()) {
    const reply = replies.find(reply => reply.id === id);
    assert.equal(reply.error?.code, -32602, field);
    assert.ok(reply.error.message.includes(field), reply.error.message);
  }
  assert.equal(replies.find(reply => reply.id === 'gate').error.code, -32000);
  assert.equal(replies.find(reply => reply.id === 'init').result.protocolVersion, '2025-06-18');
  assert.ok(replies.find(reply => reply.id === 'ready').result.tools.length);
});

test('the March 2025 session receives batches, including mixed errors and notifications', async t => {
  const march = init('2025-03-26');
  const requests = [rpc(41, 'ping'), notification('notifications/initialized'), rpc('42', 'ping'),
    rpc(43, 'unknown-method'), [], rpc(44, 'ping', 5), rpc(45, 'initialize', march.params)];
  const replies = await transcript(t, [march, requests, [notification('notifications/initialized')], [], ping('end')]);
  assert.equal(replies.find(reply => reply.id === 'init').result.protocolVersion, '2025-03-26');
  const batch = replies.find(Array.isArray);
  assert.ok(batch, 'a batch of requests has one array response');
  assert.equal(batch.length, 6);
  const byId = new Map(batch.map(reply => [reply.id, reply]));
  assert.deepEqual(byId.get(41).result, {});
  assert.deepEqual(byId.get('42').result, {});
  assert.equal(byId.get(43).error.code, -32601);
  assert.equal(byId.get(null).error.code, -32600);
  assert.equal(byId.get(44).error.code, -32602);
  assert.equal(byId.get(45).error.code, -32600);
  assert.match(byId.get(45).error.message, /initialize.*batch/i);
  assert.equal(replies.length, 4, 'an all-notification batch has no reply');
  assert.equal(replies.find(reply => reply.id === null).error.code, -32600, 'an empty batch is a single invalid request');
  assert.deepEqual(replies.find(reply => reply.id === 'end').result, {});
});

test('batch support follows the negotiated version, and initialize itself is sent separately', async t => {
  for (const version of ['2024-11-05', '2025-06-18', '2025-11-25']) {
    const [initialized, refused] = await transcript(t, [init(version), [ping(1), ping(2)]]);
    assert.equal(initialized.result.protocolVersion, version);
    assert.equal(refused.error.code, -32600);
    assert.equal(refused.id, null);
  }
  const [refused, gate] = await transcript(t, [[init('2025-03-26')], rpc(2, 'tools/list')]);
  assert.equal(refused.error.code, -32600);
  assert.equal(gate.error.code, -32000);
});

test('a March batch can cancel a waiting member without suppressing the other replies', async t => {
  const batch = [rpc('cancel-me', 'tools/list'), notification('notifications/cancelled', { requestId: 'cancel-me' }),
    notification('initialize'), ping('still-running'), rpc(3, 'tools/list')];
  const [initialized, replies] = await transcript(t, [init('2025-03-26'), batch]);
  assert.equal(initialized.result.protocolVersion, '2025-03-26');
  assert.deepEqual(replies.map(reply => reply.id), ['still-running', 3]);
  assert.ok(replies[1].result.tools.some(tool => tool.name === 'pixel_help'));
});

test('the March batch limit accepts its boundary and refuses a larger group before doing any work', async t => {
  const notifications = Array.from({ length: 255 }, () => notification('notifications/initialized'));
  const full = [...notifications, ping(256)];
  const [, accepted, refused] = await transcript(t, [init('2025-03-26'), full, [...full, ping(257)]]);
  assert.deepEqual(accepted, [{ jsonrpc: '2.0', id: 256, result: {} }]);
  assert.equal(refused.id, null);
  assert.equal(refused.error.code, -32600);
  assert.match(refused.error.message, /split.*256/i);
});
