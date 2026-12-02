(function(){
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

/** Offline Canvas2D scenes. Gradients, city geometry and soft sprites are cached. */
function makeSurface(width, height, ratio, paint) {
  var canvas = doc.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(width * ratio));
  canvas.height = Math.max(1, Math.ceil(height * ratio));
  var context = canvas.getContext('2d');
  if (!context) return null;
  context.scale(ratio, ratio);
  if (paint) paint(context, width, height);
  return canvas;
}
function randomBetween(min, max) { return min + Math.random() * (max - min); }
function glowSprite(color, size, ratio) {
  return makeSurface(size, size, ratio, function (c) {
    var r = size / 2;
    var gradient = c.createRadialGradient(r, r, 0, r, r, r);
    gradient.addColorStop(0, color);
    gradient.addColorStop(0.18, color);
    gradient.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = gradient; c.fillRect(0, 0, size, size);
  });
}
function fillSky(c, width, height, stops) {
  var gradient = c.createLinearGradient(0, 0, width * 0.25, height);
  stops.forEach(function (stop) { gradient.addColorStop(stop[0], stop[1]); });
  c.fillStyle = gradient; c.fillRect(0, 0, width, height);
}
function paintMoon(c, width, height) {
  var x = width * 0.76, y = height * 0.2, r = Math.min(width * 0.09, height * 0.055, 50);
  var halo = c.createRadialGradient(x, y, r * 0.5, x, y, r * 4);
  halo.addColorStop(0, 'rgba(215,225,255,0.32)'); halo.addColorStop(1, 'rgba(144,168,255,0)');
  c.fillStyle = halo; c.fillRect(x - r * 4, y - r * 4, r * 8, r * 8);
  var moon = c.createRadialGradient(x - r * 0.3, y - r * 0.4, 0, x, y, r);
  moon.addColorStop(0, '#ffffef'); moon.addColorStop(0.8, '#e0e4f8'); moon.addColorStop(1, '#b9c4ed');
  c.fillStyle = moon; c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
  c.fillStyle = 'rgba(139,154,198,0.15)';
  [[0.3, 0.2, 0.18], [-0.25, 0.3, 0.24], [0.1, -0.35, 0.15]].forEach(function (spot) {
    c.beginPath(); c.arc(x + r * spot[0], y + r * spot[1], r * spot[2], 0, Math.PI * 2); c.fill();
  });
}
function paintSakuraBranches(c, width, height) {
  c.save(); c.translate(0, height * 0.83);
  c.strokeStyle = '#13172c'; c.lineCap = 'round';
  var branches = [
    [0, height * 0.15, width * 0.07, -height * 0.14, width * 0.28, -height * 0.22, 14],
    [width * 0.09, -height * 0.03, width * 0.12, -height * 0.25, width * 0.21, -height * 0.29, 7],
    [width * 0.15, -height * 0.14, width * 0.29, -height * 0.12, width * 0.4, -height * 0.19, 5]
  ];
  branches.forEach(function (b) {
    c.lineWidth = b[6]; c.beginPath(); c.moveTo(b[0], b[1]); c.quadraticCurveTo(b[2], b[3], b[4], b[5]); c.stroke();
  });
  for (var i = 0; i < 42; i++) {
    var x = randomBetween(width * 0.12, width * 0.4), y = -height * randomBetween(0.15, 0.31);
    c.fillStyle = i % 3 ? 'rgba(226,141,189,0.23)' : 'rgba(248,180,208,0.38)';
    c.beginPath(); c.arc(x, y, randomBetween(2, 5), 0, Math.PI * 2); c.fill();
  }
  c.restore();
}
function paintCity(c, width, height) {
  var colors = ['#e354ae', '#59dae6', '#7f6be6'];
  for (var layer = 0; layer < 3; layer++) {
    var x = -15;
    while (x < width) {
      var w = randomBetween(22, 66), h = randomBetween(height * 0.09, height * (0.31 + layer * 0.08));
      var y = height - h;
      c.fillStyle = ['#19172f', '#11132a', '#0b1023'][layer]; c.fillRect(x, y, w, h);
      if (layer > 0) {
        c.fillStyle = colors[Math.floor(Math.random() * colors.length)];
        c.globalAlpha = 0.55; c.fillRect(x + w - 3, y + 7, 1.5, h * 0.6);
        for (var wy = y + 12; wy < height; wy += 13) {
          for (var wx = x + 7; wx < x + w - 5; wx += 9) {
            if (Math.random() > 0.6) { c.globalAlpha = randomBetween(0.1, 0.45); c.fillRect(wx, wy, 3, 5); }
          }
        }
        if (Math.random() > 0.6) {
          c.globalAlpha = 0.6; c.fillRect(x + 5, y + 18, Math.min(w - 10, 16), 35);
          c.fillStyle = '#151229'; c.globalAlpha = 0.9;
          c.fillRect(x + 8, y + 23, 8, 2); c.fillRect(x + 10, y + 28, 2, 17);
        }
      }
      c.globalAlpha = 1; x += w + randomBetween(2, 10);
    }
  }
  var haze = c.createLinearGradient(0, height * 0.7, 0, height);
  haze.addColorStop(0, 'rgba(53,20,90,0)'); haze.addColorStop(1, 'rgba(93,39,125,0.35)');
  c.fillStyle = haze; c.fillRect(0, height * 0.7, width, height * 0.3);
}
function paintHills(c, width, height) {
  for (var layer = 0; layer < 3; layer++) {
    c.fillStyle = ['#3d3b73', '#252c56', '#141e3b'][layer];
    c.beginPath(); c.moveTo(0, height);
    c.lineTo(0, height * (0.86 + layer * 0.04));
    c.bezierCurveTo(width * 0.2, height * (0.8 + layer * 0.05), width * 0.5, height * (0.97 - layer * 0.025), width, height * (0.83 + layer * 0.05));
    c.lineTo(width, height); c.closePath(); c.fill();
  }
}
function makeCloud(ratio) {
  return makeSurface(520, 165, ratio, function (c) {
    var body = c.createLinearGradient(0, 30, 0, 155);
    body.addColorStop(0, 'rgba(255,219,231,0.52)');
    body.addColorStop(0.45, 'rgba(211,184,226,0.32)');
    body.addColorStop(1, 'rgba(111,127,186,0.01)');
    c.fillStyle = body;
    c.beginPath(); c.moveTo(12, 116);
    c.bezierCurveTo(37, 96, 67, 104, 82, 83);
    c.bezierCurveTo(89, 51, 125, 49, 142, 67);
    c.bezierCurveTo(164, 26, 210, 32, 229, 66);
    c.bezierCurveTo(254, 48, 282, 63, 293, 87);
    c.bezierCurveTo(325, 49, 368, 65, 380, 92);
    c.bezierCurveTo(418, 77, 444, 94, 465, 109);
    c.bezierCurveTo(479, 108, 494, 112, 510, 121);
    c.bezierCurveTo(386, 149, 123, 155, 12, 116); c.fill();
    for (var i = 0; i < 12; i++) {
      var x = 45 + i * 39, y = 85 + Math.sin(i * 1.7) * 17, r = randomBetween(35, 65);
      var g = c.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, 'rgba(249,203,221,0.18)');
      g.addColorStop(0.58, 'rgba(214,177,218,0.12)');
      g.addColorStop(1, 'rgba(159,137,209,0)');
      c.fillStyle = g; c.fillRect(x - r, y - r, r * 2, r * 2);
    }
  });
}
function createScene(id, width, height, dpr, quality) {
  var smallRatio = Math.min(dpr, 2);
  var density = clamp(width * height / 420000, 0.55, 1.7) * quality;
  var background = makeSurface(width, height, dpr, function (c) {
    if (id === 'cyber_tokyo') {
      fillSky(c, width, height, [[0, '#090d23'], [0.45, '#231336'], [1, '#09223b']]);
      var neon = glowSprite('rgba(173,52,172,0.5)', 256, 1);
      c.drawImage(neon, width * 0.15 - 120, height * 0.48, width * 0.85, height * 0.5);
      paintCity(c, width, height);
    } else if (id === 'shinkai_sky') {
      fillSky(c, width, height, [[0, '#07112f'], [0.35, '#303b7e'], [0.66, '#a666a1'], [0.87, '#f0a28e'], [1, '#f7ca9d']]);
      paintHills(c, width, height);
    } else {
      fillSky(c, width, height, [[0, '#080e27'], [0.45, '#182044'], [0.8, '#332544'], [1, '#111d31']]);
      paintMoon(c, width, height);
      paintHills(c, width, height);
      paintSakuraBranches(c, width, height);
    }
  });
  var stars = [], petals = [], fireflies = [], rain = [], bokeh = [], clouds = [];
  var i;
  if (id !== 'cyber_tokyo') {
    for (i = 0; i < Math.round(95 * density); i++) stars.push({
      x: Math.random() * width, y: Math.random() * height * 0.7,
      radius: randomBetween(0.35, 1.15), phase: Math.random() * 7, speed: randomBetween(0.4, 1.2)
    });
  }
  var petalSprite = makeSurface(22, 26, smallRatio, function (c) {
    var g = c.createLinearGradient(0, 0, 20, 26);
    g.addColorStop(0, '#fff1f5'); g.addColorStop(0.55, '#f4acc8'); g.addColorStop(1, '#cf6eab');
    c.fillStyle = g; c.beginPath(); c.moveTo(11, 25);
    c.bezierCurveTo(-8, 12, 4, -7, 11, 5); c.bezierCurveTo(21, -6, 30, 12, 11, 25); c.fill();
    c.strokeStyle = 'rgba(255,230,239,0.45)'; c.lineWidth = 0.7;
    c.beginPath(); c.moveTo(11, 23); c.quadraticCurveTo(14, 13, 11, 6); c.stroke();
  });
  var fireflySprite = glowSprite('rgba(210,255,169,0.9)', 32, smallRatio);
  var bokehSprites = ['rgba(244,72,185,0.52)', 'rgba(76,221,236,0.48)', 'rgba(154,111,247,0.52)'].map(function (color) {
    return glowSprite(color, 96, smallRatio);
  });
  if (id === 'sakura_night') {
    for (i = 0; i < Math.round(54 * density); i++) petals.push({
      x: randomBetween(-30, width + 30), y: Math.random() * height,
      depth: randomBetween(0.3, 1), rotation: Math.random() * 7,
      spin: randomBetween(-0.8, 0.8), phase: Math.random() * 7
    });
    for (i = 0; i < Math.round(19 * density); i++) fireflies.push({
      x: Math.random() * width, y: height * randomBetween(0.48, 0.98),
      phase: Math.random() * 7, size: randomBetween(8, 20)
    });
  }
  if (id === 'cyber_tokyo') {
    for (i = 0; i < Math.round(135 * density); i++) rain.push({
      x: Math.random() * width, y: Math.random() * height, z: randomBetween(0.3, 1), color: i % 3
    });
    for (i = 0; i < Math.round(18 * density); i++) bokeh.push({
      x: Math.random() * width, y: height * randomBetween(0.4, 1.03),
      size: randomBetween(32, 120), phase: Math.random() * 7, color: i % 3
    });
  }
  var cloudSprite = id === 'shinkai_sky' ? makeCloud(smallRatio) : null;
  if (cloudSprite) {
    for (i = 0; i < 6; i++) clouds.push({
      x: width * (i / 4 - 0.35), y: height * randomBetween(0.23, 0.69),
      width: width * randomBetween(0.7, 1.35), speed: randomBetween(3, 9), alpha: randomBetween(0.5, 0.95)
    });
  }
  var streak = makeSurface(240, 16, smallRatio, function (c) {
    var g = c.createLinearGradient(0, 0, 240, 0);
    g.addColorStop(0, 'rgba(131,186,255,0)'); g.addColorStop(0.75, 'rgba(148,207,255,0.4)'); g.addColorStop(1, '#f1f6ff');
    c.fillStyle = g; c.beginPath(); c.moveTo(0, 8); c.lineTo(237, 5.8); c.lineTo(240, 8); c.lineTo(237, 10.2); c.closePath(); c.fill();
  });
  var meteor = null, untilMeteor = id === 'shinkai_sky' ? 3 : randomBetween(7, 15);
  function drawMeteor(c, dt) {
    untilMeteor -= dt;
    if (!meteor && untilMeteor <= 0) {
      meteor = { x: width * randomBetween(0.1, 0.65), y: -25, life: 0, duration: id === 'shinkai_sky' ? 3.6 : 1.2 };
      untilMeteor = randomBetween(11, 24);
    }
    if (!meteor) return;
    meteor.life += dt;
    meteor.x += dt * (id === 'shinkai_sky' ? 105 : 310);
    meteor.y += dt * (id === 'shinkai_sky' ? 61 : 180);
    c.save(); c.translate(meteor.x, meteor.y); c.rotate(0.53);
    c.globalAlpha = Math.max(0, Math.min(1, meteor.life * 3, (meteor.duration - meteor.life) * 2));
    var length = id === 'shinkai_sky' ? 205 : 105;
    c.drawImage(streak, -length, -5, length, 10); c.restore();
    if (meteor.life > meteor.duration) meteor = null;
  }
  return {
    render: function (c, time, dt) {
      c.globalAlpha = 1; c.drawImage(background, 0, 0, width, height);
      stars.forEach(function (star) {
        c.globalAlpha = 0.25 + (Math.sin(time * star.speed + star.phase) + 1) * 0.3;
        c.fillStyle = '#e1eaff'; c.fillRect(star.x, star.y, star.radius, star.radius);
      });
      clouds.forEach(function (cloud) {
        cloud.x += dt * cloud.speed;
        if (cloud.x > width + 20) cloud.x = -cloud.width;
        c.globalAlpha = cloud.alpha;
        c.drawImage(cloudSprite, cloud.x, cloud.y, cloud.width, cloud.width * 0.28);
      });
      if (id !== 'cyber_tokyo') drawMeteor(c, dt);
      petals.forEach(function (p) {
        p.x += dt * (12 + p.depth * 19 + Math.sin(time * 0.42 + p.phase) * 13);
        p.y += dt * (12 + p.depth * 24); p.rotation += dt * p.spin;
        if (p.y > height + 25) { p.y = -25; p.x = randomBetween(-width * 0.15, width); }
        if (p.x > width + 35) p.x = -30;
        var size = 6 + p.depth * 13;
        c.save(); c.translate(p.x, p.y); c.rotate(p.rotation);
        c.scale(0.23 + Math.abs(Math.cos(time * 0.7 + p.phase)) * 0.77, 1);
        c.globalAlpha = 0.35 + p.depth * 0.6;
        c.drawImage(petalSprite, -size / 2, -size / 2, size, size * 1.18); c.restore();
      });
      fireflies.forEach(function (fly) {
        c.globalAlpha = 0.1 + Math.pow((Math.sin(time * 1.2 + fly.phase) + 1) / 2, 2) * 0.8;
        c.drawImage(fireflySprite, fly.x + Math.sin(time * 0.4 + fly.phase) * 18, fly.y + Math.cos(time * 0.27 + fly.phase) * 12, fly.size, fly.size);
      });
      bokeh.forEach(function (b) {
        c.globalAlpha = 0.45 + Math.sin(time * 0.35 + b.phase) * 0.15;
        c.drawImage(bokehSprites[b.color], b.x - b.size / 2 + Math.sin(time * 0.1 + b.phase) * 10, b.y - b.size / 2, b.size, b.size);
      });
      var rainColors = ['#e993cf', '#82e6f2', '#ad9be5'];
      for (var color = 0; color < 3; color++) {
        c.strokeStyle = rainColors[color]; c.lineWidth = 0.85; c.beginPath();
        rain.forEach(function (drop) {
          if (drop.color !== color) return;
          drop.y += dt * (260 + drop.z * 420); drop.x -= dt * (65 + drop.z * 110);
          if (drop.y > height + 30) { drop.y = -30; drop.x = randomBetween(0, width + 100); }
          if (drop.x < -30) drop.x = width + 30;
          var length = 7 + drop.z * 21;
          c.moveTo(drop.x, drop.y); c.lineTo(drop.x - length * 0.26, drop.y + length);
        });
        c.globalAlpha = 0.32; c.stroke();
      }
      c.globalAlpha = 1;
    },
    dispose: function () {
      [background, petalSprite, fireflySprite, cloudSprite, streak].concat(bokehSprites).forEach(function (surface) {
        if (surface) { surface.width = 1; surface.height = 1; }
      });
      stars.length = petals.length = fireflies.length = rain.length = bokeh.length = clouds.length = 0;
    }
  };
}

