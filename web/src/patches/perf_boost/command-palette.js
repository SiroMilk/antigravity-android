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
