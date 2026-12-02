/** Mounting, adaptive-resolution RAF scheduler and lifecycle management. */
function cancelOpenAnimation() {
  if (state.openAnimation) state.openAnimation.dispose();
}
function playBuiltinOpenAnimation() {
  return new Promise(function (resolve) {
    var gated = settings.openAnimTapToEnter, closed = false, entering = false, released = false;
    var timer, fadeTimer, effects, disposers = [];
    var returnFocus = doc.activeElement, root = doc.getElementById('root'), rootWasInert = root && root.inert;
    var overlay = doc.createElement('div'); overlay.id = 'agy-anime-open-animation'; overlay.className = 'is-builtin'; overlay.tabIndex = -1;
    overlay.dataset.phase = gated ? 'idle' : 'playing';
    overlay.setAttribute('role', 'dialog'); overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', gated ? 'Tap anywhere to enter' : 'Ever-After opening');
    overlay.style.cssText = 'position:fixed;inset:0;z-index:2147483645;overflow:hidden;background:linear-gradient(#070b18,#101936,#1c2444);opacity:1;';
    effects = createBuiltinGate3D(overlay, dispose);
    var bloom = doc.createElement('div'); bloom.className = 'agy-anime-open-bloom'; bloom.setAttribute('aria-hidden', 'true'); overlay.appendChild(bloom);
    var hint;
    if (gated) { hint = doc.createElement('p'); hint.className = 'agy-anime-open-hint'; hint.textContent = 'Tap anywhere to enter'; overlay.appendChild(hint); }
    var skip = doc.createElement('button'); skip.type = 'button'; skip.className = 'agy-anime-open-skip'; skip.textContent = 'Skip';
    skip.setAttribute('aria-label', 'Skip opening animation'); overlay.appendChild(skip);
    var record = { dispose: dispose, syncMotion: effects.syncMotion }; state.openAnimation = record;
    function on(element, type, handler) {
      element.addEventListener(type, handler); disposers.push(function () { element.removeEventListener(type, handler); });
    }
    function releaseInput() {
      if (released) return;
      released = true;
      if (root && 'inert' in root) root.inert = rootWasInert;
      overlay.removeAttribute('aria-modal'); overlay.style.pointerEvents = 'none';
    }
    function dispose() {
      if (closed) return;
      closed = true; window.clearTimeout(timer); window.clearTimeout(fadeTimer);
      effects.dispose(); disposers.splice(0).forEach(function (remove) { remove(); });
      var restoreFocus = overlay.contains(doc.activeElement);
      releaseInput(); overlay.remove();
      if (restoreFocus && returnFocus && returnFocus.isConnected && !returnFocus.hidden) {
        try { returnFocus.focus({ preventScroll: true }); } catch (e) { /* The host may have replaced the focused control. */ }
      }
      if (state.openAnimation === record) state.openAnimation = null;
      resolve(false);
    }
    function enter() {
      if (closed) return;
      if (entering) { dispose(); return; }
      entering = true; overlay.dataset.phase = 'entering';
      window.clearTimeout(timer);
      if (hint) hint.hidden = true;
      var duration = state.reducedMotion ? 80 : 950;
      if (!state.reducedMotion) {
        effects.enter(); overlay.classList.add('is-zooming');
      }
      // Keep the gate visible for the real door rotation and camera dolly. Only
      // dissolve to the app after the warm bloom; no nearly-invisible 3D animation.
      releaseInput(); overlay.style.transitionDuration = duration + 'ms';
      if (state.reducedMotion) { overlay.style.transition = 'opacity 80ms ease'; overlay.style.opacity = '0'; }
      else overlay.classList.add('is-dissolving');
      fadeTimer = window.setTimeout(dispose, duration);
    }
    on(overlay, 'click', function (event) {
      event.preventDefault(); event.stopPropagation();
      if (event.target === skip || skip.contains(event.target)) dispose(); else enter();
    });
    on(overlay, 'keydown', function (event) {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); dispose(); }
      else if (event.key === 'Tab') { event.preventDefault(); skip.focus(); }
      else if ((event.key === 'Enter' || event.key === ' ') && event.target !== skip) { event.preventDefault(); event.stopPropagation(); enter(); }
    });
    on(window, 'resize', effects.resize);
    if (window.visualViewport) on(window.visualViewport, 'resize', effects.resize);
    doc.body.appendChild(overlay);
    if (root && 'inert' in root) root.inert = true;
    overlay.focus({ preventScroll: true }); effects.resize();
    if (window.MutationObserver) {
      var observer = new window.MutationObserver(function () { if (!overlay.isConnected) dispose(); });
      observer.observe(doc.body, { childList: true }); observer.observe(doc.documentElement, { childList: true });
      disposers.push(function () { observer.disconnect(); });
    }
    if (!gated) timer = window.setTimeout(enter, settings.openAnimDurationMs);
    resolve(true);
  });
}
function playOpenAnimation() {
  cancelOpenAnimation();
  if (state.destroyed || !doc.body || doc.hidden || state.suspended || settings.openAnimSource === 'none') return Promise.resolve(false);
  if (settings.openAnimSource === 'builtin') return playBuiltinOpenAnimation();
  var source = settings.openAnimSource, url = settings.openAnimUrl, gated = settings.openAnimTapToEnter;
  var enterSource = settings.openAnimEnterSource, enterUrl = settings.openAnimEnterUrl;
  return new Promise(function (resolve) {
    var overlay, video, enterVideo, skip, hint, timer, loadTimer, fadeTimer, closed = false, fading = false;
    var phase = gated ? 'idle' : 'playing', unavailable = false, enterReady = false, enterFailed = false;
    var objectUrls = [], disposers = [];
    var returnFocus = doc.activeElement;
    var root = doc.getElementById('root'), rootWasInert = root && root.inert;
    var record = { dispose: dispose };
    state.openAnimation = record;
    function on(element, type, handler) {
      element.addEventListener(type, handler);
      disposers.push(function () { element.removeEventListener(type, handler); });
    }
    function releaseInput() {
      if (root && 'inert' in root) root.inert = rootWasInert;
      overlay.removeAttribute('aria-modal'); overlay.style.pointerEvents = 'none';
    }
    function dispose() {
      if (closed) return;
      closed = true;
      window.clearTimeout(timer); window.clearTimeout(loadTimer); window.clearTimeout(fadeTimer);
      disposers.splice(0).forEach(function (remove) { remove(); });
      [video, enterVideo].forEach(function (element) {
        if (!element) return;
        try { element.pause(); element.removeAttribute('src'); element.load(); } catch (e) { /* Remove even when the decoder has gone away. */ }
      });
      var restoreFocus = overlay.contains(doc.activeElement);
      if (!fading) releaseInput();
      if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
      if (restoreFocus && returnFocus && returnFocus.isConnected && !returnFocus.hidden) {
        try { returnFocus.focus({ preventScroll: true }); } catch (e) { /* The host may have replaced the focused control. */ }
      }
      objectUrls.forEach(function (objectUrl) { URL.revokeObjectURL(objectUrl); });
      if (state.openAnimation === record) state.openAnimation = null;
      resolve(false);
    }
    function dismiss(zoom) {
      if (closed || fading) return;
      fading = true; phase = 'fading'; overlay.dataset.phase = phase;
      window.clearTimeout(timer); window.clearTimeout(loadTimer);
      var duration = state.reducedMotion ? 80 : (zoom === true ? 560 : 380);
      if (hint) hint.hidden = true;
      if (zoom === true && !state.reducedMotion) {
        overlay.classList.add('is-zooming');
        video.style.transform = 'scale(1.16)';
      }
      // Release input now; cleanup never depends on a decoder or transitionend.
      releaseInput(); overlay.style.transitionDuration = duration + 'ms'; overlay.style.opacity = '0';
      fadeTimer = window.setTimeout(dispose, duration);
    }
    function failed(element) {
      if (closed || fading) return;
      if (element === enterVideo) {
        enterFailed = true;
        if (phase === 'entering') dismiss();
        return;
      }
      if (gated && phase !== 'idle') return;
      setStatus('Opening video could not play. Tap anywhere or Skip to enter.', true);
      unavailable = true; window.clearTimeout(loadTimer);
      if (!gated) dismiss();
      resolve(true);
    }
    function play(element) {
      if (closed || fading) return;
      try {
        var playing = element.play();
        if (playing && typeof playing.then === 'function') playing.then(function () {
          if (closed || fading || (element === video && enterVideo && phase === 'entering')) element.pause();
        }).catch(function () { failed(element); });
      } catch (error) { failed(element); }
    }
    function enteringDeadline() {
      window.clearTimeout(timer);
      // Progress, not total clip length, bounds a stalled door video.
      timer = window.setTimeout(function () { dismiss(); }, 10000);
    }
    function enter() {
      if (closed || fading) return;
      if (phase === 'entering') { dispose(); return; }
      if (!gated || unavailable) { dismiss(); return; }
      if (video.readyState < 2) { dismiss(); return; }
      if (enterSource === 'none' || enterFailed) { dismiss(true); return; }
      phase = 'entering'; overlay.dataset.phase = phase; hint.hidden = true;
      window.clearTimeout(loadTimer); enteringDeadline();
      if (enterReady) play(enterVideo);
    }
    function clicked(event) {
      event.preventDefault(); event.stopPropagation();
      if (event.target === skip || skip.contains(event.target)) dispose();
      else enter();
    }
    function keydown(event) {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); dispose(); }
      else if (event.key === 'Tab') { event.preventDefault(); skip.focus(); }
      else if ((event.key === 'Enter' || event.key === ' ') && event.target !== skip) {
        event.preventDefault(); event.stopPropagation(); enter();
      }
    }
    function createVideo(isEnter) {
      var element = doc.createElement('video');
      element.className = 'agy-anime-open-video' + (isEnter ? ' agy-anime-enter-video' : '');
      element.autoplay = !isEnter; element.loop = !isEnter && gated;
      element.muted = true; element.defaultMuted = true; element.playsInline = true;
      element.preload = 'auto'; element.disablePictureInPicture = true;
      ['muted', 'playsinline', 'disableRemotePlayback'].forEach(function (name) { element.setAttribute(name, ''); });
      if (element.autoplay) element.setAttribute('autoplay', '');
      element.setAttribute('aria-hidden', 'true'); element.setAttribute('referrerpolicy', 'no-referrer');
      element.style.cssText = 'position:absolute;inset:0;display:block;width:100%;height:100%;object-fit:cover;pointer-events:none;';
      if (isEnter) element.style.opacity = '0';
      on(element, 'error', function () { failed(element); });
      on(element, 'ended', function () {
        if (!gated || (isEnter && phase === 'entering')) dismiss();
      });
      on(element, 'playing', function () {
        if (closed || fading) return;
        if (isEnter && phase === 'entering') {
          enterVideo.style.opacity = '1'; video.style.opacity = '0'; video.pause(); enteringDeadline();
        } else if (!isEnter) window.clearTimeout(loadTimer);
      });
      if (isEnter) on(element, 'timeupdate', function () { if (phase === 'entering' && !fading) enteringDeadline(); });
      overlay.appendChild(element); return element;
    }
    function prepare(element, selectedSource, selectedUrl, slot) {
      var media = selectedSource === 'file' ? readOpenAnimationFile(slot) : Promise.resolve(null);
      return media.then(function (blob) {
        if (closed || fading || state.destroyed) return false;
        if (selectedSource === 'file') { selectedUrl = URL.createObjectURL(blob); objectUrls.push(selectedUrl); }
        else selectedUrl = validateMediaUrl(selectedUrl);
        element.src = selectedUrl;
        return true;
      });
    }
    overlay = doc.createElement('div'); overlay.id = 'agy-anime-open-animation'; overlay.tabIndex = -1;
    overlay.dataset.phase = phase;
    overlay.setAttribute('role', 'dialog'); overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', gated ? 'Tap anywhere to enter' : 'Opening video');
    // Controls mount before storage/network work: even an unresolved read is skippable.
    overlay.style.cssText = 'position:fixed;inset:0;z-index:2147483645;overflow:hidden;background:#080b13;opacity:1;transition:opacity 380ms ease;';
    video = createVideo(false);
    if (gated && enterSource !== 'none') enterVideo = createVideo(true);
    var bloom = doc.createElement('div'); bloom.className = 'agy-anime-open-bloom'; bloom.setAttribute('aria-hidden', 'true');
    overlay.appendChild(bloom);
    if (gated) {
      hint = doc.createElement('p'); hint.className = 'agy-anime-open-hint'; hint.textContent = 'Tap anywhere to enter';
      overlay.appendChild(hint);
    }
    skip = doc.createElement('button'); skip.type = 'button'; skip.className = 'agy-anime-open-skip'; skip.textContent = 'Skip';
    skip.setAttribute('aria-label', 'Skip opening video'); overlay.appendChild(skip);
    on(overlay, 'click', clicked); on(overlay, 'keydown', keydown);
    doc.body.appendChild(overlay);
    if (root && 'inert' in root) root.inert = true;
    overlay.focus({ preventScroll: true });
    if (!gated) timer = window.setTimeout(function () { dismiss(); }, settings.openAnimDurationMs);
    else loadTimer = window.setTimeout(function () { failed(video); }, 6000);
    prepare(video, source, url, 'idle').then(function (ready) {
      if (!ready) return;
      play(video);
      resolve(true);
    }).catch(function () { failed(video); });
    if (enterVideo) prepare(enterVideo, enterSource, enterUrl, 'enter').then(function (ready) {
      if (!ready) return;
      enterReady = true;
      if (phase === 'entering') play(enterVideo);
    }).catch(function () { failed(enterVideo); });
  });
}