/** Local Blob persistence and native image/video playback. Never persist ObjectURLs. */
var mediaWrites = Promise.resolve();
var openAnimWrites = { idle: Promise.resolve(), enter: Promise.resolve() };
var OPEN_ANIM_KEY = 'open-animation';
var OPEN_ANIM_ENTER_KEY = 'open-animation-enter';

function validateMediaUrl(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 4096) throw new Error('Enter a direct image or video URL (http or https).');
  var url;
  try { url = new URL(value.trim()); } catch (e) { throw new Error('Enter a complete http or https URL.'); }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('Only http and https media URLs are allowed.');
  if (url.username || url.password) throw new Error('Media URLs cannot contain a username or password.');
  return url.href;
}
function mediaKind(name, type) {
  var mime = (type || '').toLowerCase().split(';')[0];
  if (mime) {
    if (/^image\/(png|jpeg|webp|gif)$/.test(mime)) return 'image';
    if (/^video\/(mp4|webm)$/.test(mime)) return 'video';
    throw new Error('Choose PNG, JPG, WebP, GIF, MP4 or WebM media.');
  }
  if (/\.(mp4|webm)$/i.test(name)) return 'video';
  if (/\.(png|jpe?g|webp|gif)$/i.test(name)) return 'image';
  throw new Error('Choose PNG, JPG, WebP, GIF, MP4 or WebM media.');
}
function openMediaDB() {
  if (state.db) return Promise.resolve(state.db);
  if (state.dbPromise) return state.dbPromise;
  state.dbPromise = new Promise(function (resolve, reject) {
    if (!window.indexedDB) { reject(new Error('IndexedDB is unavailable. Use a direct URL, or enable WebView storage.')); return; }
    var done = false, request;
    var timer = window.setTimeout(function () { fail(new Error('Media storage is blocked. Close other app tabs and try again.')); }, 6000);
    function fail(error) {
      if (done) return;
      done = true; window.clearTimeout(timer); state.dbPromise = null; reject(error);
    }
    try { request = window.indexedDB.open(MEDIA_DB, 1); }
    catch (error) { fail(error); return; }
    request.onupgradeneeded = function () {
      if (!request.result.objectStoreNames.contains('files')) request.result.createObjectStore('files');
    };
    request.onerror = function () { fail(new Error('Could not open media storage. Check WebView storage permissions.')); };
    request.onsuccess = function () {
      var db = request.result;
      if (done || state.destroyed) { db.close(); if (!done) fail(abortError()); return; }
      done = true; window.clearTimeout(timer); state.db = db;
      function forgetConnection() {
        if (state.db === db) { state.db = null; state.dbPromise = null; }
      }
      db.onversionchange = function () { db.close(); forgetConnection(); };
      db.onclose = forgetConnection;
      resolve(db);
    };
  });
  // Reset even when indexedDB is missing or opening throws synchronously.
  state.dbPromise = state.dbPromise.catch(function (error) { state.dbPromise = null; throw error; });
  return state.dbPromise;
}
function mediaDBAction(action, value, key, reopened) {
  key = key || 'active';
  return openMediaDB().then(function (db) {
    if (state.destroyed) throw abortError();
    return new Promise(function (resolve, reject) {
      var tx, result;
      try {
        tx = db.transaction('files', action === 'get' ? 'readonly' : 'readwrite');
        var store = tx.objectStore('files');
        var request = action === 'put' ? store.put(value, key) : (action === 'delete' ? store.delete(key) : store.get(key));
        request.onsuccess = function () { result = request.result; };
        tx.oncomplete = function () { resolve(result); };
        tx.onerror = tx.onabort = function () {
          reject(new Error('Media could not be saved/read. Free some storage, or choose a smaller file.'));
        };
      } catch (error) {
        // WebView can close a connection while suspended. Do not keep returning
        // the same stale db/resolved dbPromise on every subsequent retry.
        if (!reopened && (error.name === 'InvalidStateError' || error.name === 'NotFoundError')) {
          db.close();
          if (state.db === db) { state.db = null; state.dbPromise = null; }
          resolve(mediaDBAction(action, value, key, true));
        } else reject(error);
      }
    });
  });
}
function queueMediaWrite(action, value, token) {
  var operation = mediaWrites.catch(function () {}).then(function () {
    if (token !== state.mediaRequest || state.destroyed) throw abortError();
    return mediaDBAction(action, value);
  });
  mediaWrites = operation;
  return operation;
}
function disposeMedia(record) {
  if (!record || record.disposed) return;
  record.disposed = true;
  (record.disposers || []).forEach(function (dispose) { dispose(); });
  record.disposers = []; record.blob = null;
  if (record.element) {
    record.element.onload = record.element.onerror = null;
    if (record.kind === 'video') record.element.pause();
    record.element.removeAttribute('src');
    if (record.kind === 'video') record.element.load();
    if (record.element.parentNode) record.element.parentNode.removeChild(record.element);
  }
  if (record.frozenCanvas) {
    if (record.frozenCanvas.parentNode) record.frozenCanvas.parentNode.removeChild(record.frozenCanvas);
    record.frozenCanvas.width = record.frozenCanvas.height = 1;
  }
  if (record.objectUrl) URL.revokeObjectURL(record.url);
}
function releaseActiveMedia() {
  disposeMedia(state.media); state.media = null; state.playbackBlocked = false;
}
function loadMedia(url, kind, objectUrl, token, blob) {
  return new Promise(function (resolve, reject) {
    var element = doc.createElement(kind === 'video' ? 'video' : 'img');
    var record = { element: element, kind: kind, url: url, objectUrl: objectUrl, blob: blob || null,
      frozen: false, thawing: false, frozenCanvas: null, disposed: false, needsRecovery: false, disposers: [] };
    var settled = false;
    var readyEvent = kind === 'video' ? 'loadeddata' : 'load';
    function timedOut() {
      // A background decoder is allowed to sleep; its deadline is not a reason
      // to discard the user's saved selection when Android resumes the app.
      if (doc.hidden || state.suspended) { timer = window.setTimeout(timedOut, 20000); return; }
      finish(new Error('Media did not load. Check its URL, format and connection.'));
    }
    var timer = window.setTimeout(timedOut, 20000);
    function cleanup() {
      window.clearTimeout(timer);
      element.removeEventListener(readyEvent, loaded); element.removeEventListener('error', failed);
      if (state.pendingMedia === cancel) state.pendingMedia = null;
    }
    function finish(error) {
      if (settled) return;
      settled = true; cleanup();
      if (!error && (token !== state.mediaRequest || state.destroyed)) error = abortError();
      if (error) { disposeMedia(record); reject(error); }
      else resolve(record);
    }
    function loaded() { finish(); }
    function failed() { finish(new Error('This media cannot be decoded. Try another file or a direct media URL.')); }
    function cancel() { finish(abortError()); }
    state.pendingMedia = cancel;
    element.className = 'agy-anime-media-element';
    element.setAttribute('aria-hidden', 'true');
    element.setAttribute('referrerpolicy', 'no-referrer');
    if (kind === 'video') {
      element.muted = true; element.defaultMuted = true; element.loop = true;
      element.playsInline = true; element.preload = 'auto'; element.disablePictureInPicture = true;
      element.setAttribute('playsinline', ''); element.setAttribute('muted', '');
      element.setAttribute('disableRemotePlayback', '');
    } else { element.alt = ''; element.draggable = false; element.decoding = 'async'; }
    element.addEventListener(readyEvent, loaded); element.addEventListener('error', failed);
    element.src = url;
    if (kind === 'video') element.load();
  });
}
function selectionKey() { return settings.source + ':' + JSON.stringify(settings.media); }
function resetMediaRecovery() {
  window.clearTimeout(state.mediaRetryTimer); state.mediaRetryTimer = 0;
  state.mediaRetryCount = 0; state.mediaError = '';
}
function scheduleMediaRecovery(message) {
  if (state.destroyed || !settings.enabled || settings.source === 'preset') return;
  state.mediaError = message;
  setStatus(message + ' Your custom selection is kept; it will retry on resume or when available.', true);
  // Bounded foreground backoff, never a hidden-tab polling loop. Lifecycle and
  // online events grant a fresh retry budget even after all attempts fail.
  if (state.mediaRetryTimer || doc.hidden || state.suspended || state.mediaRetryCount >= 5) return;
  var key = selectionKey(), delay = Math.min(16000, 1000 * Math.pow(2, state.mediaRetryCount++));
  state.mediaRetryTimer = window.setTimeout(function () {
    state.mediaRetryTimer = 0;
    if (!state.destroyed && key === selectionKey()) restoreMedia();
  }, delay);
}
function mountMedia(record) {
  releaseActiveMedia();
  resetMediaRecovery(); setStatus('');
  record.key = selectionKey(); state.media = record; state.restoringKey = '';
  if (state.mediaHost) state.mediaHost.appendChild(record.element);
  function active() { return state.media === record && !record.disposed; }
  function on(type, handler) {
    record.element.addEventListener(type, handler);
    record.disposers.push(function () { record.element.removeEventListener(type, handler); });
  }
  function failed(event) {
    if (!active() || (record.kind === 'image' && record.frozen && !record.element.getAttribute('src'))) return;
    if (event.type === 'emptied' && record.element.readyState > 0) return;
    if (event.type === 'stalled' && record.element.readyState >= 3 && !record.element.paused) return;
    record.needsRecovery = true; record.thawing = false;
    // Keep the current frame/snapshot and its Blob URL alive until a replacement
    // has actually decoded. A transient decoder error is NOT a preset choice.
    scheduleMediaRecovery('Custom media playback was interrupted.');
  }
  function ready() {
    if (!active()) return;
    if (record.kind === 'video' && (record.element.error || record.element.readyState < 2)) return;
    if (record.needsRecovery) { record.needsRecovery = false; resetMediaRecovery(); setStatus(''); }
    if (record.kind === 'image' && record.thawing) {
      record.thawing = false; record.frozen = false; record.element.hidden = false;
      if (record.frozenCanvas) record.frozenCanvas.hidden = true;
      if (!settings.enabled || doc.hidden || state.suspended || state.reducedMotion) freezeImage(record);
    }
  }
  on('error', failed);
  if (record.kind === 'video') {
    on('stalled', failed); on('emptied', failed); on('loadeddata', ready); on('playing', ready); on('timeupdate', ready);
    on('ended', function () {
      if (!active()) return;
      try { record.element.currentTime = 0; } catch (e) { /* Resume can reload an empty decoder. */ }
      syncMediaPlayback();
    });
  } else on('load', ready);
}
function freezeImage(record) {
  if (record.frozen || !record.element.naturalWidth || !state.width || !state.mediaHost) return;
  var w = state.width, h = state.height;
  var snapshot = record.frozenCanvas || makeSurface(w, h, state.dpr);
  if (!snapshot) return;
  if (snapshot.width !== Math.ceil(w * state.dpr) || snapshot.height !== Math.ceil(h * state.dpr)) {
    snapshot.width = Math.ceil(w * state.dpr); snapshot.height = Math.ceil(h * state.dpr);
  }
  // Never read pixels or export this canvas; cross-origin images may taint it.
  var c = snapshot.getContext('2d');
  if (!c) return;
  c.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
  c.clearRect(0, 0, w, h);
  var scale = Math.max(w / record.element.naturalWidth, h / record.element.naturalHeight);
  var iw = record.element.naturalWidth * scale, ih = record.element.naturalHeight * scale;
  try { c.drawImage(record.element, (w - iw) / 2, (h - ih) / 2, iw, ih); }
  catch (e) { return; }
  snapshot.className = 'agy-anime-media-element'; snapshot.hidden = false;
  if (!snapshot.parentNode) state.mediaHost.appendChild(snapshot);
  record.frozenCanvas = snapshot; record.frozen = true; record.thawing = false;
  record.element.hidden = true; record.element.removeAttribute('src');
}
function syncMediaPlayback() {
  var record = state.media;
  if (!record || record.disposed) return;
  var paused = !settings.enabled || doc.hidden || state.suspended || state.reducedMotion;
  if (record.kind === 'video') {
    var playRequest = record.playRequest = (record.playRequest || 0) + 1;
    record.element.playbackRate = settings.speed;
    if (paused) { record.element.pause(); return; }
    if (record.element.error || !record.element.getAttribute('src')) return;
    var attempt;
    try { attempt = record.element.play(); }
    catch (e) { state.playbackBlocked = true; updatePanelStatus(); return; }
    if (attempt && attempt.then) attempt.then(function () {
      if (state.media !== record || record.playRequest !== playRequest) return;
      state.playbackBlocked = false;
      // A visibility event may have arrived before play() settled.
      if (!settings.enabled || doc.hidden || state.suspended || state.reducedMotion) record.element.pause();
      updatePanelStatus();
    }).catch(function () {
      if (state.media === record && record.playRequest === playRequest && !doc.hidden && settings.enabled && !state.suspended && !state.reducedMotion) {
        state.playbackBlocked = true; updatePanelStatus();
      }
    });
  } else if (paused) freezeImage(record);
  else if (record.frozen && !record.thawing && !record.needsRecovery) {
    record.thawing = true;
    record.element.src = record.url;
  }
}
function setMediaFile(file) {
  if (state.destroyed) return Promise.reject(abortError());
  var kind;
  try {
    if (!(file instanceof Blob) || !file.size) throw new Error('Choose a non-empty image or video file.');
    if (file.size > 100 * 1024 * 1024) throw new Error('Choose a file smaller than 100 MB to protect WebView storage.');
    kind = mediaKind(file.name || '', file.type);
  } catch (error) { return Promise.reject(error); }
  cancelPendingMedia();
  var token = state.mediaRequest; state.selectingMedia = token;
  var record;
  return loadMedia(URL.createObjectURL(file), kind, true, token, file).then(function (loaded) {
    record = loaded;
    return queueMediaWrite('put', { blob: file, name: (file.name || 'Anime media').slice(0, 180), kind: kind, type: file.type }, token);
  }).then(function () {
    if (token !== state.mediaRequest || state.destroyed) throw abortError();
    settings.source = 'file'; settings.enabled = true;
    settings.media = { name: (file.name || 'Anime media').slice(0, 180), kind: kind, type: file.type, url: '', updated: Date.now() };
    state.selectingMedia = 0; mountMedia(record); record = null;
    try {
      var storage = window.navigator.storage;
      if (storage && typeof storage.persist === 'function') storage.persist().catch(function () {});
    } catch (e) { /* Best effort; persisted() is not guaranteed by the host. */ }
    setStatus('Saved on this device. Your media will be here after reload.');
    applySettings(); announceChange(true); return copySettings(settings);
  }).catch(function (error) {
    if (state.selectingMedia === token) state.selectingMedia = 0;
    if (record) disposeMedia(record); throw error;
  });
}
function setMediaUrl(value, requestedKind) {
  if (state.destroyed) return Promise.reject(abortError());
  var url, kind;
  try {
    url = validateMediaUrl(value);
    kind = requestedKind === 'video' || requestedKind === 'image' ? requestedKind : (/\.(mp4|webm)$/i.test(new URL(url).pathname) ? 'video' : 'image');
  } catch (error) { return Promise.reject(error); }
  cancelPendingMedia();
  var token = state.mediaRequest; state.selectingMedia = token;
  return loadMedia(url, kind, false, token).then(function (record) {
    if (token !== state.mediaRequest || state.destroyed) { disposeMedia(record); throw abortError(); }
    settings.source = 'url'; settings.enabled = true;
    settings.media = { name: 'Online ' + (kind === 'video' ? 'video' : 'image'), kind: kind, type: '', url: url, updated: Date.now() };
    state.selectingMedia = 0; mountMedia(record);
    setStatus('URL saved. Online media still needs a connection; local files work offline.');
    applySettings(); announceChange(true); return copySettings(settings);
  }).catch(function (error) { if (state.selectingMedia === token) state.selectingMedia = 0; throw error; });
}
function restoreMedia() {
  var key = selectionKey();
  if (state.restoringKey === key || state.mediaRetryTimer || state.selectingMedia || !settings.media ||
      settings.source === 'preset' || !settings.enabled || doc.hidden || state.suspended || state.destroyed ||
      (state.media && state.media.key === key && !state.media.needsRecovery)) return;
  cancelPendingMedia(); state.restoringKey = key;
  var token = state.mediaRequest, meta = copySettings(settings.media), source = settings.source;
  var retained = state.media && state.media.key === key ? state.media.blob : null;
  var operation = source === 'file' ? mediaDBAction('get').catch(function (error) {
    if (retained) return { blob: retained, name: meta.name };
    throw error;
  }) : Promise.resolve(null);
  operation.then(function (saved) {
    if (token !== state.mediaRequest || state.destroyed) throw abortError();
    if (source === 'file') {
      if ((!saved || !(saved.blob instanceof Blob)) && retained) saved = { blob: retained, name: meta.name };
      if (!saved || !(saved.blob instanceof Blob)) throw new Error('Saved media is missing. Please choose the file again.');
      var kind = mediaKind(saved.name || meta.name, saved.blob.type);
      return loadMedia(URL.createObjectURL(saved.blob), kind, true, token, saved.blob);
    }
    return loadMedia(validateMediaUrl(meta.url), meta.kind, false, token);
  }).then(function (record) {
    if (token !== state.mediaRequest || state.destroyed) { disposeMedia(record); throw abortError(); }
    mountMedia(record); applySettings();
  }).catch(function (error) {
    if (token !== state.mediaRequest || state.destroyed || error.name === 'AbortError') return;
    state.restoringKey = '';
    scheduleMediaRecovery(error.message);
  });
}
function clearSavedMedia() {
  setPreset(settings.preset);
  settings.media = null; announceChange(true);
  var token = state.mediaRequest;
  return queueMediaWrite('delete', null, token).then(function () {
    setStatus('Local media removed from this device.'); return true;
  });
}

