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
