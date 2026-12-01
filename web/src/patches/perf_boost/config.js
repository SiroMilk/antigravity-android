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
