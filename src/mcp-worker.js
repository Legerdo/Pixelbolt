// A child process supervises one memory-limited tool thread. The protocol lives in its parent.
// Report worker errors over IPC and let an idle thread close its own port before the child exits.
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';

if (isMainThread) {
  // If the actual server disappears, this private child and any nested tool threads must exit too.
  const parentGone = () => process.exit(0);
  process.once('disconnect', parentGone);
  process.once('message', ({ directory, root, version, memoryLimit }) => {
    const thread = new Worker(new URL(import.meta.url), { workerData: { directory, root, version }, resourceLimits: { maxOldGenerationSizeMb: memoryLimit } });
    thread.on('message', reply => { if (process.connected) process.send(reply); });
    thread.on('error', cause => { if (process.connected) process.send({ error: { code: cause.code, message: cause.message } }); });
    thread.once('exit', code => {
      process.exitCode = code;
      process.off('disconnect', parentGone);
      if (process.connected) process.disconnect();
    });
    process.on('message', message => thread.postMessage(message));
  });
} else {
  const { createToolRunner } = await import('./mcp.js');
  const runTool = createToolRunner(workerData);
  parentPort.on('message', async message => {
    if (message === 'close') { parentPort.close(); return; }
    const { name, args, ui } = message;
    parentPort.postMessage({ result: await runTool(name, args, ui) });
  });
  parentPort.postMessage('ready');
}