/** Each opening slot has its own write queue/token, separate from wallpaper. */
function openAnimationSlot(slot) {
  var enter = slot === 'enter';
  return { name: enter ? 'enter' : 'idle', key: enter ? OPEN_ANIM_ENTER_KEY : OPEN_ANIM_KEY,
    prefix: enter ? 'openAnimEnter' : 'openAnim', token: enter ? 'openAnimEnterSelection' : 'openAnimSelection',
    label: enter ? 'Door open video' : 'Idle video' };
}
function setOpenAnimationFile(file, slot) {
  if (state.destroyed) return Promise.reject(abortError());
  try {
    if (!(file instanceof Blob) || !file.size) throw new Error('Choose a non-empty MP4 or WebM video.');
    if (file.size > 100 * 1024 * 1024) throw new Error('Choose a video smaller than 100 MB to protect WebView storage.');
    if (mediaKind(file.name || '', file.type) !== 'video') throw new Error('Open Animation needs an MP4 or WebM video.');
  } catch (error) { return Promise.reject(error); }
  cancelOpenAnimation();
  var target = openAnimationSlot(slot), token = ++state[target.token];
  var operation = openAnimWrites[target.name].catch(function () {}).then(function () {
    if (state.destroyed || token !== state[target.token]) throw abortError();
    return mediaDBAction('put', { blob: file, name: (file.name || target.label).slice(0, 180), kind: 'video', type: file.type }, target.key);
  });
  openAnimWrites[target.name] = operation;
  return operation.then(function () {
    if (state.destroyed || token !== state[target.token]) throw abortError();
    settings[target.prefix + 'Source'] = 'file'; settings[target.prefix + 'Url'] = '';
    setStatus(target.label + ' saved on this device. Preview it, or enable it for the next launch.');
    announceChange(true); return copySettings(settings);
  });
}
function setOpenAnimationUrl(value, slot) {
  if (state.destroyed) return Promise.reject(abortError());
  var url;
  try { url = validateMediaUrl(value); } catch (error) { return Promise.reject(error); }
  var target = openAnimationSlot(slot);
  cancelOpenAnimation(); state[target.token]++;
  settings[target.prefix + 'Source'] = 'url'; settings[target.prefix + 'Url'] = url;
  setStatus(target.label + ' URL saved. Direct MP4 and WebM links work best.');
  announceChange(true); return Promise.resolve(copySettings(settings));
}
function readOpenAnimationFile(slot) {
  var target = openAnimationSlot(slot);
  return openAnimWrites[target.name].catch(function () {}).then(function () { return mediaDBAction('get', null, target.key); }).then(function (saved) {
    if (!saved || !(saved.blob instanceof Blob) || !saved.blob.size) throw new Error('Saved opening video is missing. Choose the file again.');
    if (mediaKind(saved.name || '', saved.blob.type) !== 'video') throw new Error('Saved opening media is not an MP4 or WebM video.');
    return saved.blob;
  });
}

