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
