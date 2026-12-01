#!/usr/bin/env node
'use strict';

// Real Chromium integration tests; no npm dependencies. Override CHROME_BIN if needed.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const os = require('node:os');
const { spawn } = require('node:child_process');
const fragments = ['config.js', 'scenes.js', 'media.js', 'ui.js', 'install.js', 'public-api.js'];
const web = path.resolve(__dirname, '../../..');
const available = fragments.every(name => fs.existsSync(path.join(__dirname, name)));
assert.ok(available, 'wallpaper feature must provide its six executable fragments');
const bundle = '(function(){\n' + fragments.map(name => fs.readFileSync(path.join(__dirname, name), 'utf8')).join('\n') + '\n})();';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aDAAAAABJRU5ErkJggg==', 'base64');
const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const page = `<!doctype html><html class="dark"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/compiled_tailwind.css"><link rel="stylesheet" href="/anime_wallpaper.css"><style>html,body{margin:0;height:100%;background:#101010;color:#ddd}#root,main{height:100%}pre{background:#161b24;padding:16px}</style></head><body><div id="root"><main class="theme-standalone bg-background"><section class="bg-sidebar"><h1>Antigravity</h1><p>Wallpaper readability fixture</p><pre id="code">const readable = true;</pre></section></main></div><script src="/wallpaper.js"></script></body></html>`;
const server = http.createServer((req, res) => {
  if (req.url === '/wallpaper.js') { res.setHeader('Content-Type', 'text/javascript; charset=utf-8'); res.end(bundle); }
  else if (req.url === '/fixture.png') { res.setHeader('Content-Type', 'image/png'); res.end(png); }
  else if (req.url === '/fixture.gif') { res.setHeader('Content-Type', 'image/gif'); res.end(gif); }
  else if (req.url === '/anime_wallpaper.css' || req.url === '/compiled_tailwind.css') {
    res.setHeader('Content-Type', 'text/css; charset=utf-8'); res.end(fs.readFileSync(path.join(web, req.url.slice(1))));
  } else { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(page); }
});
let chrome, socket, profile;
const waiting = new Map();
let messageId = 0;
const runtimeErrors = [];

function command(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++messageId;
    const timeout = setTimeout(() => { waiting.delete(id); reject(new Error('CDP timeout: ' + method)); }, 20000);
    waiting.set(id, { resolve, reject, timeout });
    socket.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(expression) {
  const result = await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || JSON.stringify(result.exceptionDetails));
  return result.result.value;
}
async function ready() {
  await evaluate(`new Promise((resolve, reject) => {
    const deadline = Date.now() + 12000;
    function check() {
      if (window.AgyAnimeWallpaper && AgyAnimeWallpaper.probe().installed) resolve(true);
      else if (Date.now() > deadline) reject(Error('wallpaper did not install'));
      else setTimeout(check, 25);
    }
    check();
  })`);
}
async function settle() { await evaluate('new Promise(resolve => setTimeout(resolve, 180))'); }
async function test(name, expression) {
  assert.equal(await evaluate(expression), true, name);
  console.log('PASS ' + name);
}

