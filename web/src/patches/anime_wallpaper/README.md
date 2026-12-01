# Anime Live Wallpaper / Wibu Studio

Self-contained, offline Canvas2D scenes plus persistent local image/GIF/video media.
No npm dependencies, external fonts, downloaded art, React hooks, or native bridge.
Wallpaper, opening video, and the optional floating flower are disabled on first
use. Open Studio from the ⌘ Command Palette or `AgyAnimeWallpaper.openPanel()`.

## Integration (Master-owned files have NOT been changed)

`web/build.sh` reads **`web/src.manifest`**, rather than a hard-coded source list.
Add this bundle block to the manifest in exactly this order:

```text
bundle iife patches/anime_wallpaper.js
src/patches/anime_wallpaper/config.js
src/patches/anime_wallpaper/scenes.js
src/patches/anime_wallpaper/media.js
src/patches/anime_wallpaper/ui.js
src/patches/anime_wallpaper/install.js
src/patches/anime_wallpaper/public-api.js
```

In `index.html`, load `./anime_wallpaper.css` **after** `compiled_tailwind.css`.
Load `./generated/patches/anime_wallpaper.js` after `theme_sync.js` (before or
after bridge.core is fine), without reordering the existing locked script chain.
It initializes at DOMContentLoaded, supports later app mounts, and is idempotent.
Do not include `selftest.cjs` or this README in the production bundle.

## Public API

```js
window.AgyAnimeWallpaper.openPanel();
window.AgyAnimeWallpaper.togglePanel();
window.AgyAnimeWallpaper.closePanel();
window.AgyAnimeWallpaper.setPreset('sakura_night'); // enables wallpaper
window.AgyAnimeWallpaper.setPreset('cyber_tokyo');
window.AgyAnimeWallpaper.setPreset('shinkai_sky');
window.AgyAnimeWallpaper.setEnabled(false);
window.AgyAnimeWallpaper.setOptions({opacity: 0.9, dim: 0.28, blur: 0, speed: 1, glass: true});
window.AgyAnimeWallpaper.setFloatingButton(false); // command palette can still open it
window.AgyAnimeWallpaper.setOptions({showFab: true}); // optional draggable 🌸
await window.AgyAnimeWallpaper.setMediaFile(file); // File/Blob, validates and persists
await window.AgyAnimeWallpaper.setMediaUrl('https://example.com/clip.webm');
await window.AgyAnimeWallpaper.setMediaUrl('https://example.com/media?id=123', 'video');
await window.AgyAnimeWallpaper.clearMedia(); // selects offline scene, deletes local Blob
await window.AgyAnimeWallpaper.setOpenAnimationFile(videoFile); // MP4 / WebM, separate local Blob
await window.AgyAnimeWallpaper.setOpenAnimationUrl('https://example.com/opening.mp4');
window.AgyAnimeWallpaper.setOptions({openAnimEnabled: true, openAnimDurationMs: 3800});
await window.AgyAnimeWallpaper.playOpenAnimation(); // preview even when automatic playback is disabled
window.AgyAnimeWallpaper.getSettings(); // defensive copy, no temporary ObjectURLs
window.AgyAnimeWallpaper.getPresets();
window.AgyAnimeWallpaper.probe(); // lifecycle / draw-cost diagnostics
window.AgyAnimeWallpaper.destroy(); // release resources, listeners and owned DOM
```

Options are sanitized/clamped. Unknown preset IDs throw `RangeError`; media
operations return rejecting Promises on unsupported/undecodable files, blocked
storage, or invalid URLs. A later selection cancels pending work with `AbortError`.
Subscribe to `window` event `agy-anime-wallpaper-change` for integration updates.

Settings: `localStorage.agy_anime_wallpaper_v1`. Wallpaper media is stored in
IndexedDB `agy_anime_wallpaper_media_v1`, store `files`, key `active`. Wallpaper
media is committed only after decoding and successful IndexedDB transaction completion.
URLs permit only http/https; they are saved as URLs, not downloaded for offline
use. The URL selector can explicitly choose video for extensionless CDN links.
Filenames/messages are inserted as text, never HTML. Local uploads are not sent
to any server. Maximum upload size: 100 MiB. Browser/app storage clearing removes
local media, and persistence requires the same WebView origin on the next launch.
After a successful file save, persistent browser storage is requested on a
best-effort basis where supported. It cannot protect against explicit app-data
clearing or recover a deleted Blob after the WebView process is gone.

