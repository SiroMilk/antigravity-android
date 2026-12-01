/** First fragment of the custom_provider IIFE. No core scope dependencies. */
'use strict';
if (window.AgyCustomProvider && window.AgyCustomProvider.__installed) return;

var cpGlobal = window;
var cpDoc = window.document;
var cpScriptUrl = cpDoc.currentScript && cpDoc.currentScript.src;
var cpStorageKey = 'agy_custom_providers_v1';
var cpHistoryKey = 'agy_custom_provider_history_v1';
var cpStorageWarning = '';

function cpClone(value) { return JSON.parse(JSON.stringify(value)); }
function cpId(prefix) {
  if (cpGlobal.crypto && typeof cpGlobal.crypto.randomUUID === 'function') return prefix + '-' + cpGlobal.crypto.randomUUID();
  return prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);
}
function cpText(value, limit) { return value == null ? '' : String(value).slice(0, limit || 10000); }
function cpNumber(value, fallback, min, max, integer, label) {
  if (value === '' || value === null || value === undefined) return fallback;
  var n = Number(value);
  if (!isFinite(n) || n < min || n > max || (integer && Math.floor(n) !== n)) throw new Error(label + ' must be ' + (integer ? 'a whole number ' : '') + 'between ' + min + ' and ' + max + '.');
  return n;
}
function cpHeaders(value) {
  if (typeof value === 'string') {
    try { value = JSON.parse(value || '{}'); } catch (e) { throw new Error('Custom headers must be valid JSON.'); }
  }
  if (value == null) value = {};
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error('Custom headers must be a JSON object of string values.');
  var out = Object.create(null);
  var keys = Object.keys(value);
  if (keys.length > 60) throw new Error('Use no more than 60 custom headers.');
  keys.forEach(function (key) {
    if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(key) || /^(?:__proto__|prototype|constructor|cookie|host|origin|referer|content-length|connection|x-codeium-csrf-token)$/i.test(key) || /^sec-|^proxy-/i.test(key)) {
      throw new Error('Unsupported custom header: ' + key.slice(0, 80));
    }
    if (typeof value[key] !== 'string' || /[\r\n\x00]/.test(value[key]) || value[key].length > 10000) throw new Error('Header values must be strings without line breaks (max 10000 characters).');
    out[key] = value[key];
  });
  return out;
}
function cpNormalizeProfile(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid provider profile.');
  var protocol = value.protocol || 'openai';
  if (protocol !== 'openai' && protocol !== 'anthropic') throw new Error('Protocol must be openai or anthropic.');
  var base = cpText(value.baseUrl, 4000).trim().replace(/\/+$/, '');
  var url;
  try { url = new URL(base); } catch (e) { throw new Error('Enter an absolute HTTP or HTTPS Base URL, including /v1 when needed.'); }
  if (!/^https?:$/.test(url.protocol) || !url.hostname || url.username || url.password || url.search || url.hash) throw new Error('Base URL must use HTTP(S), without embedded credentials, query parameters or fragments.');
  var apiKey = cpText(value.apiKey, 10000).trim();
  if (/[\r\n\x00]/.test(apiKey)) throw new Error('API key cannot contain line breaks.');
  var name = cpText(value.name, 120).trim();
  if (!name) throw new Error('Give this provider a name.');
  return {
    id: cpText(value.id || cpId('provider'), 180), name: name, baseUrl: base,
    apiKey: apiKey, model: cpText(value.model, 500).trim(), protocol: protocol,
    customHeaders: cpHeaders(value.customHeaders),
    temperature: cpNumber(value.temperature, null, 0, protocol === 'anthropic' ? 1 : 2, false, 'Temperature'),
    maxTokens: cpNumber(value.maxTokens, 4096, 1, 1000000, true, 'Max tokens'),
    systemPrompt: cpText(value.systemPrompt, 100000),
    models: Array.isArray(value.models) ? value.models.slice(0, 2000).filter(function (s) { return typeof s === 'string' && s.length <= 500; }) : []
  };
}