/** Wibu Studio: a focus-managed, touch-friendly drawer; no external UI assets. */
function positionFloatingButton() {
  if (!state.fab) return;
  state.fab.hidden = !settings.showFab;
  var p = settings.buttonPosition;
  if (!p) return;
  var size = 46, margin = 12;
  var w = Math.max(size + margin * 2, window.innerWidth || 412);
  var h = Math.max(size + margin * 2, window.innerHeight || 800);
  state.fab.style.left = (margin + p.x * (w - size - margin * 2)) + 'px';
  state.fab.style.top = (margin + p.y * (h - size - margin * 2)) + 'px';
  state.fab.style.right = 'auto'; state.fab.style.bottom = 'auto';
}
function createFloatingButton() {
  var button = doc.createElement('button');
  button.id = 'agy-anime-fab'; button.type = 'button'; button.className = 'agy-anime-fab';
  button.textContent = '桜'; button.title = 'Wibu Studio · drag to move';
  button.setAttribute('aria-label', 'Open Wibu Studio wallpaper settings');
  button.setAttribute('aria-haspopup', 'dialog'); button.setAttribute('aria-controls', 'agy-anime-panel');
  doc.body.appendChild(button); state.fab = button; positionFloatingButton();
  var drag = null;
  listen(button, 'pointerdown', function (event) {
    if (event.button !== 0) return;
    var rect = button.getBoundingClientRect();
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, left: rect.left, top: rect.top, moved: false };
    state.suppressClick = false;
    try { button.setPointerCapture(event.pointerId); } catch (e) { /* Keyboard activation has no capture. */ }
  });
  listen(button, 'pointermove', function (event) {
    if (!drag || drag.id !== event.pointerId) return;
    var dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 7) return;
    drag.moved = true; state.suppressClick = true; event.preventDefault();
    var maxX = Math.max(1, window.innerWidth - 70), maxY = Math.max(1, window.innerHeight - 70);
    settings.buttonPosition = { x: clamp((drag.left + dx - 12) / maxX, 0, 1), y: clamp((drag.top + dy - 12) / maxY, 0, 1) };
    positionFloatingButton();
  });
  function endDrag(event) {
    if (!drag || drag.id !== event.pointerId) return;
    var moved = drag.moved; drag = null;
    if (moved) persistSettings(true);
    try { button.releasePointerCapture(event.pointerId); } catch (e) { /* Capture may already be gone. */ }
  }
  listen(button, 'pointerup', endDrag); listen(button, 'pointercancel', endDrag);
  listen(button, 'click', function (event) {
    if (state.suppressClick && event.detail !== 0) { state.suppressClick = false; return; }
    togglePanel();
  });
}
function buildPanel() {
  if (state.panel || !doc.body) return;
  var panel = doc.createElement('div');
  panel.id = 'agy-anime-panel'; panel.className = 'agy-anime-panel'; panel.hidden = true;
  panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-labelledby', 'agy-anime-title'); panel.tabIndex = -1;
  // Static, trusted markup only; filenames, URLs and messages always use textContent/value.
  panel.innerHTML =
    '<button type="button" class="agy-anime-backdrop" data-action="close" aria-label="Close Wibu Studio" tabindex="-1"></button>' +
    '<section class="agy-anime-drawer">' +
      '<header class="agy-anime-header"><div><h2 id="agy-anime-title">Wibu Studio</h2><p>Wallpapers and opening videos.</p></div>' +
        '<button type="button" class="agy-anime-close" data-action="close" aria-label="Close Wibu Studio">×</button></header>' +
      '<div class="agy-anime-content">' +
        '<label class="agy-anime-toggle agy-anime-master"><span>Live wallpaper<small>Your workspace, a different atmosphere.</small></span><input id="agy-anime-enabled" type="checkbox" role="switch"></label>' +
        '<fieldset class="agy-anime-fieldset"><legend>Choose a world</legend><div id="agy-anime-presets" class="agy-anime-presets"></div></fieldset>' +
        '<fieldset class="agy-anime-fieldset"><legend>Your own anime</legend>' +
          '<button type="button" class="agy-anime-import" id="agy-anime-choose">Choose from device</button>' +
          '<input id="agy-anime-file" type="file" accept=".png,.jpg,.jpeg,.webp,.gif,.mp4,.webm,image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm" hidden>' +
          '<p class="agy-anime-hint">PNG, JPG, WebP, GIF, MP4 or WebM · up to 100 MB.<br>Local files stay on this device, including after reload.</p>' +
          '<form id="agy-anime-url-form"><label class="agy-anime-label" for="agy-anime-url">Or use a direct media URL</label>' +
            '<input id="agy-anime-url" class="agy-anime-url" type="url" placeholder="https://…/anime.webm" inputmode="url" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="4096" required>' +
            '<div class="agy-anime-url-row"><label class="agy-anime-sr-only" for="agy-anime-kind">URL media type</label><select id="agy-anime-kind"><option value="auto">Detect type</option><option value="image">Image / GIF</option><option value="video">Video</option></select><button class="agy-anime-apply" type="submit">Use URL</button></div></form>' +
          '<div class="agy-anime-current"><span id="agy-anime-media-name"></span><button type="button" id="agy-anime-clear">Remove saved media</button></div>' +
        '</fieldset>' +
        '<fieldset class="agy-anime-fieldset"><legend>Open Animation</legend>' +
          '<label class="agy-anime-toggle"><span>Open Animation<small>A muted opening scene, once per launch. Skip any time.</small></span><input id="agy-anime-open-enabled" type="checkbox" role="switch"></label>' +
          '<label class="agy-anime-toggle"><span>Tap to Enter<small>Genshin / Suzume style. Loop until you tap.</small></span><input id="agy-anime-open-tap" type="checkbox" role="switch"></label>' +
          '<button type="button" class="agy-anime-import" id="agy-anime-open-builtin" aria-pressed="false">Ever-After 3D Gate</button>' +
          '<p class="agy-anime-hint">Default · ready offline. Tap to open the door, or choose your own videos below.</p>' +
          '<div class="agy-anime-open-slot" role="group" aria-labelledby="agy-anime-idle-label">' +
            '<h3 id="agy-anime-idle-label" class="agy-anime-slot-title">Idle Video</h3>' +
            '<button type="button" class="agy-anime-import" id="agy-anime-open-choose">Choose idle video</button>' +
            '<input id="agy-anime-open-file" type="file" accept=".mp4,.webm,video/mp4,video/webm" hidden>' +
            '<form id="agy-anime-open-url-form"><label class="agy-anime-label" for="agy-anime-open-url">Or use a direct video URL</label>' +
              '<input id="agy-anime-open-url" class="agy-anime-url" type="url" placeholder="https://…/idle.webm" inputmode="url" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="4096" required>' +
              '<div class="agy-anime-url-row"><button class="agy-anime-apply" type="submit">Use idle URL</button></div></form>' +
            '<p id="agy-anime-open-source" class="agy-anime-hint"></p>' +
          '</div>' +
          '<div class="agy-anime-open-slot" id="agy-anime-enter-slot" role="group" aria-labelledby="agy-anime-enter-label">' +
            '<h3 id="agy-anime-enter-label" class="agy-anime-slot-title">Door Open Video <small>(optional)</small></h3>' +
            '<button type="button" class="agy-anime-import" id="agy-anime-enter-choose">Choose door open video</button>' +
            '<input id="agy-anime-enter-file" type="file" accept=".mp4,.webm,video/mp4,video/webm" hidden>' +
            '<form id="agy-anime-enter-url-form"><label class="agy-anime-label" for="agy-anime-enter-url">Or use a direct video URL</label>' +
              '<input id="agy-anime-enter-url" class="agy-anime-url" type="url" placeholder="https://…/door-open.mp4" inputmode="url" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="4096" required>' +
              '<div class="agy-anime-url-row"><button class="agy-anime-apply" type="submit">Use door URL</button><button type="button" class="agy-anime-apply" id="agy-anime-enter-clear">Remove</button></div></form>' +
            '<p id="agy-anime-enter-source" class="agy-anime-hint"></p>' +
          '</div>' +
          '<p class="agy-anime-hint">MP4 or WebM · up to 100 MB each. Without a door clip, tap to zoom into the scene.</p>' +
          '<button type="button" class="agy-anime-import" id="agy-anime-open-preview">Preview</button>' +
        '</fieldset>' +
        '<fieldset class="agy-anime-fieldset" id="agy-anime-tuning"><legend>Make room for your code</legend></fieldset>' +
        '<label class="agy-anime-toggle"><span>Frosted chat panels<small>A subtle glass finish; code keeps its contrast.</small></span><input id="agy-anime-glass" type="checkbox" role="switch"></label>' +
        '<label class="agy-anime-toggle"><span>Show Floating Button<small>Or open Studio from the Command Palette.</small></span><input id="agy-anime-floating" type="checkbox" role="switch"></label>' +
        '<p class="agy-anime-hint">Animation speed changes scenes and videos. GIFs keep their original timing. Motion pauses in the background and follows your system’s reduced-motion setting.</p>' +
        '<p id="agy-anime-status" class="agy-anime-status" role="status" aria-live="polite"></p>' +
        '<button type="button" id="agy-anime-play" class="agy-anime-import" hidden>Play muted video</button>' +
      '</div>' +
      '<footer class="agy-anime-footer">Local files stay on this device. URL videos need a connection.</footer>' +
    '</section>';
  doc.body.appendChild(panel); state.panel = panel;
  var list = panel.querySelector('#agy-anime-presets');
  PRESETS.forEach(function (preset) {
    var button = doc.createElement('button'); button.type = 'button'; button.className = 'agy-anime-preset';
    button.dataset.preset = preset.id; button.setAttribute('aria-pressed', 'false');
    var art = doc.createElement('span'); art.className = 'agy-anime-thumb agy-anime-thumb-' + preset.id;
    art.setAttribute('aria-hidden', 'true'); art.textContent = preset.glyph;
    var caption = doc.createElement('span'); caption.className = 'agy-anime-preset-caption'; caption.textContent = preset.name;
    var detail = doc.createElement('small'); detail.textContent = preset.detail;
    button.appendChild(art); button.appendChild(caption); button.appendChild(detail); list.appendChild(button);
    listen(button, 'click', function () { setPreset(preset.id); });
  });
  var tuning = panel.querySelector('#agy-anime-tuning');
  [
    { key: 'opacity', label: 'Wallpaper opacity', min: 0.1, max: 1, step: 0.01, format: function (n) { return Math.round(n * 100) + '%'; } },
    { key: 'dim', label: 'Darkness overlay', min: 0, max: 0.85, step: 0.01, format: function (n) { return Math.round(n * 100) + '%'; } },
    { key: 'blur', label: 'Background blur', min: 0, max: 16, step: 0.5, format: function (n) { return n + ' px'; } },
    { key: 'speed', label: 'Animation speed', min: 0.2, max: 2, step: 0.1, format: function (n) { return n.toFixed(1) + '×'; } }
  ].forEach(function (control) {
    var label = doc.createElement('label'); label.className = 'agy-anime-range'; label.htmlFor = 'agy-anime-' + control.key;
    var name = doc.createElement('span'); name.textContent = control.label;
    var output = doc.createElement('output'); output.id = 'agy-anime-value-' + control.key;
    output.setAttribute('for', 'agy-anime-' + control.key);
    var input = doc.createElement('input'); input.type = 'range'; input.id = 'agy-anime-' + control.key;
    input.min = control.min; input.max = control.max; input.step = control.step;
    input.dataset.option = control.key;
    input._agyFormat = control.format;
    label.appendChild(name); label.appendChild(output); label.appendChild(input); tuning.appendChild(label);
    listen(input, 'input', function () { var options = {}; options[control.key] = Number(input.value); setOptions(options); });
    listen(input, 'change', function () { persistSettings(true); });
  });
  Array.prototype.forEach.call(panel.querySelectorAll('[data-action="close"]'), function (button) { listen(button, 'click', closePanel); });
  listen(panel.querySelector('#agy-anime-enabled'), 'change', function (e) { setEnabled(e.target.checked); });
  listen(panel.querySelector('#agy-anime-glass'), 'change', function (e) { setOptions({ glass: e.target.checked }); });
  listen(panel.querySelector('#agy-anime-floating'), 'change', function (e) { setOptions({ showFab: e.target.checked }); });
  listen(panel.querySelector('#agy-anime-open-enabled'), 'change', function (e) { setOptions({ openAnimEnabled: e.target.checked }); });
  listen(panel.querySelector('#agy-anime-open-tap'), 'change', function (e) { setOptions({ openAnimTapToEnter: e.target.checked }); });
  listen(panel.querySelector('#agy-anime-open-builtin'), 'click', function () { setOptions({ openAnimSource: 'builtin' }); });
  var fileInput = panel.querySelector('#agy-anime-file');
  listen(panel.querySelector('#agy-anime-choose'), 'click', function () { fileInput.click(); });
  function uiOperation(operation) {
    panel.setAttribute('aria-busy', 'true'); setStatus('Preparing your media…');
    return operation.catch(function (error) { if (error.name !== 'AbortError') setStatus(error.message, true); }).then(function () {
      panel.removeAttribute('aria-busy'); syncPanel();
    });
  }
  listen(fileInput, 'change', function () {
    var file = fileInput.files && fileInput.files[0]; fileInput.value = '';
    if (file) uiOperation(setMediaFile(file));
  });
  listen(panel.querySelector('#agy-anime-url-form'), 'submit', function (e) {
    e.preventDefault();
    uiOperation(setMediaUrl(panel.querySelector('#agy-anime-url').value, panel.querySelector('#agy-anime-kind').value));
  });
  listen(panel.querySelector('#agy-anime-clear'), 'click', function () { uiOperation(clearSavedMedia()); });
  var openFileInput = panel.querySelector('#agy-anime-open-file');
  listen(panel.querySelector('#agy-anime-open-choose'), 'click', function () { openFileInput.click(); });
  listen(openFileInput, 'change', function () {
    var file = openFileInput.files && openFileInput.files[0]; openFileInput.value = '';
    if (file) uiOperation(setOpenAnimationFile(file));
  });
  listen(panel.querySelector('#agy-anime-open-url-form'), 'submit', function (e) {
    e.preventDefault(); uiOperation(setOpenAnimationUrl(panel.querySelector('#agy-anime-open-url').value));
  });
  var enterFileInput = panel.querySelector('#agy-anime-enter-file');
  listen(panel.querySelector('#agy-anime-enter-choose'), 'click', function () { enterFileInput.click(); });
  listen(enterFileInput, 'change', function () {
    var file = enterFileInput.files && enterFileInput.files[0]; enterFileInput.value = '';
    if (file) uiOperation(setOpenAnimationFile(file, 'enter'));
  });
  listen(panel.querySelector('#agy-anime-enter-url-form'), 'submit', function (e) {
    e.preventDefault(); uiOperation(setOpenAnimationUrl(panel.querySelector('#agy-anime-enter-url').value, 'enter'));
  });
  listen(panel.querySelector('#agy-anime-enter-clear'), 'click', function () {
    setOptions({ openAnimEnterSource: 'none', openAnimEnterUrl: '' });
  });
  listen(panel.querySelector('#agy-anime-open-preview'), 'click', function () { uiOperation(playOpenAnimation()); });
  listen(panel.querySelector('#agy-anime-play'), 'click', resumeWallpaper);
  listen(panel, 'keydown', function (event) {
    event.stopPropagation();
    if (event.key === 'Escape') { event.preventDefault(); closePanel(); return; }
    if (event.key !== 'Tab') return;
    var focusable = Array.prototype.filter.call(panel.querySelectorAll('button,input,select,a,[tabindex="0"]'), function (el) {
      return !el.disabled && el.tabIndex >= 0 && el.getClientRects().length;
    });
    var first = focusable[0], last = focusable[focusable.length - 1];
    if (!first) { event.preventDefault(); panel.focus(); return; }
    if (event.shiftKey && (doc.activeElement === first || doc.activeElement === panel)) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && doc.activeElement === last) { event.preventDefault(); first.focus(); }
  });
  syncPanel();
}
function updatePanelStatus() {
  if (!state.panel) return;
  var message = state.status;
  if (!message) message = state.reducedMotion ? 'Reduced motion is on. Enjoy a still scene, with no animation loop.' : 'Offline scenes are ready. Background tabs sleep automatically.';
  if (state.playbackBlocked) message = 'Your WebView needs a tap before playing this video. It will stay muted.';
  var element = state.panel.querySelector('#agy-anime-status');
  element.textContent = message; element.dataset.error = state.statusError ? 'true' : 'false';
  state.panel.querySelector('#agy-anime-play').hidden = !state.playbackBlocked;
}
function syncPanel() {
  if (state.fab) { state.fab.dataset.active = settings.enabled ? 'true' : 'false'; state.fab.setAttribute('aria-expanded', state.panelOpen ? 'true' : 'false'); }
  positionFloatingButton();
  if (!state.panel) return;
  state.panel.querySelector('#agy-anime-enabled').checked = settings.enabled;
  state.panel.querySelector('#agy-anime-glass').checked = settings.glass;
  state.panel.querySelector('#agy-anime-floating').checked = settings.showFab;
  state.panel.querySelector('#agy-anime-open-enabled').checked = settings.openAnimEnabled;
  state.panel.querySelector('#agy-anime-open-tap').checked = settings.openAnimTapToEnter;
  state.panel.querySelector('#agy-anime-open-builtin').setAttribute('aria-pressed', settings.openAnimSource === 'builtin' ? 'true' : 'false');
  state.panel.querySelector('#agy-anime-enter-slot').hidden = settings.openAnimSource === 'builtin';
  state.panel.querySelector('#agy-anime-open-preview').disabled = settings.openAnimSource === 'none';
  state.panel.querySelector('#agy-anime-open-source').textContent = settings.openAnimSource === 'builtin' ? 'Ever-After 3D · real-time sky, reflective water and a hinged door. Tap to enter.' :
    (settings.openAnimSource === 'file' ? 'Idle video saved on this device.' : (settings.openAnimSource === 'url' ? 'Idle video URL selected.' : 'No idle video selected.'));
  var openUrlInput = state.panel.querySelector('#agy-anime-open-url');
  if (doc.activeElement !== openUrlInput) openUrlInput.value = settings.openAnimUrl;
  var enterUrlInput = state.panel.querySelector('#agy-anime-enter-url');
  if (doc.activeElement !== enterUrlInput) enterUrlInput.value = settings.openAnimEnterUrl;
  state.panel.querySelector('#agy-anime-enter-source').textContent = settings.openAnimEnterSource === 'file' ? 'Door video saved on this device.' :
    (settings.openAnimEnterSource === 'url' ? 'Door video URL selected.' : 'No door clip. A cinematic zoom will be used.');
  state.panel.querySelector('#agy-anime-enter-clear').disabled = settings.openAnimEnterSource === 'none';
  Array.prototype.forEach.call(state.panel.querySelectorAll('[data-preset]'), function (button) {
    button.setAttribute('aria-pressed', settings.source === 'preset' && settings.preset === button.dataset.preset ? 'true' : 'false');
  });
  Array.prototype.forEach.call(state.panel.querySelectorAll('[data-option]'), function (input) {
    var value = settings[input.dataset.option]; input.value = value;
    state.panel.querySelector('#agy-anime-value-' + input.dataset.option).textContent = input._agyFormat(value);
  });
  var current = state.panel.querySelector('#agy-anime-media-name');
  current.textContent = settings.source === 'preset' ? 'Offline scene selected' : (settings.media ? settings.media.name : 'Custom media');
  var urlInput = state.panel.querySelector('#agy-anime-url');
  if (doc.activeElement !== urlInput && settings.source === 'url' && settings.media) urlInput.value = settings.media.url;
  updatePanelStatus();
}
function openPanel() {
  if (state.destroyed) return;
  if (!doc.body) { state.wantPanel = true; return; }
  if (!state.installed) install();
  buildPanel();
  if (state.panelOpen) return;
  state.panelOpen = true; state.returnFocus = doc.activeElement;
  state.panel.hidden = false;
  state.appRoot = doc.getElementById('root');
  if (state.appRoot && 'inert' in state.appRoot) { state.rootWasInert = state.appRoot.inert; state.appRoot.inert = true; }
  syncPanel();
  var close = state.panel.querySelector('.agy-anime-close');
  if (close) close.focus();
}
function closePanel() {
  if (!state.panelOpen || !state.panel) return;
  state.panelOpen = false; state.panel.hidden = true;
  if (state.appRoot && 'inert' in state.appRoot) state.appRoot.inert = state.rootWasInert;
  if (state.returnFocus && state.returnFocus.isConnected && !state.returnFocus.hidden) {
    try { state.returnFocus.focus({ preventScroll: true }); } catch (e) { state.returnFocus.focus(); }
  }
  state.returnFocus = null; state.appRoot = null; syncPanel();
}
function togglePanel() { if (state.panelOpen) closePanel(); else openPanel(); }

