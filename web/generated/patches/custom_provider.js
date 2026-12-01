(function(){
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

/** Direct provider HTTP client; deliberately does not use core/CSRF helpers. */
var cpClient = (function () {
  function safeError(profile, text) {
    var out = String(text || 'Provider request failed.');
    var secrets = [profile.apiKey];
    Object.keys(profile.customHeaders || {}).forEach(function (key) { secrets.push(profile.customHeaders[key]); });
    secrets.forEach(function (secret) { if (secret && secret.length > 3) out = out.split(secret).join('[redacted]'); });
    return out.slice(0, 700);
  }
  function headers(profile, post) {
    var h = new Headers({ Accept: post ? 'text/event-stream, application/json' : 'application/json' });
    if (profile.protocol === 'anthropic') {
      h.set('anthropic-version', '2023-06-01');
      h.set('anthropic-dangerous-direct-browser-access', 'true');
      if (profile.apiKey) h.set('x-api-key', profile.apiKey);
    } else if (profile.apiKey) h.set('Authorization', 'Bearer ' + profile.apiKey);
    Object.keys(profile.customHeaders).forEach(function (key) { h.set(key, profile.customHeaders[key]); });
    if (post) h.set('Content-Type', 'application/json');
    return h;
  }
  function begin(profile, path, body, opts) {
    opts = opts || {};
    if (typeof cpGlobal.fetch !== 'function') throw new Error('This WebView does not support fetch.');
    var controller = new AbortController();
    var timedOut = false;
    var timeoutMs = cpNumber(opts.timeoutMs, body ? 180000 : 20000, 1, 1800000, true, 'Timeout');
    var timer = cpGlobal.setTimeout(function () { timedOut = true; controller.abort(); }, timeoutMs);
    var forwardAbort = function () { controller.abort(); };
    if (opts.signal) {
      if (opts.signal.aborted) controller.abort();
      else opts.signal.addEventListener('abort', forwardAbort, { once: true });
    }
    function cleanup() {
      cpGlobal.clearTimeout(timer);
      if (opts.signal) opts.signal.removeEventListener('abort', forwardAbort);
    }
    async function request() {
      if (controller.signal.aborted) throw new Error('Request cancelled (aborted).');
      var response = await cpGlobal.fetch(profile.baseUrl + path, {
        method: body ? 'POST' : 'GET', headers: headers(profile, !!body),
        body: body ? JSON.stringify(body) : undefined, signal: controller.signal,
        credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer'
      });
      if (!response.ok) {
        var detail = '';
        try {
          var raw = await response.text();
          try { var parsed = JSON.parse(raw); detail = (parsed.error && (parsed.error.message || parsed.error)) || parsed.message || parsed.detail || raw; }
          catch (e) { detail = raw; }
        } catch (e) { /* HTTP status is enough if the body is unavailable. */ }
        var error = new Error('HTTP ' + response.status + ': ' + safeError(profile, typeof detail === 'string' ? detail : JSON.stringify(detail)));
        error.status = response.status;
        throw error;
      }
      return response;
    }
    return {
      request: request, cleanup: cleanup, signal: controller.signal,
      error: function (err) {
        if (timedOut) return new Error('Request timed out after ' + timeoutMs + ' ms. Check the Base URL and provider availability.');
        if (controller.signal.aborted || (err && err.name === 'AbortError')) {
          var aborted = new Error('Request cancelled (aborted).'); aborted.name = 'AbortError'; return aborted;
        }
        var text = err && err.message ? err.message : String(err);
        if (/failed to fetch|networkerror|network request failed|load failed/i.test(text)) text += ' Check the URL, TLS certificate, CORS permissions and Android network access. HTTP endpoints may be blocked by mixed-content rules.';
        var next = new Error(safeError(profile, text));
        if (err && err.status) next.status = err.status;
        return next;
      }
    };
  }
  function textContent(content) {
    if (typeof content === 'string') return content;
    if (Array.isArray(content) && content.every(function (block) { return block && block.type === 'text' && typeof block.text === 'string'; })) {
      return content.map(function (block) { return block.text; }).join('\n');
    }
    throw new Error('This chat client supports text messages only.');
  }
  function buildBody(profile, messages, opts) {
    if (!Array.isArray(messages) || !messages.length || messages.length > 400) throw new Error('Pass between 1 and 400 text messages.');
    var system = opts.systemPrompt !== undefined ? cpText(opts.systemPrompt, 100000) : profile.systemPrompt;
    var items = messages.map(function (m) {
      if (!m || !/^(system|developer|user|assistant)$/.test(m.role)) throw new Error('Supported message roles: system, developer, user, assistant.');
      return { role: m.role, content: textContent(m.content) };
    });
    var body = { model: cpText(opts.model || profile.model, 500).trim(), stream: opts.stream !== false };
    if (!body.model) throw new Error('Choose a model ID in Providers before sending a message.');
    body.max_tokens = cpNumber(opts.maxTokens, profile.maxTokens, 1, 1000000, true, 'Max tokens');
    var temperature = cpNumber(opts.temperature, profile.temperature, 0, profile.protocol === 'anthropic' ? 1 : 2, false, 'Temperature');
    if (temperature !== null) body.temperature = temperature;
    if (profile.protocol === 'anthropic') {
      var parts = system ? [system] : [];
      body.messages = [];
      items.forEach(function (m) {
        if (m.role === 'system' || m.role === 'developer') parts.push(m.content);
        else {
          var previous = body.messages[body.messages.length - 1];
          if (previous && previous.role === m.role) previous.content += '\n\n' + m.content;
          else body.messages.push(m);
        }
      });
      if (parts.length) body.system = parts.join('\n\n');
    } else {
      body.messages = system ? [{ role: 'system', content: system }].concat(items) : items;
    }
    if (!items.some(function (m) { return m.role === 'user'; })) throw new Error('At least one user message is required.');
    return body;
  }
  // Incremental line parsing accepts LF, CRLF (even split across chunks), and CR.
  function eventParser(consume) {
    var pending = '', data = [], event = '', done = false;
    function dispatch() {
      if (data.length && !done) done = consume(event, data.join('\n')) === false;
      data = []; event = '';
    }
    function line(value) {
      if (!value) { dispatch(); return; }
      if (value.charAt(0) === ':') return;
      var colon = value.indexOf(':');
      var field = colon < 0 ? value : value.slice(0, colon);
      var text = colon < 0 ? '' : value.slice(colon + 1).replace(/^ /, '');
      if (field === 'data') data.push(text);
      else if (field === 'event') event = text;
    }
    return {
      push: function (chunk, eof) {
        if (done) return false;
        pending += chunk;
        if (pending.length + data.join('').length > 2000000) throw new Error('Provider stream event exceeds the 2 MB safety limit.');
        var start = 0;
        for (var i = 0; i < pending.length; i++) {
          var c = pending.charAt(i);
          if (c !== '\r' && c !== '\n') continue;
          if (c === '\r' && i === pending.length - 1 && !eof) break;
          line(pending.slice(start, i));
          if (c === '\r' && pending.charAt(i + 1) === '\n') i++;
          start = i + 1;
          if (done) break;
        }
        pending = pending.slice(start);
        if (eof && !done) { if (pending) line(pending); pending = ''; dispatch(); }
        return !done;
      }
    };
  }
  async function streamResponse(response, consume, signal) {
    var parser = eventParser(consume);
    if (!response.body || typeof response.body.getReader !== 'function') {
      parser.push(await response.text(), true);
      return;
    }
    var reader = response.body.getReader();
    var decoder = new TextDecoder('utf-8');
    var onAbort = function () { reader.cancel().catch(function () {}); };
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      while (true) {
        if (signal.aborted) throw new Error('Request cancelled (aborted).');
        var item = await reader.read();
        if (signal.aborted) throw new Error('Request cancelled (aborted).');
        if (item.done) { parser.push(decoder.decode(), true); break; }
        if (!parser.push(decoder.decode(item.value, { stream: true }), false)) { await reader.cancel(); break; }
      }
    } finally {
      signal.removeEventListener('abort', onAbort);
      try { await reader.cancel(); } catch (e) { /* Already closed. */ }
      reader.releaseLock();
    }
  }
  function resolveProfile(value) {
    var p = typeof value === 'string' ? cpStore.get(value) : (value || cpStore.active());
    if (!p) throw new Error('Add and save a provider in Providers first.');
    return cpNormalizeProfile(p);
  }
  return {
    fetchModels: async function (value, opts) {
      var profile = resolveProfile(value);
      var request = begin(profile, '/models', null, opts);
      try {
        var response = await request.request();
        var json = await response.json();
        var data = Array.isArray(json) ? json : (json.data || json.models);
        if (!Array.isArray(data)) throw new Error('The /models endpoint did not return a model list. Enter a model ID manually if this provider does not support discovery.');
        var seen = Object.create(null);
        data.slice(0, 4000).forEach(function (m) {
          var id = typeof m === 'string' ? m : m && (m.id || m.name || m.model);
          if (typeof id === 'string' && id.length && id.length <= 500) seen[id] = true;
        });
        return Object.keys(seen).sort().slice(0, 2000);
      } catch (err) { throw request.error(err); }
      finally { request.cleanup(); }
    },
    testConnection: async function (profile, opts) {
      var start = cpGlobal.performance && cpGlobal.performance.now ? cpGlobal.performance.now() : Date.now();
      try {
        var models = await this.fetchModels(profile, opts);
        return { ok: true, latencyMs: Math.round((cpGlobal.performance && cpGlobal.performance.now ? cpGlobal.performance.now() : Date.now()) - start), modelCount: models.length };
      } catch (err) {
        return { ok: false, latencyMs: Math.round((cpGlobal.performance && cpGlobal.performance.now ? cpGlobal.performance.now() : Date.now()) - start), status: err.status || 0, error: err.message };
      }
    },
    chat: async function (messages, opts) {
      opts = opts || {};
      var profile = resolveProfile(opts.provider || opts.providerId);
      var body = buildBody(profile, messages, opts);
      var request = begin(profile, profile.protocol === 'anthropic' ? '/messages' : '/chat/completions', body, opts);
      var result = { content: '', model: body.model, providerId: profile.id, usage: null, finishReason: null };
      var terminal = false;
      function append(text) {
        if (!text) return;
        result.content += text;
        if (result.content.length > 2000000) throw new Error('Provider response exceeds the 2 MB safety limit.');
        if (typeof opts.onToken === 'function') opts.onToken(text, result.content);
      }
      function consume(event, data) {
        if (data.trim() === '[DONE]') { terminal = true; return false; }
        var json;
        try { json = JSON.parse(data); } catch (e) { throw new Error('Invalid JSON in provider stream event.'); }
        if (!json || typeof json !== 'object') throw new Error('Invalid provider stream event.');
        if (event === 'error' || json.error || json.type === 'error') throw new Error(safeError(profile, (json.error && (json.error.message || json.error)) || json.message || 'Provider stream error.'));
        if (json.model) result.model = json.model;
        if (json.usage) result.usage = Object.assign({}, result.usage || {}, json.usage);
        if (profile.protocol === 'anthropic') {
          if (json.type === 'message_start' && json.message) {
            if (json.message.model) result.model = json.message.model;
            if (json.message.usage) result.usage = Object.assign({}, result.usage || {}, json.message.usage);
          }
          if (json.type === 'content_block_start' && json.content_block && json.content_block.type === 'text') append(json.content_block.text);
          if (json.type === 'content_block_delta' && json.delta && json.delta.type === 'text_delta') append(json.delta.text);
          if (json.type === 'message_delta' && json.delta) result.finishReason = json.delta.stop_reason || result.finishReason;
          if (json.type === 'message_stop') { terminal = true; return false; }
        } else if (Array.isArray(json.choices) && json.choices[0]) {
          var choice = json.choices[0];
          var delta = choice.delta || choice.message || {};
          if (typeof delta.content === 'string') append(delta.content);
          if (typeof delta.refusal === 'string') append(delta.refusal);
          if (choice.finish_reason) result.finishReason = choice.finish_reason;
        }
        return true;
      }
      try {
        var response = await request.request();
        var contentType = (response.headers.get('Content-Type') || '').toLowerCase();
        if (contentType.indexOf('text/event-stream') >= 0 || (body.stream && contentType.indexOf('json') < 0)) {
          await streamResponse(response, consume, request.signal);
          if (!terminal && !result.finishReason) throw new Error('Provider stream ended before completion. The response may be incomplete.');
        } else {
          var json = await response.json();
          if (json.error) throw new Error(safeError(profile, json.error.message || json.error));
          if (json.model) result.model = json.model;
          result.usage = json.usage || null;
          if (profile.protocol === 'anthropic' && Array.isArray(json.content)) {
            json.content.forEach(function (block) { if (block.type === 'text') append(block.text); });
            result.finishReason = json.stop_reason || null;
          } else if (Array.isArray(json.choices) && json.choices[0]) {
            var choice = json.choices[0];
            append(textContent((choice.message && (choice.message.content || choice.message.refusal)) || ''));
            result.finishReason = choice.finish_reason || null;
          } else throw new Error('The provider returned an unsupported chat response. Check the selected protocol.');
        }
        return result;
      } catch (err) { throw request.error(err); }
      finally { request.cleanup(); }
    }
  };
})();

/** Small dependency-free Markdown subset. Provider HTML is always plain text. */
function cpElement(tag, className, text) {
  var node = cpDoc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
async function cpCopyText(text, button) {
  try {
    if (cpGlobal.navigator.clipboard && cpGlobal.navigator.clipboard.writeText) {
      try { await cpGlobal.navigator.clipboard.writeText(text); }
      catch (e) { fallback(); }
    } else fallback();
    if (button) { button.textContent = 'Copied'; cpGlobal.setTimeout(function () { button.textContent = 'Copy'; }, 1500); }
    return true;
  } catch (e) { if (button) button.textContent = 'Copy failed'; return false; }
  function fallback() {
    var before = cpDoc.activeElement;
    var field = cpElement('textarea', 'agy-cp-copy-buffer');
    field.value = text;
    var host = cpDoc.querySelector('#agy-custom-provider [role="dialog"]') || cpDoc.body;
    host.appendChild(field);
    try {
      field.select();
      if (!cpDoc.execCommand('copy')) throw new Error('Clipboard unavailable');
    } finally { field.remove(); if (before && before.focus) before.focus(); }
  }
}
function cpInlineMarkdown(parent, text) {
  var re = /`([^`\n]+)`|\*\*([^*\n]+)\*\*|__([^_\n]+)__|\*([^*\n]+)\*|\[([^\]\n]+)\]\(([^\s)]+)\)/g;
  var last = 0, match;
  while ((match = re.exec(text))) {
    parent.appendChild(cpDoc.createTextNode(text.slice(last, match.index)));
    var element;
    if (match[1] !== undefined) element = cpElement('code', '', match[1]);
    else if (match[2] !== undefined || match[3] !== undefined) element = cpElement('strong', '', match[2] || match[3]);
    else if (match[4] !== undefined) element = cpElement('em', '', match[4]);
    else {
      try {
        var url = new URL(match[6]);
        if (!/^(https?:|mailto:)$/.test(url.protocol)) throw new Error('Unsafe URL');
        element = cpElement('a', '', match[5]);
        element.href = url.href; element.target = '_blank'; element.rel = 'noopener noreferrer';
      } catch (e) { element = cpDoc.createTextNode(match[0]); }
    }
    parent.appendChild(element);
    last = re.lastIndex;
  }
  parent.appendChild(cpDoc.createTextNode(text.slice(last)));
}
function cpRenderMarkdown(container, source) {
  var text = String(source || '');
  var clipped = text.length > 200000;
  var lines = text.slice(0, 200000).replace(/\r\n?/g, '\n').split('\n');
  var fragment = cpDoc.createDocumentFragment();
  var paragraph = [], list = null, listType = '';
  function flush() {
    if (paragraph.length) { var p = cpElement('p'); cpInlineMarkdown(p, paragraph.join('\n')); fragment.appendChild(p); paragraph = []; }
    list = null; listType = '';
  }
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i];
    var fence = /^\s{0,3}(`{3,}|~{3,})([^\s`]*)\s*$/.exec(line);
    if (fence) {
      flush();
      var code = [], marker = fence[1].charAt(0), minimum = fence[1].length;
      while (++i < lines.length) {
        var closing = /^\s{0,3}(`+|~+)\s*$/.exec(lines[i]);
        if (closing && closing[1].charAt(0) === marker && closing[1].length >= minimum) break;
        code.push(lines[i]);
      }
      var frame = cpElement('div', 'agy-cp-code');
      var bar = cpElement('div', 'agy-cp-code-bar');
      bar.appendChild(cpElement('span', '', fence[2] || 'text'));
      var button = cpElement('button', 'agy-cp-copy', 'Copy'); button.type = 'button';
      button.setAttribute('aria-label', 'Copy code');
      var codeText = code.join('\n');
      button.addEventListener('click', function () { cpCopyText(codeText, button); });
      bar.appendChild(button); frame.appendChild(bar);
      var pre = cpElement('pre'); pre.appendChild(cpElement('code', '', code.join('\n')));
      frame.appendChild(pre); fragment.appendChild(frame);
      continue;
    }
    if (!line.trim()) { flush(); continue; }
    var heading = /^\s{0,3}(#{1,6})\s+(.+)$/.exec(line);
    if (heading) {
      flush(); var h = cpElement('h' + Math.min(6, heading[1].length + 2)); cpInlineMarkdown(h, heading[2]); fragment.appendChild(h); continue;
    }
    if (/^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line)) { flush(); fragment.appendChild(cpElement('hr')); continue; }
    var quote = /^\s*>\s?(.*)$/.exec(line);
    if (quote) { flush(); var q = cpElement('blockquote'); cpInlineMarkdown(q, quote[1]); fragment.appendChild(q); continue; }
    var item = /^\s{0,6}([-+*]|\d+[.)])\s+(.+)$/.exec(line);
    if (item) {
      var type = /^\d/.test(item[1]) ? 'ol' : 'ul';
      if (!list || listType !== type) { flush(); list = cpElement(type); listType = type; fragment.appendChild(list); }
      var li = cpElement('li'); cpInlineMarkdown(li, item[2]); list.appendChild(li); continue;
    }
    if (list) flush();
    paragraph.push(line);
  }
  flush();
  if (clipped) fragment.appendChild(cpElement('p', 'agy-cp-hint', 'Long response truncated in the preview. Use Copy response for the full text.'));
  container.replaceChildren(fragment);
}

