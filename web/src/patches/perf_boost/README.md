# Performance Boost Engine

Self-contained, dependency-free fragments for the existing manifest builder.
No edits to `web/build.sh`, `web/src.manifest`, `web/index.html`, or upstream
`main.js` are required from this subagent. Master owns that integration.

## Integration order

`web/build.sh` reads `web/src.manifest`. Add this **new bundle**, not these
fragments to an existing patch's scope:

```text
bundle iife patches/perf_boost.js
src/patches/perf_boost/config.js
src/patches/perf_boost/ui.js
src/patches/perf_boost/optimizer.js
src/patches/perf_boost/hud.js
src/patches/perf_boost/command-palette.js
src/patches/perf_boost/install.js
src/patches/perf_boost/public-api.js
```

Master should load `./perf_boost.css` after the existing stylesheets, and
`./generated/patches/perf_boost.js` as a deferred script after
`web_optimizations.js`. Wallpaper/provider bundles can load before or after it:
their APIs are resolved at command execution time, with an availability toast
when a feature was not included. Do not include `tests/`, `State.md`, or this
README in the manifest. Duplicate script injection is guarded.

## UI / settings

- Ctrl+K / Cmd+K or the draggable 44px command orb opens the palette.
- Search matches all space-separated words, irrespective of their order.
- Arrow keys / Enter select and run; Escape closes and restores focus. Focus
  stays inside the dialog, and IME composition does not trigger shortcuts.
- Rendering mode is adjustable in the palette's **Rendering mode** settings.
  Balanced is the default. Mode and normalized floating positions persist in
  namespaced local storage; denied/corrupt storage falls back safely.
- HUD starts **off on every page load**. Its FPS loop stops when disabled,
  hidden, or the page enters the back/forward cache. The pill is draggable.
- Clipboard uses the asynchronous API when present, then a temporary readonly
  textarea/`execCommand` fallback. Toasts distinguish success from failure.

## Public API

```js
window.AgyPerfBoost.openPalette();
window.AgyPerfBoost.toggleHud();        // returns whether it is now enabled
window.AgyPerfBoost.toggleHud(false);   // optional explicit state
window.AgyPerfBoost.getStats();
// {fps, heapMB, domNodes, hudEnabled, mode, optimizedBlocks,
//  contentVisibilitySupported}

window.AgyPerfBoost.setMode('battery-saver'); // or balanced / ultra-smooth
window.AgyPerfBoost.getSettings();           // fresh {mode} object
```

FPS is measured from actual rAF callbacks, and is `null` while inactive or
before the first sampling window. JS heap is MB, or `null` when the WebView
does not expose `performance.memory`. `domNodes` counts live DOM **elements**
(not text/comment nodes). DOM/heap samples are throttled and cached; calling
`getStats()` explicitly may refresh an expired sample even with the HUD off.

## Optimization / safety profile

- Feature-detect `content-visibility`; unsupported engines get working
  commands/HUD without containment. No blanket GPU layer promotion.
- Contain long historical response blocks and long conversation code blocks.
  Existing `Agent response` articles are recognized. Never contain the
  `data-turn-content="latest"` subtree, streaming/busy blocks, live editors,
  focused content, selected text, media, canvases, or embedded views.
- CSS supplies `content-visibility: auto` / `contain-intrinsic-size: auto 120px`;
  measured content-box heights replace the fallback to preserve scroll geometry
  when first applying containment. Read measurements in bounded batches before
  writing styles. Avoid nested contained blocks.
- Mutation work targets changed subtrees, does not walk old message subtrees
  on each stream tick, and defers while scrolling or typing. Focus/selection
  immediately release affected blocks. Only the patch's own listeners are
  passive; upstream gestures and `preventDefault` remain untouched.
- Balanced scans after 260ms quiet time, Ultra Smooth after 140ms, Battery Saver
  after 850ms. Idle work has a 1200ms deadline, maximum 16 candidates / roughly
  5ms of processing per task, apart from collecting a changed subtree. The
  scheduler has no idle polling loop and is paused while the page is hidden.
- Battery Saver also reduces HUD DOM/heap/text refresh to every 2500ms instead
  of 1000ms and disables decorative patch shadows. Continuous rAF exists only
  when the user explicitly requests the live FPS HUD.
- Pointer Events are feature-detected; old engines use scoped mouse/touch
  fallback listeners. Multi-touch uses the active touch identifier. Dragging
  suppresses the subsequent launcher click; saved positions are clamped to the
  visual viewport when the keyboard/orientation changes.

`WebSettingsFactory.java` was inspected but intentionally left unchanged. It
already uses the normal cache path and existing rendering settings. No
unverified cache, layer, preraster, or renderer-priority override is added.
The engine does not claim to force a 60Hz refresh rate or guarantee 60 FPS;
actual Android GPU/scroll performance needs profiling in the integrated APK.

## Verification

From the repository root:

```sh
for file in web/src/patches/perf_boost/*.js web/src/patches/perf_boost/tests/*.js; do
  node --check "$file" || exit
done
bash web/src/patches/perf_boost/tests/build-selftest.sh
node --test web/src/patches/perf_boost/tests/perf-boost.test.js
bash web/tests/selftest.sh
```

The browser suite uses real headless Chromium and Node's built-in HTTP/CDP,
WebSocket, and test modules; no npm install is needed. Set `CHROME_BIN` when
Chromium is not at the Termux path. Optional `PERF_SCREENSHOTS_DIR` saves
portrait/landscape palette screenshots outside the repository.

On this device the app UID cannot follow some Chromium library symlinks.
Tests run using `su -c` with `LD_LIBRARY_PATH=/data/data/com.termux/files/usr/lib`
and the absolute `node` and test paths; no library, SELinux, or system setting
was modified to work around the test environment.