function stopFrames() {
  if (state.raf) window.cancelAnimationFrame(state.raf);
  state.raf = 0; state.lastFrame = 0; state.nextFrame = 0;
}
function releaseScene() {
  if (state.scene) state.scene.dispose();
  state.scene = null; state.sceneId = '';
}
function resizeStage(force) {
  if (!state.canvas) return;
  var w = Math.max(1, window.innerWidth || doc.documentElement.clientWidth || 412);
  var h = Math.max(1, window.innerHeight || doc.documentElement.clientHeight || 800);
  // Two large buffers (the visible canvas + cached sky) are capped, not full native 4x DPR.
  var budget = 2800000 * state.quality;
  var ratio = Math.max(0.5, Math.min(window.devicePixelRatio || 1, 2.5, Math.sqrt(budget / (w * h))));
  var changed = w !== state.width || h !== state.height || Math.abs(ratio - state.dpr) > 0.01;
  state.width = w; state.height = h; state.dpr = ratio;
  positionFloatingButton();
  if (!settings.enabled) return;
  if (force || changed || state.canvas.width <= 1) {
    releaseScene();
    state.canvas.width = Math.ceil(w * ratio); state.canvas.height = Math.ceil(h * ratio);
    if (state.context) state.context.setTransform(ratio, 0, 0, ratio, 0, 0);
    // Rebuild a frozen image at the new viewport on its next resume/freeze cycle.
    if (state.media && state.media.frozenCanvas) {
      state.media.frozenCanvas.style.objectFit = 'cover';
    }
  }
}
function ensureScene() {
  if (settings.source !== 'preset' || state.media || !settings.enabled || !state.context) return;
  resizeStage(false);
  if (state.scene && state.sceneId === settings.preset) return;
  releaseScene();
  try {
    state.scene = createScene(settings.preset, state.width, state.height, state.dpr, state.quality);
    state.sceneId = settings.preset; state.renderFailed = false;
  } catch (error) {
    state.renderFailed = true;
    setStatus('Canvas effects are unavailable in this WebView. Custom images and videos can still be used.', true);
  }
}
function paintStill() {
  if (!settings.enabled || !state.scene || state.media || !state.context || state.renderFailed) return;
  try { state.scene.render(state.context, state.time, 0); }
  catch (error) { state.renderFailed = true; setStatus('The scene could not render. Try another preset.', true); }
}
function shouldAnimate() {
  return settings.source === 'preset' && settings.enabled && !state.destroyed && !doc.hidden && !state.suspended && !state.reducedMotion && !state.media && !!state.scene && !state.renderFailed;
}
function renderFrame(now) {
  state.raf = 0;
  if (!shouldAnimate()) return;
  // Accumulated deadlines also cap 90/120 Hz screens near 60 fps, without a timer loop.
  if (!state.nextFrame || now + 0.4 >= state.nextFrame) {
    var dt = state.lastFrame ? Math.min((now - state.lastFrame) / 1000, 0.05) : 0;
    state.lastFrame = now;
    state.nextFrame = state.nextFrame ? state.nextFrame + 1000 / 60 : now + 1000 / 60;
    if (state.nextFrame < now - 20) state.nextFrame = now + 1000 / 60;
    state.time += dt * settings.speed;
    var before = window.performance.now();
    try { state.scene.render(state.context, state.time, dt * settings.speed); }
    catch (error) {
      state.renderFailed = true; setStatus('The scene could not render. Try another preset.', true); return;
    }
    var cost = window.performance.now() - before;
    state.frames++;
    state.averageDrawMs = state.averageDrawMs ? state.averageDrawMs * 0.95 + cost * 0.05 : cost;
    state.slowFrames = state.averageDrawMs > 11 ? state.slowFrames + 1 : 0;
    if (state.slowFrames > 90 && state.quality > 0.6) {
      // Lower particle count and backing resolution before sacrificing smoothness.
      state.quality = Math.max(0.55, state.quality * 0.78); state.slowFrames = 0;
      resizeStage(true); ensureScene();
    }
  }
  if (shouldAnimate()) state.raf = window.requestAnimationFrame(renderFrame);
}
function syncMotion() {
  if (!state.installed) return;
  syncMediaPlayback();
  if (shouldAnimate()) {
    if (!state.raf) state.raf = window.requestAnimationFrame(renderFrame);
  } else stopFrames();
  updatePanelStatus();
}
function repairWallpaperDom() {
  if (!state.installed || state.destroyed || !doc.body) return;
  var html = doc.documentElement;
  // Theme renders may replace className/cssText. Repair only our own properties,
  // and only when different: unconditional writes would feed theme observers.
  ['agy-anime-enabled', 'agy-anime-glass'].forEach(function (name, index) {
    var enabled = settings.enabled && (!index || settings.glass);
    if (html.classList.contains(name) !== enabled) html.classList.toggle(name, enabled);
  });
  var variables = { '--agy-anime-opacity': String(settings.opacity), '--agy-anime-dim': String(settings.dim), '--agy-anime-blur': settings.blur + 'px' };
  Object.keys(variables).forEach(function (name) {
    if (html.style.getPropertyValue(name) !== variables[name]) html.style.setProperty(name, variables[name]);
  });
  if (state.stage.parentNode !== doc.body) doc.body.insertBefore(state.stage, doc.body.firstChild);
  if (state.visual.parentNode !== state.stage) state.stage.appendChild(state.visual);
  if (state.canvas.parentNode !== state.visual) state.visual.appendChild(state.canvas);
  if (state.mediaHost.parentNode !== state.visual) state.visual.appendChild(state.mediaHost);
  if (state.dimLayer.parentNode !== state.stage) state.stage.appendChild(state.dimLayer);
  if (state.media) {
    if (state.media.element.parentNode !== state.mediaHost) state.mediaHost.appendChild(state.media.element);
    if (state.media.frozenCanvas && state.media.frozenCanvas.parentNode !== state.mediaHost) state.mediaHost.appendChild(state.media.frozenCanvas);
  }
  [state.fab, state.panel].forEach(function (element) {
    if (element && element.parentNode !== doc.body) doc.body.appendChild(element);
  });
  function hidden(element, value) { if (element.hidden !== value) element.hidden = value; }
  hidden(state.stage, !settings.enabled); hidden(state.visual, false); hidden(state.dimLayer, false);
  hidden(state.canvas, settings.source !== 'preset' || !!state.media); hidden(state.mediaHost, !state.media);
}
function observeWallpaperDom() {
  if (!window.MutationObserver) return;
  var body;
  var observer = new window.MutationObserver(function () {
    if (state.destroyed) return;
    if (body !== doc.body) observe();
    repairWallpaperDom();
  });
  function observe() {
    observer.disconnect(); body = doc.body;
    observer.observe(doc.documentElement, { attributes: true, attributeFilter: ['class', 'style'], childList: true });
    if (body) observer.observe(body, { attributes: true, attributeFilter: ['class'], childList: true });
    [state.stage, state.visual, state.mediaHost].forEach(function (element) {
      observer.observe(element, { childList: true, attributes: true, attributeFilter: ['hidden'] });
    });
    [state.canvas, state.dimLayer].forEach(function (element) {
      observer.observe(element, { attributes: true, attributeFilter: ['hidden'] });
    });
  }
  observe(); state.disposers.push(function () { observer.disconnect(); });
}
function applySettings() {
  if (!state.installed || state.destroyed) return;
  repairWallpaperDom();
  if (!settings.enabled) {
    stopFrames(); releaseActiveMedia(); releaseScene();
    state.canvas.width = state.canvas.height = 1;
    syncPanel(); return;
  }
  if (state.media && (settings.source === 'preset' || state.media.key !== selectionKey())) releaseActiveMedia();
  resizeStage(false);
  if (settings.source === 'preset') {
    ensureScene(); paintStill();
  } else { releaseScene(); restoreMedia(); }
  state.canvas.hidden = settings.source !== 'preset' || !!state.media;
  state.mediaHost.hidden = !state.media;
  syncMotion(); syncPanel();
}
function setPreset(id) {
  if (!isPreset(id)) throw new RangeError('Unknown anime preset: ' + String(id));
  if (state.destroyed) return copySettings(settings);
  cancelPendingMedia(); resetMediaRecovery();
  settings.preset = id; settings.source = 'preset'; settings.media = null; settings.enabled = true;
  state.renderFailed = false; releaseScene(); setStatus('');
  applySettings(); announceChange(true); return copySettings(settings);
}
function setEnabled(enabled) {
  if (state.destroyed) return copySettings(settings);
  settings.enabled = !!enabled;
  if (!settings.enabled) { cancelPendingMedia(); state.restoringKey = ''; }
  else resetMediaRecovery();
  applySettings(); announceChange(true); return copySettings(settings);
}
function setOptions(options) {
  if (!options || typeof options !== 'object' || state.destroyed) return copySettings(settings);
  var next = copySettings(settings);
  ['opacity', 'dim', 'blur', 'speed', 'glass', 'showFab', 'buttonPosition', 'openAnimEnabled', 'openAnimTapToEnter',
    'openAnimSource', 'openAnimUrl', 'openAnimEnterSource', 'openAnimEnterUrl', 'openAnimDurationMs'].forEach(function (key) {
    if (Object.prototype.hasOwnProperty.call(options, key)) next[key] = options[key];
  });
  if (!Object.prototype.hasOwnProperty.call(options, 'showFab') && typeof options.floatingButton === 'boolean') next.showFab = options.floatingButton;
  next = sanitizeSettings(next);
  if (next.openAnimSource !== settings.openAnimSource || next.openAnimUrl !== settings.openAnimUrl) state.openAnimSelection++;
  if (next.openAnimEnterSource !== settings.openAnimEnterSource || next.openAnimEnterUrl !== settings.openAnimEnterUrl) state.openAnimEnterSelection++;
  if (next.openAnimSource !== settings.openAnimSource || next.openAnimUrl !== settings.openAnimUrl ||
      next.openAnimEnterSource !== settings.openAnimEnterSource || next.openAnimEnterUrl !== settings.openAnimEnterUrl ||
      next.openAnimTapToEnter !== settings.openAnimTapToEnter || (!next.openAnimEnabled && settings.openAnimEnabled)) {
    cancelOpenAnimation();
  }
  settings = next;
  applySettings(); announceChange(false); return copySettings(settings);
}
function resumeWallpaper() {
  if (state.destroyed) return;
  // Only restart background restoration, never a newer user import. An old
  // IndexedDB/decoder promise may otherwise remain stuck after WebView resume.
  if (state.restoringKey && !state.selectingMedia) cancelPendingMedia();
  resetMediaRecovery();
  var record = state.media;
  if (record && settings.source !== 'preset') {
    var element = record.element;
    if (record.kind === 'video' ? (element.error || !element.getAttribute('src') || element.readyState === 0) :
        (!record.frozen && (!element.getAttribute('src') || (element.complete && !element.naturalWidth)))) record.needsRecovery = true;
  }
  applySettings();
}
function install() {
  if (state.installed || state.destroyed || !doc.body) return;
  state.installed = true;
  var stage = doc.createElement('div'); stage.id = 'agy-anime-wallpaper'; stage.hidden = true;
  stage.setAttribute('aria-hidden', 'true'); stage.setAttribute('role', 'presentation');
  var visual = doc.createElement('div'); visual.className = 'agy-anime-visual';
  var canvas = doc.createElement('canvas'); canvas.id = 'agy-anime-canvas'; canvas.width = canvas.height = 1;
  var media = doc.createElement('div'); media.id = 'agy-anime-media'; media.hidden = true;
  var dim = doc.createElement('div'); dim.className = 'agy-anime-dim';
  visual.appendChild(canvas); visual.appendChild(media); stage.appendChild(visual); stage.appendChild(dim);
  doc.body.insertBefore(stage, doc.body.firstChild);
  state.stage = stage; state.visual = visual; state.canvas = canvas; state.mediaHost = media; state.dimLayer = dim;
  if (state.media) media.appendChild(state.media.element);
  state.context = canvas.getContext('2d', { alpha: false });
  if (!state.context) setStatus('Canvas effects are not supported. You can still choose custom media.', true);
  try { if (window.navigator.connection && window.navigator.connection.saveData) state.quality = 0.7; } catch (e) {}
  createFloatingButton();
  observeWallpaperDom();
  listen(doc, 'visibilitychange', function () {
    if (doc.hidden) {
      cancelOpenAnimation();
      persistSettings(true); window.clearTimeout(state.mediaRetryTimer); state.mediaRetryTimer = 0; syncMotion();
    } else { state.suspended = false; resumeWallpaper(); }
  });
  listen(window, 'pagehide', function () {
    cancelOpenAnimation();
    state.suspended = true; persistSettings(true);
    window.clearTimeout(state.mediaRetryTimer); state.mediaRetryTimer = 0; syncMotion();
  });
  listen(window, 'pageshow', function () {
    state.suspended = false; resumeWallpaper();
  });
  listen(window, 'online', resumeWallpaper);
  function resized() {
    positionFloatingButton();
    window.clearTimeout(state.resizeTimer);
    state.resizeTimer = window.setTimeout(function () {
      state.resizeTimer = 0;
      if (!settings.enabled || state.destroyed || !state.context) return;
      resizeStage(false); ensureScene(); paintStill(); syncMotion();
    }, 100);
  }
  listen(window, 'resize', resized);
  if (window.visualViewport) listen(window.visualViewport, 'resize', resized);
  if (window.matchMedia) {
    var motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    state.reducedMotion = motion.matches;
    var motionChanged = function () {
      state.reducedMotion = motion.matches; paintStill(); syncMotion();
      if (state.openAnimation && state.openAnimation.syncMotion) state.openAnimation.syncMotion();
    };
    if (motion.addEventListener) listen(motion, 'change', motionChanged);
    else if (motion.addListener) {
      motion.addListener(motionChanged); state.disposers.push(function () { motion.removeListener(motionChanged); });
    }
  }
  listen(window, 'storage', function (event) {
    if (event.key !== STORAGE_KEY && event.key !== null) return;
    var next = readSettings(settings);
    if (JSON.stringify(next) === JSON.stringify(settings)) return;
    cancelPendingMedia(); resetMediaRecovery(); cancelOpenAnimation(); state.openAnimSelection++; state.openAnimEnterSelection++;
    settings = next; applySettings();
  });
  applySettings();
  if (state.wantPanel) { state.wantPanel = false; openPanel(); }
  function playOnLoad() { if (settings.openAnimEnabled && !state.destroyed) playOpenAnimation(); }
  if (doc.readyState === 'complete') playOnLoad();
  else listen(window, 'load', playOnLoad, { once: true });
}
function destroy() {
  if (state.destroyed) return;
  if (state.saveTimer) persistSettings(true);
  closePanel(); cancelPendingMedia(); cancelOpenAnimation(); stopFrames(); releaseActiveMedia(); releaseScene();
  state.destroyed = true; state.installed = false;
  window.clearTimeout(state.resizeTimer);
  state.disposers.splice(0).forEach(function (dispose) { dispose(); });
  [state.stage, state.panel, state.fab].forEach(function (element) { if (element && element.parentNode) element.parentNode.removeChild(element); });
  if (state.db) state.db.close();
  doc.documentElement.classList.remove('agy-anime-enabled', 'agy-anime-glass');
  ['--agy-anime-opacity', '--agy-anime-dim', '--agy-anime-blur'].forEach(function (name) { doc.documentElement.style.removeProperty(name); });
  if (window.AgyAnimeWallpaper) window.AgyAnimeWallpaper.__installed = false;
}