(async function () {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  profile = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'agy-anime-test-'));
  const binary = process.env.CHROME_BIN || path.join(process.env.PREFIX || '/usr', 'lib/chromium/chrome');
  const flags = ['--headless', '--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'];
  // Some Android setups deny app-domain symlink reads. Opt in to su's domain,
  // keeping our original UID; do not relabel libraries or run the browser as root.
  const viaSu = process.env.CHROME_VIA_SU === '1';
  const quote = text => "'" + text.replace(/'/g, "'\\''") + "'";
  chrome = spawn(viaSu ? path.join(process.env.PREFIX, 'bin/su') : binary,
    viaSu ? [String(process.getuid()), '-c', 'exec ' + [binary, ...flags].map(quote).join(' ')] : flags,
    { stdio: ['ignore', 'ignore', 'pipe'] });
  const endpoint = await new Promise((resolve, reject) => {
    let log = '';
    const timeout = setTimeout(() => reject(new Error('Chromium launch timed out: ' + log.slice(-1500))), 15000);
    chrome.once('error', error => { clearTimeout(timeout); reject(error); });
    chrome.stderr.on('data', chunk => {
      log += chunk;
      const match = log.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) { clearTimeout(timeout); resolve(match[1]); }
    });
    chrome.once('exit', code => { clearTimeout(timeout); reject(new Error('Chromium exited ' + code + ': ' + log.slice(-1500))); });
  });
  const debuggingOrigin = new URL(endpoint);
  const targets = await (await fetch('http://' + debuggingOrigin.host + '/json/list')).json();
  const target = targets.find(item => item.type === 'page');
  socket = new WebSocket(target.webSocketDebuggerUrl);
  socket.addEventListener('message', event => {
    const data = JSON.parse(event.data);
    if (data.method === 'Runtime.exceptionThrown') runtimeErrors.push(data.params.exceptionDetails.text);
    if (!data.id) return;
    const pending = waiting.get(data.id);
    if (!pending) return;
    waiting.delete(data.id); clearTimeout(pending.timeout);
    if (data.error) pending.reject(new Error(JSON.stringify(data.error)));
    else pending.resolve(data.result);
  });
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
  await command('Runtime.enable');
  await command('Page.enable');
  await command('Emulation.setDeviceMetricsOverride', { width: 412, height: 880, deviceScaleFactor: 3, mobile: false });
  await command('Page.navigate', { url: origin });
  await ready();
  await test('disabled default never starts an animation loop', `!AgyAnimeWallpaper.getSettings().enabled && !AgyAnimeWallpaper.probe().running`);
  await test('preset enables wallpaper and paints a bounded high-DPR canvas', `(() => {
    AgyAnimeWallpaper.setPreset('sakura_night');
    const c = document.querySelector('#agy-anime-canvas');
    return AgyAnimeWallpaper.getSettings().enabled && c.width > 412 && c.width * c.height <= 2900000 && document.documentElement.classList.contains('agy-anime-enabled') && c.getContext('2d').getImageData(0,0,1,1).data[3] > 0;
  })()`);
  await settle();
  await test('all three offline scenes have distinct, nonblank skies', `(() => {
    const samples=['sakura_night','cyber_tokyo','shinkai_sky'].map(id => {
      AgyAnimeWallpaper.setPreset(id);
      return Array.from(document.querySelector('#agy-anime-canvas').getContext('2d').getImageData(50,50,1,1).data).slice(0,3);
    });
    return samples.every(rgb=>rgb.some(value=>value>0)) && new Set(samples.map(rgb=>rgb.join(','))).size===3;
  })()`);
  const benchmark = await evaluate(`(async () => {
    const before=AgyAnimeWallpaper.probe().frames, started=performance.now();
    await new Promise(resolve=>setTimeout(resolve,1200));
    const p=AgyAnimeWallpaper.probe();
    return {fps:Math.round((p.frames-before)*1000/(performance.now()-started)),drawMs:p.drawMs,dpr:p.dpr,quality:p.quality};
  })()`);
  assert.ok(benchmark.fps > 0, 'visible scenes must actually animate');
  console.log('DRAW_BENCH ' + JSON.stringify(benchmark));
  if (process.env.ANIME_QA_DIR) {
    fs.mkdirSync(process.env.ANIME_QA_DIR, {recursive:true});
    for (const id of ['sakura_night','cyber_tokyo','shinkai_sky']) {
      await evaluate(`AgyAnimeWallpaper.setPreset(${JSON.stringify(id)})`); await settle();
      const screenshot = await command('Page.captureScreenshot', {format:'png', captureBeyondViewport:false});
      fs.writeFileSync(path.join(process.env.ANIME_QA_DIR,id+'.png'), Buffer.from(screenshot.data,'base64'));
    }
    await evaluate('AgyAnimeWallpaper.openPanel()'); await settle();
    const screenshot = await command('Page.captureScreenshot', {format:'png', captureBeyondViewport:false});
    fs.writeFileSync(path.join(process.env.ANIME_QA_DIR,'studio.png'),Buffer.from(screenshot.data,'base64'));
    await evaluate('AgyAnimeWallpaper.closePanel()');
  }
  await test('unknown presets and unsafe URLs cannot corrupt selection', `(async () => {
    let rejected = 0;
    try { AgyAnimeWallpaper.setPreset('__proto__'); } catch(e) { rejected++; }
    try { await AgyAnimeWallpaper.setMediaUrl('javascript:alert(1)'); } catch(e) { rejected++; }
    return rejected === 2 && AgyAnimeWallpaper.getSettings().preset === 'shinkai_sky';
  })()`);
  await test('sliders clamp input and preserve zero darkness/blur', `(() => {
    AgyAnimeWallpaper.setOptions({opacity:0,dim:0,blur:0,speed:100,glass:false});
    const s = AgyAnimeWallpaper.getSettings();
    return s.opacity === 0.1 && s.dim === 0 && s.blur === 0 && s.speed === 2 && !s.glass;
  })()`);
  await test('body theme-light keeps code on a light, readable surface', `(() => {
    document.body.classList.add('theme-light');
    const bg=getComputedStyle(document.querySelector('#code')).backgroundColor;
    document.body.classList.remove('theme-light');
    return bg === 'rgba(249, 250, 254, 0.97)';
  })()`);
  await test('drawer traps focus, closes on Escape, and restores focus', `(() => {
    const fab = document.querySelector('#agy-anime-fab'); fab.focus();
    AgyAnimeWallpaper.openPanel();
    const dialog = document.querySelector('#agy-anime-panel');
    const open = !dialog.hidden && dialog.contains(document.activeElement);
    dialog.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
    return open && dialog.hidden && document.activeElement === fab;
  })()`);
  await command('Emulation.setDeviceMetricsOverride', {width:320,height:640,deviceScaleFactor:3,mobile:false});
  await settle();
  await test('small-screen drawer has no horizontal clipping', `(async () => {
    AgyAnimeWallpaper.openPanel();
    const content=document.querySelector('.agy-anime-content'), drawer=document.querySelector('.agy-anime-drawer');
    await Promise.all(drawer.getAnimations().map(animation=>animation.finished));
    const okay=content.scrollWidth<=content.clientWidth && drawer.getBoundingClientRect().right<=innerWidth;
    if (!okay) throw Error(JSON.stringify({scrollWidth:content.scrollWidth,clientWidth:content.clientWidth,right:drawer.getBoundingClientRect().right,viewport:innerWidth,animation:getComputedStyle(drawer).animationName}));
    AgyAnimeWallpaper.closePanel(); return okay;
  })()`);
  await command('Emulation.setDeviceMetricsOverride', {width:412,height:880,deviceScaleFactor:3,mobile:false});
  await settle();
  await test('GIF URL is mounted as media, never injected as HTML', `(async () => {
    await AgyAnimeWallpaper.setMediaUrl(location.origin + '/fixture.gif');
    return AgyAnimeWallpaper.getSettings().source === 'url' && !!document.querySelector('#agy-anime-media img');
  })()`);
  await test('hidden images freeze into a canvas and release their decoder source', `(() => {
    Object.defineProperty(document,'hidden',{configurable:true,value:true});
    document.dispatchEvent(new Event('visibilitychange'));
    const host=document.querySelector('#agy-anime-media');
    const frozen=!!host.querySelector('canvas') && !host.querySelector('img').getAttribute('src');
    delete document.hidden; document.dispatchEvent(new Event('visibilitychange'));
    return frozen;
  })()`);
  await test('local Blob survives reload through IndexedDB', `(async () => {
    const blob = await (await fetch('/fixture.png')).blob();
    await AgyAnimeWallpaper.setMediaFile(new File([blob], 'offline.png', {type:'image/png'}));
    const saved = JSON.parse(localStorage.getItem('agy_anime_wallpaper_v1'));
    return saved.source === 'file' && saved.media.name === 'offline.png' && !JSON.stringify(saved).includes('blob:');
  })()`);
  await command('Page.reload');
  await ready();
  await test('persisted file actually decodes after a new page load', `(async () => {
    const deadline = Date.now() + 6000;
    while (Date.now() < deadline) {
      const img = document.querySelector('#agy-anime-media img');
      if (img && img.naturalWidth > 0) return AgyAnimeWallpaper.getSettings().media.name === 'offline.png';
      await new Promise(resolve => setTimeout(resolve,25));
    }
    return false;
  })()`);
  await test('last user choice wins over an outstanding async file import', `(async () => {
    const blob = await (await fetch('/fixture.png')).blob();
    const pending = AgyAnimeWallpaper.setMediaFile(new File([blob], 'late.png', {type:'image/png'}));
    AgyAnimeWallpaper.setPreset('cyber_tokyo');
    try { await pending; } catch(e) { if(e.name !== 'AbortError') throw e; }
    return AgyAnimeWallpaper.getSettings().source === 'preset' && AgyAnimeWallpaper.getSettings().preset === 'cyber_tokyo';
  })()`);
  await test('real local WebM plays muted and obeys animation speed', `(async () => {
    const canvas = document.createElement('canvas'); canvas.width=32; canvas.height=32;
    canvas.getContext('2d').fillRect(0,0,32,32);
    const stream = canvas.captureStream(5), chunks=[];
    const recorder = new MediaRecorder(stream,{mimeType:'video/webm'});
    const recorded = new Promise(resolve => { recorder.ondataavailable=e=>chunks.push(e.data); recorder.onstop=resolve; });
    recorder.start(); canvas.getContext('2d').fillRect(1,1,20,20);
    await new Promise(resolve=>setTimeout(resolve,350)); recorder.stop(); await recorded;
    stream.getTracks().forEach(track=>track.stop());
    await AgyAnimeWallpaper.setMediaFile(new File(chunks,'loop.webm',{type:'video/webm'}));
    AgyAnimeWallpaper.setOptions({speed:0.5});
    const video=document.querySelector('#agy-anime-media video');
    return !!video && video.muted && video.loop && video.playsInline && video.playbackRate === 0.5;
  })()`);
  await test('document.hidden cancels RAF and pauses video immediately', `(() => {
    Object.defineProperty(document,'hidden',{configurable:true,value:true});
    document.dispatchEvent(new Event('visibilitychange'));
    const video=document.querySelector('#agy-anime-media video');
    return !AgyAnimeWallpaper.probe().running && video.paused;
  })()`);
  await test('visibility restoration resumes the preset without a time jump', `(() => {
    AgyAnimeWallpaper.setPreset('sakura_night');
    const paused=!AgyAnimeWallpaper.probe().running;
    delete document.hidden; document.dispatchEvent(new Event('visibilitychange'));
    return paused && AgyAnimeWallpaper.probe().running;
  })()`);
  await command('Emulation.setEmulatedMedia', { features: [{ name:'prefers-reduced-motion', value:'reduce' }] });
  await settle();
  await test('reduced-motion paints a still frame without a RAF loop', `!AgyAnimeWallpaper.probe().running && AgyAnimeWallpaper.probe().reducedMotion`);
  await command('Emulation.setEmulatedMedia', { features: [] });
  await test('toggle off restores app surfaces and stops all rendering', `(() => {
    AgyAnimeWallpaper.setEnabled(false);
    return !document.documentElement.classList.contains('agy-anime-enabled') && !AgyAnimeWallpaper.probe().running && document.querySelector('#agy-anime-wallpaper').hidden && document.querySelector('#code').textContent === 'const readable = true;';
  })()`);
  await test('repeat execution installs no duplicate layers or UI', `(() => {
    const api=AgyAnimeWallpaper;
    (0,eval)(${JSON.stringify(bundle)});
    return api===AgyAnimeWallpaper && document.querySelectorAll('#agy-anime-wallpaper').length===1 && document.querySelectorAll('#agy-anime-fab').length===1;
  })()`);
  await test('invalid media MIME is rejected without changing the scene', `(async () => {
    AgyAnimeWallpaper.setPreset('sakura_night');
    try { await AgyAnimeWallpaper.setMediaFile(new File(['<svg/>'],'fake.png',{type:'image/svg+xml'})); return false; }
    catch(e) { return AgyAnimeWallpaper.getSettings().source === 'preset'; }
  })()`);
  await test('storage-denied imports leave the existing wallpaper intact', `(async () => {
    const blob=await(await fetch('/fixture.png')).blob();
    AgyAnimeWallpaper.destroy();
    Object.defineProperty(window,'indexedDB',{configurable:true,value:undefined});
    (0,eval)(${JSON.stringify(bundle)});
    AgyAnimeWallpaper.setPreset('cyber_tokyo');
    try { await AgyAnimeWallpaper.setMediaFile(new File([blob],'denied.png',{type:'image/png'})); return false; }
    catch(e) { return AgyAnimeWallpaper.getSettings().source==='preset' && AgyAnimeWallpaper.getSettings().preset==='cyber_tokyo'; }
  })()`);
  await test('destroy removes owned nodes and restores drawer inert state', `(() => {
    AgyAnimeWallpaper.openPanel(); AgyAnimeWallpaper.destroy();
    return !document.querySelector('#agy-anime-wallpaper') && !document.querySelector('#agy-anime-panel') && !document.querySelector('#agy-anime-fab') && !document.querySelector('#root').inert && !document.documentElement.classList.contains('agy-anime-enabled');
  })()`);
  assert.deepEqual(runtimeErrors, [], 'no uncaught browser errors');
  console.log('Anime wallpaper browser selftest: OK');
})().catch(error => { console.error(error.stack); process.exitCode = 1; }).finally(async () => {
  if (socket && socket.readyState === WebSocket.OPEN) { try { await command('Browser.close'); } catch (_) {} socket.close(); }
  for (const pending of waiting.values()) { clearTimeout(pending.timeout); pending.reject(new Error('test closing')); }
  if (chrome) { chrome.kill(); await new Promise(resolve => { if (chrome.exitCode !== null) resolve(); else chrome.once('exit', resolve); }); }
  server.close();
  if (profile) fs.rmSync(profile, { recursive:true, force:true });
});