/** Accessible, lazily-created drawer. All user/provider content uses textContent. */
var cpUI = (function () {
  var root = null, refs = {}, draft = null, dirty = false, tab = 'chat';
  var conversation = null, busy = false, aborter = null, returnFocus = null;
  var renderTimer = null, transferUrl = null, formRequest = null, formRevision = 0;

  function find(id) { return root.querySelector('#agy-cp-' + id); }
  function action(name) { return root.querySelector('[data-cp-action="' + name + '"]'); }
  function field(name) { return refs.form.elements.namedItem(name); }
  function status(message, kind, provider) {
    var target = provider ? refs.providerStatus : refs.status;
    target.textContent = message || '';
    target.dataset.state = kind || 'info';
  }
  function safely(fn) {
    try { return fn(); } catch (e) { status(e.message, 'error', tab === 'providers'); return null; }
  }
  function discardDraft() { return !dirty || cpGlobal.confirm('Discard unsaved provider changes?'); }
  function fillOptions(select, options, selected, empty) {
    select.replaceChildren();
    if (empty !== undefined) { var first = cpElement('option', '', empty); first.value = ''; select.appendChild(first); }
    options.forEach(function (item) {
      var option = cpElement('option', '', item.name || item.title || item.id);
      option.value = item.id;
      select.appendChild(option);
    });
    select.value = selected || '';
  }
  function modelOptions() {
    var models = draft && draft.models || [];
    fillOptions(field('fetchedModel'), models.map(function (id) { return { id: id }; }), draft && draft.model, models.length ? 'Choose a fetched model…' : 'Fetch Models to load available IDs');
    refs.models.replaceChildren();
    models.forEach(function (id) { var option = cpElement('option'); option.value = id; refs.models.appendChild(option); });
  }
  function loadDraft(profile) {
    if (formRequest) { formRequest.abort(); formRequest = null; }
    formRevision++;
    draft = cpClone(profile); dirty = false;
    ['name', 'baseUrl', 'apiKey', 'model', 'protocol', 'temperature', 'maxTokens', 'systemPrompt'].forEach(function (name) { field(name).value = draft[name] == null ? '' : draft[name]; });
    field('customHeaders').value = JSON.stringify(draft.customHeaders || {}, null, 2);
    field('temperature').max = draft.protocol === 'anthropic' ? '1' : '2';
    field('apiKey').type = 'password'; action('reveal-key').textContent = 'Show';
    modelOptions(); refresh(); status('', 'info', true);
    action('fetch-models').disabled = busy;
    action('test').disabled = busy;
  }
  function readDraft() {
    var next = cpClone(draft);
    ['name', 'baseUrl', 'apiKey', 'model', 'protocol', 'temperature', 'maxTokens', 'systemPrompt', 'customHeaders'].forEach(function (name) { next[name] = field(name).value; });
    return cpNormalizeProfile(next);
  }
  function newConversation() {
    var active = cpStore.active();
    conversation = active ? { id: cpId('chat'), providerId: active.id, title: 'New conversation', messages: [] } : null;
    renderHistory(); renderMessages();
  }
  function syncConversation() {
    var active = cpStore.active();
    if (busy) return;
    if (!active) conversation = null;
    else if (!conversation || conversation.providerId !== active.id) conversation = cpStore.history.list(active.id)[0] || { id: cpId('chat'), providerId: active.id, title: 'New conversation', messages: [] };
    renderHistory(); renderMessages();
  }
  function refresh() {
    if (!root) return;
    var providers = cpStore.list(), active = cpStore.active();
    fillOptions(refs.active, providers, active && active.id, providers.length ? undefined : 'No saved providers');
    fillOptions(refs.profiles, providers, draft && draft.id, draft && !cpStore.get(draft.id) ? 'Unsaved profile' : undefined);
    refs.providerLabel.textContent = active ? active.name + (active.model ? ' / ' + active.model : ' / Choose a model in Providers') : 'Add a provider to start chatting';
    action('delete-provider').disabled = busy || !draft || !cpStore.get(draft.id);
    action('activate').disabled = busy || !draft || !cpStore.get(draft.id) || (active && draft.id === active.id);
    refs.active.disabled = busy || !providers.length;
    refs.send.disabled = !busy && (!active || !active.model);
    if (!busy) syncConversation();
  }
  function renderHistory() {
    var active = cpStore.active();
    var saved = active ? cpStore.history.list(active.id) : [];
    fillOptions(refs.history, saved, conversation && conversation.id, conversation && !saved.some(function (h) { return h.id === conversation.id; }) ? 'New conversation' : (saved.length ? undefined : 'No saved conversations'));
    action('delete-chat').disabled = busy || !conversation || !cpStore.history.get(conversation.id);
  }
  function messageNode(message) {
    var article = cpElement('article', 'agy-cp-message agy-cp-' + message.role);
    var heading = cpElement('div', 'agy-cp-message-heading');
    heading.appendChild(cpElement('span', '', message.role === 'user' ? 'You' : 'Assistant'));
    var copy = cpElement('button', 'agy-cp-copy', 'Copy'); copy.type = 'button';
    copy.setAttribute('aria-label', 'Copy ' + (message.role === 'user' ? 'message' : 'response'));
    copy.addEventListener('click', function () { cpCopyText(message.content, copy); }); heading.appendChild(copy);
    article.appendChild(heading);
    var body = cpElement('div', 'agy-cp-markdown');
    if (message.content) {
      if (message.role === 'assistant') cpRenderMarkdown(body, message.content);
      else body.textContent = message.content;
    } else body.textContent = busy ? 'Thinking…' : 'No response received.';
    article.appendChild(body);
    if (message.incomplete && !busy) article.appendChild(cpElement('small', 'agy-cp-hint', 'Incomplete response. Not included in subsequent requests.'));
    return article;
  }
  function renderMessages() {
    if (!root) return;
    var nearBottom = refs.messages.scrollHeight - refs.messages.scrollTop - refs.messages.clientHeight < 110;
    refs.messages.replaceChildren();
    if (!conversation || !conversation.messages.length) {
      var empty = cpElement('div', 'agy-cp-empty');
      empty.appendChild(cpElement('div', 'agy-cp-empty-icon', '✦'));
      empty.appendChild(cpElement('h3', '', 'Your models. Your conversation.'));
      empty.appendChild(cpElement('p', '', cpStore.active() ? 'Messages go directly to the selected provider. Start with a question below.' : 'Connect OpenAI, Anthropic, OpenRouter or a local model in Providers.'));
      var setup = cpElement('button', 'agy-cp-button', cpStore.active() ? 'Manage providers' : 'Connect a provider'); setup.type = 'button';
      setup.addEventListener('click', function () { selectTab('providers'); }); empty.appendChild(setup);
      refs.messages.appendChild(empty);
    } else conversation.messages.forEach(function (message) { refs.messages.appendChild(messageNode(message)); });
    if (nearBottom) refs.messages.scrollTop = refs.messages.scrollHeight;
  }
  function scheduleMessage() {
    if (renderTimer !== null) return;
    renderTimer = cpGlobal.setTimeout(function () {
      renderTimer = null;
      var nearBottom = refs.messages.scrollHeight - refs.messages.scrollTop - refs.messages.clientHeight < 110;
      var last = refs.messages.lastElementChild;
      var message = conversation && conversation.messages[conversation.messages.length - 1];
      if (last && message && message.role === 'assistant') last.replaceWith(messageNode(message));
      if (nearBottom) refs.messages.scrollTop = refs.messages.scrollHeight;
    }, 45);
  }
  function setBusy(value) {
    busy = value;
    refs.send.textContent = value ? 'Stop' : 'Send';
    refs.send.setAttribute('aria-label', value ? 'Stop generating' : 'Send message');
    refs.prompt.readOnly = value;
    refs.messages.setAttribute('aria-busy', String(value));
    root.querySelectorAll('[data-cp-lock]').forEach(function (node) { node.disabled = value; });
    refs.active.disabled = value;
    refs.history.disabled = value;
    if (!value) refresh();
  }
  function persistConversation() {
    if (!conversation) return;
    try { cpStore.history.save(conversation); renderHistory(); }
    catch (e) { status(e.message + ' The current conversation is still visible until this page closes.', 'error'); }
  }
  async function send(event) {
    event.preventDefault();
    if (busy) { if (aborter) aborter.abort(); return; }
    var text = refs.prompt.value.trim(), provider = cpStore.active();
    if (!text) return;
    if (text.length > 100000) { status('Message too long. Use fewer than 100000 characters.', 'error'); return; }
    if (!provider || !provider.model) { status('Save a provider and choose a model ID first.', 'error'); selectTab('providers'); return; }
    if (!conversation || conversation.providerId !== provider.id) newConversation();
    if (conversation.messages.length >= 198) { status('This conversation has reached its 200-message limit. Start a new chat.', 'error'); return; }
    conversation.messages.push({ role: 'user', content: text });
    if (conversation.title === 'New conversation') conversation.title = text.replace(/\s+/g, ' ').slice(0, 70);
    var outgoing = conversation.messages.filter(function (m) { return !m.incomplete && m.content; }).map(function (m) { return { role: m.role, content: m.content }; });
    var assistant = { role: 'assistant', content: '', incomplete: true };
    conversation.messages.push(assistant);
    refs.prompt.value = ''; resizePrompt();
    aborter = new AbortController(); setBusy(true); renderMessages();
    status('Connecting to ' + provider.name + '…');
    persistConversation();
    try {
      var start = Date.now();
      var result = await cpClient.chat(outgoing, {
        provider: provider, signal: aborter.signal,
        onToken: function (_token, all) { if (!assistant.content) status('Receiving from ' + provider.name + '…'); assistant.content = all; scheduleMessage(); }
      });
      assistant.content = result.content; assistant.incomplete = false;
      status('Complete · ' + result.model + ' · ' + ((Date.now() - start) / 1000).toFixed(1) + ' s', 'success');
    } catch (e) { status(e.name === 'AbortError' ? 'Generation stopped.' : e.message, e.name === 'AbortError' ? 'info' : 'error'); }
    finally {
      if (renderTimer !== null) { cpGlobal.clearTimeout(renderTimer); renderTimer = null; }
      aborter = null;
      persistConversation();
      setBusy(false); renderMessages();
      if (!root.hidden && tab === 'chat') refs.prompt.focus();
    }
  }
  function resizePrompt() { refs.prompt.style.height = 'auto'; refs.prompt.style.height = Math.min(refs.prompt.scrollHeight || 48, 160) + 'px'; }
  function selectTab(value) {
    tab = value === 'providers' ? 'providers' : 'chat';
    root.querySelectorAll('[data-cp-tab]').forEach(function (node) {
      var selected = node.dataset.cpTab === tab;
      node.setAttribute('aria-selected', String(selected)); node.tabIndex = selected ? 0 : -1;
    });
    refs.chatPanel.hidden = tab !== 'chat'; refs.providersPanel.hidden = tab !== 'providers';
    if (tab === 'chat') refs.prompt.focus();
  }
  function updateTheme() {
    if (!root) return;
    var nodes = [cpDoc.body, cpDoc.documentElement], theme = '';
    nodes.some(function (node) {
      if (!node) return false;
      if (node.classList.contains('theme-light') || node.classList.contains('vscode-light') || node.dataset.theme === 'light' || node.dataset.colorMode === 'light') theme = 'light';
      else if (node.classList.contains('theme-dark') || node.classList.contains('vscode-dark') || node.dataset.theme === 'dark' || node.dataset.colorMode === 'dark') theme = 'dark';
      return !!theme;
    });
    if (!theme) theme = cpGlobal.__AG_RESOLVED_THEME__;
    if (theme !== 'dark' && theme !== 'light') theme = cpGlobal.matchMedia && cpGlobal.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    root.dataset.theme = theme;
    var launcher = cpDoc.getElementById('agy-custom-provider-launcher');
    if (launcher) launcher.dataset.theme = theme;
  }
  async function probe(kind) {
    if (formRequest) return;
    var p = safely(readDraft);
    if (!p) return;
    var revision = formRevision;
    var request = new AbortController(); formRequest = request;
    action('fetch-models').disabled = true; action('test').disabled = true;
    status(kind === 'models' ? 'Fetching models…' : 'Testing GET /models…', 'info', true);
    try {
      if (kind === 'models') {
        var models = await cpClient.fetchModels(p, { signal: request.signal });
        if (revision !== formRevision) return;
        draft.models = models; dirty = true;
        if (!field('model').value && models.length) { field('model').value = models[0]; draft.model = models[0]; }
        modelOptions();
        status(models.length ? models.length + ' models loaded. Save to keep this list.' : 'Connected, but no models were listed. Enter a model ID manually.', models.length ? 'success' : 'info', true);
      } else {
        var result = await cpClient.testConnection(p, { signal: request.signal });
        if (revision !== formRevision) return;
        status(result.ok ? 'OK · ' + result.latencyMs + ' ms · ' + result.modelCount + ' models (GET /models)' : 'Error · ' + result.latencyMs + ' ms · ' + result.error, result.ok ? 'success' : 'error', true);
      }
    } catch (e) { if (revision === formRevision) status(e.message, 'error', true); }
    finally {
      if (revision === formRevision) { formRequest = null; action('fetch-models').disabled = busy; action('test').disabled = busy; }
    }
  }
  function exportConfig() {
    var include = refs.includeSecrets.checked;
    if (include && !cpGlobal.confirm('This export will contain API keys and custom headers in plain text. Continue?')) return;
    refs.transfer.value = cpStore.exportConfig(include);
    refs.transferDetails.open = true;
    status(include ? 'Export prepared with secrets. Keep it private.' : 'Export prepared without API keys or custom headers.', 'success', true);
  }
  function importConfig(text) {
    if (busy || !discardDraft()) return;
    if (!cpGlobal.confirm('Replace all saved provider profiles with this configuration? Conversation history is kept on this device.')) return;
    safely(function () {
      cpStore.importConfig(text);
      loadDraft(cpStore.active() || cpStore.create('openai'));
      newConversation();
      status('Configuration imported. Select a provider and review its Base URL before sending.', 'success', true);
    });
  }
  function close() {
    if (!root || root.hidden) return;
    root.hidden = true;
    var launcher = cpDoc.getElementById('agy-custom-provider-launcher');
    if (launcher) launcher.setAttribute('aria-expanded', 'false');
    if (returnFocus && returnFocus.isConnected && returnFocus.focus) returnFocus.focus();
  }
  function keydown(event) {
    if (!root || root.hidden) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); close(); return; }
    if (event.key !== 'Tab') return;
    var focusable = Array.prototype.filter.call(root.querySelectorAll('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), a[href], [tabindex="0"]'), function (node) {
      return !node.closest('[hidden]') && !node.classList.contains('agy-cp-copy-buffer') && (!node.closest('details') || node.closest('details').open);
    });
    if (!focusable.length) return;
    var first = focusable[0], last = focusable[focusable.length - 1], current = cpDoc.activeElement;
    if (event.shiftKey && (current === first || !root.contains(current))) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && (current === last || !root.contains(current))) { event.preventDefault(); first.focus(); }
  }
  function ensure() {
    if (root) return true;
    if (!cpDoc.body) return false;
    root = cpElement('div', 'agy-cp'); root.id = 'agy-custom-provider'; root.hidden = true;
    // This is static application markup; never interpolate provider/user strings here.
    root.innerHTML = '<div class="agy-cp-backdrop" data-cp-action="backdrop"></div>' +
      '<section class="agy-cp-drawer" role="dialog" aria-modal="true" aria-labelledby="agy-cp-title">' +
      '<header class="agy-cp-header"><div><h2 id="agy-cp-title">Custom AI</h2><p>Direct to your provider. Separate from the agent.</p></div><button type="button" class="agy-cp-close" data-cp-action="close" aria-label="Close custom AI">×</button></header>' +
      '<div class="agy-cp-nav" role="tablist" aria-label="Custom AI views"><button type="button" id="agy-cp-tab-chat" role="tab" data-cp-tab="chat" aria-controls="agy-cp-chat-panel" aria-selected="true">Chat</button><button type="button" id="agy-cp-tab-providers" role="tab" data-cp-tab="providers" aria-controls="agy-cp-providers-panel" aria-selected="false" tabindex="-1">Providers</button><span class="agy-cp-local-note">Stored on this device</span></div>' +
      '<div id="agy-cp-chat-panel" class="agy-cp-chat-panel" role="tabpanel" aria-labelledby="agy-cp-tab-chat">' +
      '<div class="agy-cp-chat-toolbar"><label class="agy-cp-sr" for="agy-cp-active">Active provider</label><select id="agy-cp-active" data-cp-lock></select><button type="button" class="agy-cp-button" data-cp-action="new-chat" data-cp-lock>New chat</button></div>' +
      '<div class="agy-cp-history-row"><label class="agy-cp-sr" for="agy-cp-history">Conversation history</label><select id="agy-cp-history" data-cp-lock></select><button type="button" class="agy-cp-text-button" data-cp-action="delete-chat" data-cp-lock>Delete chat</button></div>' +
      '<div id="agy-cp-messages" class="agy-cp-messages" role="log" aria-label="Conversation" aria-live="off"></div>' +
      '<form id="agy-cp-chat-form" class="agy-cp-composer"><p id="agy-cp-provider-label" class="agy-cp-hint"></p><label class="agy-cp-sr" for="agy-cp-prompt">Message</label><div class="agy-cp-prompt-row"><textarea id="agy-cp-prompt" rows="2" maxlength="100000" placeholder="Message your model…"></textarea><button id="agy-cp-send" class="agy-cp-button agy-cp-primary" type="submit">Send</button></div><div id="agy-cp-status" class="agy-cp-status" role="status" aria-live="polite"></div><small class="agy-cp-hint">Enter to send · Shift+Enter for a new line. Messages and keys are stored locally, not encrypted.</small></form></div>' +
      '<div id="agy-cp-providers-panel" class="agy-cp-providers-panel" role="tabpanel" aria-labelledby="agy-cp-tab-providers" hidden>' +
      '<div class="agy-cp-template-row"><label for="agy-cp-template">Quick template</label><select id="agy-cp-template" data-cp-lock></select><button type="button" class="agy-cp-button" data-cp-action="add-profile" data-cp-lock>Add profile</button></div>' +
      '<div class="agy-cp-profile-row"><label class="agy-cp-sr" for="agy-cp-profiles">Saved profiles</label><select id="agy-cp-profiles" data-cp-lock></select><button type="button" class="agy-cp-text-button" data-cp-action="activate" data-cp-lock>Use in chat</button><button type="button" class="agy-cp-text-button agy-cp-danger" data-cp-action="delete-provider" data-cp-lock>Delete</button></div>' +
      '<form id="agy-cp-profile-form" class="agy-cp-profile-form" autocomplete="off">' +
      '<div class="agy-cp-form-grid"><label>Profile name<input name="name" maxlength="120" required data-cp-lock></label><label>Protocol<select name="protocol" data-cp-lock><option value="openai">OpenAI compatible</option><option value="anthropic">Anthropic compatible</option></select></label>' +
      '<label class="agy-cp-full">Base URL<input name="baseUrl" type="url" required placeholder="https://api.example.com/v1" spellcheck="false" autocapitalize="none" data-cp-lock></label>' +
      '<label class="agy-cp-full">API key <span class="agy-cp-hint">Optional for local servers</span><span class="agy-cp-key-row"><input name="apiKey" type="password" autocomplete="new-password" autocapitalize="none" spellcheck="false" data-cp-lock><button type="button" class="agy-cp-text-button" data-cp-action="reveal-key">Show</button></span></label>' +
      '<label class="agy-cp-full">Model ID<input name="model" list="agy-cp-models" placeholder="Fetch Models or enter an exact model ID" maxlength="500" spellcheck="false" autocapitalize="none" data-cp-lock><datalist id="agy-cp-models"></datalist></label>' +
      '<label class="agy-cp-full">Available models<select name="fetchedModel" data-cp-lock></select></label>' +
      '<label>Temperature<input name="temperature" type="number" min="0" max="2" step="0.01" placeholder="Provider default" data-cp-lock></label><label>Max tokens<input name="maxTokens" type="number" min="1" max="1000000" step="1" required data-cp-lock></label>' +
      '<label class="agy-cp-full">System prompt<textarea name="systemPrompt" rows="3" maxlength="100000" placeholder="Optional instructions for this provider" data-cp-lock></textarea></label>' +
      '<label class="agy-cp-full">Custom headers (JSON)<textarea name="customHeaders" class="agy-cp-mono" rows="3" spellcheck="false" placeholder=\'{"X-Custom-Header":"value"}\' data-cp-lock></textarea></label></div>' +
      '<div class="agy-cp-form-actions"><button type="submit" class="agy-cp-button agy-cp-primary" data-cp-lock>Save profile</button><button type="button" class="agy-cp-button" data-cp-action="fetch-models" data-cp-lock>Fetch Models</button><button type="button" class="agy-cp-button" data-cp-action="test" data-cp-lock>Test</button></div></form>' +
      '<div id="agy-cp-provider-status" class="agy-cp-status" role="status" aria-live="polite"></div>' +
      '<p class="agy-cp-hint">Test checks GET /models only; it does not generate a paid completion. A provider without model discovery can still chat with a manually entered model ID. Direct browser access requires provider CORS support; HTTPS pages may block local HTTP.</p>' +
      '<details id="agy-cp-transfer-details" class="agy-cp-transfer"><summary>Import / export configuration</summary><p class="agy-cp-hint">API keys and headers stay out of exports by default. Imported profiles replace saved profiles, not conversation history.</p><label class="agy-cp-check"><input id="agy-cp-include-secrets" type="checkbox">Include API keys and custom headers (sensitive)</label><div class="agy-cp-form-actions"><button type="button" class="agy-cp-button" data-cp-action="export" data-cp-lock>Export JSON</button><button type="button" class="agy-cp-button" data-cp-action="choose-file" data-cp-lock>Open JSON file</button><input id="agy-cp-import-file" type="file" accept="application/json,.json" hidden></div><label for="agy-cp-transfer">Configuration JSON</label><textarea id="agy-cp-transfer" class="agy-cp-mono" rows="6" spellcheck="false" placeholder="Export appears here, or paste configuration to import." data-cp-lock></textarea><div class="agy-cp-form-actions"><button type="button" class="agy-cp-button" data-cp-action="copy-config">Copy JSON</button><button type="button" class="agy-cp-button" data-cp-action="download">Download JSON</button><button type="button" class="agy-cp-button" data-cp-action="import" data-cp-lock>Import JSON</button></div></details>' +
      '<p class="agy-cp-privacy">Keys, custom headers and conversations are stored in this WebView’s localStorage. Other scripts running here can read them. Do not use untrusted extensions or share exports containing secrets.</p></div></section>';
    cpDoc.body.appendChild(root);
    refs = {
      active: find('active'), profiles: find('profiles'), history: find('history'), messages: find('messages'),
      prompt: find('prompt'), send: find('send'), status: find('status'), providerStatus: find('provider-status'),
      providerLabel: find('provider-label'), form: find('profile-form'), models: find('models'), template: find('template'),
      chatPanel: find('chat-panel'), providersPanel: find('providers-panel'), transfer: find('transfer'),
      transferDetails: find('transfer-details'), includeSecrets: find('include-secrets'), file: find('import-file')
    };
    fillOptions(refs.template, cpStore.templates(), 'openai');
    loadDraft(cpStore.active() || cpStore.create('openai'));
    root.addEventListener('click', function (event) {
      var button = event.target.closest('[data-cp-action]');
      if (!button || button.disabled) return;
      var name = button.dataset.cpAction;
      if (name === 'close' || name === 'backdrop') close();
      else if (name === 'new-chat') { newConversation(); status('New conversation.'); refs.prompt.focus(); }
      else if (name === 'delete-chat' && conversation && cpGlobal.confirm('Delete this saved conversation?')) safely(function () { cpStore.history.remove(conversation.id); newConversation(); status('Conversation deleted.'); });
      else if (name === 'add-profile' && discardDraft()) loadDraft(cpStore.create(refs.template.value));
      else if (name === 'activate') safely(function () { cpStore.setActive(draft.id); selectTab('chat'); });
      else if (name === 'delete-provider' && draft && cpGlobal.confirm('Delete this provider and its local conversation history?')) safely(function () { cpStore.remove(draft.id); loadDraft(cpStore.active() || cpStore.create('openai')); });
      else if (name === 'reveal-key') { field('apiKey').type = field('apiKey').type === 'password' ? 'text' : 'password'; button.textContent = field('apiKey').type === 'password' ? 'Show' : 'Hide'; }
      else if (name === 'fetch-models') probe('models');
      else if (name === 'test') probe('test');
      else if (name === 'export') exportConfig();
      else if (name === 'import') importConfig(refs.transfer.value);
      else if (name === 'choose-file') refs.file.click();
      else if (name === 'copy-config') cpCopyText(refs.transfer.value, button);
      else if (name === 'download') safely(function () {
        if (!refs.transfer.value.trim()) { exportConfig(); return; }
        if (transferUrl) cpGlobal.URL.revokeObjectURL(transferUrl);
        transferUrl = cpGlobal.URL.createObjectURL(new Blob([refs.transfer.value], { type: 'application/json' }));
        var link = cpElement('a'); link.href = transferUrl; link.download = 'agy-custom-providers.json'; root.appendChild(link); link.click(); link.remove();
        status('Download requested. If your WebView blocks file downloads, use Copy JSON instead.', 'info', true);
      });
    });
    root.querySelectorAll('[data-cp-tab]').forEach(function (button) {
      button.addEventListener('click', function () { selectTab(button.dataset.cpTab); });
      button.addEventListener('keydown', function (event) {
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault(); selectTab(button.dataset.cpTab === 'chat' ? 'providers' : 'chat');
          root.querySelector('[data-cp-tab="' + tab + '"]').focus();
        }
      });
    });
    refs.active.addEventListener('change', function () { safely(function () { cpStore.setActive(refs.active.value); status('Provider selected. Conversations stay separate for each profile.'); }); });
    refs.profiles.addEventListener('change', function () {
      if (!discardDraft()) { refresh(); return; }
      var p = cpStore.get(refs.profiles.value); if (p) loadDraft(p);
    });
    refs.history.addEventListener('change', function () { var h = cpStore.history.get(refs.history.value); if (h) { conversation = h; renderMessages(); status('Conversation loaded.'); } });
    refs.form.addEventListener('input', function () {
      dirty = true;
      if (formRequest) {
        formRequest.abort(); formRequest = null; formRevision++;
        action('fetch-models').disabled = busy; action('test').disabled = busy;
        status('Profile changed. Run Fetch Models or Test again.', 'info', true);
      }
    });
    field('protocol').addEventListener('change', function () { dirty = true; field('temperature').max = field('protocol').value === 'anthropic' ? '1' : '2'; });
    field('fetchedModel').addEventListener('change', function () { if (field('fetchedModel').value) { field('model').value = field('fetchedModel').value; dirty = true; } });
    refs.form.addEventListener('submit', function (event) {
      event.preventDefault(); if (busy) return;
      safely(function () { var saved = cpStore.save(readDraft()); loadDraft(saved); status('Profile saved. ' + (cpStore.active().id === saved.id ? 'Ready to chat.' : 'Choose “Use in chat” to activate it.'), 'success', true); });
    });
    find('chat-form').addEventListener('submit', send);
    refs.prompt.addEventListener('input', resizePrompt);
    refs.prompt.addEventListener('keydown', function (event) {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) { event.preventDefault(); send(event); }
    });
    refs.file.addEventListener('change', async function () {
      var file = refs.file.files && refs.file.files[0];
      if (!file) return;
      if (file.size > 2000000) { status('Choose a JSON file smaller than 2 MB.', 'error', true); refs.file.value = ''; return; }
      try { refs.transfer.value = await file.text(); importConfig(refs.transfer.value); }
      catch (e) { status('Could not read this JSON file. Paste its content instead.', 'error', true); }
      refs.file.value = '';
    });
    cpDoc.addEventListener('keydown', keydown, true);
    cpStore.subscribe(refresh);
    if (cpGlobal.MutationObserver) {
      var observer = new cpGlobal.MutationObserver(updateTheme);
      observer.observe(cpDoc.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme', 'data-color-mode'] });
      observer.observe(cpDoc.body, { attributes: true, attributeFilter: ['class', 'data-theme', 'data-color-mode'] });
    }
    if (cpGlobal.matchMedia) {
      var media = cpGlobal.matchMedia('(prefers-color-scheme: dark)');
      if (media.addEventListener) media.addEventListener('change', updateTheme);
    }
    updateTheme();
    if (cpStorageWarning) status(cpStorageWarning, 'error', true);
    return true;
  }
  return {
    mount: ensure,
    refresh: refresh,
    close: close,
    updateTheme: updateTheme,
    isOpen: function () { return !!root && !root.hidden; },
    open: function (whichTab) {
      if (!ensure()) { cpDoc.addEventListener('DOMContentLoaded', function () { cpUI.open(whichTab); }, { once: true }); return; }
      if (root.hidden) returnFocus = cpDoc.activeElement;
      root.hidden = false; updateTheme(); refresh();
      selectTab(whichTab === 'providers' || whichTab === 'settings' ? 'providers' : 'chat');
      var launcher = cpDoc.getElementById('agy-custom-provider-launcher'); if (launcher) launcher.setAttribute('aria-expanded', 'true');
      if (tab === 'providers') field('name').focus();
    },
    toggle: function () { if (root && !root.hidden) close(); else this.open(); }
  };
})();

