(function(){
/** Performance Boost: first fragment, shared private scope in the bundle IIFE. */
'use strict';

if (window.AgyPerfBoost && window.AgyPerfBoost.__installed) {
  return;
}

var perfGlobal = window;
var perfDoc = window.document;
var perfStoragePrefix = 'agy.perfBoost.v1.';
var perfModes = {
  balanced: { delay: 260, sample: 1000 },
  'battery-saver': { delay: 850, sample: 2500 },
  'ultra-smooth': { delay: 140, sample: 1000 }
};
var perfOptimizer = null;
var perfHud = null;
var perfPalette = null;
var perfInstalled = false;
var perfWantPalette = false;
var perfWantHud = false;
var perfLastScrollTarget = null;
var perfToastTimer = 0;
var perfSettings = { mode: 'balanced' };

function perfRead(key, fallback) {
  try {
    var raw = perfGlobal.localStorage.getItem(perfStoragePrefix + key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (e) {
    return fallback;
  }
}

function perfWrite(key, value) {
  try {
    perfGlobal.localStorage.setItem(perfStoragePrefix + key, JSON.stringify(value));
  } catch (e) {
    // Private mode, quota exhaustion and disabled storage must not disable UI.
  }
}

var perfSavedSettings = perfRead('settings', null);
if (perfSavedSettings && typeof perfSavedSettings.mode === 'string' &&
  Object.prototype.hasOwnProperty.call(perfModes, perfSavedSettings.mode)) {
  perfSettings.mode = perfSavedSettings.mode;
}

function perfNow() {
  return perfGlobal.performance && typeof perfGlobal.performance.now === 'function'
    ? perfGlobal.performance.now() : Date.now();
}

function perfOwnNode(node) {
  var element = node && (node.nodeType === 1 ? node : node.parentElement);
  return !!(element && element.closest && element.closest('[data-agy-perf-ui]'));
}

function perfEditable(element) {
  return !!(element && element.closest && (element.isContentEditable || element.closest(
    'input, textarea, select, [contenteditable]:not([contenteditable="false"]), .monaco-editor, .xterm'
  )));
}

function perfReducedMotion() {
  return perfSettings.mode === 'battery-saver' || !!(perfGlobal.matchMedia &&
    perfGlobal.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

function perfFocus(element) {
  if (!element || !element.focus) return;
  try { element.focus({ preventScroll: true }); } catch (e) { element.focus(); }
}

function perfSetMode(mode) {
  if (typeof mode !== 'string' || !Object.prototype.hasOwnProperty.call(perfModes, mode)) return false;
  perfSettings.mode = mode;
  perfWrite('settings', { mode: mode });
  if (perfDoc.documentElement) perfDoc.documentElement.setAttribute('data-agy-perf-mode', mode);
  if (perfOptimizer) perfOptimizer.reschedule();
  if (perfPalette) perfPalette.syncMode();
  return true;
}

/** Small shared UI helpers. No HTML interpolation, external assets or bridge calls. */
function perfElement(tag, className, text) {
  var node = perfDoc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function perfMarkUi(element) {
  element.setAttribute('data-agy-perf-ui', '');
  element.classList.add('agy-perf-ui');
  return element;
}

function perfToast(message) {
  if (!perfDoc.body) return;
  var toast = perfDoc.getElementById('agy-perf-toast');
  if (!toast) {
    toast = perfMarkUi(perfElement('div', 'agy-perf-toast'));
    toast.id = 'agy-perf-toast';
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    perfDoc.body.appendChild(toast);
  }
  perfGlobal.clearTimeout(perfToastTimer);
  toast.textContent = message;
  toast.hidden = false;
  perfToastTimer = perfGlobal.setTimeout(function () { toast.hidden = true; }, 2800);
}

/** Only our two tiny floating controls get layers; never promote each message. */
function perfDraggable(element, storageKey, defaultPosition) {
  var saved = perfRead(storageKey, null);
  var position = saved && typeof saved.x === 'number' && isFinite(saved.x) &&
    typeof saved.y === 'number' && isFinite(saved.y) ? saved : defaultPosition;
  position = { x: Math.max(0, Math.min(1, position.x)), y: Math.max(0, Math.min(1, position.y)) };
  var drag = null;
  var frame = 0;
  var resizeFrame = 0;
  var suppressUntil = 0;
  var pointerEvents = !!perfGlobal.PointerEvent;

  function bounds() {
    var vv = perfGlobal.visualViewport;
    var left = (vv ? vv.offsetLeft : 0) + 12;
    var top = (vv ? vv.offsetTop : 0) + 12;
    var width = vv ? vv.width : perfGlobal.innerWidth;
    var height = vv ? vv.height : perfGlobal.innerHeight;
    return {
      left: left, top: top,
      right: Math.max(left, left + width - element.offsetWidth - 24),
      bottom: Math.max(top, top + height - element.offsetHeight - 24)
    };
  }

  function place(x, y) {
    element.style.transform = 'translate3d(' + Math.round(x) + 'px,' + Math.round(y) + 'px,0)';
  }

  function refresh() {
    if (element.hidden || drag) return;
    var box = bounds();
    place(box.left + (box.right - box.left) * position.x,
      box.top + (box.bottom - box.top) * position.y);
  }

  function resize() {
    if (resizeFrame) return;
    resizeFrame = perfGlobal.requestAnimationFrame(function () { resizeFrame = 0; refresh(); });
  }

  function point(event) {
    if (event.touches || event.changedTouches) {
      // touchend.touches still contains OTHER fingers. End only when OUR
      // identifier is in changedTouches, not when an unrelated finger lifts.
      var ended = event.type === 'touchend' || event.type === 'touchcancel';
      var touches = ended ? event.changedTouches : event.touches;
      if (!touches) return null;
      for (var i = 0; i < touches.length; i++) {
        if (!drag || touches[i].identifier === drag.id) return touches[i];
      }
      return null;
    }
    return event;
  }

  function matches(event) {
    if (!drag) return false;
    if (pointerEvents) return event.pointerId === drag.id;
    return drag.touch === !!(event.touches || event.changedTouches);
  }

  function render() {
    frame = 0;
    if (drag && drag.moved) place(drag.x, drag.y);
  }

  function move(event) {
    if (!matches(event)) return;
    var p = point(event);
    if (!p) return;
    var dx = p.clientX - drag.startX;
    var dy = p.clientY - drag.startY;
    if (!drag.moved && dx * dx + dy * dy < 36) return;
    drag.moved = true;
    element.classList.add('agy-perf-dragging');
    drag.x = Math.max(drag.box.left, Math.min(drag.box.right, drag.left + dx));
    drag.y = Math.max(drag.box.top, Math.min(drag.box.bottom, drag.top + dy));
    if (!pointerEvents && event.cancelable) event.preventDefault();
    if (!frame) frame = perfGlobal.requestAnimationFrame(render);
  }

  function removeDragListeners() {
    if (pointerEvents) {
      perfDoc.removeEventListener('pointermove', move);
      perfDoc.removeEventListener('pointerup', end);
      perfDoc.removeEventListener('pointercancel', end);
    } else {
      perfDoc.removeEventListener('mousemove', move);
      perfDoc.removeEventListener('mouseup', end);
      perfDoc.removeEventListener('touchmove', move);
      perfDoc.removeEventListener('touchend', end);
      perfDoc.removeEventListener('touchcancel', end);
    }
    perfGlobal.removeEventListener('blur', cancel);
  }

  function finish() {
    if (!drag) return;
    if (frame) { perfGlobal.cancelAnimationFrame(frame); frame = 0; }
    if (drag.moved) {
      place(drag.x, drag.y);
      position = {
        x: (drag.x - drag.box.left) / (drag.box.right - drag.box.left || 1),
        y: (drag.y - drag.box.top) / (drag.box.bottom - drag.box.top || 1)
      };
      perfWrite(storageKey, position);
      suppressUntil = perfNow() + 450;
    }
    if (pointerEvents && element.releasePointerCapture) {
      try { element.releasePointerCapture(drag.id); } catch (e) {}
    }
    drag = null;
    element.classList.remove('agy-perf-dragging');
    removeDragListeners();
    refresh();
  }

  function end(event) {
    if (!matches(event) || (!pointerEvents && event.changedTouches && !point(event))) return;
    finish();
  }

  function cancel() { finish(); }

  function start(event) {
    if (drag || event.isPrimary === false || (event.button !== undefined && event.button !== 0)) return;
    var p = point(event);
    if (!p) return;
    var rect = element.getBoundingClientRect();
    drag = {
      id: pointerEvents ? event.pointerId : p.identifier,
      touch: !!event.touches,
      startX: p.clientX, startY: p.clientY, left: rect.left, top: rect.top,
      x: rect.left, y: rect.top, moved: false, box: bounds()
    };
    if (pointerEvents) {
      if (element.setPointerCapture) {
        try { element.setPointerCapture(event.pointerId); } catch (e) {}
      }
      perfDoc.addEventListener('pointermove', move, { passive: true });
      perfDoc.addEventListener('pointerup', end, { passive: true });
      perfDoc.addEventListener('pointercancel', end, { passive: true });
    } else {
      perfDoc.addEventListener('mousemove', move, { passive: true });
      perfDoc.addEventListener('mouseup', end, { passive: true });
      // Non-passive only for this control's active fallback touch gesture.
      perfDoc.addEventListener('touchmove', move, { passive: false });
      perfDoc.addEventListener('touchend', end, { passive: true });
      perfDoc.addEventListener('touchcancel', end, { passive: true });
    }
    perfGlobal.addEventListener('blur', cancel);
  }

  element.addEventListener('click', function (event) {
    if (perfNow() < suppressUntil) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
  if (pointerEvents) element.addEventListener('pointerdown', start, { passive: true });
  else {
    element.addEventListener('mousedown', start, { passive: true });
    element.addEventListener('touchstart', start, { passive: true });
  }
  perfGlobal.addEventListener('resize', resize, { passive: true });
  if (perfGlobal.visualViewport) {
    perfGlobal.visualViewport.addEventListener('resize', resize, { passive: true });
    perfGlobal.visualViewport.addEventListener('scroll', resize, { passive: true });
  }
  refresh();
  return { refresh: refresh };
}

/** Progressive, bounded DOM containment; the native app's event semantics stay intact. */
function perfCreateOptimizer() {
  var messageSelector = '[role="article"][aria-label="Agent response"], ' +
    '.message-row, [data-message-id], [data-turn-id], [data-role="assistant"]';
  var candidateSelector = messageSelector + ', pre';
  var liveSelector = '[data-turn-content="latest"], [data-streaming="true"], ' +
    '[data-is-streaming="true"], [aria-busy="true"]';
  var editorSelector = 'input, textarea, [contenteditable]:not([contenteditable="false"]), ' +
    '.monaco-editor, .cm-editor, .xterm, iframe, canvas, video, audio';
  var managed = new Set();
  var roots = [];
  var candidates = [];
  var seen = new WeakSet();
  var cursor = 0;
  var scanAll = false;
  var timer = 0;
  var idle = 0;
  var typingTimer = 0;
  var typingUntil = 0;
  var lastInteraction = 0;
  var observer = null;
  var supported = !!(perfGlobal.CSS && perfGlobal.CSS.supports &&
    perfGlobal.CSS.supports('content-visibility', 'auto'));

  function connected(node) {
    return node.isConnected !== undefined ? node.isConnected : perfDoc.documentElement.contains(node);
  }

  function release(node) {
    if (!managed.has(node)) return;
    node.removeAttribute('data-agy-perf-block');
    node.style.removeProperty('--agy-perf-block-size');
    managed.delete(node);
  }

  function safe(node) {
    if (!node || node.nodeType !== 1 || !connected(node) || perfOwnNode(node)) return false;
    if (perfEditable(node) || node.closest(liveSelector + ', [role="dialog"], [role="menu"]')) return false;
    if (node.querySelector(editorSelector + ', ' + liveSelector)) return false;
    if (node.contains(perfDoc.activeElement)) return false;
    var selection = perfGlobal.getSelection && perfGlobal.getSelection();
    if (selection && !selection.isCollapsed &&
      (node.contains(selection.anchorNode) || node.contains(selection.focusNode))) return false;
    // Never contain arbitrary editor/artifact <pre>s elsewhere in the application.
    if (node.tagName === 'PRE' && !node.closest(
      '[data-testid="conversation-view"], [data-testid="chat-container"], main, ' + messageSelector
    )) return false;
    return true;
  }

  function cancelWork() {
    if (timer) { perfGlobal.clearTimeout(timer); timer = 0; }
    if (idle && perfGlobal.cancelIdleCallback) perfGlobal.cancelIdleCallback(idle);
    idle = 0;
  }

  function hasWork() { return scanAll || roots.length || cursor < candidates.length; }

  function schedule(delay) {
    if (!supported || perfDoc.hidden || timer || idle || !hasWork()) return;
    timer = perfGlobal.setTimeout(function () {
      timer = 0;
      if (perfDoc.hidden) return;
      if (perfGlobal.requestIdleCallback) {
        idle = perfGlobal.requestIdleCallback(work, { timeout: 1200 });
      } else work(null);
    }, delay === undefined ? perfModes[perfSettings.mode].delay : delay);
  }

  function enqueue(root) {
    if (!supported || !root || perfOwnNode(root)) return;
    if (root.nodeType !== 1) root = root.parentElement;
    if (!root) return;
    if (root === perfDoc.body || roots.length >= 40) {
      scanAll = true;
      roots.length = 0;
    } else if (!scanAll && roots.indexOf(root) === -1) roots.push(root);
    schedule();
  }

  function add(node) {
    if (!seen.has(node)) { seen.add(node); candidates.push(node); }
  }

  function collect(root) {
    if (!root || !connected(root) || perfOwnNode(root)) return;
    var contained = root.closest('[data-agy-perf-block]');
    if (contained) add(contained);
    // Queue the message as well as its <pre>. A closest('message, pre') call
    // stops at the pre and misses a busy/editable descendant in the message.
    var message = root.closest(messageSelector);
    if (message) add(message);
    if (root.matches(candidateSelector)) add(root);
    var parent = root.closest('pre');
    if (parent) add(parent);
    var descendants = root.querySelectorAll(candidateSelector);
    for (var i = 0; i < descendants.length; i++) add(descendants[i]);
  }

  function work(deadline) {
    idle = 0;
    if (perfDoc.hidden) return;
    var now = perfNow();
    if (now < typingUntil || now - lastInteraction < 120) {
      schedule(Math.max(150, typingUntil - now));
      return;
    }
    // Prune references cheaply. Safety checks belong to the changed subtree
    // below: walking every historical response on each stream tick defeats
    // content-visibility's savings. Live-turn attributes enqueue their subtree.
    managed.forEach(function (node) {
      if (!connected(node)) managed.delete(node);
    });
    if (cursor >= candidates.length) {
      candidates = [];
      cursor = 0;
      seen = new WeakSet();
      if (scanAll) {
        scanAll = false;
        roots.length = 0;
        collect(perfDoc.body);
      } else {
        // Drain one changed subtree per task, rather than rescan the document.
        collect(roots.shift());
      }
    }
    var start = perfNow();
    var updates = [];
    var processed = 0;
    while (cursor < candidates.length && processed < 16) {
      if (processed && (perfNow() - start > 5 ||
        (deadline && !deadline.didTimeout && deadline.timeRemaining() < 2))) break;
      var node = candidates[cursor++];
      processed++;
      if (!safe(node)) { release(node); continue; }
      if (managed.has(node) || (node.parentElement &&
        node.parentElement.closest('[data-agy-perf-block]'))) continue;
      var text = node.textContent || '';
      if (text.length < (node.tagName === 'PRE' ? 450 : 900)) continue;
      var nested = false;
      for (var j = 0; j < updates.length; j++) {
        if (updates[j].node.contains(node)) { nested = true; break; }
      }
      if (nested) continue;
      // Measure once BEFORE writing any styles in this batch. Remembered sizes
      // avoid replacing a 2000px offscreen response with a 120px scroll jump.
      var height = node.getBoundingClientRect().height;
      if (height < 120) continue;
      // Intrinsic size replaces the CONTENT box; including padding/borders
      // would add them twice when an offscreen block is skipped.
      var style = perfGlobal.getComputedStyle(node);
      var edges = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0) +
        (parseFloat(style.borderTopWidth) || 0) + (parseFloat(style.borderBottomWidth) || 0);
      updates.push({ node: node, height: Math.max(1, Math.ceil(height - edges)) });
    }
    for (var k = 0; k < updates.length; k++) {
      var item = updates[k];
      // A growing message can graduate from containing just its code block to
      // containing the response. Retire child containment before that upgrade.
      var nestedBlocks = item.node.querySelectorAll('[data-agy-perf-block]');
      for (var n = 0; n < nestedBlocks.length; n++) release(nestedBlocks[n]);
      item.node.style.setProperty('--agy-perf-block-size', item.height + 'px');
      item.node.setAttribute('data-agy-perf-block', '');
      managed.add(item.node);
    }
    schedule(32);
  }

  function typing(event) {
    if (perfOwnNode(event.target) || !perfEditable(event.target)) return;
    typingUntil = perfNow() + 350;
    if (!perfDoc.documentElement.hasAttribute('data-agy-perf-typing')) {
      perfDoc.documentElement.setAttribute('data-agy-perf-typing', '');
    }
    perfGlobal.clearTimeout(typingTimer);
    typingTimer = perfGlobal.setTimeout(function () {
      typingTimer = 0;
      perfDoc.documentElement.removeAttribute('data-agy-perf-typing');
      schedule();
    }, 400);
  }

  function protect(node) {
    if (!node) return;
    if (node.nodeType !== 1) node = node.parentElement;
    if (!node || perfOwnNode(node)) return;
    var block = node.closest('[data-agy-perf-block]');
    if (block) release(block);
  }

  function visible() {
    if (perfDoc.hidden) cancelWork();
    else schedule();
  }

  // Passive listeners are OUR listeners only. Do not monkey-patch
  // EventTarget.addEventListener: upstream touch gestures need preventDefault.
  perfDoc.addEventListener('scroll', function (event) {
    if (perfOwnNode(event.target)) return;
    lastInteraction = perfNow();
    perfLastScrollTarget = event.target === perfDoc ? perfDoc.scrollingElement : event.target;
  }, { passive: true, capture: true });
  perfDoc.addEventListener('touchstart', function (event) {
    if (!perfOwnNode(event.target)) lastInteraction = perfNow();
  }, { passive: true, capture: true });
  perfDoc.addEventListener('input', typing, { passive: true, capture: true });
  perfDoc.addEventListener('compositionstart', typing, { passive: true, capture: true });
  perfDoc.addEventListener('focusin', function (event) { protect(event.target); }, true);
  perfDoc.addEventListener('focusout', function (event) { enqueue(event.target); }, true);
  perfDoc.addEventListener('selectionchange', function () {
    var selection = perfGlobal.getSelection && perfGlobal.getSelection();
    if (selection && !selection.isCollapsed) {
      protect(selection.anchorNode);
      protect(selection.focusNode);
    }
  }, { passive: true });
  perfDoc.addEventListener('beforematch', function (event) { protect(event.target); }, true);
  perfDoc.addEventListener('visibilitychange', visible);
  perfGlobal.addEventListener('pagehide', function () {
    cancelWork();
    perfGlobal.clearTimeout(typingTimer);
    perfDoc.documentElement.removeAttribute('data-agy-perf-typing');
  });
  perfGlobal.addEventListener('pageshow', visible);

  if (supported && perfGlobal.MutationObserver) {
    observer = new perfGlobal.MutationObserver(function (records) {
      for (var i = 0; i < records.length; i++) {
        var record = records[i];
        if (perfOwnNode(record.target)) continue;
        if (record.type !== 'childList') { enqueue(record.target); continue; }
        var relevant = false;
        for (var j = 0; j < record.addedNodes.length; j++) {
          if (!perfOwnNode(record.addedNodes[j])) { enqueue(record.addedNodes[j]); relevant = true; }
        }
        if (!relevant) {
          for (var k = 0; k < record.removedNodes.length; k++) {
            if (!perfOwnNode(record.removedNodes[k])) { enqueue(record.target); break; }
          }
        }
      }
    });
    observer.observe(perfDoc.body, {
      childList: true, subtree: true, characterData: true, attributes: true,
      attributeFilter: ['data-turn-content', 'data-streaming', 'data-is-streaming', 'aria-busy', 'contenteditable']
    });
  }
  enqueue(perfDoc.body);
  return {
    count: function () { return managed.size; },
    supported: supported,
    reschedule: function () { cancelWork(); enqueue(perfDoc.body); }
  };
}

/** Real rAF cadence, not a fabricated FPS estimate. Disabled means no frame loop. */
function perfCreateHud() {
  var element = null;
  var drag = null;
  var enabled = false;
  var raf = 0;
  var frames = 0;
  var sampleStart = null;
  var fps = null;
  var heapMB = null;
  var domNodes = 0;
  var lastSample = -Infinity;

  function memoryAndDom(force) {
    var now = perfNow();
    if (!force && now - lastSample < perfModes[perfSettings.mode].sample) return;
    lastSample = now;
    domNodes = perfDoc.getElementsByTagName('*').length;
    heapMB = null;
    try {
      var memory = perfGlobal.performance && perfGlobal.performance.memory;
      if (memory && typeof memory.usedJSHeapSize === 'number' && isFinite(memory.usedJSHeapSize)) {
        heapMB = Math.round(memory.usedJSHeapSize / 104857.6) / 10;
      }
    } catch (e) {}
  }

  function render() {
    if (!element) return;
    element.textContent = (fps === null ? '\u2014' : fps) + ' FPS  \u00b7  ' +
      (heapMB === null ? 'Heap n/a' : heapMB.toFixed(1) + ' MB') + '  \u00b7  ' + domNodes + ' nodes';
  }

  function tick(timestamp) {
    raf = 0;
    if (!enabled || perfDoc.hidden) return;
    if (sampleStart === null) { sampleStart = timestamp; frames = 0; }
    else frames++;
    var elapsed = timestamp - sampleStart;
    if (elapsed >= perfModes[perfSettings.mode].sample) {
      fps = Math.round(frames * 1000 / elapsed);
      sampleStart = timestamp;
      frames = 0;
      memoryAndDom(true);
      render();
    }
    raf = perfGlobal.requestAnimationFrame(tick);
  }

  function stop() {
    if (raf) perfGlobal.cancelAnimationFrame(raf);
    raf = 0;
    sampleStart = null;
    frames = 0;
    fps = null;
  }

  function resume() {
    if (enabled && !perfDoc.hidden && !raf) {
      render();
      raf = perfGlobal.requestAnimationFrame(tick);
    }
  }

  function setEnabled(value) {
    enabled = !!value;
    if (enabled && !element) {
      element = perfMarkUi(perfElement('div', 'agy-perf-hud'));
      element.id = 'agy-perf-hud';
      element.setAttribute('role', 'status');
      // Updating FPS every second should not interrupt a screen reader.
      element.setAttribute('aria-live', 'off');
      element.setAttribute('aria-label', 'Performance monitor. Drag to reposition.');
      element.title = 'Live frame cadence \u00b7 JS heap when supported \u00b7 DOM elements. Drag to move.';
      perfDoc.body.appendChild(element);
      drag = perfDraggable(element, 'hud-position', { x: 0, y: 0 });
    }
    if (element) element.hidden = !enabled;
    if (enabled) {
      memoryAndDom(true);
      render();
      drag.refresh();
      resume();
    } else stop();
    return enabled;
  }

  perfDoc.addEventListener('visibilitychange', function () {
    if (perfDoc.hidden) { stop(); render(); } else resume();
  });
  perfGlobal.addEventListener('pagehide', stop);
  perfGlobal.addEventListener('pageshow', resume);
  return {
    toggle: function (force) { return setEnabled(typeof force === 'boolean' ? force : !enabled); },
    stats: function () {
      // This is an explicit on-demand snapshot; no background DOM-count timer.
      memoryAndDom(false);
      return {
        fps: fps, heapMB: heapMB, domNodes: domNodes, hudEnabled: enabled,
        mode: perfSettings.mode, optimizedBlocks: perfOptimizer ? perfOptimizer.count() : 0,
        contentVisibilitySupported: !!(perfOptimizer && perfOptimizer.supported)
      };
    }
  };
}

/** Searchable, keyboard-accessible commands and the compact draggable launcher. */
function perfExternal(namespace, method) {
  var api = perfGlobal[namespace];
  if (!api || typeof api[method] !== 'function') {
    perfToast('This feature is not available in this build.');
    return;
  }
  return api[method]();
}

function perfCopyLastCode() {
  var blocks = perfDoc.querySelectorAll('pre code');
  var code = null;
  for (var i = blocks.length - 1; i >= 0; i--) {
    if (!perfOwnNode(blocks[i])) { code = blocks[i]; break; }
  }
  if (!code) { perfToast('No code block found.'); return; }
  var text = code.textContent || '';

  function fallback() {
    var previousFocus = perfDoc.activeElement;
    var selection = perfGlobal.getSelection && perfGlobal.getSelection();
    var ranges = [];
    var buffer = null;
    var copied = false;
    if (selection) {
      for (var j = 0; j < selection.rangeCount; j++) ranges.push(selection.getRangeAt(j).cloneRange());
    }
    try {
      buffer = perfMarkUi(perfElement('textarea', 'agy-perf-copy-buffer'));
      buffer.value = text;
      buffer.readOnly = true;
      buffer.setAttribute('aria-label', 'Copy code');
      perfDoc.body.appendChild(buffer);
      buffer.select();
      buffer.setSelectionRange(0, buffer.value.length);
      copied = !!perfDoc.execCommand('copy');
    } catch (e) {
      copied = false;
    } finally {
      if (buffer && buffer.parentNode) buffer.parentNode.removeChild(buffer);
      if (selection) {
        selection.removeAllRanges();
        for (var k = 0; k < ranges.length; k++) {
          try { selection.addRange(ranges[k]); } catch (e) {}
        }
      }
      perfFocus(previousFocus);
    }
    perfToast(copied ? 'Code copied to clipboard.' : 'Could not copy code. Please select and copy manually.');
    return copied;
  }

  try {
    var clipboard = perfGlobal.navigator && perfGlobal.navigator.clipboard;
    if (clipboard && typeof clipboard.writeText === 'function') {
      return Promise.resolve(clipboard.writeText(text)).then(function () {
        perfToast('Code copied to clipboard.');
        return true;
      }, fallback);
    }
  } catch (e) {}
  return fallback();
}

function perfScrollPage(bottom) {
  var target = perfLastScrollTarget;
  if (!target || !perfDoc.documentElement.contains(target) ||
    target.scrollHeight <= target.clientHeight + 1) {
    var chats = perfDoc.querySelectorAll('[data-testid="conversation-view"], [data-testid="chat-container"]');
    target = null;
    for (var i = 0; i < chats.length; i++) {
      if (chats[i].clientHeight && chats[i].scrollHeight > chats[i].clientHeight) {
        target = chats[i]; break;
      }
    }
  }
  target = target || perfDoc.scrollingElement || perfDoc.documentElement;
  var top = bottom ? target.scrollHeight : 0;
  try {
    target.scrollTo({ top: top, behavior: perfReducedMotion() ? 'auto' : 'smooth' });
  } catch (e) {
    target.scrollTop = top;
  }
}

function perfCreatePalette() {
  var opened = false;
  var previousFocus = null;
  var filtered = [];
  var active = 0;
  var commands = [
    { id: 'anime-studio', label: 'Anime Wallpaper Studio', keywords: 'background personalize anime studio',
      run: function () { return perfExternal('AgyAnimeWallpaper', 'openPanel'); } },
    { id: 'anime-toggle', label: 'Toggle Anime Wallpaper', keywords: 'background enable disable wallpaper',
      run: function () { return perfExternal('AgyAnimeWallpaper', 'toggleEnabled'); } },
    { id: 'providers', label: 'Custom AI Providers', keywords: 'api model endpoint key provider',
      run: function () { return perfExternal('AgyCustomProvider', 'openPanel'); } },
    { id: 'hud', label: 'Toggle Performance HUD', keywords: 'fps memory heap monitor stats speed',
      run: function () {
        var enabled = perfHud.toggle();
        perfToast(enabled ? 'Performance HUD enabled. Drag the pill to move it.' : 'Performance HUD disabled.');
      } },
    { id: 'copy-code', label: 'Copy Last Code Block', keywords: 'clipboard snippet copy code', run: perfCopyLastCode },
    { id: 'bottom', label: 'Scroll to Bottom', keywords: 'latest end down', run: function () { perfScrollPage(true); } },
    { id: 'top', label: 'Scroll to Top', keywords: 'start beginning up', run: function () { perfScrollPage(false); } },
    { id: 'reload', label: 'Reload UI', keywords: 'refresh restart interface', run: function () { perfGlobal.location.reload(); } }
  ];

  var overlay = perfMarkUi(perfElement('div', 'agy-perf-palette'));
  overlay.id = 'agy-perf-palette';
  overlay.hidden = true;
  var panel = perfElement('section', 'agy-perf-panel');
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-labelledby', 'agy-perf-title');
  var header = perfElement('div', 'agy-perf-heading');
  var title = perfElement('h2', 'agy-perf-title', 'Quick commands');
  title.id = 'agy-perf-title';
  var dismiss = perfElement('button', 'agy-perf-dismiss', '\u00d7');
  dismiss.type = 'button';
  dismiss.setAttribute('aria-label', 'Close command palette');
  header.appendChild(title);
  header.appendChild(dismiss);
  var input = perfElement('input', 'agy-perf-search');
  input.id = 'agy-perf-search';
  input.type = 'search';
  input.placeholder = 'Search commands\u2026';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-label', 'Search quick commands');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', 'agy-perf-commands');
  input.setAttribute('aria-expanded', 'false');
  var list = perfElement('div', 'agy-perf-commands');
  list.id = 'agy-perf-commands';
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', 'Quick commands');
  var empty = perfElement('p', 'agy-perf-empty', 'No matching commands.');
  empty.hidden = true;
  empty.setAttribute('role', 'status');
  var settings = perfElement('div', 'agy-perf-settings');
  var modeLabel = perfElement('label', 'agy-perf-mode-label', 'Rendering mode');
  modeLabel.htmlFor = 'agy-perf-mode';
  var modeSelect = perfElement('select', 'agy-perf-mode');
  modeSelect.id = 'agy-perf-mode';
  var modes = [['balanced', 'Balanced'], ['battery-saver', 'Battery Saver'], ['ultra-smooth', 'Ultra Smooth']];
  for (var i = 0; i < modes.length; i++) {
    var option = perfElement('option', '', modes[i][1]);
    option.value = modes[i][0];
    modeSelect.appendChild(option);
  }
  modeSelect.value = perfSettings.mode;
  settings.appendChild(modeLabel);
  settings.appendChild(modeSelect);
  var hint = perfElement('p', 'agy-perf-hint', '\u2191\u2193 navigate  \u00b7  Enter run  \u00b7  Esc close');
  panel.appendChild(header);
  panel.appendChild(input);
  panel.appendChild(list);
  panel.appendChild(empty);
  panel.appendChild(settings);
  panel.appendChild(hint);
  overlay.appendChild(panel);
  perfDoc.body.appendChild(overlay);

  var orb = perfMarkUi(perfElement('button', 'agy-perf-orb', '\u2318'));
  orb.id = 'agy-perf-orb';
  orb.type = 'button';
  orb.title = 'Quick commands (Ctrl/Cmd+K). Drag to move.';
  orb.setAttribute('aria-label', 'Open quick commands. Drag to reposition.');
  orb.setAttribute('aria-haspopup', 'dialog');
  orb.setAttribute('aria-controls', 'agy-perf-palette');
  orb.setAttribute('aria-expanded', 'false');
  perfDoc.body.appendChild(orb);
  perfDraggable(orb, 'orb-position', { x: 1, y: 0.48 });

  function setActive(index, scroll) {
    if (!filtered.length) {
      input.removeAttribute('aria-activedescendant');
      return;
    }
    active = (index + filtered.length) % filtered.length;
    var children = list.children;
    for (var j = 0; j < children.length; j++) {
      children[j].setAttribute('aria-selected', j === active ? 'true' : 'false');
    }
    var selected = children[active];
    input.setAttribute('aria-activedescendant', selected.id);
    if (scroll) {
      var y = selected.offsetTop;
      if (y < list.scrollTop) list.scrollTop = y;
      else if (y + selected.offsetHeight > list.scrollTop + list.clientHeight) {
        list.scrollTop = y + selected.offsetHeight - list.clientHeight;
      }
    }
  }

  function close(restoreFocus) {
    if (!opened) return;
    opened = false;
    overlay.hidden = true;
    orb.setAttribute('aria-expanded', 'false');
    input.setAttribute('aria-expanded', 'false');
    if (restoreFocus && previousFocus && perfDoc.documentElement.contains(previousFocus)) perfFocus(previousFocus);
  }

  function run(command) {
    if (!command) return;
    close(false);
    // Hide the search keyboard, but let the command's own panel choose focus.
    input.blur();
    try {
      var result = command.run();
      if (result && typeof result.then === 'function') {
        result.then(null, function () { perfToast('Unable to run this command. Please try again.'); });
      }
    } catch (e) {
      perfToast('Unable to run this command. Please try again.');
    }
  }

  function appendCommand(command, index) {
    var item = perfElement('div', 'agy-perf-command', command.label);
    item.id = 'agy-perf-command-' + command.id;
    item.setAttribute('role', 'option');
    item.setAttribute('aria-selected', 'false');
    item.addEventListener('click', function () { run(command); });
    item.addEventListener('mouseenter', function () { setActive(index, false); }, { passive: true });
    list.appendChild(item);
  }

  function filter() {
    var tokens = input.value.toLowerCase().trim().split(/\s+/);
    filtered = commands.filter(function (command) {
      var haystack = (command.label + ' ' + command.keywords).toLowerCase();
      return tokens.every(function (token) { return haystack.indexOf(token) !== -1; });
    });
    while (list.firstChild) list.removeChild(list.firstChild);
    for (var j = 0; j < filtered.length; j++) appendCommand(filtered[j], j);
    empty.hidden = filtered.length !== 0;
    list.scrollTop = 0;
    setActive(0, false);
  }

  function open() {
    if (opened) { perfFocus(input); return; }
    previousFocus = perfDoc.activeElement;
    opened = true;
    overlay.hidden = false;
    orb.setAttribute('aria-expanded', 'true');
    input.setAttribute('aria-expanded', 'true');
    input.value = '';
    modeSelect.value = perfSettings.mode;
    filter();
    perfFocus(input);
  }

  function keydown(event) {
    if (event.isComposing || event.keyCode === 229) return;
    if ((event.ctrlKey || event.metaKey) && !event.altKey && String(event.key).toLowerCase() === 'k') {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat) { if (opened) close(true); else open(); }
      return;
    }
    if (!opened) return;
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopImmediatePropagation(); close(true);
    } else if (event.key === 'Tab') {
      var focusable = [dismiss, input, modeSelect];
      var index = focusable.indexOf(perfDoc.activeElement);
      if ((event.shiftKey && index <= 0) || (!event.shiftKey && (index < 0 || index === focusable.length - 1))) {
        event.preventDefault();
        perfFocus(event.shiftKey ? modeSelect : dismiss);
      }
    } else if (event.target === input && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault(); event.stopImmediatePropagation();
      setActive(active + (event.key === 'ArrowDown' ? 1 : -1), true);
    } else if (event.target === input && event.key === 'Enter') {
      event.preventDefault(); event.stopImmediatePropagation(); run(filtered[active]);
    }
  }

  orb.addEventListener('click', open);
  dismiss.addEventListener('click', function () { close(true); });
  overlay.addEventListener('click', function (event) { if (event.target === overlay) close(true); });
  input.addEventListener('input', filter);
  modeSelect.addEventListener('change', function () { perfSetMode(modeSelect.value); });
  perfDoc.addEventListener('keydown', keydown, true);
  perfDoc.addEventListener('focusin', function (event) {
    if (opened && !overlay.contains(event.target)) {
      event.stopPropagation();
      perfFocus(input);
    }
  }, true);
  return { open: open, syncMode: function () { modeSelect.value = perfSettings.mode; } };
}

/** Install only after body exists; public calls made before DOM ready are queued. */
function perfInstall() {
  if (perfInstalled || !perfDoc || !perfDoc.body) return;
  perfInstalled = true;
  perfDoc.documentElement.setAttribute('data-agy-perf-mode', perfSettings.mode);
  perfOptimizer = perfCreateOptimizer();
  perfHud = perfCreateHud();
  perfPalette = perfCreatePalette();
  if (perfWantHud) perfHud.toggle(true);
  if (perfWantPalette) { perfWantPalette = false; perfPalette.open(); }
}

/** Master may expose setMode/getSettings in the host settings UI as well. */
perfGlobal.AgyPerfBoost = {
  __installed: true,
  openPalette: function () {
    perfWantPalette = true;
    perfInstall();
    if (perfPalette) { perfWantPalette = false; perfPalette.open(); }
  },
  toggleHud: function (force) {
    if (perfHud) return perfHud.toggle(force);
    perfWantHud = typeof force === 'boolean' ? force : !perfWantHud;
    perfInstall();
    return perfHud ? perfHud.toggle(perfWantHud) : perfWantHud;
  },
  getStats: function () {
    return perfHud ? perfHud.stats() : {
      fps: null, heapMB: null, domNodes: 0, hudEnabled: false,
      mode: perfSettings.mode, optimizedBlocks: 0, contentVisibilitySupported: false
    };
  },
  setMode: perfSetMode,
  getSettings: function () { return { mode: perfSettings.mode }; }
};

if (perfDoc.readyState === 'loading') perfDoc.addEventListener('DOMContentLoaded', perfInstall, { once: true });
else perfInstall();


})();
