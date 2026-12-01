/** Last fragment: expose stable integration points, then install after body exists. */
window.AgyAnimeWallpaper = {
  __installed: true,
  version: '1.0.0',
  openPanel: openPanel,
  closePanel: closePanel,
  togglePanel: togglePanel,
  setPreset: setPreset,
  setEnabled: setEnabled,
  setOptions: setOptions,
  setFloatingButton: function (visible) { return setOptions({ showFab: !!visible }); },
  setMediaFile: setMediaFile,
  setMediaUrl: setMediaUrl,
  clearMedia: clearSavedMedia,
  setOpenAnimationFile: setOpenAnimationFile,
  setOpenAnimationUrl: setOpenAnimationUrl,
  playOpenAnimation: playOpenAnimation,
  getSettings: function () { return copySettings(settings); },
  getPresets: function () { return copySettings(PRESETS); },
  resumeMedia: resumeWallpaper,
  destroy: destroy,
  probe: function () {
    return {
      installed: state.installed, enabled: settings.enabled, source: settings.source,
      preset: settings.preset, running: !!state.raf, reducedMotion: state.reducedMotion,
      suspended: state.suspended, frames: state.frames,
      drawMs: Math.round(state.averageDrawMs * 100) / 100,
      width: state.width, height: state.height, dpr: state.dpr, quality: state.quality,
      mediaLoaded: !!state.media, loading: !!state.pendingMedia || !!state.restoringKey,
      playbackBlocked: state.playbackBlocked,
      recovering: !!state.mediaRetryTimer || !!state.restoringKey || !!(state.media && state.media.needsRecovery),
      mediaError: state.mediaError
    };
  }
};

if (doc.readyState === 'loading') listen(doc, 'DOMContentLoaded', install, { once: true });
else install();
