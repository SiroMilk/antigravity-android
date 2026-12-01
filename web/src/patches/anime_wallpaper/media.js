/** Local Blob persistence and native image/video playback. Never persist ObjectURLs. */
var mediaWrites = Promise.resolve();

function validateMediaUrl(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 4096) throw new Error('Enter a direct image or video URL (http or https).');
  var url;
  try { url = new URL(value.trim()); } catch (e) { throw new Error('Enter a complete http or https URL.'); }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('Only http and https media URLs are allowed.');
  if (url.username || url.password) throw new Error('Media URLs cannot contain a username or password.');
  return url.href;
}
function mediaKind(name, type) {
  var mime = (type || '').toLowerCase().split(';')[0];
  if (mime) {
    if (/^image\/(png|jpeg|webp|gif)$/.test(mime)) return 'image';
    if (/^video\/(mp4|webm)$/.test(mime)) return 'video';
    throw new Error('Choose PNG, JPG, WebP, GIF, MP4 or WebM media.');
  }
  if (/\.(mp4|webm)$/i.test(name)) return 'video';
  if (/\.(png|jpe?g|webp|gif)$/i.test(name)) return 'image';
  throw new Error('Choose PNG, JPG, WebP, GIF, MP4 or WebM media.');
}
function openMediaDB() {
  if (state.db) return Promise.resolve(state.db);
  if (state.dbPromise) return state.dbPromise;
  state.dbPromise = new Promise(function (resolve, reject) {
    if (!window.indexedDB) { reject(new Error('IndexedDB is unavailable. Use a direct URL, or enable WebView storage.')); return; }
    var done = false, request;
    var timer = window.setTimeout(function () { fail(new Error('Media storage is blocked. Close other app tabs and try again.')); }, 6000);
    function fail(error) {
      if (done) return;
      done = true; window.clearTimeout(timer); state.dbPromise = null; reject(error);
    }
    try { request = window.indexedDB.open(MEDIA_DB, 1); }
    catch (error) { fail(error); return; }
    request.onupgradeneeded = function () {
      if (!request.result.objectStoreNames.contains('files')) request.result.createObjectStore('files');
    };
    request.onerror = function () { fail(new Error('Could not open media storage. Check WebView storage permissions.')); };
    request.onsuccess = function () {
      var db = request.result;
      if (done || state.destroyed) { db.close(); if (!done) fail(abortError()); return; }
      done = true; window.clearTimeout(timer); state.db = db;
      db.onversionchange = function () { db.close(); state.db = null; state.dbPromise = null; };
      resolve(db);
    };
  });
  // Reset even when indexedDB is missing or opening throws synchronously.
  state.dbPromise = state.dbPromise.catch(function (error) { state.dbPromise = null; throw error; });
  return state.dbPromise;
}
function mediaDBAction(action, value) {
  return openMediaDB().then(function (db) {
    if (state.destroyed) throw abortError();
    return new Promise(function (resolve, reject) {
      var tx, result;
      try {
        tx = db.transaction('files', action === 'get' ? 'readonly' : 'readwrite');
        var store = tx.objectStore('files');
        var request = action === 'put' ? store.put(value, 'active') : (action === 'delete' ? store.delete('active') : store.get('active'));
        request.onsuccess = function () { result = request.result; };
        tx.oncomplete = function () { resolve(result); };
        tx.onerror = tx.onabort = function () {
          reject(new Error('Media could not be saved/read. Free some storage, or choose a smaller file.'));
        };
      } catch (error) { reject(error); }
    });
  });
}
function queueMediaWrite(action, value, token) {
  var operation = mediaWrites.catch(function () {}).then(function () {
    if (token !== state.mediaRequest || state.destroyed) throw abortError();
    return mediaDBAction(action, value);
  });
  mediaWrites = operation;
  return operation;
}
function disposeMedia(record) {
  if (!record) return;
  record.disposed = true;
  if (record.element) {
    record.element.onload = record.element.onerror = null;
    if (record.kind === 'video') record.element.pause();
    record.element.removeAttribute('src');
    if (record.kind === 'video') record.element.load();
    if (record.element.parentNode) record.element.parentNode.removeChild(record.element);
  }
  if (record.frozenCanvas) {
    if (record.frozenCanvas.parentNode) record.frozenCanvas.parentNode.removeChild(record.frozenCanvas);
    record.frozenCanvas.width = record.frozenCanvas.height = 1;
  }
  if (record.objectUrl) URL.revokeObjectURL(record.url);
}
function releaseActiveMedia() {
  disposeMedia(state.media); state.media = null; state.playbackBlocked = false;
}
function loadMedia(url, kind, objectUrl, token) {
  return new Promise(function (resolve, reject) {
    var element = doc.createElement(kind === 'video' ? 'video' : 'img');
    var record = { element: element, kind: kind, url: url, objectUrl: objectUrl, frozen: false, frozenCanvas: null, disposed: false };
    var settled = false;
    var readyEvent = kind === 'video' ? 'loadeddata' : 'load';
    var timer = window.setTimeout(function () { finish(new Error('Media did not load. Check its URL, format and connection.')); }, 20000);
    function cleanup() {
      window.clearTimeout(timer);
      element.removeEventListener(readyEvent, loaded); element.removeEventListener('error', failed);
      if (state.pendingMedia === cancel) state.pendingMedia = null;
    }
    function finish(error) {
      if (settled) return;
      settled = true; cleanup();
      if (!error && (token !== state.mediaRequest || state.destroyed)) error = abortError();
      if (error) { disposeMedia(record); reject(error); }
      else resolve(record);
    }
    function loaded() { finish(); }
    function failed() { finish(new Error('This media cannot be decoded. Try another file or a direct media URL.')); }
    function cancel() { finish(abortError()); }
    state.pendingMedia = cancel;
    element.className = 'agy-anime-media-element';
    element.setAttribute('aria-hidden', 'true');
    element.setAttribute('referrerpolicy', 'no-referrer');
    if (kind === 'video') {
      element.muted = true; element.defaultMuted = true; element.loop = true;
      element.playsInline = true; element.preload = 'auto'; element.disablePictureInPicture = true;
      element.setAttribute('playsinline', ''); element.setAttribute('muted', '');
      element.setAttribute('disableRemotePlayback', '');
    } else { element.alt = ''; element.draggable = false; element.decoding = 'async'; }
    element.addEventListener(readyEvent, loaded); element.addEventListener('error', failed);
    element.src = url;
    if (kind === 'video') element.load();
  });
}
function selectionKey() { return settings.source + ':' + JSON.stringify(settings.media); }
function mountMedia(record) {
  releaseActiveMedia();
  record.key = selectionKey(); state.media = record; state.restoringKey = '';
  if (state.mediaHost) state.mediaHost.appendChild(record.element);
  record.element.onerror = function () {
    if (state.media !== record || record.disposed || (record.kind === 'image' && !record.element.getAttribute('src'))) return;
    setStatus('Media playback failed. Showing your offline scene instead.', true);
    state.failedMediaKey = record.key; releaseActiveMedia(); applySettings();
  };
}
function freezeImage(record) {
  if (record.frozen || !record.element.naturalWidth || !state.width || !state.mediaHost) return;
  var w = state.width, h = state.height;
  var snapshot = record.frozenCanvas || makeSurface(w, h, state.dpr);
  if (!snapshot) return;
  if (snapshot.width !== Math.ceil(w * state.dpr) || snapshot.height !== Math.ceil(h * state.dpr)) {
    snapshot.width = Math.ceil(w * state.dpr); snapshot.height = Math.ceil(h * state.dpr);
  }
  // Never read pixels or export this canvas; cross-origin images may taint it.
  var c = snapshot.getContext('2d');
  c.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
  c.clearRect(0, 0, w, h);
  var scale = Math.max(w / record.element.naturalWidth, h / record.element.naturalHeight);
  var iw = record.element.naturalWidth * scale, ih = record.element.naturalHeight * scale;
  try { c.drawImage(record.element, (w - iw) / 2, (h - ih) / 2, iw, ih); }
  catch (e) { return; }
  snapshot.className = 'agy-anime-media-element'; snapshot.hidden = false;
  if (!snapshot.parentNode) state.mediaHost.appendChild(snapshot);
  record.frozenCanvas = snapshot; record.frozen = true;
  record.element.hidden = true; record.element.removeAttribute('src');
}
function syncMediaPlayback() {
  var record = state.media;
  if (!record || record.disposed) return;
  var paused = !settings.enabled || doc.hidden || state.suspended || state.reducedMotion;
  if (record.kind === 'video') {
    record.element.playbackRate = settings.speed;
    if (paused) { record.element.pause(); return; }
    var attempt = record.element.play();
    if (attempt && attempt.then) attempt.then(function () {
      if (state.media !== record) return;
      state.playbackBlocked = false;
      // A visibility event may have arrived before play() settled.
      if (!settings.enabled || doc.hidden || state.suspended || state.reducedMotion) record.element.pause();
      updatePanelStatus();
    }).catch(function () {
      if (state.media === record && !doc.hidden && settings.enabled && !state.suspended && !state.reducedMotion) {
        state.playbackBlocked = true; updatePanelStatus();
      }
    });
  } else if (paused) freezeImage(record);
  else if (record.frozen) {
    record.frozen = false;
    record.element.onload = function () {
      if (state.media !== record || record.disposed) return;
      record.element.hidden = false;
      if (record.frozenCanvas) record.frozenCanvas.hidden = true;
      if (doc.hidden || state.suspended || state.reducedMotion) freezeImage(record);
    };
    record.element.src = record.url;
  }
}
function setMediaFile(file) {
  if (state.destroyed) return Promise.reject(abortError());
  var kind;
  try {
    if (!(file instanceof Blob) || !file.size) throw new Error('Choose a non-empty image or video file.');
    if (file.size > 100 * 1024 * 1024) throw new Error('Choose a file smaller than 100 MB to protect WebView storage.');
    kind = mediaKind(file.name || '', file.type);
  } catch (error) { return Promise.reject(error); }
  cancelPendingMedia();
  var token = state.mediaRequest;
  var record;
  return loadMedia(URL.createObjectURL(file), kind, true, token).then(function (loaded) {
    record = loaded;
    return queueMediaWrite('put', { blob: file, name: (file.name || 'Anime media').slice(0, 180), kind: kind, type: file.type }, token);
  }).then(function () {
    if (token !== state.mediaRequest || state.destroyed) throw abortError();
    settings.source = 'file'; settings.enabled = true;
    settings.media = { name: (file.name || 'Anime media').slice(0, 180), kind: kind, type: file.type, url: '', updated: Date.now() };
    state.failedMediaKey = ''; mountMedia(record); record = null;
    setStatus('Saved on this device. Your media will be here after reload.');
    applySettings(); announceChange(true); return copySettings(settings);
  }).catch(function (error) { if (record) disposeMedia(record); throw error; });
}
function setMediaUrl(value, requestedKind) {
  if (state.destroyed) return Promise.reject(abortError());
  var url, kind;
  try {
    url = validateMediaUrl(value);
    kind = requestedKind === 'video' || requestedKind === 'image' ? requestedKind : (/\.(mp4|webm)$/i.test(new URL(url).pathname) ? 'video' : 'image');
  } catch (error) { return Promise.reject(error); }
  cancelPendingMedia();
  var token = state.mediaRequest;
  return loadMedia(url, kind, false, token).then(function (record) {
    if (token !== state.mediaRequest || state.destroyed) { disposeMedia(record); throw abortError(); }
    settings.source = 'url'; settings.enabled = true;
    settings.media = { name: 'Online ' + (kind === 'video' ? 'video' : 'image'), kind: kind, type: '', url: url, updated: Date.now() };
    state.failedMediaKey = ''; mountMedia(record);
    setStatus('URL saved. Online media still needs a connection; local files work offline.');
    applySettings(); announceChange(true); return copySettings(settings);
  });
}
function restoreMedia() {
  var key = selectionKey();
  if (state.restoringKey === key || state.failedMediaKey === key || !settings.media || !settings.enabled || doc.hidden || state.suspended) return;
  cancelPendingMedia(); state.restoringKey = key;
  var token = state.mediaRequest, meta = copySettings(settings.media), source = settings.source;
  var operation = source === 'file' ? mediaDBAction('get') : Promise.resolve(null);
  operation.then(function (saved) {
    if (token !== state.mediaRequest || state.destroyed) throw abortError();
    if (source === 'file') {
      if (!saved || !(saved.blob instanceof Blob)) throw new Error('Saved media is missing. Please choose the file again.');
      return loadMedia(URL.createObjectURL(saved.blob), mediaKind(saved.name || meta.name, saved.blob.type), true, token);
    }
    return loadMedia(validateMediaUrl(meta.url), meta.kind, false, token);
  }).then(function (record) {
    if (token !== state.mediaRequest || state.destroyed) { disposeMedia(record); throw abortError(); }
    mountMedia(record); applySettings();
  }).catch(function (error) {
    if (token !== state.mediaRequest || state.destroyed || error.name === 'AbortError') return;
    state.restoringKey = ''; state.failedMediaKey = key;
    setStatus(error.message + ' Showing the offline scene instead.', true);
    applySettings();
  });
}
function clearSavedMedia() {
  setPreset(settings.preset);
  settings.media = null; announceChange(true);
  var token = state.mediaRequest;
  return queueMediaWrite('delete', null, token).then(function () {
    setStatus('Local media removed from this device.'); return true;
  });
}