/** Ever-After: texture-free, bounded analytic 3D renderer (WebGL 1 / GLSL ES 1.00).
 * No ray marching, image downloads, dependencies, or screen-space door transforms.
 * Primary + reflected rays intersect the SAME solid, hinged door and metalwork.
 */
var GATE_CAMERA_GLSL = `
uniform vec2 uResolution;
uniform float uTime, uEnter, uOpen, uTravel;
void camera(out vec3 ro, out vec3 fw, out vec3 rt, out vec3 up, out float lens) {
  float z = max(5.6, 2.55 / (uResolution.x / uResolution.y));
  ro = vec3((0.28 + sin(uTime * 0.18) * 0.16) * (1.0 - uTravel),
    mix(1.60 + sin(uTime * 0.36) * 0.022, 1.28, uTravel),
    mix(z + cos(uTime * 0.18) * 0.035, -0.75, uTravel));
  vec3 target = mix(vec3(0.0, 1.05, 0.0), vec3(0.0, 1.28, -5.0), uTravel);
  fw = normalize(target - ro); rt = normalize(cross(fw, vec3(0.0, 1.0, 0.0)));
  up = cross(rt, fw); lens = mix(0.445, 0.62, uTravel);
}
`;
var GATE_FRAGMENT_GLSL = `
precision highp float;
` + GATE_CAMERA_GLSL + `
const float FAR = 10000.0;
float hash(vec3 p) {
  p = fract(p * 0.1031); p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}
float noise3(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x),
    mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x),
    mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float fbm(vec3 p) {
  float f = 0.0, a = 0.53;
  for (int i = 0; i < 4; i++) { f += a * noise3(p); p = p.yzx * 2.03 + vec3(4.7,1.9,7.3); a *= 0.48; }
  return f;
}
float stars(vec3 d, float grid) {
  vec2 uv = vec2(atan(d.z, d.x) * 0.159155, asin(clamp(d.y,-1.0,1.0)) * 0.31831);
  vec2 cell = floor(uv * grid), f = fract(uv * grid);
  float seed = hash(vec3(cell, grid));
  vec2 center = vec2(0.18) + vec2(seed, hash(vec3(cell, grid + 9.0))) * 0.64;
  float radius = max(0.016, grid / uResolution.y * 0.32);
  float point = 1.0 - smoothstep(0.0, radius, length(f - center));
  return point * step(0.79, seed) * (0.65 + 0.35 * sin(uTime * (0.6 + seed) + seed * 71.0));
}
vec3 sky(vec3 ro, vec3 d) {
  float h = max(d.y, 0.0), horizon = exp(-h * 13.0);
  vec3 color = mix(vec3(0.012,0.023,0.061), vec3(0.135,0.09,0.23), exp(-h * 4.6));
  color += vec3(0.34,0.17,0.085) * horizon * (0.5 + 0.5 * exp(-pow(d.x + 0.45, 2.0) * 3.0));
  float galaxy = exp(-pow((d.x * 0.60 + d.y * 0.65 - d.z * 0.28 - 0.27) * 5.0, 2.0));
  float dust = fbm(d * 5.0 + vec3(0.0,0.0,uTime * 0.006));
  color += vec3(0.09,0.07,0.18) * galaxy * dust * smoothstep(0.0,0.35,h);
  float star = stars(d, 90.0) + stars(d, 180.0) * 0.6 + stars(d, 310.0) * 0.32;
  color += vec3(0.71,0.8,1.0) * star * smoothstep(0.025,0.32,h);
  // Intersect an elevated cloud stratum: world coordinates preserve parallax.
  vec3 cloudPos = ro * 0.07 + d * (2.4 / (h + 0.17));
  cloudPos += vec3(uTime * 0.014,0.0,uTime * 0.009);
  float cloud = smoothstep(0.42,0.78,fbm(cloudPos));
  color = mix(color, mix(vec3(0.025,0.038,0.08), vec3(0.42,0.25,0.27), horizon), cloud * 0.63);
  return color;
}
struct Hit { float t; vec3 n; vec3 p; float mat; };
float box(vec3 ro, vec3 rd, vec3 center, vec3 halfSize, out vec3 n) {
  vec3 inv = 1.0 / (rd + vec3(0.000001));
  vec3 a = (center - halfSize - ro) * inv, b = (center + halfSize - ro) * inv;
  vec3 lo = min(a,b), hi = max(a,b);
  float nearT = max(max(lo.x,lo.y),lo.z), farT = min(min(hi.x,hi.y),hi.z);
  if (farT < max(nearT,0.001)) return FAR;
  float t = nearT > 0.001 ? nearT : farT;
  vec3 q = ro + rd * t - center, edge = abs(q) / halfSize;
  n = edge.x > edge.y && edge.x > edge.z ? vec3(sign(q.x),0,0) :
    (edge.y > edge.z ? vec3(0,sign(q.y),0) : vec3(0,0,sign(q.z)));
  return t;
}
void solid(vec3 ro, vec3 rd, vec3 c, vec3 b, float mat, inout Hit hit) {
  vec3 n; float t = box(ro,rd,c,b,n);
  if (t < hit.t) { hit.t = t; hit.n = n; hit.mat = mat; hit.p = ro + rd * t; }
}
vec3 toDoor(vec3 p, float a) { return vec3(cos(a)*p.x + sin(a)*p.z, p.y, -sin(a)*p.x + cos(a)*p.z); }
vec3 fromDoor(vec3 p, float a) { return vec3(cos(a)*p.x - sin(a)*p.z, p.y, sin(a)*p.x + cos(a)*p.z); }
Hit door(vec3 ro, vec3 rd) {
  Hit hit; hit.t = FAR; hit.mat = 0.0; hit.n = vec3(0,0,1); hit.p = vec3(0);
  solid(ro,rd,vec3(-0.63,1.34,0),vec3(0.075,1.34,0.105),1.0,hit);
  solid(ro,rd,vec3(0.63,1.34,0),vec3(0.075,1.34,0.105),1.0,hit);
  solid(ro,rd,vec3(0,2.61,0),vec3(0.63,0.07,0.105),1.0,hit);
  solid(ro,rd,vec3(0,0.045,0),vec3(0.70,0.045,0.15),1.0,hit);
  float a = -mix(0.2094395,1.710423,uOpen);
  vec3 localRo = toDoor(ro - vec3(-0.55,0.0,0.025),a), localRd = toDoor(rd,a);
  Hit leaf; leaf.t = hit.t; leaf.mat = 0.0; leaf.n = vec3(0); leaf.p = vec3(0);
  solid(localRo,localRd,vec3(0.55,1.32,0),vec3(0.55,1.23,0.052),2.0,leaf);
  solid(localRo,localRd,vec3(0.98,1.27,0.085),vec3(0.025,0.085,0.027),3.0,leaf);
  solid(localRo,localRd,vec3(0.935,1.27,0.12),vec3(0.075,0.014,0.018),3.0,leaf);
  if (leaf.mat > 0.0) { hit = leaf; hit.n = fromDoor(leaf.n,a); }
  // The aperture looks into a remote world, not an opaque luminous card. Test
  // solids first even when the inward-swinging leaf crosses the aperture plane;
  // otherwise the portal slices the leaf in half and leaves a floating handle.
  if (abs(rd.z) > 0.0001) {
    float t = (-0.09 - ro.z) / rd.z; vec3 p = ro + rd * t;
    if (hit.mat < 0.5 && t > 0.001 && abs(p.x) < 0.556 && p.y > 0.085 && p.y < 2.55) {
      hit.t = t; hit.p = p; hit.n = vec3(0,0,1); hit.mat = 4.0;
    }
  }
  return hit;
}
vec3 surface(Hit hit, vec3 rd) {
  vec3 p = hit.p, n = hit.n;
  if (hit.mat > 3.5) {
    vec3 d = normalize(vec3(p.x * 1.3, p.y - 1.3, -1.0));
    float nebula = fbm(vec3(p.xy * 2.8, uTime * 0.07));
    float ribbon = exp(-pow((p.y - 0.72 - sin(p.x * 3.0 + uTime * 0.09) * 0.27) * 3.0,2.0));
    vec3 c = mix(vec3(0.17,0.08,0.48),vec3(0.64,0.29,0.74),nebula);
    c += vec3(1.7,0.91,0.35) * ribbon * (0.35 + nebula);
    c += vec3(1.4,1.25,0.9) * (stars(d,75.0) + stars(d,165.0) * 0.65);
    return c * (1.1 + uOpen * 1.0);
  }
  float grain = noise3(p * vec3(75.0,11.0,71.0));
  vec3 base = vec3(0.69,0.73,0.71);
  if (hit.mat > 1.5 && hit.mat < 2.5) {
    base = vec3(0.19,0.33,0.38);
    // Recessed wood panels and raised mouldings, evaluated in the leaf's local space.
    vec2 q = vec2(abs(p.x - 0.55), min(abs(p.y - 0.70),abs(p.y - 1.93)));
    float panel = max(q.x - 0.405, q.y - 0.44);
    base *= mix(0.69,1.0,smoothstep(-0.012,0.012,panel));
    base += vec3(0.10,0.16,0.17) * (1.0 - smoothstep(0.006,0.026,abs(panel)));
  }
  base *= 0.96 + grain * 0.08;
  vec3 light = normalize(vec3(-0.6,0.85,0.7));
  float diffuse = max(dot(n,light),0.0), rim = pow(1.0 - abs(dot(n,-rd)),3.0);
  vec3 color = base * (vec3(0.15,0.21,0.38) + vec3(0.56,0.61,0.76) * diffuse);
  color += vec3(0.55,0.29,0.11) * (0.07 + uOpen * 0.35) * (0.25 + rim);
  if (hit.mat > 2.5) {
    color = vec3(0.44,0.28,0.10) * (0.5 + diffuse);
    color += vec3(1.2,0.96,0.53) * pow(max(dot(reflect(-light,n),-rd),0.0),26.0);
  }
  return color;
}
vec3 water(vec3 ro, vec3 rd, float t) {
  vec3 p = ro + rd * t;
  // World-space wavelengths: perspective compresses them naturally at the horizon.
  float wave = fbm(vec3(p.xz * 1.8, uTime * 0.19));
  float fade = 1.0 / (1.0 + t * 0.12);
  vec3 n = normalize(vec3((sin(p.x*5.1 + p.z*3.2 + uTime)*0.036 + (wave-0.5)*0.08)*fade,
    1.0,(cos(p.z*6.0-p.x*2.0+uTime*0.8)*0.044 + sin(p.x*11.0+p.z*8.0-uTime)*0.014)*fade));
  vec3 refl = reflect(rd,n);
  vec3 color = sky(p,refl);
  Hit reflected = door(p + n * 0.008,refl);
  if (reflected.t < FAR) color = surface(reflected,refl) * 0.86;
  float fresnel = 0.34 + 0.66 * pow(1.0-max(dot(n,-rd),0.0),4.0);
  color = mix(vec3(0.016,0.037,0.073),color,fresnel);
  float path = exp(-pow((p.x - 0.45*(1.0-uOpen)) / (0.12 + max(p.z,0.0)*0.10 + uOpen*0.32),2.0));
  float ripples = pow(max(0.0,sin(p.z*23.0+wave*8.0+uTime*1.7)),14.0);
  color += vec3(1.0,0.59,0.23) * path * (0.06+uOpen*0.56) * (0.22+ripples*0.78) * exp(-abs(p.z)*0.15);
  float spec = pow(max(dot(reflect(-normalize(vec3(-0.6,0.42,-1.0)),n),-rd),0.0),96.0);
  color += vec3(0.77,0.65,0.87) * spec * 0.7;
  float contact = exp(-dot(p.xz * vec2(1.3,2.6),p.xz * vec2(1.3,2.6))) * 0.62;
  color *= 1.0-contact;
  if (abs(p.x)<2.0 && abs(p.z)<2.8) {
    Hit shadow = door(p + vec3(0,0.015,0),normalize(vec3(-0.6,1.0,0.5)));
    if (shadow.t < FAR && shadow.mat < 3.5) color *= 0.58;
  }
  return mix(color,vec3(0.19,0.16,0.27),1.0-exp(-t*0.0035));
}
float shafts(vec3 ro, vec3 rd, float limit) {
  // Six samples of an actual world-space light volume, clipped by the opaque hit.
  float light = 0.0, stepSize = min(limit,7.0) / 6.0;
  for (int i=0; i<6; i++) {
    vec3 p = ro + rd * ((float(i)+0.5)*stepSize);
    float z = max(p.z,0.0), cx = 0.50*(1.0-uOpen);
    float width = 0.025 + uOpen*0.44 + z*(0.045+uOpen*0.16);
    float cone = exp(-pow((p.x-cx)/width,2.0)) * exp(-pow((p.y-1.2)/(0.95+z*0.12),4.0));
    float stripes = 0.55 + 0.45 * pow(sin((p.x-cx)/(z+0.3)*29.0+uTime*0.13),2.0);
    light += cone * stripes * exp(-z*0.5) * step(0.12,p.z) * stepSize;
  }
  return light * (0.095 + uOpen*0.40);
}
void main() {
  vec3 ro,fw,rt,up; float lens; camera(ro,fw,rt,up,lens);
  vec2 uv = (2.0*gl_FragCoord.xy-uResolution) / uResolution.y;
  vec3 rd = normalize(fw + lens*(uv.x*rt+uv.y*up));
  float waterT = rd.y < -0.0001 ? -ro.y/rd.y : FAR;
  Hit hit = door(ro,rd);
  vec3 color; float limit = min(waterT,18.0);
  // Do not evaluate a cloud/reflection pass underneath an opaque door pixel.
  if (hit.t < min(waterT,FAR)) { color = surface(hit,rd); limit = hit.t; }
  else if (waterT < 150.0) color = water(ro,rd,waterT);
  else color = sky(ro,rd);
  color += vec3(1.0,0.66,0.30) * shafts(ro,rd,limit);
  float bloom = smoothstep(0.68,0.96,uEnter);
  color += vec3(1.8,1.35,0.75)*bloom;
  color = 1.0-exp(-color*1.4);
  color = pow(max(color,vec3(0)),vec3(0.86));
  color *= 1.0 - min(dot(uv*0.23,uv*0.23),0.24)*(1.0-bloom);
  color += (hash(vec3(gl_FragCoord.xy,0))-0.5)/255.0;
  color = mix(color,vec3(1.0,0.98,0.91),bloom*bloom);
  gl_FragColor = vec4(color,1.0);
}
`;

