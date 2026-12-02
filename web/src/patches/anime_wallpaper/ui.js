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
