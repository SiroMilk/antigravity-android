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