function createBuiltinGate3D(overlay, unmounted) {
  var canvas, gl, context, program, particleProgram, quad, particles, uniforms, particleUniforms, quadAttribute, particleAttribute;
  var width=1, height=1, ratio=1, raf=0, nextFrame=0, closed=false, lostHandler;
  var start=window.performance.now(), enterAt=null, average=16.7, last=0, samples=0, budget=900000;
  var seeds=[], sprite=doc.createElement('canvas'); sprite.width=sprite.height=48;
  for (var i=0; i<48; i++) seeds.push(((i*37+11)%101)/101,((i*61+7)%103)/103,((i*43+17)%107)/107);
  function makeCanvas() {
    var next=doc.createElement('canvas'); next.className='agy-anime-gate3d'; next.setAttribute('aria-hidden','true');
    if (canvas) canvas.replaceWith(next); else overlay.appendChild(next);
    canvas=next;
  }
  function shader(type, source) {
    var s=gl.createShader(type); gl.shaderSource(s,source); gl.compileShader(s);
    if (!gl.getShaderParameter(s,gl.COMPILE_STATUS)) { var error=gl.getShaderInfoLog(s); gl.deleteShader(s); throw new Error(error); }
    return s;
  }
  function link(vertex,fragment) {
    var v, f, p;
    try {
      v=shader(gl.VERTEX_SHADER,vertex); f=shader(gl.FRAGMENT_SHADER,fragment); p=gl.createProgram();
      gl.attachShader(p,v); gl.attachShader(p,f); gl.linkProgram(p);
      if (!gl.getProgramParameter(p,gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
      return p;
    } catch (error) { if (p) gl.deleteProgram(p); throw error; }
    finally { if (v) gl.deleteShader(v); if (f) gl.deleteShader(f); }
  }
  function locations(p) {
    var values={}; ['uResolution','uTime','uEnter','uOpen','uTravel'].forEach(function (name) { values[name]=gl.getUniformLocation(p,name); }); return values;
  }
  function releaseGL() {
    if (!gl) return;
    if (lostHandler) canvas.removeEventListener('webglcontextlost',lostHandler);
    if (quad) gl.deleteBuffer(quad); if (particles) gl.deleteBuffer(particles);
    if (program) gl.deleteProgram(program); if (particleProgram) gl.deleteProgram(particleProgram);
    var lose=gl.getExtension('WEBGL_lose_context'); if (lose && !gl.isContextLost()) lose.loseContext();
    gl=null; quad=particles=program=particleProgram=null; lostHandler=null;
  }
  function fallback() {
    releaseGL(); makeCanvas(); context=canvas.getContext('2d',{alpha:false}); canvas.dataset.renderer='canvas2d';
    var c=sprite.getContext('2d');
    if (c) {
      var glow=c.createRadialGradient(24,24,0,24,24,24); glow.addColorStop(0,'#fff9e5');
      glow.addColorStop(0.12,'#fff3cfdf'); glow.addColorStop(0.35,'#ffe2ad50'); glow.addColorStop(1,'#ffe2ad00');
      c.fillStyle=glow; c.fillRect(0,0,48,48);
    }
  }
  makeCanvas();
  try {
    gl=canvas.getContext('webgl',{alpha:false,antialias:false,depth:false,stencil:false,powerPreference:'high-performance'});
    if (!gl) throw new Error('WebGL unavailable');
    program=link('attribute vec2 aPosition; void main(){gl_Position=vec4(aPosition,0,1);}',GATE_FRAGMENT_GLSL);
    particleProgram=link('precision highp float;\n'+GATE_CAMERA_GLSL+`
      attribute vec3 aSeed; varying float vAlpha;
      void main(){
        vec3 ro,fw,rt,up; float lens; camera(ro,fw,rt,up,lens);
        vec3 p=vec3((aSeed.x-0.5)*7.0+sin(uTime*0.15+aSeed.z*16.0)*0.1,
          mod(aSeed.y*3.4+uTime*(0.035+aSeed.z*0.055),3.4)-0.1,1.25+aSeed.z*4.3);
        vec3 q=p-ro; float z=dot(q,fw);
        gl_Position=vec4(dot(q,rt)/(lens*uResolution.x/uResolution.y),dot(q,up)/lens,z-0.02,z);
        gl_PointSize=clamp((0.009+aSeed.y*0.018)*uResolution.y/max(z,0.1),1.5,48.0);
        vAlpha=step(0.05,z)*(0.28+0.2*sin(uTime+aSeed.x*36.0))*(1.0-smoothstep(0.65,1.0,uEnter));
      }`, `precision mediump float; varying float vAlpha;
      void main(){vec2 p=gl_PointCoord*2.0-1.0; float r=dot(p,p);
        float glow=exp(-r*5.0)*0.36+exp(-r*60.0)*0.64;
        gl_FragColor=vec4(vec3(1.0,0.84,0.57)*glow*vAlpha,1.0);}`);
    uniforms=locations(program); particleUniforms=locations(particleProgram);
    quadAttribute=gl.getAttribLocation(program,'aPosition'); particleAttribute=gl.getAttribLocation(particleProgram,'aSeed');
    quad=gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER,quad); gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
    particles=gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER,particles); gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(seeds),gl.STATIC_DRAW);
    canvas.dataset.renderer='webgl';
    lostHandler=function (event) { event.preventDefault(); if (!closed) { fallback(); resize(); } };
    canvas.addEventListener('webglcontextlost',lostHandler);
  } catch (error) { window.console.warn('Ever-After WebGL fallback:',error.message); fallback(); }
  // Cubic-bezier(.2,.65,.3,1), inverted in x (not a CSS transform on a flat card).
  function ease(p) {
    p=Math.min(1,Math.max(0,p)); var t=p;
    for(var i=0;i<5;i++) { var x=0.6*t-0.3*t*t+0.7*t*t*t, d=0.6-0.6*t+2.1*t*t; t=Math.min(1,Math.max(0,t-(x-p)/d)); }
    return 1.95*t-0.9*t*t-0.05*t*t*t;
  }
  function values(now) {
    var p=enterAt===null || state.reducedMotion ? 0 : Math.min(1,Math.max(0,now-enterAt)/950);
    return {time:state.reducedMotion?0:(now-start)/1000, p:p, open:ease(p/0.63), travel:Math.pow(Math.max(0,(p-0.18)/0.82),1.5)};
  }
  function upload(p,loc,v) {
    gl.useProgram(p); gl.uniform2f(loc.uResolution,canvas.width,canvas.height);
    gl.uniform1f(loc.uTime,v.time); gl.uniform1f(loc.uEnter,v.p); gl.uniform1f(loc.uOpen,v.open); gl.uniform1f(loc.uTravel,v.travel);
  }
  function draw(now) {
    var v=values(now);
    if (gl) {
      gl.viewport(0,0,canvas.width,canvas.height); gl.disable(gl.BLEND);
      upload(program,uniforms,v); gl.bindBuffer(gl.ARRAY_BUFFER,quad);
      var a=quadAttribute; gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a,2,gl.FLOAT,false,0,0);
      gl.drawArrays(gl.TRIANGLES,0,3); gl.disableVertexAttribArray(a);
      upload(particleProgram,particleUniforms,v); gl.bindBuffer(gl.ARRAY_BUFFER,particles);
      a=particleAttribute; gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a,3,gl.FLOAT,false,0,0);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE,gl.ONE); gl.drawArrays(gl.POINTS,0,48); gl.disable(gl.BLEND); gl.disableVertexAttribArray(a);
    } else if (context) drawFallback(v);
  }
  /** Software fallback still projects 3D box faces and a hinged, mirrored leaf. */
  function drawFallback(v) {
    var c=context, w=width, h=height, z=Math.max(5.6,2.55/(w/h)), travel=v.travel;
    var ro=[(0.28+Math.sin(v.time*0.18)*0.16)*(1-travel),(1.60+Math.sin(v.time*0.36)*0.022)*(1-travel)+1.28*travel,(z+Math.cos(v.time*0.18)*0.035)*(1-travel)-0.75*travel];
    function norm(p) { var l=Math.hypot(p[0],p[1],p[2]); return p.map(function(x){return x/l;}); }
    function dot(a,b) { return a[0]*b[0]+a[1]*b[1]+a[2]*b[2]; }
    var fw=norm([-ro[0],1.05*(1-travel)+1.28*travel-ro[1],-5*travel-ro[2]]), rt=norm([-fw[2],0,fw[0]]);
    var up=[-rt[2]*fw[1],rt[2]*fw[0]-rt[0]*fw[2],rt[0]*fw[1]], lens=0.445+0.175*travel;
    function project(p) { var q=[p[0]-ro[0],p[1]-ro[1],p[2]-ro[2]], depth=dot(q,fw); return depth<0.03?null:[w/2+dot(q,rt)/depth*h/(2*lens),h/2-dot(q,up)/depth*h/(2*lens),depth]; }
    function polygon(points,fill) { var pts=points.map(project); if(pts.some(function(p){return !p;}))return;
      c.fillStyle=fill; c.beginPath(); pts.forEach(function(p,i){if(i)c.lineTo(p[0],p[1]);else c.moveTo(p[0],p[1]);}); c.closePath(); c.fill(); }
    var horizon=h*(0.5+fw[1]/(2*lens));
    var sky=c.createLinearGradient(0,0,0,horizon); sky.addColorStop(0,'#070b18'); sky.addColorStop(0.58,'#182345'); sky.addColorStop(0.85,'#55415b'); sky.addColorStop(1,'#af7d66');
    c.fillStyle=sky; c.fillRect(0,0,w,h);
    for(var i=0;i<90;i++) { var sx=((i*73)%97)/97*w, sy=((i*41)%101)/101*horizon;
      c.globalAlpha=(0.2+0.45*(0.5+Math.sin(v.time*(0.6+i%3)+i)*0.5))*(1-sy/h);
      c.fillStyle='#d7e3ff'; c.fillRect(sx,sy,i%9===0?1.5:0.8,i%9===0?1.5:0.8); }
    c.globalAlpha=1;
    var water=c.createLinearGradient(0,horizon,0,h); water.addColorStop(0,'#756079'); water.addColorStop(0.17,'#2c344f'); water.addColorStop(1,'#09182c');
    c.fillStyle=water; c.fillRect(0,horizon,w,h-horizon);
    // Mirrored geometry is clipped to the water. Its perspective is not a CSS flip.
    var a=-(12+86*v.open)*Math.PI/180, faces=[];
    function leaf(p) { return [-0.55+Math.cos(a)*p[0]-Math.sin(a)*p[2],p[1],0.025+Math.sin(a)*p[0]+Math.cos(a)*p[2]]; }
    function boxFaces(center,size,color,transform) {
      var vertices=[]; for(var n=0;n<8;n++){var p=center.map(function(x,j){return x+size[j]*((n>>j)&1?1:-1);});vertices.push(transform?transform(p):p);}
      [[0,2,3,1],[4,5,7,6],[0,4,6,2],[1,3,7,5],[0,1,5,4],[2,6,7,3]].forEach(function(indices,index){
        faces.push({points:indices.map(function(k){return vertices[k];}),color:color[index%color.length]}); });
    }
    boxFaces([-0.63,1.34,0],[0.075,1.34,0.105],['#82949e','#bac1bd','#405775']);
    boxFaces([0.63,1.34,0],[0.075,1.34,0.105],['#82949e','#c7c7bd','#405775']);
    boxFaces([0,2.61,0],[0.63,0.07,0.105],['#82949e','#c7c7bd','#405775']);
    boxFaces([0,0.045,0],[0.70,0.045,0.15],['#82949e','#b8bdbb','#405775']);
    boxFaces([0.55,1.32,0],[0.55,1.23,0.052],['#254557','#52747c','#213746'],leaf);
    [0.70,1.93].forEach(function(y){boxFaces([0.55,y,0.06],[0.405,0.44,0.012],['#2d4b60','#41616d','#69838b'],leaf);});
    boxFaces([0.98,1.27,0.10],[0.025,0.085,0.03],['#b89c65','#f7daa0','#8d744d'],leaf);
    boxFaces([0.935,1.27,0.14],[0.075,0.014,0.018],['#b89c65','#f7daa0','#8d744d'],leaf);
    var portal=c.createLinearGradient(0,h*0.2,0,h*0.74); portal.addColorStop(0,'#443084'); portal.addColorStop(0.52,'#aa6998'); portal.addColorStop(0.80,'#ffdc91'); portal.addColorStop(1,'#80618b');
    var aperture=[[-0.556,0.085,-0.09],[0.556,0.085,-0.09],[0.556,2.55,-0.09],[-0.556,2.55,-0.09]];
    function paint(reflect) {
      polygon(aperture.map(function(p){return [p[0],reflect?-p[1]:p[1],p[2]];}),portal);
      var sorted=faces.map(function(face){var pts=face.points.map(function(p){return [p[0],reflect?-p[1]:p[1],p[2]];});
        return {points:pts,color:face.color,depth:pts.reduce(function(sum,p){var q=project(p);return sum+(q?q[2]:0);},0)/pts.length};});
      sorted.sort(function(a,b){return b.depth-a.depth;}); sorted.forEach(function(face){polygon(face.points,face.color);});
    }
    c.save(); c.beginPath(); c.rect(0,horizon,w,h-horizon); c.clip(); c.globalAlpha=0.32; paint(true); c.restore();
    for(var j=0;j<56;j++) { var depth=ro[2]-0.25-Math.pow(j/55,2)*25;
      var p=project([0,0,depth]); if(!p||p[1]<horizon)continue;
      var span=h/p[2]*0.085, px=w*0.5+Math.sin(j*7.9+v.time*0.7)*w*0.45;
      c.strokeStyle='rgba(193,194,220,'+(0.04+(1-j/56)*0.12)+')'; c.lineWidth=0.7;
      c.beginPath();c.moveTo(px-span,p[1]);c.lineTo(px+span,p[1]);c.stroke();
      c.strokeStyle='rgba(255,216,145,'+(0.08+v.open*0.35)+')'; c.beginPath();c.moveTo(w/2-span*(0.4+v.open),p[1]);c.lineTo(w/2+span*(0.4+v.open),p[1]);c.stroke(); }
    polygon([[-0.7,0.005,-0.1],[0.7,0.005,-0.1],[1.15,0.005,1.4],[-0.4,0.005,1.4]],'#050c1955'); paint(false);
    for(var k=0;k<48;k++) {var idx=k*3, pt=project([(seeds[idx]-0.5)*7,((seeds[idx+1]*3.4+v.time*(0.035+seeds[idx+2]*0.055))%3.4)-0.1,1.25+seeds[idx+2]*4.3]);
      if(!pt)continue;var size=Math.min(32,Math.max(1.5,h*0.018/pt[2]));c.globalAlpha=0.25+Math.sin(v.time+k)*0.12;c.drawImage(sprite,pt[0]-size,pt[1]-size,size*2,size*2); }
    c.globalAlpha=1;
    if(v.p>0.68){c.fillStyle='rgba(255,248,226,'+Math.min(1,(v.p-0.68)/0.28)+')';c.fillRect(0,0,w,h);}
  }
  function stop() { if(raf)window.cancelAnimationFrame(raf); raf=0;nextFrame=0;last=0; }
  function frame(now) {
    raf=0;if(closed)return;
    if(!overlay.isConnected||doc.hidden||state.suspended||state.destroyed){unmounted();return;}
    // The render clock owns completion too: a throttled timer task must not
    // leave a transparent gate/context rendering forever after the camera cut.
    if(enterAt!==null && now-enterAt>=950){unmounted();return;}
    if(!nextFrame||now+0.4>=nextFrame){
      if(last && enterAt===null){average=average*0.94+Math.min(100,now-last)*0.06;samples++;}
      last=now;draw(now);
      nextFrame=nextFrame?nextFrame+1000/60:now+1000/60;if(nextFrame<now-20)nextFrame=now+1000/60;
      // Observed presentation cadence, not JS submission time, includes GPU pressure.
      if(gl && samples>50 && average>23 && budget>420000){budget=Math.max(420000,budget*0.72);samples=0;average=16.7;resize();return;}
    }
    if(!state.reducedMotion)raf=window.requestAnimationFrame(frame);
  }
  function syncMotion() {
    stop();if(closed||!overlay.isConnected||doc.hidden||state.suspended||state.destroyed)return;
    draw(window.performance.now());if(!state.reducedMotion)raf=window.requestAnimationFrame(frame);
  }
  function resize() {
    if(closed)return;width=Math.max(1,overlay.clientWidth||window.innerWidth);height=Math.max(1,overlay.clientHeight||window.innerHeight);
    ratio=Math.min(Math.max(window.devicePixelRatio||1,0.25),1.75,Math.sqrt((gl?budget:650000)/(width*height)));
    canvas.width=Math.round(width*ratio);canvas.height=Math.round(height*ratio);
    if(context)context.setTransform(ratio,0,0,ratio,0,0);syncMotion();
  }
  return {resize:resize,syncMotion:syncMotion,enter:function(){if(enterAt===null){enterAt=window.performance.now();syncMotion();}},
    dispose:function(){if(closed)return;closed=true;stop();releaseGL();canvas.width=canvas.height=sprite.width=sprite.height=1;}};
}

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

