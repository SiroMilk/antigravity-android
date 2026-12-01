/** Mounting, adaptive-resolution RAF scheduler and lifecycle management. */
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
  if (state.media || !settings.enabled || !state.context) return;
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
  return settings.enabled && !state.destroyed && !doc.hidden && !state.suspended && !state.reducedMotion && !state.media && !!state.scene && !state.renderFailed;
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
function applySettings() {
  if (!state.installed || state.destroyed) return;
  var html = doc.documentElement;
  html.classList.toggle('agy-anime-enabled', settings.enabled);
  html.classList.toggle('agy-anime-glass', settings.enabled && settings.glass);
  html.style.setProperty('--agy-anime-opacity', String(settings.opacity));
  html.style.setProperty('--agy-anime-dim', String(settings.dim));
  html.style.setProperty('--agy-anime-blur', settings.blur + 'px');
  state.stage.hidden = !settings.enabled;
  if (!settings.enabled) {
    stopFrames(); releaseActiveMedia(); releaseScene();
    state.canvas.width = state.canvas.height = 1;
    syncPanel(); return;
  }
  if (state.media && (settings.source === 'preset' || state.media.key !== selectionKey())) releaseActiveMedia();
  resizeStage(false);
  if (state.media) releaseScene();
  else {
    ensureScene(); paintStill();
    if (settings.source !== 'preset') restoreMedia();
  }
  state.canvas.hidden = !!state.media;
  state.mediaHost.hidden = !state.media;
  syncMotion(); syncPanel();
}
function setPreset(id) {
  if (!isPreset(id)) throw new RangeError('Unknown anime preset: ' + String(id));
  if (state.destroyed) return copySettings(settings);
  cancelPendingMedia(); state.restoringKey = ''; state.failedMediaKey = '';
  settings.preset = id; settings.source = 'preset'; settings.media = null; settings.enabled = true;
  state.renderFailed = false; releaseScene(); setStatus('');
  applySettings(); announceChange(true); return copySettings(settings);
}
function setEnabled(enabled) {
  if (state.destroyed) return copySettings(settings);
  settings.enabled = !!enabled;
  if (!settings.enabled) { cancelPendingMedia(); state.restoringKey = ''; }
  else state.failedMediaKey = '';
  applySettings(); announceChange(true); return copySettings(settings);
}
function setOptions(options) {
  if (!options || typeof options !== 'object' || state.destroyed) return copySettings(settings);
  var next = copySettings(settings);
  ['opacity', 'dim', 'blur', 'speed', 'glass', 'floatingButton', 'buttonPosition'].forEach(function (key) {
    if (Object.prototype.hasOwnProperty.call(options, key)) next[key] = options[key];
  });
  settings = sanitizeSettings(next);
  applySettings(); announceChange(false); return copySettings(settings);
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
  state.stage = stage; state.visual = visual; state.canvas = canvas; state.mediaHost = media;
  if (state.media) media.appendChild(state.media.element);
  state.context = canvas.getContext('2d', { alpha: false });
  if (!state.context) setStatus('Canvas effects are not supported. You can still choose custom media.', true);
  try { if (window.navigator.connection && window.navigator.connection.saveData) state.quality = 0.7; } catch (e) {}
  createFloatingButton();
  listen(doc, 'visibilitychange', function () {
    if (doc.hidden) persistSettings(true);
    if (!doc.hidden && settings.enabled && settings.source !== 'preset' && !state.media) applySettings();
    else syncMotion();
  });
  listen(window, 'pagehide', function () { state.suspended = true; persistSettings(true); syncMotion(); });
  listen(window, 'pageshow', function () {
    state.suspended = false;
    if (settings.enabled && settings.source !== 'preset' && !state.media) applySettings();
    else syncMotion();
  });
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
    var motionChanged = function () { state.reducedMotion = motion.matches; paintStill(); syncMotion(); };
    if (motion.addEventListener) listen(motion, 'change', motionChanged);
    else if (motion.addListener) {
      motion.addListener(motionChanged); state.disposers.push(function () { motion.removeListener(motionChanged); });
    }
  }
  listen(window, 'storage', function (event) {
    if (event.key !== STORAGE_KEY && event.key !== null) return;
    cancelPendingMedia(); state.restoringKey = ''; state.failedMediaKey = '';
    settings = readSettings(); applySettings();
  });
  applySettings();
  if (state.wantPanel) { state.wantPanel = false; openPanel(); }
}
function destroy() {
  if (state.destroyed) return;
  if (state.saveTimer) persistSettings(true);
  closePanel(); cancelPendingMedia(); stopFrames(); releaseActiveMedia(); releaseScene();
  state.destroyed = true; state.installed = false;
  window.clearTimeout(state.resizeTimer);
  state.disposers.splice(0).forEach(function (dispose) { dispose(); });
  [state.stage, state.panel, state.fab].forEach(function (element) { if (element && element.parentNode) element.parentNode.removeChild(element); });
  if (state.db) state.db.close();
  doc.documentElement.classList.remove('agy-anime-enabled', 'agy-anime-glass');
  ['--agy-anime-opacity', '--agy-anime-dim', '--agy-anime-blur'].forEach(function (name) { doc.documentElement.style.removeProperty(name); });
  if (window.AgyAnimeWallpaper) window.AgyAnimeWallpaper.__installed = false;
}