/** Public entry points for Command Palette and other independent patches. */
cpGlobal.AgyCustomProvider = Object.freeze({
  __installed: true,
  version: '1.0.0',
  openPanel: function (tab) { cpUI.open(typeof tab === 'object' && tab ? tab.tab : tab); },
  togglePanel: function () { cpUI.toggle(); },
  closePanel: function () { cpUI.close(); },
  getActiveProvider: function () { return cpStore.active(); },
  listProviders: function () { return cpStore.list(); },
  chat: function (messages, opts) { return cpClient.chat(messages, opts); },
  getTemplates: function () { return cpStore.templates(); },
  saveProvider: function (provider) { return cpStore.save(provider); },
  setActiveProvider: function (id) { return cpStore.setActive(id); },
  deleteProvider: function (id) { return cpStore.remove(id); },
  fetchModels: function (provider, opts) { return cpClient.fetchModels(provider, opts); },
  testConnection: function (provider, opts) { return cpClient.testConnection(provider, opts); },
  exportConfig: function (includeSecrets) { return cpStore.exportConfig(includeSecrets); },
  importConfig: function (json) { return cpStore.importConfig(json); }
});

/** Last fragment: stylesheet, optional launcher and a DOM-ready mount. */
function cpInstall() {
  var options = cpGlobal.__AG_CUSTOM_PROVIDER_OPTIONS__ || {};
  function start() {
    if (!cpDoc.body) return;
    if (!cpDoc.getElementById('agy-custom-provider-style')) {
      var stylesheet = cpDoc.createElement('link');
      stylesheet.id = 'agy-custom-provider-style'; stylesheet.rel = 'stylesheet';
      var cssUrl = options.cssUrl;
      if (!cssUrl) {
        try {
          cssUrl = cpScriptUrl && /\/generated\//.test(cpScriptUrl) ? new URL(cpScriptUrl.slice(0, cpScriptUrl.indexOf('/generated/')) + '/custom_provider.css').href : new URL('custom_provider.css', cpScriptUrl || cpDoc.baseURI).href;
        } catch (e) { cssUrl = './custom_provider.css'; }
      }
      stylesheet.href = cssUrl;
      (cpDoc.head || cpDoc.documentElement).appendChild(stylesheet);
    }
    if (options.launcher !== false && !cpDoc.getElementById('agy-custom-provider-launcher')) {
      var launcher = cpElement('button', 'agy-cp-launcher', '✦ Custom AI');
      launcher.id = 'agy-custom-provider-launcher'; launcher.type = 'button';
      launcher.setAttribute('aria-label', 'Open custom AI provider chat'); launcher.setAttribute('aria-haspopup', 'dialog');
      launcher.setAttribute('aria-controls', 'agy-custom-provider'); launcher.setAttribute('aria-expanded', 'false');
      launcher.addEventListener('click', function () { cpUI.toggle(); });
      cpDoc.body.appendChild(launcher);
    }
    cpUI.mount();
    cpUI.updateTheme();
  }
  if (cpDoc.readyState === 'loading') cpDoc.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
}
cpInstall();


})();