/** Last fragment: expose stable integration points, then install after body exists. */
window.AgyAnimeWallpaper = {
  __installed: true,
  version: '1.0.0',
  openPanel: openPanel,
  closePanel: closePanel,
  togglePanel: togglePanel,
  setPreset: setPreset,
  setEnabled: setEnabled,
  setOptions: setOptions,
  setFloatingButton: function (visible) { return setOptions({ showFab: !!visible }); },
  setMediaFile: setMediaFile,
  setMediaUrl: setMediaUrl,
  clearMedia: clearSavedMedia,
  setOpenAnimationFile: setOpenAnimationFile,
  setOpenAnimationUrl: setOpenAnimationUrl,
  playOpenAnimation: playOpenAnimation,
  getSettings: function () { return copySettings(settings); },
  getPresets: function () { return copySettings(PRESETS); },
  resumeMedia: resumeWallpaper,
  destroy: destroy,
  probe: function () {
    return {
      installed: state.installed, enabled: settings.enabled, source: settings.source,
      preset: settings.preset, running: !!state.raf, reducedMotion: state.reducedMotion,
      suspended: state.suspended, frames: state.frames,
      drawMs: Math.round(state.averageDrawMs * 100) / 100,
      width: state.width, height: state.height, dpr: state.dpr, quality: state.quality,
      mediaLoaded: !!state.media, loading: !!state.pendingMedia || !!state.restoringKey,
      playbackBlocked: state.playbackBlocked,
      recovering: !!state.mediaRetryTimer || !!state.restoringKey || !!(state.media && state.media.needsRecovery),
      mediaError: state.mediaError
    };
  }
};

if (doc.readyState === 'loading') listen(doc, 'DOMContentLoaded', install, { once: true });
else install();


})();