Opening video settings are independent: `openAnimEnabled` (default `false`),
`openAnimSource` (`none`, `file`, `url`), `openAnimUrl`, and
`openAnimDurationMs` (default `3800`, clamped to `1500`–`8000`). The opening file
uses the same store with the separate `open-animation` key. Saving or removing
wallpaper media never overwrites it. File saves validate type/size and complete
their IndexedDB transaction; decoding happens during preview/playback. Picking
a source does not enable automatic playback. Opening URL links must point to
video, not a video-hosting page; playback failure safely dismisses the overlay.

When enabled, an actual muted, inline, non-looping `<video>` opens once after
window `load`, independently of wallpaper enablement. Skip, `ended`, decoder or
autoplay error, and the hard duration deadline all fade it out over 380ms; input
is released as soon as fading starts. The deadline also bounds storage reads,
and removal never depends on `play()` or `transitionend` settling. Backgrounding,
replacement and teardown immediately remove the overlay and revoke its Blob URL.
`playOpenAnimation()` resolves `true` when mounted, or `false` for a no-op,
cancellation, missing file, or preparation timeout. It never enables the feature.
`showFab` defaults to `false`; the original `floatingButton` option and
`setFloatingButton()` method remain supported aliases.

Transient media/IndexedDB failures never change `source` or `enabled`, and never
show an offline preset in place of a selected custom wallpaper. The active
media/frame (including a frozen image snapshot) stays mounted while a replacement
decodes. Recovery reopens stale DB connections and creates a fresh Blob URL from
IndexedDB, with the active Blob retained as an in-session backup. Five bounded
foreground retries use backoff; visibility/pageshow, online and `resumeMedia()`
restart recovery. Slow/background loads are not permanent failures. Object URLs
are revoked only on cancellation, replacement or teardown, not on backgrounding.

A shallow MutationObserver repairs only wallpaper-owned classes, CSS variables
and layer attachment after host theme/DOM changes; it does not watch the chat
subtree or reapply the host theme. `probe().recovering` and `probe().mediaError`
expose recovery diagnostics. Video remains muted/inline/looping, resumes when
visible, and explicitly restarts on `ended` while respecting reduced motion.

## Motion, power and readability

- RAF targets 60 fps with accumulated deadlines, including 90/120 Hz displays.
  Actual device FPS depends on the WebView/GPU and app workload; it is not a
  universal measured guarantee. DPR is capped at 2.5 and approximately 2.8M
  backing pixels, with adaptive quality reduction when draws stay too expensive.
- Sky geometry, moon glow, city, cloud shapes and particle sprites are cached.
  No frame-by-frame DOM changes, particle gradients, timers, or `shadowBlur`.
- `visibilitychange`, `pagehide/pageshow`, and reduced-motion stop the RAF loop.
  Videos pause; images/GIFs become a still canvas and release their decoder src.
  Muted inline video uses native decoding, not Canvas frame copies. GIF timing
  remains native; animation speed affects Canvas scenes and video playback.
- Scoped structural surface overrides expose wallpaper only while enabled;
  text colors and syntax tokens remain the app's. Code and popovers retain
  strong dark/light backplates. Body `theme-light` / `theme-dark` are respected.
- Glass targets the composer and optional `[data-agy-wallpaper-glass]` surfaces,
  not every scroll container, to avoid stacked full-screen backdrop filters.
- Drawer has Escape/Tab handling, focus restoration, root inert preservation,
  touch-size controls and safe-area padding. Hiding the FAB never disables API.

## Verification

```sh
for f in web/src/patches/anime_wallpaper/*.js web/src/patches/anime_wallpaper/*.cjs; do
  node --check "$f" || exit 1
done
node web/src/patches/anime_wallpaper/selftest.cjs
bash web/tests/selftest.sh
```

The browser test uses real Chromium, Canvas, IndexedDB, GIF loading, and a locally
recorded WebM; it requires Node's built-in WebSocket (Node 22+) and Chromium.
Override `CHROME_BIN` on other hosts. On this Android device, SELinux denies
app-domain library symlink reads: `CHROME_VIA_SU=1 node .../selftest.cjs` uses the
su domain **while retaining the original app UID**, without relabeling libraries.
Optional `ANIME_QA_DIR=/absolute/temp/path` writes the three scene screenshots
and drawer screenshot for visual review. Tests and artifacts are not bundled.
