#!/usr/bin/env node
'use strict';

// Real Chromium integration tests; no npm dependencies. Override CHROME_BIN if needed.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const os = require('node:os');
const { spawn } = require('node:child_process');
const fragments = ['config.js', 'scenes.js', 'media.js', 'ui.js', 'gate3d.js', 'install.js', 'public-api.js'];
const web = path.resolve(__dirname, '../../..');
const available = fragments.every(name => fs.existsSync(path.join(__dirname, name)));
assert.ok(available, 'wallpaper feature must provide all executable fragments');
const bundle = '(function(){\n' + fragments.map(name => fs.readFileSync(path.join(__dirname, name), 'utf8')).join('\n') + '\n})();';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aDAAAAABJRU5ErkJggg==', 'base64');
const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
let webm;
const page = `<!doctype html><html class="dark"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/compiled_tailwind.css"><link rel="stylesheet" href="/anime_wallpaper.css"><style>html,body{margin:0;height:100%;background:#101010;color:#ddd}#root,main{height:100%}pre{background:#161b24;padding:16px}</style></head><body><div id="root"><main class="theme-standalone bg-background"><section class="bg-sidebar"><h1>Antigravity</h1><p>Wallpaper readability fixture</p><pre id="code">const readable = true;</pre></section></main></div><script src="/wallpaper.js"></script></body></html>`;
const server = http.createServer((req, res) => {
  if (req.url === '/wallpaper.js') { res.setHeader('Content-Type', 'text/javascript; charset=utf-8'); res.end(bundle); }
  else if (req.url === '/fixture.png') { res.setHeader('Content-Type', 'image/png'); res.end(png); }
  else if (req.url === '/fixture.gif') { res.setHeader('Content-Type', 'image/gif'); res.end(gif); }
  else if ((req.url === '/fixture.webm' || req.url === '/door.webm') && webm) { res.setHeader('Content-Type', 'video/webm'); res.end(webm); }
  else if (req.url === '/invalid.webm') { res.writeHead(404); res.end(); }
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
  await evaluate(`window.wallpaperUntil = async function (check, timeout = 6000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      if (check()) return true;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    const media=document.querySelector('#agy-anime-open-animation video, #agy-anime-media video, #agy-anime-media img');
    throw Error('Wallpaper recovery timed out: '+JSON.stringify({
      probe:window.AgyAnimeWallpaper && AgyAnimeWallpaper.probe(), hidden:document.hidden,
      gate:document.querySelector('#agy-anime-open-animation')?.outerHTML.slice(0,1200),
      media:media && {tag:media.tagName,paused:media.paused,seeking:media.seeking,readyState:media.readyState,error:media.error && media.error.code,src:media.getAttribute('src'),duration:media.duration,time:media.currentTime,network:media.networkState,
        buffered:media.buffered && Array.from({length:media.buffered.length},(_,i)=>[media.buffered.start(i),media.buffered.end(i)]),
        seekable:media.seekable && Array.from({length:media.seekable.length},(_,i)=>[media.seekable.start(i),media.seekable.end(i)])}
    }));
  }`);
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
  // Termux's ARM64 SwiftShader crashes even for a constant-color triangle.
  // Mesa's surfaceless GL/EGL path executes the real shaders instead of skipping them.
  const viaSu = process.env.CHROME_VIA_SU === '1';
  const flags = ['--headless', '--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle='+(viaSu?'gl-egl':'swiftshader-webgl'), '--use-cmd-decoder=passthrough', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--disable-accelerated-video-decode', '--disable-accelerated-video-encode', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'];
  // Some Android setups deny app-domain symlink reads. Opt in to su's domain,
  // keeping our original UID; do not relabel libraries or run the browser as root.
  const quote = text => "'" + text.replace(/'/g, "'\\''") + "'";
  chrome = spawn(viaSu ? path.join(process.env.PREFIX, 'bin/su') : binary,
    viaSu ? [String(process.getuid()), '-c', 'exec ' + [binary, ...flags].map(quote).join(' ')] : flags,
    { stdio: ['ignore', 'ignore', 'pipe'], env: {...process.env, ...(viaSu?{LIBGL_ALWAYS_SOFTWARE:'1',EGL_PLATFORM:'surfaceless'}:{})} });
  const endpoint = await new Promise((resolve, reject) => {
    let log = '';
    const timeout = setTimeout(() => reject(new Error('Chromium launch timed out: ' + log.slice(-1500))), 15000);
    chrome.once('error', error => { clearTimeout(timeout); reject(error); });
    chrome.stderr.on('data', chunk => {
      if (process.env.CHROME_LOG) process.stderr.write(chunk);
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
    if (data.method === 'Runtime.consoleAPICalled' && data.params.args.some(arg=>/Ever-After WebGL fallback:|GATE_SOFTWARE_FPS/.test(String(arg.value)))) console.log(...data.params.args.map(arg=>arg.value));
    if (data.method === 'Runtime.exceptionThrown') { const error=data.params.exceptionDetails.exception?.description || data.params.exceptionDetails.text;runtimeErrors.push(error);console.error(error); }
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
  await test('clean native defaults launch the built-in gate while hiding the FAB', `(async () => {
    const s=AgyAnimeWallpaper.getSettings();
    if(!s.openAnimEnabled || s.openAnimSource!=='builtin')return false;
    await wallpaperUntil(()=>!!document.querySelector('#agy-anime-open-animation'));
    const overlay=document.querySelector('#agy-anime-open-animation');
    return s.showFab===false && s.openAnimTapToEnter && s.openAnimUrl==='' && s.openAnimDurationMs===3800 &&
      document.querySelector('#agy-anime-fab').hidden && overlay.dataset.phase==='idle' && document.querySelector('#root').inert;
  })()`);
  await test('opening gates default to tap-to-enter with an independent optional door slot', `(() => {
    const s=AgyAnimeWallpaper.getSettings();
    return s.openAnimTapToEnter===true && s.openAnimEnterSource==='none' && s.openAnimEnterUrl==='';
  })()`);
  await test('built-in gate renders a procedural depth scene without an image or video decoder', `(async () => {
    const overlay=document.querySelector('#agy-anime-open-animation'), art=overlay.querySelector('.agy-anime-gate3d');
    if(!art || art.tagName!=='CANVAS' || overlay.querySelector('video,img'))return false;
    const style=getComputedStyle(art), rect=art.getBoundingClientRect();
    const hint=overlay.querySelector('.agy-anime-open-hint'), skip=overlay.querySelector('button');
    return art.width>0 && art.height>0 && style.pointerEvents==='none' && rect.width===innerWidth && rect.height===innerHeight &&
      !performance.getEntriesByType('resource').some(item=>/suzume_gate|\.mp4/.test(item.name)) &&
      overlay.dataset.phase==='idle' && hint.textContent==='Tap anywhere to enter' &&
      skip.getBoundingClientRect().top<80 && skip.getBoundingClientRect().right>innerWidth-80;
  })()`);
  if (process.env.ANIME_QA_DIR) {
    fs.mkdirSync(process.env.ANIME_QA_DIR, {recursive:true});
    const screenshot=await command('Page.captureScreenshot', {format:'png',captureBeyondViewport:false});
    fs.writeFileSync(path.join(process.env.ANIME_QA_DIR,'gate-idle.png'),Buffer.from(screenshot.data,'base64'));
  }
  await evaluate(`window.gateSample=canvas=>new Promise(resolve=>requestAnimationFrame(()=>{
    const gl=canvas.dataset.renderer==='webgl' && canvas.getContext('webgl'), colors=[];
    for(const [x,y] of [[.1,.85],[.1,.15],[.5,.5],[.9,.9],[.9,.1],[.62,.5]]){
      if(gl){const p=new Uint8Array(4);gl.readPixels(Math.floor(canvas.width*x),Math.floor(canvas.height*y),1,1,gl.RGBA,gl.UNSIGNED_BYTE,p);colors.push(...p);}
      else colors.push(...canvas.getContext('2d').getImageData(Math.floor(canvas.width*x),Math.floor(canvas.height*y),1,1).data);
    }
    resolve(colors);
  }));`);
  await test('GLSL actually compiles and renders nonblank sky, solid door and reflective water', `(async () => {
    const fx=document.querySelector('.agy-anime-gate3d');if(fx.dataset.renderer!=='webgl')throw Error('Shader did not initialize: '+fx.dataset.renderer);
    const gl=fx.getContext('webgl'), pixels=await gateSample(fx), colors=[];
    for(let i=0;i<pixels.length;i+=4){if(pixels[i+3]!==255 || pixels.slice(i,i+3).every(n=>n===0))return false;colors.push(pixels.slice(i,i+3).join(','));}
    // The inward-swinging blue leaf must still occlude the purple remote world;
    // treating the aperture as a nearer opaque card sliced away the right panel.
    const leafOccludesPortal=pixels[21]>pixels[20]+5;
    return leafOccludesPortal && new Set(colors).size>=4 && gl.getError()===gl.NO_ERROR && fx.width*fx.height<910000;
  })()`);
  await test('real-time sky, water and parallax change with a bounded 60Hz draw cadence', `(async () => {
    const fx=document.querySelector('.agy-anime-gate3d'),gl=fx.getContext('webgl'),draw=gl.drawArrays;let frames=0;
    gl.drawArrays=function(mode,...args){if(mode===gl.TRIANGLES)frames++;return draw.call(this,mode,...args);};
    try {
      const before=await gateSample(fx),start=performance.now();await new Promise(resolve=>setTimeout(resolve,750));
      const after=await gateSample(fx),fps=frames*1000/(performance.now()-start);
      console.log('GATE_SOFTWARE_FPS '+fps.toFixed(1));
      return JSON.stringify(before)!==JSON.stringify(after) && frames>0 && fps<66;
    } finally {gl.drawArrays=draw;}
  })()`);
  await command('Emulation.setDeviceMetricsOverride', {width:360,height:800,deviceScaleFactor:2,mobile:false});
  await settle();
  await test('3D canvas resizes with viewport and DPR inside the GPU pixel budget', `(() => {
    const fx=document.querySelector('.agy-anime-gate3d'), rect=fx.getBoundingClientRect();
    return fx.width>0 && fx.width<720 && fx.height>0 && fx.width*fx.height<910000 && rect.width===360 && rect.height===800;
  })()`);
  // Integration timing runs at a smaller backing resolution on a CPU rasterizer;
  // the preceding full-resolution test already exercises the production pixel cap.
  await command('Emulation.setDeviceMetricsOverride', {width:412,height:880,deviceScaleFactor:0.65,mobile:false});
  await settle();
  await test('tap rotates the solid door and dollies the camera before a 950ms bloom dissolve', `(async () => {
    const overlay=document.querySelector('#agy-anime-open-animation'), fx=overlay.querySelector('canvas'),gl=fx.getContext('webgl');
    let open=0,travel=0;
    const draw=gl.drawArrays;gl.drawArrays=function(mode,...args){if(mode===gl.TRIANGLES){const p=gl.getParameter(gl.CURRENT_PROGRAM);
      open=Math.max(open,gl.getUniform(p,gl.getUniformLocation(p,'uOpen')));travel=Math.max(travel,gl.getUniform(p,gl.getUniformLocation(p,'uTravel')));}
      return draw.call(this,mode,...args);};
    const start=performance.now();overlay.click();
    const entering=overlay.dataset.phase==='entering' && overlay.querySelector('.agy-anime-open-hint').hidden &&
      overlay.classList.contains('is-zooming') && !fx.style.transform &&
      overlay.style.transitionDuration==='950ms' &&
      getComputedStyle(overlay.querySelector('.agy-anime-open-bloom')).animationDuration==='0.95s' &&
      getComputedStyle(overlay).opacity==='1' &&
      !document.querySelector('#root').inert && overlay.style.pointerEvents==='none';
    await new Promise(resolve=>setTimeout(resolve,400));
    const moving=open>0.7 && travel>0.01;
    gl.drawArrays=draw;
    await wallpaperUntil(()=>!overlay.isConnected);
    const elapsed=performance.now()-start;
    if(!(entering && moving && elapsed>=900 && elapsed<5000 && fx.width===1 && gl.isContextLost()))throw Error(JSON.stringify({entering,moving,open,travel,elapsed,width:fx.width,lost:gl.isContextLost()}));
    return true;
  })()`);
  if (process.env.ANIME_QA_DIR) {
    await evaluate(`(async () => {
      await AgyAnimeWallpaper.playOpenAnimation();document.querySelector('#agy-anime-open-animation').click();
      await new Promise(resolve=>setTimeout(resolve,220));
    })()`);
    const screenshot=await command('Page.captureScreenshot', {format:'png',captureBeyondViewport:false});
    fs.writeFileSync(path.join(process.env.ANIME_QA_DIR,'gate-enter.png'),Buffer.from(screenshot.data,'base64'));
    await evaluate(`wallpaperUntil(()=>!document.querySelector('#agy-anime-open-animation'))`);
  }
  await test('built-in Skip and second tap dispose immediately, including before the first RAF', `(async () => {
    for(const mode of ['skip-loading','second-tap','skip-entering']) {
      const pending=AgyAnimeWallpaper.playOpenAnimation(), overlay=document.querySelector('#agy-anime-open-animation');
      if(mode!=='skip-loading'){await pending;overlay.click();}
      if(mode==='second-tap')overlay.click();else overlay.querySelector('button').click();
      if(overlay.isConnected || document.querySelector('#root').inert || overlay.querySelector('canvas').width!==1)return false;
      await pending;
    }
    return true;
  })()`);
  await test('a tap before the first frame cannot delay entry or remount the gate', `(async () => {
    const start=performance.now(), pending=AgyAnimeWallpaper.playOpenAnimation(), overlay=document.querySelector('#agy-anime-open-animation');
    overlay.click();const entering=overlay.dataset.phase==='entering';
    await pending;await wallpaperUntil(()=>!overlay.isConnected);await new Promise(resolve=>setTimeout(resolve,80));
    return entering && performance.now()-start<5000 && !document.querySelector('#agy-anime-open-animation') && !document.querySelector('#root').inert;
  })()`);
  await test('the 3D timeline completes even when the timer task is deferred', `(async () => {
    await AgyAnimeWallpaper.playOpenAnimation();const overlay=document.querySelector('#agy-anime-open-animation'),timer=window.setTimeout;
    try {
      window.setTimeout=function(fn,delay,...args){return delay===950?0:timer.call(this,fn,delay,...args);};
      overlay.click();window.setTimeout=timer;
      await wallpaperUntil(()=>!overlay.isConnected,5000);
      return !document.querySelector('#root').inert && overlay.querySelector('canvas').width===1;
    } finally {window.setTimeout=timer;if(overlay.isConnected)overlay.querySelector('button').click();}
  })()`);
  await test('built-in RAF and buffers are released on unmount, hidden, pagehide, and destroy', `(async () => {
    const request=window.requestAnimationFrame,cancel=window.cancelAnimationFrame,pendingFrames=new Set();
    window.requestAnimationFrame=function(callback){let id=request.call(window,now=>{pendingFrames.delete(id);callback(now);});pendingFrames.add(id);return id;};
    window.cancelAnimationFrame=function(id){pendingFrames.delete(id);return cancel.call(window,id);};
    try {
      AgyAnimeWallpaper.setOptions({openAnimEnabled:false});
      for(const mode of ['unmount','hidden','pagehide','destroy']) {
        await AgyAnimeWallpaper.playOpenAnimation();const overlay=document.querySelector('#agy-anime-open-animation'),fx=overlay.querySelector('canvas');
        await new Promise(resolve=>setTimeout(resolve,60));if(!pendingFrames.size)return false;
        if(mode==='unmount')overlay.remove();
        if(mode==='hidden'){Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));}
        if(mode==='pagehide')window.dispatchEvent(new Event('pagehide'));
        if(mode==='destroy')AgyAnimeWallpaper.destroy();
        await new Promise(resolve=>setTimeout(resolve,80));
        if(overlay.isConnected || document.querySelector('#root').inert || pendingFrames.size || fx.width!==1)return false;
        if(mode==='hidden'){delete document.hidden;document.dispatchEvent(new Event('visibilitychange'));}
        if(mode==='pagehide')window.dispatchEvent(new Event('pageshow'));
        if(mode==='destroy')(0,eval)(${JSON.stringify(bundle)});
      }
      return true;
    } finally {window.requestAnimationFrame=request;window.cancelAnimationFrame=cancel;}
  })()`);
  await test('built-in keyboard entry remains skippable and preserves existing root inert state', `(async () => {
    const root=document.querySelector('#root');root.inert=true;
    await AgyAnimeWallpaper.playOpenAnimation();const overlay=document.querySelector('#agy-anime-open-animation'),skip=overlay.querySelector('button');
    overlay.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',bubbles:true,cancelable:true}));
    const focused=document.activeElement===skip;
    overlay.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
    const entering=overlay.dataset.phase==='entering';
    overlay.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
    const restored=root.inert;root.inert=false;
    return focused && entering && restored && !overlay.isConnected;
  })()`);
  await test('context loss switches to a projected Canvas2D scene and remains skippable', `(async () => {
    await AgyAnimeWallpaper.playOpenAnimation();const overlay=document.querySelector('#agy-anime-open-animation'),old=overlay.querySelector('canvas');
    old.getContext('webgl').getExtension('WEBGL_lose_context').loseContext();
    await wallpaperUntil(()=>overlay.querySelector('canvas')!==old);
    const fx=overlay.querySelector('canvas'),colors=await gateSample(fx);
    const okay=fx.dataset.renderer==='canvas2d' && colors.some((n,i)=>i%4!==3 && n>20);
    overlay.querySelector('button').click();
    return okay && !overlay.isConnected && fx.width===1 && !document.querySelector('#root').inert;
  })()`);
  await test('WebGL-unavailable fallback animates 3D projection without requesting a poster', `(async () => {
    const get=HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext=function(type,...args){return type==='webgl'?null:get.call(this,type,...args);};
    try {
      await AgyAnimeWallpaper.playOpenAnimation();const overlay=document.querySelector('#agy-anime-open-animation'),fx=overlay.querySelector('canvas');
      const before=fx.toDataURL();await new Promise(resolve=>setTimeout(resolve,100));
      const animated=fx.dataset.renderer==='canvas2d' && fx.toDataURL()!==before && !overlay.querySelector('img,video');
      overlay.click();await wallpaperUntil(()=>!overlay.isConnected);
      return animated && fx.width===1;
    } finally {HTMLCanvasElement.prototype.getContext=get;}
  })()`);
  await command('Emulation.setEmulatedMedia', {features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  await settle();
  await test('reduced-motion keeps 3D still and uses only an 80ms entry fade', `(async () => {
    await AgyAnimeWallpaper.playOpenAnimation();const overlay=document.querySelector('#agy-anime-open-animation'),fx=overlay.querySelector('canvas'),gl=fx.getContext('webgl');
    // A pending resize/matchMedia notification may repaint once after the costly
    // software driver initialization. A still scene must not keep scheduling RAF.
    await new Promise(resolve=>setTimeout(resolve,150));
    const draw=gl.drawArrays,request=window.requestAnimationFrame;let requests=0,animated=false;
    window.requestAnimationFrame=function(...args){requests++;return request.apply(this,args);};
    gl.drawArrays=function(...args){const p=gl.getParameter(gl.CURRENT_PROGRAM);if(gl.getUniform(p,gl.getUniformLocation(p,'uTime'))!==0)animated=true;return draw.apply(this,args);};
    await new Promise(resolve=>setTimeout(resolve,100));const still=requests===0 && !animated;gl.drawArrays=draw;window.requestAnimationFrame=request;
    const start=performance.now();overlay.click();
    const fade=overlay.style.transitionDuration==='80ms' && !overlay.classList.contains('is-zooming');
    await wallpaperUntil(()=>!overlay.isConnected);
    if(!(still && fade && performance.now()-start<1500 && !document.querySelector('#root').inert))throw Error(JSON.stringify({still,fade,requests,animated,elapsed:performance.now()-start,inert:document.querySelector('#root').inert}));
    return true;
  })()`);
  await command('Emulation.setEmulatedMedia', {features:[]});
  await settle();
  await test('the built-in gate also honors timed opt-out without depending on asset events', `(async () => {
    AgyAnimeWallpaper.setOptions({openAnimTapToEnter:false,openAnimDurationMs:1500});
    const start=performance.now();await AgyAnimeWallpaper.playOpenAnimation();const overlay=document.querySelector('#agy-anime-open-animation');
    const timed=overlay.dataset.phase==='playing' && !overlay.querySelector('.agy-anime-open-hint');
    await wallpaperUntil(()=>!overlay.isConnected,3000);
    AgyAnimeWallpaper.setOptions({openAnimTapToEnter:true});
    return timed && performance.now()-start>=2400 && performance.now()-start<6500 && !document.querySelector('#root').inert;
  })()`);
  await test('Studio selects the built-in door and Preview independently of the wallpaper and enable toggle', `(async () => {
    AgyAnimeWallpaper.setOptions({openAnimEnabled:false,openAnimSource:'none'});AgyAnimeWallpaper.openPanel();
    const builtin=document.querySelector('#agy-anime-open-builtin'), preview=document.querySelector('#agy-anime-open-preview');
    if(!builtin || !preview.disabled)return false;
    builtin.click();
    const chosen=AgyAnimeWallpaper.getSettings(), selected=builtin.getAttribute('aria-pressed')==='true' && !preview.disabled;
    preview.focus();preview.click();
    await wallpaperUntil(()=>!!document.querySelector('#agy-anime-open-animation canvas'));
    const overlay=document.querySelector('#agy-anime-open-animation');
    overlay.querySelector('button').click();
    const restored=document.activeElement===preview;
    AgyAnimeWallpaper.closePanel();
    return chosen.openAnimSource==='builtin' && !chosen.openAnimEnabled && !chosen.enabled && chosen.source==='preset' && selected && restored;
  })()`);
  await test('opening video options clamp duration and reject unsafe URLs without touching wallpaper', `(() => {
    AgyAnimeWallpaper.setOptions({openAnimDurationMs:1,openAnimSource:'url',openAnimUrl:'javascript:alert(1)'});
    const low=AgyAnimeWallpaper.getSettings();
    AgyAnimeWallpaper.setOptions({openAnimDurationMs:99999});
    const high=AgyAnimeWallpaper.getSettings();
    AgyAnimeWallpaper.setOptions({openAnimDurationMs:NaN});
    return low.openAnimDurationMs===1500 && low.openAnimSource==='none' && low.openAnimUrl==='' &&
      high.openAnimDurationMs===8000 && AgyAnimeWallpaper.getSettings().openAnimDurationMs===3800 && !low.enabled && low.source==='preset';
  })()`);
  await test('opening preview with no video is a harmless no-op', `(async () => {
    return await AgyAnimeWallpaper.playOpenAnimation()===false && !document.querySelector('#agy-anime-open-animation');
  })()`);
  await command('Emulation.setDeviceMetricsOverride', {width:412,height:880,deviceScaleFactor:3,mobile:false});
  await settle();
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
    AgyAnimeWallpaper.setOptions({showFab:true});
    const fab = document.querySelector('#agy-anime-fab'); fab.focus();
    AgyAnimeWallpaper.openPanel();
    const dialog = document.querySelector('#agy-anime-panel');
    const open = !dialog.hidden && dialog.contains(document.activeElement);
    dialog.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
    return open && dialog.hidden && document.activeElement === fab;
  })()`);
  await test('drawer toggles opening animation and the optional FAB independently of wallpaper', `(() => {
    AgyAnimeWallpaper.openPanel();
    const enabled=document.querySelector('#agy-anime-open-enabled'), floating=document.querySelector('#agy-anime-floating');
    enabled.checked=true; enabled.dispatchEvent(new Event('change',{bubbles:true}));
    floating.checked=false; floating.dispatchEvent(new Event('change',{bubbles:true}));
    const s=AgyAnimeWallpaper.getSettings();
    const okay=s.openAnimEnabled && !s.showFab && document.querySelector('#agy-anime-fab').hidden &&
      document.querySelector('#agy-anime-open-file').accept.includes('.webm') && !!document.querySelector('#agy-anime-open-preview');
    AgyAnimeWallpaper.setOptions({openAnimEnabled:false}); AgyAnimeWallpaper.closePanel(); return okay;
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
  await test('theme class/style replacement preserves custom media and repairs only wallpaper classes', `(async () => {
    AgyAnimeWallpaper.setOptions({glass:true});
    const img=document.querySelector('#agy-anime-media img');
    let changes=0;
    const observer=new MutationObserver(records=>changes+=records.length);
    observer.observe(document.documentElement,{attributes:true,attributeFilter:['class','style']});
    document.documentElement.className='light host-theme';
    document.documentElement.style.cssText='--background:#fff';
    document.body.className='theme-standalone theme-light';
    await wallpaperUntil(()=>document.documentElement.classList.contains('agy-anime-enabled'));
    await new Promise(resolve=>setTimeout(resolve,100)); observer.disconnect();
    const html=document.documentElement;
    return html.classList.contains('agy-anime-glass') && html.classList.contains('host-theme') &&
      html.classList.contains('light') && !html.classList.contains('dark') &&
      html.style.getPropertyValue('--background')==='#fff' && html.style.getPropertyValue('--agy-anime-opacity')==='0.1' &&
      AgyAnimeWallpaper.getSettings().source==='file' && AgyAnimeWallpaper.probe().mediaLoaded &&
      document.querySelector('#agy-anime-media img')===img && document.querySelector('#agy-anime-canvas').hidden && changes<=8;
  })()`);
  await test('detached wallpaper layers are reattached without replacing or revoking active media', `(async () => {
    const stage=document.querySelector('#agy-anime-wallpaper'), host=document.querySelector('#agy-anime-media');
    const visual=stage.querySelector('.agy-anime-visual'), img=host.querySelector('img'), src=img.src;
    stage.remove(); visual.remove(); host.remove(); img.remove(); stage.hidden=true;
    await wallpaperUntil(()=>stage.parentNode===document.body && host.parentNode===visual && img.parentNode===host);
    return visual.parentNode===stage && img.src===src && img.naturalWidth>0 && !stage.hidden &&
      !host.hidden && AgyAnimeWallpaper.getSettings().source==='file' && document.querySelectorAll('#agy-anime-wallpaper').length===1;
  })()`);
  await test('transient media errors retain the custom selection and recover instead of showing a preset', `(async () => {
    const img=document.querySelector('#agy-anime-media img'), src=img.src;
    img.dispatchEvent(new Event('error'));
    const retained=AgyAnimeWallpaper.probe().mediaLoaded && img.isConnected && img.src===src &&
      document.querySelector('#agy-anime-canvas').hidden && !AgyAnimeWallpaper.probe().running;
    await wallpaperUntil(()=>{
      const next=document.querySelector('#agy-anime-media img');
      return next && next!==img && next.naturalWidth>0;
    });
    const settings=AgyAnimeWallpaper.getSettings(), saved=JSON.parse(localStorage.getItem('agy_anime_wallpaper_v1'));
    return retained && settings.enabled && settings.source==='file' && settings.media.name==='offline.png' && saved.source==='file';
  })()`);
  await test('visibility resume re-creates an invalidated Blob URL and keeps the frozen custom image until ready', `(async () => {
    const img=document.querySelector('#agy-anime-media img'), old=img.src;
    Object.defineProperty(document,'hidden',{configurable:true,value:true});
    document.dispatchEvent(new Event('visibilitychange'));
    URL.revokeObjectURL(old);
    delete document.hidden; document.dispatchEvent(new Event('visibilitychange'));
    await wallpaperUntil(()=>{
      const next=document.querySelector('#agy-anime-media img');
      return next && next!==img && next.src!==old && next.naturalWidth>0 && !next.hidden;
    });
    return AgyAnimeWallpaper.getSettings().source==='file' && AgyAnimeWallpaper.probe().mediaLoaded &&
      document.querySelector('#agy-anime-canvas').hidden && !AgyAnimeWallpaper.probe().running;
  })()`);
  await test('a replaced body gets the existing custom wallpaper and theme observation back', `(async () => {
    const img=document.querySelector('#agy-anime-media img'), body=document.createElement('body');
    body.className='theme-light'; body.appendChild(document.querySelector('#root').cloneNode(true));
    document.body.replaceWith(body);
    await wallpaperUntil(()=>img.isConnected && document.querySelector('#agy-anime-wallpaper').parentNode===body);
    document.documentElement.className='dark';
    await wallpaperUntil(()=>document.documentElement.classList.contains('agy-anime-enabled'));
    return AgyAnimeWallpaper.getSettings().source==='file' && !document.querySelector('#agy-anime-media').hidden;
  })()`);
  await test('a transient localStorage read error cannot disable or reset an active custom selection', `(() => {
    const original=Storage.prototype.getItem, img=document.querySelector('#agy-anime-media img');
    Storage.prototype.getItem=function(key) {
      if(key==='agy_anime_wallpaper_v1') throw new DOMException('Temporarily unavailable','SecurityError');
      return original.call(this,key);
    };
    try { window.dispatchEvent(new StorageEvent('storage',{key:'agy_anime_wallpaper_v1'})); }
    finally { Storage.prototype.getItem=original; }
    return AgyAnimeWallpaper.getSettings().source==='file' && AgyAnimeWallpaper.getSettings().enabled &&
      AgyAnimeWallpaper.probe().mediaLoaded && document.querySelector('#agy-anime-media img')===img;
  })()`);
  await test('temporarily missing IndexedDB data never resets or animates a preset and retries on resume', `(async () => {
    const blob=await(await fetch('/fixture.png')).blob();
    const db=await new Promise((resolve,reject)=>{
      const request=indexedDB.open('agy_anime_wallpaper_media_v1',1);
      request.onsuccess=()=>resolve(request.result); request.onerror=()=>reject(request.error);
    });
    async function write(value) {
      await new Promise((resolve,reject)=>{
        const tx=db.transaction('files','readwrite'), store=tx.objectStore('files');
        if(value) store.put(value,'active'); else store.delete('active');
        tx.oncomplete=resolve; tx.onabort=()=>reject(tx.error);
      });
    }
    AgyAnimeWallpaper.destroy(); await write(null);
    (0,eval)(${JSON.stringify(bundle)});
    await wallpaperUntil(()=>!AgyAnimeWallpaper.probe().loading);
    const retained=AgyAnimeWallpaper.getSettings().source==='file' && AgyAnimeWallpaper.getSettings().enabled &&
      !AgyAnimeWallpaper.probe().running && document.querySelector('#agy-anime-canvas').hidden &&
      JSON.parse(localStorage.getItem('agy_anime_wallpaper_v1')).source==='file';
    await write({blob,name:'offline.png',kind:'image',type:'image/png'}); db.close();
    Object.defineProperty(document,'hidden',{configurable:true,value:true}); document.dispatchEvent(new Event('visibilitychange'));
    delete document.hidden; document.dispatchEvent(new Event('visibilitychange'));
    await wallpaperUntil(()=>AgyAnimeWallpaper.probe().mediaLoaded);
    return retained && AgyAnimeWallpaper.getSettings().source==='file' && document.querySelector('#agy-anime-media img').naturalWidth>0;
  })()`);
  await test('a stale IndexedDB connection is reopened rather than poisoning later restores', `(async () => {
    const transaction=IDBDatabase.prototype.transaction, img=document.querySelector('#agy-anime-media img');
    let closed=false;
    IDBDatabase.prototype.transaction=function(...args) {
      if(!closed && this.name==='agy_anime_wallpaper_media_v1') { closed=true; this.close(); }
      return transaction.apply(this,args);
    };
    try {
      img.dispatchEvent(new Event('error'));
      await wallpaperUntil(()=>document.querySelector('#agy-anime-media img')!==img);
      AgyAnimeWallpaper.setEnabled(false); AgyAnimeWallpaper.setEnabled(true);
      await wallpaperUntil(()=>AgyAnimeWallpaper.probe().mediaLoaded);
      return closed && document.querySelector('#agy-anime-media img').naturalWidth>0 && AgyAnimeWallpaper.getSettings().source==='file';
    } finally { IDBDatabase.prototype.transaction=transaction; }
  })()`);
  await test('an active local Blob can recover even while IndexedDB reads are unavailable', `(async () => {
    const get=IDBObjectStore.prototype.get, img=document.querySelector('#agy-anime-media img');
    IDBObjectStore.prototype.get=function(key) {
      if(this.name==='files') throw new DOMException('Temporarily unavailable','SecurityError');
      return get.call(this,key);
    };
    try {
      img.dispatchEvent(new Event('error'));
      await wallpaperUntil(()=>{
        const next=document.querySelector('#agy-anime-media img');
        return next && next!==img && next.naturalWidth>0;
      });
      return AgyAnimeWallpaper.getSettings().source==='file' && !AgyAnimeWallpaper.probe().running;
    } finally { IDBObjectStore.prototype.get=get; }
  })()`);
  await test('an unchanged storage notification cannot cancel a newer custom import', `(async () => {
    const blob=await(await fetch('/fixture.png')).blob();
    const pending=AgyAnimeWallpaper.setMediaFile(new File([blob],'new-choice.png',{type:'image/png'}));
    window.dispatchEvent(new StorageEvent('storage',{key:'agy_anime_wallpaper_v1'}));
    try { await pending; } catch(e) { return false; }
    return AgyAnimeWallpaper.getSettings().source==='file' && AgyAnimeWallpaper.getSettings().media.name==='new-choice.png';
  })()`);
  await test('background/resume during a new import cannot restore the older custom choice over it', `(async () => {
    const blob=await(await fetch('/fixture.png')).blob();
    const pending=AgyAnimeWallpaper.setMediaFile(new File([blob],'resume-choice.png',{type:'image/png'}));
    Object.defineProperty(document,'hidden',{configurable:true,value:true}); document.dispatchEvent(new Event('visibilitychange'));
    delete document.hidden; document.dispatchEvent(new Event('visibilitychange'));
    await pending;
    return AgyAnimeWallpaper.getSettings().source==='file' && AgyAnimeWallpaper.getSettings().media.name==='resume-choice.png';
  })()`);
  await test('choosing a preset cancels a scheduled custom-media recovery', `(async () => {
    document.querySelector('#agy-anime-media img').dispatchEvent(new Event('error'));
    AgyAnimeWallpaper.setPreset('shinkai_sky');
    await new Promise(resolve=>setTimeout(resolve,1200));
    return AgyAnimeWallpaper.getSettings().source==='preset' && !AgyAnimeWallpaper.probe().mediaLoaded &&
      AgyAnimeWallpaper.getSettings().preset==='shinkai_sky' && !document.querySelector('#agy-anime-canvas').hidden;
  })()`);
  await test('last user choice wins over an outstanding async file import', `(async () => {
    const blob = await (await fetch('/fixture.png')).blob();
    const pending = AgyAnimeWallpaper.setMediaFile(new File([blob], 'late.png', {type:'image/png'}));
    AgyAnimeWallpaper.setPreset('cyber_tokyo');
    try { await pending; } catch(e) { if(e.name !== 'AbortError') throw e; }
    return AgyAnimeWallpaper.getSettings().source === 'preset' && AgyAnimeWallpaper.getSettings().preset === 'cyber_tokyo';
  })()`);
  await test('real local WebM plays muted and obeys animation speed', `(async () => {
    AgyAnimeWallpaper.setEnabled(false);
    const canvas = document.createElement('canvas'); canvas.width=32; canvas.height=32;
    canvas.getContext('2d',{willReadFrequently:true}).fillRect(0,0,32,32);
    const stream = canvas.captureStream(10), chunks=[];
    const recorder = new MediaRecorder(stream,{mimeType:'video/webm'});
    const recorded = new Promise(resolve => { recorder.ondataavailable=e=>chunks.push(e.data); recorder.onstop=resolve; });
    recorder.start();
    // Changing pixels over real time is essential: one black-on-black draw
    // produces a 1ms WebM that never has a usable playback window after seeking.
    for(let i=0;i<10;i++) {
      canvas.getContext('2d').fillStyle='hsl('+i*30+',70%,50%)';
      canvas.getContext('2d').fillRect(0,0,32,32);
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    recorder.stop(); await recorded;
    stream.getTracks().forEach(track=>track.stop());
    window.animeVideoFile=new File(chunks,'loop.webm',{type:'video/webm'});
    await AgyAnimeWallpaper.setMediaFile(animeVideoFile);
    AgyAnimeWallpaper.setOptions({speed:0.5});
    const video=document.querySelector('#agy-anime-media video');
    return !!video && video.muted && video.loop && video.playsInline && video.playbackRate === 0.5;
  })()`);
  await test('ended video restarts muted playback even if the native loop stops', `(async () => {
    const video=document.querySelector('#agy-anime-media video');
    await wallpaperUntil(()=>!video.paused); video.pause(); video.dispatchEvent(new Event('ended'));
    await wallpaperUntil(()=>!video.paused);
    return video.loop && video.muted && video.playsInline && AgyAnimeWallpaper.getSettings().source==='file';
  })()`);
  await test('document.hidden cancels RAF and pauses video immediately', `(() => {
    Object.defineProperty(document,'hidden',{configurable:true,value:true});
    document.dispatchEvent(new Event('visibilitychange'));
    const video=document.querySelector('#agy-anime-media video');
    return !AgyAnimeWallpaper.probe().running && video.paused;
  })()`);
  await test('visibility resume restores an emptied video decoder from IndexedDB without a preset flash', `(async () => {
    const old=document.querySelector('#agy-anime-media video'); old.removeAttribute('src'); old.load();
    delete document.hidden; document.dispatchEvent(new Event('visibilitychange'));
    const retained=AgyAnimeWallpaper.getSettings().source==='file' && document.querySelector('#agy-anime-canvas').hidden && !AgyAnimeWallpaper.probe().running;
    await wallpaperUntil(()=>{
      const video=document.querySelector('#agy-anime-media video');
      return video && video!==old && video.readyState>=2 && !video.paused;
    });
    const video=document.querySelector('#agy-anime-media video');
    return retained && video.muted && video.loop && video.playsInline && video.playbackRate===0.5;
  })()`);
  await test('pageshow retries an interrupted video without changing the saved source', `(async () => {
    const old=document.querySelector('#agy-anime-media video');
    window.dispatchEvent(new Event('pagehide')); old.removeAttribute('src'); old.load();
    window.dispatchEvent(new Event('pageshow'));
    await wallpaperUntil(()=>{
      const video=document.querySelector('#agy-anime-media video');
      return video && video!==old && video.readyState>=2 && !video.paused;
    });
    return !AgyAnimeWallpaper.probe().suspended && AgyAnimeWallpaper.getSettings().source==='file' &&
      JSON.parse(localStorage.getItem('agy_anime_wallpaper_v1')).source==='file';
  })()`);
  webm=Buffer.from(await evaluate(`(async () => btoa(String.fromCharCode(...new Uint8Array(await animeVideoFile.arrayBuffer()))))()`),'base64');
  await test('opening files reject images and save a separate IndexedDB record without replacing wallpaper', `(async () => {
    const wallpaper=document.querySelector('#agy-anime-media video'), before=AgyAnimeWallpaper.getSettings().media;
    let rejected=false;
    try { await AgyAnimeWallpaper.setOpenAnimationFile(new File(['bad'],'bad.png',{type:'image/png'})); } catch(e) { rejected=true; }
    AgyAnimeWallpaper.openPanel();
    const input=document.querySelector('#agy-anime-open-file'), transfer=new DataTransfer(); transfer.items.add(animeVideoFile);
    input.files=transfer.files; input.dispatchEvent(new Event('change',{bubbles:true}));
    await wallpaperUntil(()=>AgyAnimeWallpaper.getSettings().openAnimSource==='file' && !document.querySelector('#agy-anime-panel').hasAttribute('aria-busy'));
    AgyAnimeWallpaper.closePanel();
    const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('agy_anime_wallpaper_media_v1',1);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
    const saved=await new Promise((resolve,reject)=>{const tx=db.transaction('files'),r=tx.objectStore('files').get('active');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);}); db.close();
    return rejected && saved.name==='loop.webm' && saved.blob instanceof Blob && AgyAnimeWallpaper.getSettings().openAnimSource==='file' &&
      !AgyAnimeWallpaper.getSettings().openAnimEnabled && JSON.stringify(AgyAnimeWallpaper.getSettings().media)===JSON.stringify(before) && document.querySelector('#agy-anime-media video')===wallpaper;
  })()`);
  await test('idle and door files save concurrently into independent slots without replacing wallpaper', `(async () => {
    const before=AgyAnimeWallpaper.getSettings().media;
    await Promise.all([
      AgyAnimeWallpaper.setOpenAnimationFile(animeVideoFile),
      AgyAnimeWallpaper.setOpenAnimationFile(new File([animeVideoFile],'door.webm',{type:'video/webm'}),'enter')
    ]);
    const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('agy_anime_wallpaper_media_v1',1);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
    const slots=await Promise.all(['active','open-animation','open-animation-enter'].map(key=>new Promise((resolve,reject)=>{
      const r=db.transaction('files').objectStore('files').get(key);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
    })));db.close();
    const s=AgyAnimeWallpaper.getSettings();
    return slots.every(slot=>slot.blob instanceof Blob) && slots[1].name==='loop.webm' && slots[2].name==='door.webm' &&
      s.openAnimSource==='file' && s.openAnimEnterSource==='file' && JSON.stringify(s.media)===JSON.stringify(before) &&
       !JSON.stringify(JSON.parse(localStorage.getItem('agy_anime_wallpaper_v1'))).includes('blob:');
  })()`);
  await test('selecting the built-in door ignores but preserves both custom video slots', `(async () => {
    const before=AgyAnimeWallpaper.getSettings();AgyAnimeWallpaper.openPanel();
    document.querySelector('#agy-anime-open-builtin').click();
    const builtin=AgyAnimeWallpaper.getSettings(), hidden=document.querySelector('#agy-anime-enter-slot').hidden;
    await AgyAnimeWallpaper.playOpenAnimation();
    const overlay=document.querySelector('#agy-anime-open-animation');
    const single=!overlay.querySelector('video,img') && overlay.querySelector('.agy-anime-gate3d').dataset.renderer==='webgl';
    overlay.querySelector('button').click();
    AgyAnimeWallpaper.setOptions({openAnimSource:'file'});
    const visible=!document.querySelector('#agy-anime-enter-slot').hidden;AgyAnimeWallpaper.closePanel();
    await AgyAnimeWallpaper.playOpenAnimation();
    const custom=document.querySelector('#agy-anime-open-animation');
    await wallpaperUntil(()=>Array.from(custom.querySelectorAll('video')).every(v=>v.readyState>=2));
    const restored=custom.querySelectorAll('video').length===2 && Array.from(custom.querySelectorAll('video')).every(v=>v.src.startsWith('blob:'));
    custom.querySelector('button').click();
    return hidden && visible && single && restored && builtin.openAnimEnterSource===before.openAnimEnterSource &&
      JSON.stringify(builtin.media)===JSON.stringify(before.media);
  })()`);
  await test('door URL form and tap toggle are independent, validate URLs, and allow removing a door clip', `(async () => {
    AgyAnimeWallpaper.openPanel();
    const tap=document.querySelector('#agy-anime-open-tap');
    tap.checked=false;tap.dispatchEvent(new Event('change',{bubbles:true}));
    const off=!AgyAnimeWallpaper.getSettings().openAnimTapToEnter;
    tap.checked=true;tap.dispatchEvent(new Event('change',{bubbles:true}));
    document.querySelector('#agy-anime-enter-url').value=location.origin+'/door.webm';
    document.querySelector('#agy-anime-enter-url-form').dispatchEvent(new Event('submit',{cancelable:true,bubbles:true}));
    await wallpaperUntil(()=>!document.querySelector('#agy-anime-panel').hasAttribute('aria-busy'));
    const saved=AgyAnimeWallpaper.getSettings();let rejected=false;
    try { await AgyAnimeWallpaper.setOpenAnimationUrl('javascript:alert(1)','enter'); } catch(e) { rejected=true; }
    document.querySelector('#agy-anime-enter-clear').click();
    const removed=AgyAnimeWallpaper.getSettings().openAnimEnterSource==='none';
    AgyAnimeWallpaper.closePanel();
    return off && rejected && saved.openAnimTapToEnter && saved.openAnimSource==='file' &&
      saved.openAnimEnterSource==='url' && saved.openAnimEnterUrl===location.origin+'/door.webm' && removed;
  })()`);
  await test('idle gate loops beyond the legacy duration with minimal prompt and top-right Skip', `(async () => {
    AgyAnimeWallpaper.setOptions({openAnimTapToEnter:true,openAnimDurationMs:1500});
    await AgyAnimeWallpaper.playOpenAnimation();
    const overlay=document.querySelector('#agy-anime-open-animation'), video=overlay.querySelector('video');
    await wallpaperUntil(()=>video.readyState>=2 && !video.paused);
    video.dispatchEvent(new Event('ended'));
    await new Promise(resolve=>setTimeout(resolve,1800));
    const hint=overlay.querySelector('.agy-anime-open-hint'), skip=overlay.querySelector('button');
    return overlay.isConnected && overlay.dataset.phase==='idle' && video.loop && video.muted && video.playsInline &&
      hint.textContent==='Tap anywhere to enter' && getComputedStyle(hint).backgroundColor==='rgba(0, 0, 0, 0)' &&
      getComputedStyle(hint).animationName==='agy-gate-breathe' && skip.getBoundingClientRect().top<80 &&
      skip.getBoundingClientRect().right>innerWidth-80 && document.querySelector('#root').inert;
  })()`);
  await test('a single-video tap zooms through the gate and dissolves in 560ms without trapping input', `(async () => {
    const overlay=document.querySelector('#agy-anime-open-animation'), video=overlay.querySelector('video'), start=performance.now();
    overlay.click();
    const zoom=overlay.classList.contains('is-zooming') && video.style.transform==='scale(1.16)' &&
      overlay.style.transitionDuration==='560ms' && !document.querySelector('#root').inert && overlay.style.pointerEvents==='none';
    await wallpaperUntil(()=>!overlay.isConnected);
    return zoom && performance.now()-start>=520 && performance.now()-start<1100 && !video.getAttribute('src');
  })()`);
  await test('door URL crossfades on first tap, does not loop or cut at the old duration, and fades on ended', `(async () => {
    await AgyAnimeWallpaper.setOpenAnimationUrl(location.origin+'/door.webm','enter');
    await AgyAnimeWallpaper.playOpenAnimation();
    const overlay=document.querySelector('#agy-anime-open-animation'), idle=overlay.querySelector('video'), door=overlay.querySelector('.agy-anime-enter-video');
    await wallpaperUntil(()=>idle.readyState>=2 && door.readyState>=2);
    const waiting=door.paused && door.style.opacity==='0';door.playbackRate=.25;overlay.click();
    await wallpaperUntil(()=>!door.paused && door.style.opacity==='1');
    await new Promise(resolve=>setTimeout(resolve,1700));
    const playing=overlay.isConnected && overlay.dataset.phase==='entering' && idle.paused && !door.loop && door.muted && door.playsInline &&
      door.src===location.origin+'/door.webm' && overlay.querySelector('.agy-anime-open-hint').hidden;
    door.dispatchEvent(new Event('ended'));await wallpaperUntil(()=>!overlay.isConnected);
    return waiting && playing && !idle.getAttribute('src') && !door.getAttribute('src') && !document.querySelector('#root').inert;
  })()`);
  await test('a second tap or Skip exits the door transition without waiting for ended', `(async () => {
    for(const useSkip of [false,true]) {
      await AgyAnimeWallpaper.playOpenAnimation();
      const overlay=document.querySelector('#agy-anime-open-animation');
      await wallpaperUntil(()=>Array.from(overlay.querySelectorAll('video')).every(video=>video.readyState>=2));
      overlay.click();
      if(useSkip)overlay.querySelector('button').click();else overlay.click();
      if(overlay.style.pointerEvents!=='none')return false;
      await wallpaperUntil(()=>!overlay.isConnected);
    }
    return true;
  })()`);
  await test('changing idle selection cannot cancel a concurrent door file save', `(async () => {
    const pending=AgyAnimeWallpaper.setOpenAnimationFile(animeVideoFile,'enter');
    await AgyAnimeWallpaper.setOpenAnimationUrl(location.origin+'/fixture.webm');await pending;
    const s=AgyAnimeWallpaper.getSettings();
    AgyAnimeWallpaper.setOptions({openAnimSource:'file',openAnimUrl:'',openAnimEnabled:true});
    return s.openAnimSource==='url' && s.openAnimEnterSource==='file';
  })()`);
  await command('Page.reload'); await ready();
  await test('both local video slots and tap-to-enter survive reload independently', `(async () => {
    await wallpaperUntil(()=>!!document.querySelector('#agy-anime-open-animation .agy-anime-enter-video'));
    const overlay=document.querySelector('#agy-anime-open-animation'), videos=Array.from(overlay.querySelectorAll('video'));
    await wallpaperUntil(()=>videos.every(video=>video.readyState>=2));
    const s=AgyAnimeWallpaper.getSettings(), okay=s.openAnimTapToEnter && s.openAnimSource==='file' && s.openAnimEnterSource==='file' &&
      videos.every(video=>video.src.startsWith('blob:')) && videos[0].loop && videos[1].paused;
    overlay.querySelector('button').click();await wallpaperUntil(()=>!overlay.isConnected);
    AgyAnimeWallpaper.setOptions({openAnimEnabled:false,openAnimEnterSource:'none',openAnimEnterUrl:''});
    return okay;
  })()`);
  await test('gate autoplay rejection leaves a one-tap escape instead of locking the app', `(async () => {
    const play=HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play=function(){return Promise.reject(new DOMException('blocked','NotAllowedError'));};
    try {
      await AgyAnimeWallpaper.playOpenAnimation();await new Promise(resolve=>setTimeout(resolve,25));
      const overlay=document.querySelector('#agy-anime-open-animation');overlay.click();
      const released=!document.querySelector('#root').inert && overlay.style.pointerEvents==='none';
      await wallpaperUntil(()=>!overlay.isConnected);return released;
    } finally { HTMLMediaElement.prototype.play=play; }
  })()`);
  await test('invalid idle and door URLs remain skippable and never leave an invisible input blocker', `(async () => {
    await AgyAnimeWallpaper.setOpenAnimationUrl(location.origin+'/invalid.webm');
    await AgyAnimeWallpaper.playOpenAnimation();
    let overlay=document.querySelector('#agy-anime-open-animation');
    await wallpaperUntil(()=>!!overlay.querySelector('video').error);overlay.click();await wallpaperUntil(()=>!overlay.isConnected);
    await AgyAnimeWallpaper.setOpenAnimationUrl(location.origin+'/fixture.webm');
    await AgyAnimeWallpaper.setOpenAnimationUrl(location.origin+'/invalid.webm','enter');
    await AgyAnimeWallpaper.playOpenAnimation();overlay=document.querySelector('#agy-anime-open-animation');
    await wallpaperUntil(()=>overlay.querySelector('video').readyState>=2 && !!overlay.querySelector('.agy-anime-enter-video').error);
    overlay.click();await wallpaperUntil(()=>!overlay.isConnected);
    return !document.querySelector('#root').inert;
  })()`);
  await test('Skip is available before a pending IndexedDB preparation and late completion cannot remount', `(async () => {
    AgyAnimeWallpaper.setOptions({openAnimSource:'file',openAnimUrl:'',openAnimEnterSource:'none'});
    const transaction=IDBDatabase.prototype.transaction;let complete;
    IDBDatabase.prototype.transaction=function(...args) {
      const tx=transaction.apply(this,args);
      if(this.name==='agy_anime_wallpaper_media_v1')tx.addEventListener('complete',event=>{event.stopImmediatePropagation();complete=()=>tx.oncomplete();},{once:true});
      return tx;
    };
    try {
      const pending=AgyAnimeWallpaper.playOpenAnimation(), overlay=document.querySelector('#agy-anime-open-animation');
      await wallpaperUntil(()=>typeof complete==='function');overlay.querySelector('button').click();
      const mounted=await pending;if(complete)complete();await new Promise(resolve=>setTimeout(resolve,25));
      return mounted===false && !overlay.isConnected && !document.querySelector('#agy-anime-open-animation') && !document.querySelector('#root').inert;
    } finally { IDBDatabase.prototype.transaction=transaction; }
  })()`);
  await test('opt-out preserves the legacy timed non-looping intro', `(() => {
    AgyAnimeWallpaper.setOptions({openAnimTapToEnter:false,openAnimDurationMs:3800});
    return !AgyAnimeWallpaper.getSettings().openAnimTapToEnter;
  })()`);
  await test('opening preview uses an actual non-looping muted inline video and exits immediately on Skip', `(async () => {
    AgyAnimeWallpaper.openPanel(); const preview=document.querySelector('#agy-anime-open-preview'); preview.focus();
    preview.click(); await wallpaperUntil(()=>!!document.querySelector('#agy-anime-open-animation video'));
    const overlay=document.querySelector('#agy-anime-open-animation'), video=overlay.querySelector('video'), skip=overlay.querySelector('button');
    const okay=video instanceof HTMLVideoElement && video.autoplay && video.muted && video.playsInline && !video.loop &&
      getComputedStyle(video).objectFit==='cover' && getComputedStyle(overlay).zIndex==='2147483645' && !overlay.querySelector('canvas');
    skip.click();
    const skipped=!overlay.isConnected && overlay.style.pointerEvents==='none';
    await wallpaperUntil(()=>!overlay.isConnected);
    const restored=document.activeElement===preview && !video.getAttribute('src'); AgyAnimeWallpaper.closePanel();
    return okay && skipped && restored && AgyAnimeWallpaper.getSettings().source==='file';
  })()`);
  await test('native video ended and decoder errors both dismiss the opening overlay', `(async () => {
    for(const type of ['ended','error']) {
      await AgyAnimeWallpaper.playOpenAnimation();
      const overlay=document.querySelector('#agy-anime-open-animation');
      overlay.querySelector('video').dispatchEvent(new Event(type));
      await wallpaperUntil(()=>!overlay.isConnected);
    }
    return AgyAnimeWallpaper.getSettings().openAnimSource==='file';
  })()`);
  await test('a stalled opening video cannot outlive its duration and 380ms fade', `(async () => {
    AgyAnimeWallpaper.setOptions({openAnimDurationMs:1500}); const start=performance.now();
    await AgyAnimeWallpaper.playOpenAnimation();
    const overlay=document.querySelector('#agy-anime-open-animation'), video=overlay.querySelector('video');
    await wallpaperUntil(()=>video.readyState>=2); video.pause();
    await wallpaperUntil(()=>!overlay.isConnected,3000);
    const elapsed=performance.now()-start;
    return elapsed>=1800 && elapsed<2800 && !video.getAttribute('src');
  })()`);
  await test('autoplay rejection fades away without leaving a blocking overlay', `(async () => {
    const play=HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play=function(){return Promise.reject(new DOMException('blocked','NotAllowedError'));};
    try { await AgyAnimeWallpaper.playOpenAnimation(); await wallpaperUntil(()=>!document.querySelector('#agy-anime-open-animation')); return true; }
    finally { HTMLMediaElement.prototype.play=play; }
  })()`);
  await test('changing source cancels an outstanding local opening read and the latest preview wins', `(async () => {
    const first=AgyAnimeWallpaper.playOpenAnimation();
    AgyAnimeWallpaper.setOpenAnimationUrl(location.origin+'/fixture.webm');
    const latest=await AgyAnimeWallpaper.playOpenAnimation(); await first;
    const overlays=document.querySelectorAll('#agy-anime-open-animation');
    const okay=latest && overlays.length===1 && overlays[0].querySelector('video').src===location.origin+'/fixture.webm';
    overlays[0].querySelector('button').click(); await wallpaperUntil(()=>!document.querySelector('#agy-anime-open-animation'));
    return okay;
  })()`);
  await test('direct URL form saves the source and invalid media dismisses safely', `(async () => {
    AgyAnimeWallpaper.openPanel();
    document.querySelector('#agy-anime-open-url').value=location.origin+'/invalid.webm';
    document.querySelector('#agy-anime-open-url-form').dispatchEvent(new Event('submit',{cancelable:true,bubbles:true}));
    await AgyAnimeWallpaper.playOpenAnimation(); await wallpaperUntil(()=>!document.querySelector('#agy-anime-open-animation'));
    const okay=AgyAnimeWallpaper.getSettings().openAnimUrl===location.origin+'/invalid.webm';
    AgyAnimeWallpaper.closePanel(); return okay;
  })()`);
  await test('opening playback is disposed on background and cannot reappear on pageshow', `(async () => {
    AgyAnimeWallpaper.setOpenAnimationUrl(location.origin+'/fixture.webm');
    await AgyAnimeWallpaper.playOpenAnimation(); window.dispatchEvent(new Event('pagehide'));
    const gone=!document.querySelector('#agy-anime-open-animation'); window.dispatchEvent(new Event('pageshow'));
    await new Promise(resolve=>setTimeout(resolve,50)); return gone && !document.querySelector('#agy-anime-open-animation');
  })()`);
  await test('clearing wallpaper media leaves the saved opening file intact', `(async () => {
    AgyAnimeWallpaper.setOptions({openAnimSource:'file',openAnimUrl:'',openAnimEnabled:true,openAnimDurationMs:3800});
    await AgyAnimeWallpaper.clearMedia(); AgyAnimeWallpaper.setEnabled(false);
    const saved=JSON.parse(localStorage.getItem('agy_anime_wallpaper_v1'));
    return saved.openAnimEnabled && saved.openAnimSource==='file' && saved.source==='preset' && !saved.enabled && !JSON.stringify(saved).includes('blob:');
  })()`);
  await command('Page.reload'); await ready();
  await test('saved local opening video autoplays after reload even while wallpaper is disabled', `(async () => {
    await wallpaperUntil(()=>!!document.querySelector('#agy-anime-open-animation video'));
    const overlay=document.querySelector('#agy-anime-open-animation'), video=overlay.querySelector('video');
    await wallpaperUntil(()=>video.readyState>=2);
    const okay=!AgyAnimeWallpaper.getSettings().enabled && video.muted && video.playsInline;
    await wallpaperUntil(()=>!overlay.isConnected);
    return okay && !AgyAnimeWallpaper.probe().running;
  })()`);
  await test('an unresolved IndexedDB read times out without a late opening overlay', `(async () => {
    const transaction=IDBDatabase.prototype.transaction; let complete;
    IDBDatabase.prototype.transaction=function(...args) {
      const tx=transaction.apply(this,args);
      if(this.name==='agy_anime_wallpaper_media_v1') tx.addEventListener('complete',event=>{
        event.stopImmediatePropagation(); complete=()=>tx.oncomplete();
      },{once:true});
      return tx;
    };
    try {
      AgyAnimeWallpaper.setOptions({openAnimDurationMs:1500}); const start=performance.now();
      const mounted=await AgyAnimeWallpaper.playOpenAnimation();
      const elapsed=performance.now()-start, bounded=elapsed>=1450 && elapsed<2500 && typeof complete==='function';
      if(complete) complete(); await new Promise(resolve=>setTimeout(resolve,50));
      return mounted===false && bounded && !document.querySelector('#agy-anime-open-animation');
    } finally { IDBDatabase.prototype.transaction=transaction; }
  })()`);
  await test('direct URL opening settings persist for the next page load', `(async () => {
    AgyAnimeWallpaper.setOptions({openAnimEnabled:true,openAnimDurationMs:3800});
    await AgyAnimeWallpaper.setOpenAnimationUrl(location.origin+'/fixture.webm');
    return JSON.parse(localStorage.getItem('agy_anime_wallpaper_v1')).openAnimSource==='url';
  })()`);
  await command('Page.reload'); await ready();
  await test('saved URL opening video autoplays once and does not restart on pageshow', `(async () => {
    await wallpaperUntil(()=>!!document.querySelector('#agy-anime-open-animation video'));
    const overlay=document.querySelector('#agy-anime-open-animation'), video=overlay.querySelector('video');
    await wallpaperUntil(()=>video.readyState>=2);
    const correct=video.src===location.origin+'/fixture.webm';
    overlay.querySelector('button').click(); await wallpaperUntil(()=>!overlay.isConnected);
    window.dispatchEvent(new Event('pageshow')); await new Promise(resolve=>setTimeout(resolve,50));
    AgyAnimeWallpaper.setOptions({openAnimEnabled:false});
    return correct && !document.querySelector('#agy-anime-open-animation');
  })()`);
  await settle(); await command('Page.reload'); await ready();
  await test('disabled opening animation never autoplays a previously saved URL', `(async () => {
    await new Promise(resolve=>setTimeout(resolve,100));
    const gone=!document.querySelector('#agy-anime-open-animation');
    AgyAnimeWallpaper.setOptions({openAnimSource:'file'});
    return gone && !AgyAnimeWallpaper.getSettings().openAnimEnabled;
  })()`);
  await test('destroy cancels a pending preview before IndexedDB resolves', `(async () => {
    const pending=AgyAnimeWallpaper.playOpenAnimation(); AgyAnimeWallpaper.destroy(); await pending;
    await new Promise(resolve=>setTimeout(resolve,100));
    const gone=!document.querySelector('#agy-anime-open-animation');
    (0,eval)(${JSON.stringify(bundle)}); AgyAnimeWallpaper.setOptions({openAnimEnabled:false});
    return gone && !document.querySelector('#agy-anime-open-animation');
  })()`);
  await test('visibility restoration resumes the preset without a time jump', `(() => {
    Object.defineProperty(document,'hidden',{configurable:true,value:true});
    document.dispatchEvent(new Event('visibilitychange'));
    AgyAnimeWallpaper.setPreset('sakura_night');
    const paused=!AgyAnimeWallpaper.probe().running;
    delete document.hidden; document.dispatchEvent(new Event('visibilitychange'));
    return paused && AgyAnimeWallpaper.probe().running;
  })()`);
  await command('Emulation.setEmulatedMedia', { features: [{ name:'prefers-reduced-motion', value:'reduce' }] });
  await settle();
  await test('reduced-motion paints a still frame without a RAF loop', `wallpaperUntil(()=>!AgyAnimeWallpaper.probe().running && AgyAnimeWallpaper.probe().reducedMotion)`);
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
