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
