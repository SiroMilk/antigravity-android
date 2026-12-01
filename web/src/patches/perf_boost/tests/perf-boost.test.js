'use strict';

// Real Chromium DOM tests, no npm packages. Run: node --test <this file>.
// Regressions caught: duplicate installs, editing/streaming containment, busy
// loops with HUD off, incorrect command dispatch, clipboard errors, lost prefs.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { spawn } = require('node:child_process');

const dir = path.resolve(__dirname, '..');
const web = path.resolve(dir, '../../..');
const fragments = ['config.js', 'ui.js', 'optimizer.js', 'hud.js',
  'command-palette.js', 'install.js', 'public-api.js'];
const bundle = '(function(){\n' + fragments.map(name => {
  const file = path.join(dir, name);
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
}).join('\n') + '\n})();';

function fixture(query) {
  const old = query.includes('legacy');
  const denied = query.includes('no-storage');
  const long = 'A historical response with enough text to benefit from containment. '.repeat(45);
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
    <link rel="stylesheet" href="/perf_boost.css"><style>
    body { margin: 0; font: 16px sans-serif; } main { height: 450px; overflow-y: auto; }
    article { display: block; padding: 12px; } pre { white-space: pre-wrap; }
    </style><script>
    ${old ? 'CSS.supports = function () { return false; };' : ''}
    ${denied ? 'Object.defineProperty(window, "localStorage", {get: function () { throw new Error("denied"); }});' : ''}
    ${query.includes('no-pointer') ? 'window.PointerEvent=undefined; window.requestIdleCallback=undefined; window.cancelIdleCallback=undefined;' : ''}
    window.__testRafs = new Set();
    var nativeRaf = window.requestAnimationFrame.bind(window);
    var nativeCancel = window.cancelAnimationFrame.bind(window);
    window.requestAnimationFrame = function (fn) {
      var id = nativeRaf(function(t) { window.__testRafs.delete(id); fn(t); });
      window.__testRafs.add(id); return id;
    };
    window.cancelAnimationFrame = function (id) { window.__testRafs.delete(id); nativeCancel(id); };
    </script></head><body>
    <main data-testid="conversation-view" id="chat"><div style="height:10000px"></div>
      <article role="article" aria-label="Agent response" id="past">${long}<pre><code>old code</code></pre></article>
      <div data-turn-content="latest" id="latest"><article role="article" aria-label="Agent response" id="live">${long}<pre><code>last code\nconst answer = 42;</code></pre></article></div>
      <article class="message-row" id="editable"><div contenteditable="true">${long}</div></article>
      <article class="message-row" id="short">Short.</article>
      <textarea id="composer" aria-label="Message"></textarea>
    </main>
    <script>window.__beforeScrollHeight = document.getElementById('chat').scrollHeight;</script>
    <script src="/bundle.js"></script></body></html>`;
}

async function connect(url) {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  let next = 0;
  const pending = new Map();
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    if (!pending.has(message.id)) return;
    const { resolve, reject, timer } = pending.get(message.id);
    pending.delete(message.id);
    clearTimeout(timer);
    if (message.error) reject(new Error(JSON.stringify(message.error)));
    else resolve(message.result);
  });
  return {
    close() { socket.close(); },
    send(method, params = {}) {
      return new Promise((resolve, reject) => {
        const id = ++next;
        const timer = setTimeout(() => {
          pending.delete(id); reject(new Error('CDP timeout: ' + method));
        }, 15000);
        pending.set(id, { resolve, reject, timer });
        socket.send(JSON.stringify({ id, method, params }));
      });
    }
  };
}

test('Performance Boost browser contracts', { timeout: 60000 }, async t => {
  const server = http.createServer((req, res) => {
    if (req.url === '/bundle.js') {
      res.setHeader('Content-Type', 'text/javascript'); res.end(bundle);
    } else if (req.url === '/perf_boost.css') {
      res.setHeader('Content-Type', 'text/css');
      const file = path.join(web, 'perf_boost.css');
      res.end(fs.existsSync(file) ? fs.readFileSync(file) : '');
    } else {
      res.setHeader('Content-Type', 'text/html'); res.end(fixture(req.url));
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-perf-test-'));
  const chrome = spawn(process.env.CHROME_BIN || '/data/data/com.termux/files/usr/lib/chromium/chrome', [
    '--headless', '--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu',
    '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0',
    '--user-data-dir=' + profile, 'about:blank'
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  t.after(async () => {
    if (chrome.exitCode === null) {
      const stopped = new Promise(resolve => chrome.once('exit', resolve));
      chrome.kill('SIGTERM'); await stopped;
    }
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const debugUrl = await new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(new Error('Chromium startup timeout: ' + output.slice(-1500))), 15000);
    chrome.once('error', error => { clearTimeout(timer); reject(error); });
    chrome.once('exit', code => { clearTimeout(timer); reject(new Error('Chromium exit ' + code + ': ' + output.slice(-1500))); });
    chrome.stderr.on('data', chunk => {
      output += chunk.toString();
      const match = output.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) { clearTimeout(timer); resolve(match[1]); }
    });
  });
  const debugOrigin = debugUrl.replace('ws:', 'http:').split('/devtools/')[0];
  const target = await (await fetch(debugOrigin + '/json/new?' + encodeURIComponent(origin), { method: 'PUT' })).json();
  const client = await connect(target.webSocketDebuggerUrl);
  t.after(() => client.close());
  async function evaluate(expression) {
    const result = await client.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    assert.ok(!result.exceptionDetails, JSON.stringify(result.exceptionDetails));
    return result.result.value;
  }
  async function waitFor(expression) {
    return evaluate(`new Promise((resolve,reject) => {
      var start=performance.now();
      function check(){
        if (${expression}) return resolve(true);
        if (performance.now()-start>5000) return reject(new Error('Timed out waiting for browser state'));
        setTimeout(check,25);
      }
      check();
    })`);
  }
  async function page(query = '') {
    await client.send('Page.navigate', { url: origin + '/' + query });
    // Resolve in the new execution context; Page.navigate completes before load.
    await evaluate(`new Promise(resolve => {
      if (document.readyState === 'complete') resolve();
      else window.addEventListener('load', () => resolve(), {once:true});
    })`);
    return evaluate(`new Promise(resolve => setTimeout(resolve, 1000))`);
  }
  await page();
  const installed = await evaluate('typeof window.AgyPerfBoost');
  assert.equal(installed, 'object', 'bundle must install AgyPerfBoost');

  await t.test('HUD is opt-in and installation is idempotent', async () => {
    const before = await evaluate(`({hud:AgyPerfBoost.getStats().hudEnabled,
      rafs:__testRafs.size, orbs:document.querySelectorAll('#agy-perf-orb').length})`);
    assert.deepEqual(before, { hud: false, rafs: 0, orbs: 1 });
    await evaluate(bundle);
    assert.equal(await evaluate('document.querySelectorAll("#agy-perf-orb").length'), 1);
  });
  await t.test('only long, historical, non-editable blocks are contained', async () => {
    const result = await evaluate(`['past','live','editable','short'].map(id =>
      document.getElementById(id).hasAttribute('data-agy-perf-block'))`);
    assert.deepEqual(result, [true, false, false, false]);
    assert.equal(await evaluate('getComputedStyle(document.getElementById("past")).contentVisibility'), 'auto');
    assert.equal(await evaluate('getComputedStyle(document.getElementById("past")).containIntrinsicSize.includes("auto")'), true);
  });
  await t.test('containment preserves offscreen scroll geometry including block padding', async () => {
    const sizes = await evaluate(`({before:__beforeScrollHeight,after:document.getElementById('chat').scrollHeight})`);
    assert.ok(Math.abs(sizes.before - sizes.after) <= 1, JSON.stringify(sizes));
  });
  await t.test('palette filters commands, traps focus and dispatches external API', async () => {
    await evaluate(`document.getElementById('composer').focus();
      document.dispatchEvent(new KeyboardEvent('keydown', {key:'k',ctrlKey:true,bubbles:true,cancelable:true}))`);
    assert.equal(await evaluate('document.getElementById("agy-perf-palette").hidden'), false);
    await evaluate(`window.__opened = 0;
      window.AgyAnimeWallpaper = {openPanel:function(){window.__opened++;}};
      var input = document.getElementById('agy-perf-search'); input.value='anime studio';
      input.dispatchEvent(new Event('input',{bubbles:true}));`);
    assert.equal(await evaluate('document.querySelectorAll("#agy-perf-commands [role=option]").length'), 1);
    await evaluate(`document.getElementById('agy-perf-search').dispatchEvent(
      new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))`);
    assert.equal(await evaluate('window.__opened'), 1);
    assert.equal(await evaluate('document.getElementById("agy-perf-palette").hidden'), true);
    await evaluate(`AgyPerfBoost.openPalette(); document.getElementById('composer').focus()`);
    assert.equal(await evaluate('document.getElementById("agy-perf-palette").contains(document.activeElement)'), true);
    await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))`);
    assert.equal(await evaluate('document.getElementById("agy-perf-palette").hidden'), true);
  });
  await t.test('copy last code uses textContent and shows a truthful toast', async () => {
    await evaluate(`window.__copied = null;
      Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:function(text){window.__copied=text;return Promise.resolve();}}});
      AgyPerfBoost.openPalette(); var search=document.getElementById('agy-perf-search');
      search.value='copy code'; search.dispatchEvent(new Event('input',{bubbles:true}));
      search.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));`);
    assert.equal(await evaluate('window.__copied'), 'last code\nconst answer = 42;');
    assert.match(await evaluate('document.getElementById("agy-perf-toast").textContent'), /copied/i);
    await evaluate(`navigator.clipboard.writeText=function(){return Promise.reject(new Error('denied'));};
      document.execCommand=function(){return false;};
      AgyPerfBoost.openPalette(); var search=document.getElementById('agy-perf-search');
      search.value='copy code'; search.dispatchEvent(new Event('input',{bubbles:true}));
      search.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));`);
    assert.match(await evaluate('document.getElementById("agy-perf-toast").textContent'), /could not|unable|failed/i);
  });
  await t.test('HUD measures frames only while enabled and exposes safe snapshots', async () => {
    assert.equal(await evaluate('AgyPerfBoost.toggleHud()'), true);
    await evaluate('new Promise(resolve => setTimeout(resolve, 1250))');
    const stats = await evaluate('AgyPerfBoost.getStats()');
    assert.equal(stats.hudEnabled, true);
    assert.ok(stats.fps > 0 && stats.fps < 500, JSON.stringify(stats));
    assert.ok(stats.domNodes > 15);
    assert.ok(stats.heapMB === null || stats.heapMB > 0);
    assert.equal(await evaluate('AgyPerfBoost.toggleHud()'), false);
    assert.equal(await evaluate('__testRafs.size'), 0);
    assert.equal(await evaluate('AgyPerfBoost.getStats().fps'), null);
  });
  await t.test('mode selector validates and persists settings without enabling HUD', async () => {
    await evaluate(`AgyPerfBoost.openPalette(); var select=document.getElementById('agy-perf-mode');
      select.value='battery-saver'; select.dispatchEvent(new Event('change',{bubbles:true}));`);
    assert.equal(await evaluate('AgyPerfBoost.getStats().mode'), 'battery-saver');
    assert.equal(await evaluate('AgyPerfBoost.setMode("not-a-mode")'), false);
    assert.equal(await evaluate('AgyPerfBoost.setMode(["balanced"])'), false);
    assert.equal(await evaluate('AgyPerfBoost.setMode({toString:function(){return "balanced";}})'), false);
    await page();
    assert.equal(await evaluate('AgyPerfBoost.getStats().mode'), 'battery-saver');
    assert.equal(await evaluate('AgyPerfBoost.getStats().hudEnabled'), false);
  });
  await t.test('scroll commands move the nested conversation rather than the document', async () => {
    await evaluate(`AgyPerfBoost.setMode('battery-saver'); AgyPerfBoost.openPalette(); var search=document.getElementById('agy-perf-search');
      search.value='scroll bottom'; search.dispatchEvent(new Event('input',{bubbles:true}));
      search.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));`);
    assert.equal(await evaluate('document.getElementById("chat").scrollTop > 8000'), true);
    await evaluate(`AgyPerfBoost.openPalette(); var search=document.getElementById('agy-perf-search');
      search.value='scroll top'; search.dispatchEvent(new Event('input',{bubbles:true}));
      search.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));`);
    assert.equal(await evaluate('document.getElementById("chat").scrollTop'), 0);
  });
  await t.test('orb drag persists clamped placement and does not open the palette', async () => {
    const result = await evaluate(`(function(){var orb=document.getElementById('agy-perf-orb');
      var r=orb.getBoundingClientRect();
      orb.dispatchEvent(new PointerEvent('pointerdown',{pointerId:7,button:0,isPrimary:true,clientX:r.x+10,clientY:r.y+10,bubbles:true}));
      document.dispatchEvent(new PointerEvent('pointermove',{pointerId:7,isPrimary:true,clientX:-200,clientY:-200,bubbles:true}));
      document.dispatchEvent(new PointerEvent('pointerup',{pointerId:7,isPrimary:true,clientX:-200,clientY:-200,bubbles:true}));
      orb.click(); var moved=orb.getBoundingClientRect();
      return {x:moved.x,y:moved.y,hidden:document.getElementById('agy-perf-palette').hidden};})()`);
    assert.ok(result.x >= 0 && result.y >= 0, JSON.stringify(result));
    assert.equal(result.hidden, true);
    await page();
    assert.ok(await evaluate('document.getElementById("agy-perf-orb").getBoundingClientRect().x < 30'));
  });
  await t.test('new content is optimized and latest-turn transitions release containment', async () => {
    await evaluate(`var item=document.createElement('article'); item.id='dynamic';
      item.className='message-row'; item.textContent='A long historical message. '.repeat(100);
      document.getElementById('chat').appendChild(item);`);
    assert.equal(await waitFor('document.getElementById("dynamic").hasAttribute("data-agy-perf-block")'), true);
    await evaluate('document.getElementById("dynamic").setAttribute("data-turn-content","latest")');
    assert.equal(await waitFor('!document.getElementById("dynamic").hasAttribute("data-agy-perf-block")'), true);
  });
  await t.test('stream updates do not traverse unchanged historical message subtrees', async () => {
    await evaluate(`window.__historyQueries=0;
      var historical=document.getElementById('past');
      var originalQuery=historical.querySelector.bind(historical);
      historical.querySelector=function(selector){window.__historyQueries++;return originalQuery(selector);};
      document.getElementById('live').appendChild(document.createTextNode('streaming update'));
      var sentinel=document.createElement('article');sentinel.className='message-row';sentinel.id='sentinel';
      sentinel.textContent='Another long response. '.repeat(100);document.getElementById('chat').appendChild(sentinel);`);
    await waitFor('document.getElementById("sentinel").hasAttribute("data-agy-perf-block")');
    assert.equal(await evaluate('window.__historyQueries'), 0);
    await evaluate(`delete document.getElementById('past').querySelector; document.getElementById('sentinel').remove()`);
    await waitFor('AgyPerfBoost.getStats().optimizedBlocks===1');
  });
  await t.test('a busy code descendant releases its contained message ancestor', async () => {
    await evaluate('document.querySelector("#past pre").setAttribute("aria-busy","true")');
    assert.equal(await waitFor('!document.getElementById("past").hasAttribute("data-agy-perf-block")'), true);
    await evaluate('document.querySelector("#past pre").removeAttribute("aria-busy")');
    assert.equal(await waitFor('document.getElementById("past").hasAttribute("data-agy-perf-block")'), true);
  });
  await t.test('upgrading an optimized code block to a long message never nests containment', async () => {
    await evaluate(`var message=document.createElement('article');message.className='message-row';message.id='upgrade';
      var pre=document.createElement('pre');pre.textContent='const a = 1;\\n'.repeat(45);
      message.appendChild(pre);document.getElementById('chat').appendChild(message);`);
    await waitFor('document.querySelector("#upgrade pre").hasAttribute("data-agy-perf-block")');
    await evaluate(`document.getElementById('upgrade').appendChild(document.createTextNode('Long response prose. '.repeat(100)))`);
    await waitFor('document.getElementById("upgrade").hasAttribute("data-agy-perf-block")');
    assert.equal(await evaluate('document.querySelectorAll("[data-agy-perf-block] [data-agy-perf-block]").length'), 0);
  });
  await t.test('all external commands dispatch and missing optional APIs report availability', async () => {
    await evaluate(`window.__external=[];
      window.AgyAnimeWallpaper={toggleEnabled:function(){window.__external.push('anime');}};
      window.AgyCustomProvider={openPanel:function(){window.__external.push('provider');}};
      function choose(query){AgyPerfBoost.openPalette();var input=document.getElementById('agy-perf-search');
        input.value=query;input.dispatchEvent(new Event('input',{bubbles:true}));
        input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));}
      choose('toggle anime'); choose('custom providers');`);
    assert.deepEqual(await evaluate('window.__external'), ['anime', 'provider']);
    await evaluate(`delete window.AgyCustomProvider; choose('custom providers')`);
    assert.match(await evaluate('document.getElementById("agy-perf-toast").textContent'), /not available/i);
  });
  await t.test('HUD suspends across page lifecycle and palette supports Cmd+K/IME', async () => {
    await evaluate('AgyPerfBoost.toggleHud(true); window.dispatchEvent(new Event("pagehide"))');
    assert.equal(await evaluate('__testRafs.size'), 0);
    await evaluate('window.dispatchEvent(new Event("pageshow"))');
    assert.equal(await evaluate('__testRafs.size'), 1);
    await evaluate(`AgyPerfBoost.toggleHud(false);
      document.dispatchEvent(new KeyboardEvent('keydown',{key:'k',metaKey:true,isComposing:true,bubbles:true,cancelable:true}))`);
    assert.equal(await evaluate('document.getElementById("agy-perf-palette").hidden'), true);
    await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'k',metaKey:true,bubbles:true,cancelable:true}))`);
    assert.equal(await evaluate('document.getElementById("agy-perf-palette").hidden'), false);
    await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))`);
  });
  await t.test('legacy touch drag ignores a second finger ending the gesture', async () => {
    await page('?no-pointer');
    const result = await evaluate(`(function(){var orb=document.getElementById('agy-perf-orb');
      var rect=orb.getBoundingClientRect();
      function touch(id,x,y){return new Touch({identifier:id,target:orb,clientX:x,clientY:y});}
      function send(target,type,touches,changed){target.dispatchEvent(new TouchEvent(type,{touches:touches,
        targetTouches:touches,changedTouches:changed,bubbles:true,cancelable:true}));}
      var first=touch(1,rect.x+10,rect.y+10);var other=touch(2,300,300);
      send(orb,'touchstart',[first],[first]);
      send(document,'touchend',[first],[other]);
      var moved=touch(1,220,220);send(document,'touchmove',[moved],[moved]);
      send(document,'touchend',[],[moved]);
      var end=orb.getBoundingClientRect();return {before:rect.x,after:end.x};})()`);
    assert.ok(result.after > result.before + 100, JSON.stringify(result));
  });
  await t.test('mobile palette and floating controls fit portrait and landscape', async () => {
    await page();
    for (const [width, height] of [[390, 844], [740, 360]]) {
      await client.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
      await evaluate('AgyPerfBoost.openPalette()');
      await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
      const fit = await evaluate(`(function(){var rect=document.querySelector('.agy-perf-panel').getBoundingClientRect();
        return {left:rect.left,right:rect.right,bottom:rect.bottom,width:innerWidth,height:innerHeight};})()`);
      assert.ok(fit.left >= 0 && fit.right <= fit.width && fit.bottom <= fit.height, JSON.stringify(fit));
      if (process.env.PERF_SCREENSHOTS_DIR) {
        fs.mkdirSync(process.env.PERF_SCREENSHOTS_DIR, { recursive: true });
        const shot = await client.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
        fs.writeFileSync(path.join(process.env.PERF_SCREENSHOTS_DIR, 'palette-' + width + '.png'), Buffer.from(shot.data, 'base64'));
      }
      await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))`);
    }
    await client.send('Emulation.clearDeviceMetricsOverride');
  });
  await t.test('legacy CSS and denied storage degrade without breaking commands', async () => {
    await page('?legacy&no-storage');
    assert.equal(await evaluate('AgyPerfBoost.getStats().contentVisibilitySupported'), false);
    assert.equal(await evaluate('document.querySelectorAll("[data-agy-perf-block]").length'), 0);
    assert.equal(await evaluate('AgyPerfBoost.setMode("ultra-smooth")'), true);
    await evaluate('AgyPerfBoost.openPalette()');
    assert.equal(await evaluate('document.getElementById("agy-perf-palette").hidden'), false);
  });
});