var cpTemplates = [
  { id: 'openai', name: 'OpenAI Compatible', baseUrl: 'https://api.openai.com/v1', protocol: 'openai' },
  { id: 'openrouter', name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', protocol: 'openai' },
  { id: 'deepseek', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', protocol: 'openai' },
  { id: 'anthropic', name: 'Anthropic Compatible', baseUrl: 'https://api.anthropic.com/v1', protocol: 'anthropic' },
  { id: 'gemini', name: 'Gemini OpenAI-Compat', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', protocol: 'openai' },
  { id: 'local', name: 'Local Ollama / LM Studio', baseUrl: 'http://127.0.0.1:11434/v1', protocol: 'openai' },
  { id: 'custom', name: 'Custom', baseUrl: '', protocol: 'openai' }
];

var cpStore = (function () {
  var state = { version: 1, activeProviderId: null, providers: [] };
  var histories = [];
  var listeners = [];
  function write(key, value) {
    try { cpGlobal.localStorage.setItem(key, JSON.stringify(value)); }
    catch (e) { throw new Error('Cannot save to local storage. Check storage permissions or free some space.'); }
  }
  function normalizeConfig(raw) {
    if (!raw || typeof raw !== 'object' || (raw.version !== undefined && raw.version !== 1)) throw new Error('Expected a version 1 provider configuration.');
    var list = Array.isArray(raw) ? raw : raw.providers;
    if (!Array.isArray(list) || list.length > 100) throw new Error('Configuration must contain a providers array (up to 100 profiles).');
    var seen = Object.create(null);
    var providers = list.map(function (p) {
      var next = cpNormalizeProfile(p);
      if (seen[next.id]) throw new Error('Provider IDs must be unique.');
      seen[next.id] = true;
      return next;
    });
    var activeId = raw.activeProviderId || raw.activeId;
    return { version: 1, providers: providers, activeProviderId: seen[activeId] ? activeId : (providers[0] ? providers[0].id : null) };
  }
  function notify() { listeners.slice().forEach(function (fn) { try { fn(); } catch (e) { /* Isolate subscribers. */ } }); }
  function commit(next) { write(cpStorageKey, next); state = next; notify(); }
  function validHistory(raw) {
    if (!raw || typeof raw.id !== 'string' || typeof raw.providerId !== 'string' || !Array.isArray(raw.messages)) throw new Error('Invalid conversation.');
    var messages = raw.messages.slice(-200).filter(function (m) {
      return m && /^(user|assistant)$/.test(m.role) && typeof m.content === 'string';
    }).map(function (m) {
      return { role: m.role, content: m.content.slice(0, 200000), incomplete: !!m.incomplete };
    });
    return { id: raw.id.slice(0, 180), providerId: raw.providerId.slice(0, 180), title: cpText(raw.title || 'New conversation', 100), updatedAt: Number(raw.updatedAt) || Date.now(), messages: messages };
  }
  try {
    var saved = cpGlobal.localStorage.getItem(cpStorageKey);
    if (saved) state = normalizeConfig(JSON.parse(saved));
    var history = cpGlobal.localStorage.getItem(cpHistoryKey);
    if (history) {
      var parsed = JSON.parse(history);
      histories = (Array.isArray(parsed) ? parsed : []).slice(0, 30).map(validHistory);
    }
  } catch (e) { cpStorageWarning = 'Some saved provider data could not be read. It has not been overwritten.'; }

  return {
    list: function () { return cpClone(state.providers); },
    active: function () { return this.get(state.activeProviderId); },
    get: function (id) {
      var p = state.providers.filter(function (item) { return item.id === id; })[0];
      return p ? cpClone(p) : null;
    },
    templates: function () { return cpClone(cpTemplates); },
    create: function (templateId) {
      var template = cpTemplates.filter(function (item) { return item.id === templateId; })[0];
      if (!template) throw new Error('Unknown provider template.');
      var draft = cpNormalizeProfile({ name: template.name, baseUrl: template.baseUrl || 'https://example.invalid/v1', protocol: template.protocol });
      if (!template.baseUrl) draft.baseUrl = '';
      return draft;
    },
    save: function (value) {
      var profile = cpNormalizeProfile(value);
      var next = cpClone(state);
      var index = next.providers.map(function (p) { return p.id; }).indexOf(profile.id);
      if (index < 0) {
        if (next.providers.length >= 100) throw new Error('A maximum of 100 providers can be saved.');
        next.providers.push(profile);
      } else next.providers[index] = profile;
      if (!next.activeProviderId) next.activeProviderId = profile.id;
      commit(next);
      return cpClone(profile);
    },
    setActive: function (id) {
      if (!this.get(id)) throw new Error('Provider was not found.');
      var next = cpClone(state);
      next.activeProviderId = id;
      commit(next);
      return this.active();
    },
    remove: function (id) {
      var next = cpClone(state);
      next.providers = next.providers.filter(function (p) { return p.id !== id; });
      if (next.activeProviderId === id) next.activeProviderId = next.providers[0] ? next.providers[0].id : null;
      commit(next);
      var remaining = histories.filter(function (h) { return h.providerId !== id; });
      write(cpHistoryKey, remaining);
      histories = remaining;
    },
    exportConfig: function (includeSecrets) {
      var out = cpClone(state);
      if (includeSecrets !== true) out.providers.forEach(function (p) { p.apiKey = ''; p.customHeaders = {}; });
      return JSON.stringify(out, null, 2);
    },
    importConfig: function (json) {
      if (typeof json !== 'string' || json.length > 2000000) throw new Error('Import a JSON configuration smaller than 2 MB.');
      var parsed;
      try { parsed = JSON.parse(json); } catch (e) { throw new Error('The configuration is not valid JSON.'); }
      var next = normalizeConfig(parsed);
      commit(next);
      return this.list();
    },
    subscribe: function (callback) {
      listeners.push(callback);
      return function () { listeners = listeners.filter(function (fn) { return fn !== callback; }); };
    },
    history: {
      list: function (providerId) { return cpClone(histories.filter(function (h) { return !providerId || h.providerId === providerId; })); },
      get: function (id) {
        var found = histories.filter(function (h) { return h.id === id; })[0];
        return found ? cpClone(found) : null;
      },
      save: function (raw) {
        var h = validHistory(raw);
        h.updatedAt = Date.now();
        var next = [h].concat(histories.filter(function (old) { return old.id !== h.id; })).slice(0, 30);
        write(cpHistoryKey, next);
        histories = next;
        return cpClone(h);
      },
      remove: function (id) {
        var next = histories.filter(function (h) { return h.id !== id; });
        write(cpHistoryKey, next);
        histories = next;
      }
    }
  };
})();
