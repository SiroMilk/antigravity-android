/**
 * Anime wallpaper fragments share one IIFE, like theme_sync. Load config first.
 * No network, framework, native bridge, or theme-service dependency.
 */
'use strict';

if (window.AgyAnimeWallpaper && window.AgyAnimeWallpaper.__installed) return;

var doc = window.document;
var STORAGE_KEY = 'agy_anime_wallpaper_v1';
var MEDIA_DB = 'agy_anime_wallpaper_media_v1';
var PRESETS = [
  { id: 'sakura_night', name: 'Sakura night', detail: 'Moonlight, petals & fireflies', glyph: '桜' },
  { id: 'cyber_tokyo', name: 'Cyber Tokyo', detail: 'Neon rain over a sleeping city', glyph: '雨' },
  { id: 'shinkai_sky', name: 'Shinkai sky', detail: 'Twilight clouds & a passing comet', glyph: '空' }
];
var DEFAULTS = {
  enabled: false, preset: 'sakura_night', source: 'preset',
  opacity: 0.9, dim: 0.28, blur: 0, speed: 1,
  glass: true, showFab: false, floatingButton: false, buttonPosition: null, media: null,
  openAnimEnabled: true, openAnimTapToEnter: true,
  openAnimSource: 'builtin', openAnimUrl: '', openAnimEnterSource: 'none', openAnimEnterUrl: '', openAnimDurationMs: 3800
};

function isPreset(id) {
  return PRESETS.some(function (preset) { return preset.id === id; });
}
function clamp(value, min, max) { return Math.min(max, Math.max(min, value)); }
function numberOption(value, fallback, min, max) {
  return typeof value === 'number' && isFinite(value) ? clamp(value, min, max) : fallback;
}
function copySettings(value) { return JSON.parse(JSON.stringify(value)); }
function sanitizeSettings(input) {
  var s = input && typeof input === 'object' ? input : {};
  var result = copySettings(DEFAULTS);
  ['enabled', 'glass', 'openAnimEnabled', 'openAnimTapToEnter'].forEach(function (key) {
    if (typeof s[key] === 'boolean') result[key] = s[key];
  });
  // Keep the original public option as an alias for existing integrations.
  result.showFab = typeof s.showFab === 'boolean' ? s.showFab : (typeof s.floatingButton === 'boolean' ? s.floatingButton : false);
  result.floatingButton = result.showFab;
  result.openAnimDurationMs = numberOption(s.openAnimDurationMs, 3800, 1500, 8000);
  ['openAnim', 'openAnimEnter'].forEach(function (prefix) {
    var source = s[prefix + 'Source'];
    if (source === 'none' || source === 'file' || source === 'url' || (prefix === 'openAnim' && source === 'builtin')) result[prefix + 'Source'] = source;
    if (typeof s[prefix + 'Url'] === 'string' && s[prefix + 'Url'].trim()) {
      try { result[prefix + 'Url'] = validateMediaUrl(s[prefix + 'Url']); } catch (e) { /* Do not persist unsafe URLs. */ }
    }
    if (result[prefix + 'Source'] === 'url' && !result[prefix + 'Url']) result[prefix + 'Source'] = 'none';
  });
  if (isPreset(s.preset)) result.preset = s.preset;
  result.opacity = numberOption(s.opacity, result.opacity, 0.1, 1);
  result.dim = numberOption(s.dim, result.dim, 0, 0.85);
  result.blur = numberOption(s.blur, result.blur, 0, 16);
  result.speed = numberOption(s.speed, result.speed, 0.2, 2);
  if (s.buttonPosition && typeof s.buttonPosition.x === 'number' && typeof s.buttonPosition.y === 'number') {
    result.buttonPosition = {
      x: numberOption(s.buttonPosition.x, 1, 0, 1),
      y: numberOption(s.buttonPosition.y, 0.8, 0, 1)
    };
  }
  if ((s.source === 'file' || s.source === 'url') && s.media && typeof s.media === 'object') {
    var meta = s.media;
    var url = '';
    if (s.source === 'url') {
      try { url = validateMediaUrl(meta.url); } catch (e) { return result; }
    }
    result.source = s.source;
    result.media = {
      name: typeof meta.name === 'string' ? meta.name.slice(0, 180) : 'Custom anime media',
      kind: meta.kind === 'video' ? 'video' : 'image',
      type: typeof meta.type === 'string' ? meta.type.slice(0, 80) : '',
      url: url,
      updated: numberOption(meta.updated, 0, 0, Number.MAX_SAFE_INTEGER)
    };
  }
  return result;
}
function readSettings(fallback) {
  try {
    var value = JSON.parse(window.localStorage.getItem(STORAGE_KEY));
    if (!value || typeof value !== 'object' || Array.isArray(value)) return copySettings(fallback || DEFAULTS);
    return sanitizeSettings(value);
  } catch (e) { return copySettings(fallback || DEFAULTS); }
}

var settings = readSettings();
var state = {
  installed: false, destroyed: false, suspended: false, reducedMotion: false,
  stage: null, visual: null, canvas: null, context: null, mediaHost: null, dimLayer: null,
  scene: null, sceneId: '', media: null, pendingMedia: null, mediaRequest: 0, selectingMedia: 0,
  restoringKey: '', mediaRetryTimer: 0, mediaRetryCount: 0, mediaError: '',
  raf: 0, lastFrame: 0, time: 0, frames: 0, width: 0, height: 0, dpr: 1,
  averageDrawMs: 0, slowFrames: 0, quality: 1,
  saveTimer: 0, resizeTimer: 0, disposers: [],
  panel: null, panelOpen: false, fab: null, returnFocus: null,
  appRoot: null, rootWasInert: false, status: '', statusError: false,
  playbackBlocked: false, db: null, dbPromise: null, suppressClick: false,
  openAnimation: null, openAnimSelection: 0, openAnimEnterSelection: 0
};

function listen(target, type, handler, options) {
  target.addEventListener(type, handler, options);
  state.disposers.push(function () { target.removeEventListener(type, handler, options); });
}
function setStatus(message, error) {
  state.status = message || '';
  state.statusError = !!error;
  if (state.panel) updatePanelStatus();
}
function persistSettings(immediate) {
  window.clearTimeout(state.saveTimer);
  state.saveTimer = 0;
  function write() {
    state.saveTimer = 0;
    try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings)); }
    catch (e) { setStatus('Settings cannot be saved in this WebView. Check storage permissions.', true); }
  }
  if (immediate) write();
  else state.saveTimer = window.setTimeout(write, 160);
}
function announceChange(immediate) {
  persistSettings(immediate);
  syncPanel();
  try {
    window.dispatchEvent(new CustomEvent('agy-anime-wallpaper-change', { detail: copySettings(settings) }));
  } catch (e) { /* Very old WebViews can omit CustomEvent. */ }
}
function abortError() {
  var error = new Error('A newer wallpaper selection replaced this request.');
  error.name = 'AbortError';
  return error;
}
function cancelPendingMedia() {
  state.mediaRequest++;
  window.clearTimeout(state.mediaRetryTimer); state.mediaRetryTimer = 0;
  if (state.pendingMedia) state.pendingMedia();
  state.pendingMedia = null; state.restoringKey = ''; state.selectingMedia = 0;
}
