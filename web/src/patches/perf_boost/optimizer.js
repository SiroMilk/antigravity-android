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
