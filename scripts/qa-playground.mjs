// Real browser recovery cases for the published playground. Serve the site's own modules and the tested package's
// engine on loopback. Every readable path is named here and the fixture accepts only GET.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { REFUSED_PORTS } from '../src/server.js';
import { shareLink } from '../src/share.js';

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
async function playgroundServer(root, app) {
  const routes = new Map();
  for (const name of ['index.html', 'app.js', 'lib.js', 'png.js', 'render.js', 'share.js', 'worker.js', 'playground.css', 'examples.json']) {
    routes.set('/playground/' + (name === 'index.html' ? '' : name), path.join(root, 'playground', name));
  }
  const modules = 'authoring autotile bodies cloth constraints core craft electric fluid fluid-bodies fluid-grid fluid-heat fluid-render fluid-solvers fluid-source font fx gif inspect light motions pose-geometry recipe scene shapes slopes stack stack-facets stack-paths terrain territory wave';
  for (const name of modules.split(' ')) routes.set('/src/' + name + '.js', path.join(app, 'src', name + '.js'));
  routes.set('/examples/forest-spirit.json', path.join(app, 'examples/forest-spirit.json'));
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (req.method !== 'GET') { res.writeHead(405).end(); return; }
    if (url.pathname === '/away') { res.writeHead(200, { 'Content-Type': 'text/html' }).end('<title>Another page</title><link rel="icon" href="data:,">'); return; }
    const file = routes.get(url.pathname);
    if (!file) { res.writeHead(404).end(); return; }
    try { const content = await readFile(file); res.writeHead(200, { 'Content-Type': types[path.extname(file)] }).end(content); }
    catch { res.writeHead(500).end(); }
  });
  for (;;) {
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', () => { server.off('error', reject); resolve(); }); });
    if (!REFUSED_PORTS.has(server.address().port)) break;
    await new Promise(resolve => server.close(resolve));
  }
  return { origin: 'http://127.0.0.1:' + server.address().port, close: () => { server.closeAllConnections(); server.close(); } };
}

export async function walkPlayground({ check, openPage, root, app, origins }) {
  const site = await playgroundServer(root, app);
  origins.push(site.origin);
  const url = site.origin + '/playground/?engine=/src/';
  const { version } = JSON.parse(await readFile(path.join(app, 'package.json'), 'utf8'));
  const rendered = "document.body.dataset.state === 'ready' && !document.querySelector('#export-frame').disabled";
  try {
    await check('the playground restores an interrupted first example from the browser history', async () => {
      const page = await openPage();
      try {
        await page.page('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
          const send = Worker.prototype.postMessage;
          Worker.prototype.postMessage = function(message, ...rest) {
            if (message.type === 'example' && !sessionStorage.heldExample) {
              sessionStorage.heldExample = message.file;
              window.heldExample = true;
              return;
            }
            return send.call(this, message, ...rest);
          };
        })()` });
        await page.goto(url);
        await page.until('window.heldExample', 'the first example to reach the worker');
        assert.equal(await page.evaluate("document.querySelector('#recipe').value"), '');
        await page.goto(site.origin + '/away');
        await page.evaluate('history.back()');
        await page.until(rendered, 'Back to finish the first example');
        assert.equal(await page.evaluate("JSON.parse(document.querySelector('#recipe').value).name"), 'forest-spirit');
        // Some browser builds load a fresh document on Back. Also exercise the persisted transition on this document.
        await page.evaluate(`(() => {
          sessionStorage.removeItem('heldExample'); window.heldExample = false;
          const menu = document.querySelector('#examples'); menu.value = 'forest-spirit.json'; menu.dispatchEvent(new Event('change'));
        })()`);
        await page.until('window.heldExample', 'the selected example to reach the worker');
        await page.evaluate("window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })); window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))");
        await page.until(rendered, 'the persisted tab to finish its selected example');
      } finally { await page.close(); }
    });
    await check('switching a replay to the pinned engine keeps its recipe, query and history entry across reload', async () => {
      const page = await openPage();
      try {
        const recipe = JSON.parse(await readFile(path.join(app, 'examples/forest-spirit.json'), 'utf8'));
        const old = version === '0.9.0' ? '0.9.1' : '0.9.0';
        const link = await shareLink(recipe, old, { base: url });
        await page.goto(link);
        await page.until(rendered, 'the versioned link to draw');
        const before = await page.evaluate("({ entries: history.length, recipe: document.querySelector('#recipe').value, digest: document.body.dataset.digest })");
        await page.click('#use-pin');
        await page.until(rendered, 'the pinned render to finish');
        const address = new URL(await page.evaluate('location.href'));
        assert.equal(address.search, new URL(url).search);
        assert.equal(new URLSearchParams(address.hash.slice(1)).get('v'), version);
        assert.equal(new URLSearchParams(address.hash.slice(1)).get('r'), new URLSearchParams(new URL(link).hash.slice(1)).get('r'));
        await page.reload();
        await page.until(rendered, 'the pinned version to reopen');
        assert.equal(await page.evaluate("document.querySelector('#recipe').value"), before.recipe);
        assert.equal(await page.evaluate('document.body.dataset.digest'), before.digest);
        assert.equal(await page.evaluate('history.length'), before.entries);
        assert.ok(await page.evaluate("document.querySelector('#engine-version').textContent.includes(" + JSON.stringify(version) + ")"));
      } finally { await page.close(); }
    });
  } finally { site.close(); }
}
