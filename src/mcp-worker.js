// The MCP server's tool calls run here, in a worker thread, so the server can stop a call that takes too long or runs
// out of memory without stopping itself (see createToolHost in mcp.js). The first message says the worker is ready;
// after that, a call receives its result and a close message lets the idle worker exit normally.
import { parentPort, workerData } from 'node:worker_threads';
import { createToolRunner } from './mcp.js';

const runTool = createToolRunner(workerData);
parentPort.on('message', async message => {
  if (message === 'close') { parentPort.close(); return; }
  const { name, args, ui } = message;
  parentPort.postMessage(await runTool(name, args, ui));
});
parentPort.postMessage('ready');
