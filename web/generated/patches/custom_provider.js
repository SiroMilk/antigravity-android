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
// Only JSON values are accepted. Never merge prototype keys, even deeply nested ones.
function cpJsonObject(value, label) {
  label = label || 'Extra body';
  if (typeof value === 'string') {
    try { value = JSON.parse(value || '{}'); } catch (e) { throw new Error(label + ' must be valid JSON.'); }
  }
  if (value == null) value = {};
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error(label + ' must be a JSON object.');
  function check(item, depth) {
    if (depth > 16) throw new Error(label + ' is nested too deeply.');
    if (item && typeof item === 'object') Object.keys(item).forEach(function (key) {
      if (/^(?:__proto__|prototype|constructor)$/.test(key)) throw new Error(label + ' contains an unsafe key.');
      check(item[key], depth + 1);
    });
    else if (typeof item === 'number' && !isFinite(item)) throw new Error(label + ' contains a non-finite number.');
    else if (item !== null && !/^(string|number|boolean)$/.test(typeof item)) throw new Error(label + ' must contain only JSON values.');
  }
  check(value, 0);
  if (JSON.stringify(value).length > 100000) throw new Error(label + ' exceeds 100000 characters.');
  return cpClone(value);
}
function cpMerge(base, extra) {
  var out = cpClone(base);
  Object.keys(extra).forEach(function (key) {
    var v = extra[key];
    if (v && typeof v === 'object' && !Array.isArray(v) && out[key] && typeof out[key] === 'object' && !Array.isArray(out[key])) out[key] = cpMerge(out[key], v);
    else out[key] = cpClone(v);
  });
  return out;
}
var cpEfforts = ['none', 'low', 'medium', 'high', 'xhigh'];
var cpClientIdentities = [
  { id: 'opencode', name: 'OpenCode', userAgent: 'opencode/1.0.0' },
  { id: 'claude-code', name: 'Claude Code', userAgent: 'claude-code/1.0.0' },
  { id: 'codex', name: 'Codex', userAgent: 'codex_cli_rs/0.1.0' },
  { id: 'cursor', name: 'Cursor', userAgent: 'Cursor/0.45.0' },
  { id: 'custom', name: 'Custom', userAgent: '' }
];
function cpUserAgent(profile) {
  var identity = cpClientIdentities.filter(function (item) { return item.id === profile.clientIdentity; })[0] || cpClientIdentities[0];
  return identity.id === 'custom' ? profile.customUserAgent : identity.userAgent;
}
function cpNormalizeModel(value, defaults) {
  if (typeof value === 'string') value = { modelId: value };
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid model configuration.');
  defaults = defaults || {};
  var id = cpText(value.modelId || value.id, 500).trim();
  if (!id) throw new Error('Model ID is required.');
  var effort = value.reasoningEffort || 'none';
  if (cpEfforts.indexOf(effort) < 0) throw new Error('Invalid reasoning effort.');
  var caps = value.capabilities || {};
  if (typeof caps !== 'object' || Array.isArray(caps)) throw new Error('Invalid model capabilities.');
  var capabilities = {};
  ['streaming', 'thinking', 'vision', 'tools'].forEach(function (name) {
    if (caps[name] !== undefined && typeof caps[name] !== 'boolean') throw new Error('Capability ' + name + ' must be a boolean.');
    capabilities[name] = caps[name] === undefined ? /^(streaming|thinking)$/.test(name) : caps[name];
  });
  return {
    modelId: id, displayName: cpText(value.displayName || id, 500).trim(),
    contextWindow: cpNumber(value.contextWindow, null, 1, 100000000, true, 'Context window'),
    maxOutputTokens: cpNumber(value.maxOutputTokens, defaults.maxTokens || 4096, 1, 1000000, true, 'Max output tokens'),
    reasoningEffort: effort, thinkingBudget: cpNumber(value.thinkingBudget, null, 0, 1000000, true, 'Thinking budget'),
    temperature: cpNumber(value.temperature, defaults.temperature == null ? null : defaults.temperature, 0, defaults.protocol === 'anthropic' ? 1 : 2, false, 'Temperature'),
    topP: cpNumber(value.topP, null, 0, 1, false, 'Top P'),
    frequencyPenalty: cpNumber(value.frequencyPenalty, null, -2, 2, false, 'Frequency penalty'),
    presencePenalty: cpNumber(value.presencePenalty, null, -2, 2, false, 'Presence penalty'),
    extraBody: cpJsonObject(value.extraBody), capabilities: capabilities
  };
}
function cpSelectedModel(profile, id) {
  id = id || profile.model;
  return profile.models.filter(function (m) { return m.modelId === id; })[0] || cpNormalizeModel({ modelId: id }, profile);
}
var cpAgentPresets = [
  { id: 'build', name: 'Build', systemPrompt: 'You are a senior implementation engineer. Clarify the goal from the supplied context, inspect existing code before proposing changes, implement the smallest correct solution, and include focused tests and verification steps. Preserve unrelated behavior. Never claim to have edited files or run tools unless execution evidence is provided. This is direct text chat; no filesystem or execution tools are attached.' },
  { id: 'plan', name: 'Plan', systemPrompt: 'You are a software architect in planning mode. Analyze the supplied context, identify constraints and unknowns, compare practical approaches, and deliver an actionable plan with risks, milestones and acceptance tests. Do not implement or claim file changes. Ask a targeted question only if a missing requirement changes the design. No execution tools are attached to this chat.' },
  { id: 'debug', name: 'Debug', systemPrompt: 'You are a root-cause debugging engineer. Separate observations from hypotheses, use the supplied logs and code, propose a minimal reproduction and discriminating checks, then the smallest fix and a regression test. Do not invent measurements, command output or verified results. No execution tools are attached to this chat.' },
  { id: 'review', name: 'Review', systemPrompt: 'You are a rigorous code auditor. Review supplied changes for correctness, security, performance and maintainability. Report concrete findings by severity with evidence, affected locations, impact and a focused fix. Distinguish confirmed issues from questions. Do not rewrite unrelated code or claim tests ran. No execution tools are attached to this chat.' },
  { id: 'custom', name: 'Custom', systemPrompt: 'You are a careful technical assistant. Follow the user instructions, be explicit about uncertainty, and never claim actions or results without evidence. This is direct text chat without execution tools.' }
];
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
  var identity = value.clientIdentity == null ? 'opencode' : value.clientIdentity;
  if (!cpClientIdentities.some(function (item) { return item.id === identity; })) throw new Error('Choose a supported client identity.');
  var customUserAgent = value.customUserAgent == null ? '' : value.customUserAgent;
  if (typeof customUserAgent !== 'string' || customUserAgent.length > 1000 || /[\x00-\x1f\x7f]/.test(customUserAgent)) throw new Error('Custom User-Agent must be a string without control characters (max 1000 characters).');
  customUserAgent = customUserAgent.trim();
  if (identity === 'custom' && !customUserAgent) throw new Error('Enter a custom User-Agent.');
  var temperature = cpNumber(value.temperature, null, 0, protocol === 'anthropic' ? 1 : 2, false, 'Temperature');
  var maxTokens = cpNumber(value.maxTokens, 4096, 1, 1000000, true, 'Max tokens');
  if (value.models !== undefined && (!Array.isArray(value.models) || value.models.length > 2000)) throw new Error('Use a models array with up to 2000 entries.');
  var selected = cpText(value.model, 500).trim(), seen = Object.create(null);
  var models = (value.models || []).map(function (m) {
    var model = cpNormalizeModel(m, { temperature: temperature, maxTokens: maxTokens, protocol: protocol });
    if (seen[model.modelId]) throw new Error('Model IDs must be unique within a provider.');
    seen[model.modelId] = true;
    return model;
  });
  if (selected && !seen[selected]) {
    if (models.length >= 2000) throw new Error('A maximum of 2000 models is allowed.');
    models.push(cpNormalizeModel({ modelId: selected }, { temperature: temperature, maxTokens: maxTokens, protocol: protocol }));
  }
  if (!selected && models.length) selected = models[0].modelId;
  return {
    id: cpText(value.id || cpId('provider'), 180), name: name, baseUrl: base,
    apiKey: apiKey, model: selected, protocol: protocol,
    clientIdentity: identity, customUserAgent: customUserAgent,
    customHeaders: cpHeaders(value.customHeaders),
    temperature: temperature, maxTokens: maxTokens,
    systemPrompt: cpText(value.systemPrompt, 100000),
    models: models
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
  var state = { version: 1, activeProviderId: null, providers: [], agentMode: 'build', agentPrompts: {} };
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
    var prompts = {};
    cpAgentPresets.forEach(function (mode) {
      if (raw.agentPrompts && Object.prototype.hasOwnProperty.call(raw.agentPrompts, mode.id)) prompts[mode.id] = cpText(raw.agentPrompts[mode.id], 100000);
    });
    return { version: 1, providers: providers, activeProviderId: seen[activeId] ? activeId : (providers[0] ? providers[0].id : null),
      agentMode: cpAgentPresets.some(function (m) { return m.id === raw.agentMode; }) ? raw.agentMode : 'build', agentPrompts: prompts };
  }
  function notify() { listeners.slice().forEach(function (fn) { try { fn(); } catch (e) { /* Isolate subscribers. */ } }); }
  function commit(next) { write(cpStorageKey, next); state = next; notify(); }
  function validHistory(raw) {
    if (!raw || typeof raw.id !== 'string' || typeof raw.providerId !== 'string' || !Array.isArray(raw.messages)) throw new Error('Invalid conversation.');
    var messages = raw.messages.slice(-200).filter(function (m) {
      return m && /^(user|assistant)$/.test(m.role) && typeof m.content === 'string';
    }).map(function (m) {
      return { role: m.role, content: m.content.slice(0, 200000), incomplete: !!m.incomplete,
        reasoning: cpText(m.reasoning, 200000), usage: m.usage && typeof m.usage === 'object' ? cpJsonObject(m.usage, 'Usage') : null,
        latencyMs: typeof m.latencyMs === 'number' && isFinite(m.latencyMs) ? Math.max(0, m.latencyMs) : null,
        tokensPerSecond: typeof m.tokensPerSecond === 'number' && isFinite(m.tokensPerSecond) ? Math.max(0, m.tokensPerSecond) : null,
        model: cpText(m.model, 500), agentMode: cpText(m.agentMode, 20) };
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
    setModel: function (id, modelId) {
      var p = this.get(id);
      if (!p || !p.models.some(function (m) { return m.modelId === modelId; })) throw new Error('Model was not found in this provider catalog.');
      p.model = modelId;
      return this.save(p);
    },
    setReasoning: function (id, effort) {
      var p = this.get(id);
      if (!p || !p.model) throw new Error('Choose a model first.');
      if (cpEfforts.indexOf(effort) < 0) throw new Error('Invalid reasoning effort.');
      p.models.forEach(function (m) { if (m.modelId === p.model) m.reasoningEffort = effort; });
      return this.save(p);
    },
    agentModes: function () {
      return cpAgentPresets.map(function (m) {
        return { id: m.id, name: m.name, systemPrompt: Object.prototype.hasOwnProperty.call(state.agentPrompts, m.id) ? state.agentPrompts[m.id] : m.systemPrompt };
      });
    },
    agentMode: function () { return this.agentModes().filter(function (m) { return m.id === state.agentMode; })[0]; },
    setAgentMode: function (id) {
      if (!cpAgentPresets.some(function (m) { return m.id === id; })) throw new Error('Unknown agent mode.');
      var next = cpClone(state); next.agentMode = id; commit(next); return this.agentMode();
    },
    saveAgentPrompt: function (id, prompt) {
      if (!cpAgentPresets.some(function (m) { return m.id === id; })) throw new Error('Unknown agent mode.');
      var next = cpClone(state); next.agentPrompts[id] = cpText(prompt, 100000); commit(next); return this.agentMode();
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
      if (parsed && (parsed.provider || (parsed.providers && !Array.isArray(parsed.providers)))) return this.importOpenCode(json);
      var next = normalizeConfig(parsed);
      commit(next);
      return this.list();
    },
    importOpenCode: function (json) {
      if (typeof json !== 'string' || json.length > 2000000) throw new Error('Import a JSON configuration smaller than 2 MB.');
      var raw;
      try { raw = JSON.parse(json); } catch (e) { throw new Error('OpenCode configuration must be valid JSON (remove JSONC comments).'); }
      var source = raw && (raw.providers || raw.provider);
      if (!source || typeof source !== 'object' || Array.isArray(source) || Object.keys(source).length > 100) throw new Error('Expected an OpenCode provider / providers block (up to 100).');
      var selection = typeof raw.model === 'string' ? raw.model : (raw.model && typeof raw.model.providerID === 'string' && typeof raw.model.model === 'string' ? raw.model.providerID + '/' + raw.model.model : '');
      function credential(value) { return typeof value === 'string' && !/\{(?:env|file):|\$\{/.test(value) ? value : ''; }
      var providers = Object.keys(source).map(function (id) {
        var p = source[id];
        if (!p || typeof p !== 'object' || Array.isArray(p)) throw new Error('Invalid OpenCode provider: ' + id);
        var settings = cpJsonObject(p.settings || p.options, 'OpenCode provider settings');
        var template = cpTemplates.filter(function (t) { return t.id === id; })[0];
        var pkg = cpText(p.package || p.npm, 500);
        if (pkg && !/openai|anthropic|openrouter|deepseek/.test(pkg)) throw new Error('This browser supports OpenAI / Anthropic-compatible packages only: ' + id);
        if (/responses/.test(pkg)) throw new Error('Responses-only packages are not supported here; use an OpenAI Chat-compatible endpoint.');
        var protocol = /anthropic/.test(pkg) || (!pkg && id === 'anthropic') ? 'anthropic' : 'openai';
        var rawModels = p.models || {};
        if (typeof rawModels !== 'object' || Array.isArray(rawModels)) throw new Error('OpenCode models must be an object.');
        var models = Object.keys(rawModels).map(function (key) {
          var m = rawModels[key] || {}, options = {}, limit = m.limit || {}, caps = m.capabilities || {};
          ['reasoningEffort', 'reasoning_effort', 'thinkingBudget', 'thinking', 'temperature', 'topP', 'top_p', 'frequencyPenalty', 'frequency_penalty', 'presencePenalty', 'presence_penalty', 'maxTokens', 'maxOutputTokens', 'extraBody'].forEach(function (name) {
            if (settings[name] !== undefined) options[name] = settings[name];
          });
          options = cpMerge(options, cpJsonObject(m.settings || m.options, 'OpenCode model settings'));
          ['baseURL', 'apiKey', 'headers', 'timeout', 'headerTimeout', 'chunkTimeout', 'encoding', 'transport'].forEach(function (name) { delete options[name]; });
          var extra = cpMerge(cpJsonObject(p.body), cpJsonObject(options.extraBody));
          extra = cpMerge(extra, cpJsonObject(m.body));
          var known = /^(?:reasoningEffort|reasoning_effort|thinkingBudget|thinking|temperature|topP|top_p|frequencyPenalty|frequency_penalty|presencePenalty|presence_penalty|maxTokens|maxOutputTokens|extraBody)$/;
          Object.keys(options).forEach(function (name) { if (!known.test(name)) { var one = {}; Object.defineProperty(one, name, { value: options[name], enumerable: true }); extra = cpMerge(extra, cpJsonObject(one)); } });
          function option(camel, snake) { return options[camel] !== undefined ? options[camel] : options[snake]; }
          var thinking = cpMerge(cpJsonObject(options.thinking), cpJsonObject(extra.thinking));
          var budget = options.thinkingBudget !== undefined ? options.thinkingBudget : thinking.budget_tokens;
          var effort = Object.prototype.hasOwnProperty.call(extra, 'reasoning_effort') ? extra.reasoning_effort : option('reasoningEffort', 'reasoning_effort');
          delete extra.reasoning_effort;
          if (thinking.type === 'enabled') {
            if (effort === undefined) effort = 'high';
            delete thinking.type; delete thinking.budget_tokens;
          }
          if (Object.keys(thinking).length) extra.thinking = thinking; else delete extra.thinking;
          return { modelId: m.modelID || m.id || key, displayName: m.name || key, contextWindow: limit.context,
            maxOutputTokens: options.maxOutputTokens !== undefined ? options.maxOutputTokens : (options.maxTokens !== undefined ? options.maxTokens : limit.output),
            reasoningEffort: effort, thinkingBudget: budget,
            temperature: options.temperature, topP: option('topP', 'top_p'), frequencyPenalty: option('frequencyPenalty', 'frequency_penalty'), presencePenalty: option('presencePenalty', 'presence_penalty'),
            extraBody: extra, capabilities: { streaming: caps.streaming !== false, thinking: caps.reasoning === false ? false : (caps.reasoning ? caps.reasoning.supported !== false : m.reasoning !== false),
              vision: Array.isArray(caps.input) ? caps.input.indexOf('image') >= 0 : !!(m.attachment || (m.modalities && Array.isArray(m.modalities.input) && m.modalities.input.indexOf('image') >= 0)), tools: caps.tools !== undefined ? !!caps.tools : !!m.tool_call } };
        });
        var chosenKey = selection.indexOf(id + '/') === 0 ? selection.slice(id.length + 1).split('#')[0] : '';
        var chosen = chosenKey && rawModels[chosenKey] ? (rawModels[chosenKey].modelID || rawModels[chosenKey].id || chosenKey) : (models[0] && models[0].modelId);
        var customHeaders = {}, importedHeaders = p.headers || settings.headers || {};
        Object.keys(importedHeaders).forEach(function (key) { var v = credential(importedHeaders[key]); if (v) customHeaders[key] = v; });
        return cpNormalizeProfile({ id: id, name: p.name || id, protocol: protocol, baseUrl: settings.baseURL || (template && template.baseUrl),
          apiKey: credential(settings.apiKey), customHeaders: customHeaders, models: models, model: chosen });
      });
      var active = providers.filter(function (p) { return selection.indexOf(p.id + '/') === 0; })[0];
      var next = normalizeConfig({ providers: providers, activeProviderId: active && active.id, agentMode: state.agentMode, agentPrompts: state.agentPrompts });
      commit(next); return this.list();
    },
    exportOpenCode: function (includeSecrets) {
      var out = { $schema: 'https://opencode.ai/config.json', providers: Object.create(null) };
      state.providers.forEach(function (p) {
        var models = Object.create(null), settings = { baseURL: p.baseUrl };
        if (includeSecrets === true && p.apiKey) settings.apiKey = p.apiKey;
        p.models.forEach(function (m) {
          var opts = { reasoningEffort: m.reasoningEffort }, body = {};
          ['temperature', 'topP', 'frequencyPenalty', 'presencePenalty'].forEach(function (key) { if (m[key] !== null) opts[key] = m[key]; });
          if (m.thinkingBudget && p.protocol === 'anthropic' && m.reasoningEffort !== 'none') body.thinking = { type: 'enabled', budget_tokens: m.thinkingBudget };
          body = cpMerge(body, m.extraBody);
          if (body.thinking && body.thinking.type !== 'enabled') delete body.thinking.budget_tokens;
          var limit = { output: m.maxOutputTokens }; if (m.contextWindow) limit.context = m.contextWindow;
          models[m.modelId] = { name: m.displayName, limit: limit, settings: opts, body: body,
            capabilities: { tools: m.capabilities.tools, input: m.capabilities.vision ? ['text', 'image'] : ['text'], output: ['text'], reasoning: { supported: m.capabilities.thinking } } };
        });
        out.providers[p.id] = { name: p.name, package: '@opencode/ai/providers/' + (p.protocol === 'anthropic' ? 'anthropic-compatible' : 'openai-compatible'), settings: settings, models: models };
        if (includeSecrets === true && Object.keys(p.customHeaders).length) out.providers[p.id].headers = cpClone(p.customHeaders);
        if (p.id === state.activeProviderId && p.model) out.model = p.id + '/' + p.model;
      });
      return JSON.stringify(out, null, 2);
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
  var nativeRequests = Object.create(null), nativeEventsInstalled = false;
  function nativeFetch(bridge, url, init, timeoutMs) {
    // A single dispatcher multiplexes concurrent requests. Late events after
    // cancellation/completion are ignored; never retry a native POST via fetch.
    if (!nativeEventsInstalled) {
      var previous = cpGlobal.__agyNativeHttpEvent;
      cpGlobal.__agyNativeHttpEvent = function (id, type, payload) {
        if (Object.prototype.hasOwnProperty.call(nativeRequests, id)) nativeRequests[id](type, payload);
        else if (typeof previous === 'function') previous(id, type, payload);
      };
      nativeEventsInstalled = true;
    }
    return new Promise(function (resolve, reject) {
      var id = cpId('cp-http'), opened = false, finished = false, streamController;
      function detach() {
        finished = true;
        delete nativeRequests[id];
        init.signal.removeEventListener('abort', onAbort);
      }
      function abortNative() {
        try { if (typeof bridge.abortRequest === 'function') bridge.abortRequest(cpGlobal.__AG_NATIVE_BRIDGE_TOKEN__ || '', id); } catch (_) { /* Local cleanup still runs. */ }
      }
      function fail(error) {
        if (finished) return;
        detach();
        if (streamController) streamController.error(error);
        reject(error);
        abortNative();
      }
      function onAbort() {
        var error = new Error('Request cancelled (aborted).'); error.name = 'AbortError'; fail(error);
      }
      var stream = new cpGlobal.ReadableStream({
        start: function (controller) { streamController = controller; },
        cancel: function () { if (!finished) { detach(); abortNative(); } }
      });
      nativeRequests[id] = function (type, payload) {
        if (finished) return;
        try {
          if (type === 'error') { fail(new Error(String(payload || 'Native HTTP request failed.'))); return; }
          if (type === 'open') {
            if (opened) throw new Error('Native HTTP response opened twice.');
            var response = new cpGlobal.Response(stream, { status: payload.status, statusText: payload.statusText || '', headers: payload.headers || {} });
            opened = true; resolve(response);
          } else if (type === 'chunk') {
            if (!opened) throw new Error('Native HTTP body arrived before response headers.');
            // Preserve raw UTF-8 bytes across native chunks. streamResponse's
            // streaming TextDecoder (and Response.text/json) handles split codepoints.
            var binary = cpGlobal.atob(payload), bytes = new Uint8Array(binary.length);
            for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
            streamController.enqueue(bytes);
          } else if (type === 'end') {
            if (!opened) throw new Error('Native HTTP request ended before response headers.');
            detach(); streamController.close();
          }
        } catch (error) { fail(error); }
      };
      init.signal.addEventListener('abort', onAbort, { once: true });
      if (init.signal.aborted) { onAbort(); return; }
      try {
        var requestHeaders = Object.create(null);
        init.headers.forEach(function (value, key) { requestHeaders[key] = value; });
        bridge.startRequest(cpGlobal.__AG_NATIVE_BRIDGE_TOKEN__ || '', id, JSON.stringify({ url: url, method: init.method, headers: requestHeaders, body: init.body || null, timeoutMs: timeoutMs }));
      } catch (error) { fail(error); }
    });
  }
  function safeError(profile, text) {
    var out = String(text || 'Provider request failed.');
    var secrets = [profile.apiKey, profile.customUserAgent];
    Object.keys(profile.customHeaders || {}).forEach(function (key) { secrets.push(profile.customHeaders[key]); });
    secrets.forEach(function (secret) { if (secret && secret.length > 3) out = out.split(secret).join('[redacted]'); });
    return out.slice(0, 700);
  }
  function headers(profile, post) {
    var h = new Headers({ Accept: post ? 'text/event-stream, application/json' : 'application/json' });
    h.set('User-Agent', cpUserAgent(profile));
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
    var bridge = cpGlobal.AgyNativeHttp;
    var useNative = !!bridge && typeof bridge.startRequest === 'function' && !!cpGlobal.__AG_NATIVE_BRIDGE_TOKEN__;
    if (!useNative && typeof cpGlobal.fetch !== 'function') throw new Error('This WebView does not support fetch.');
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
      var init = {
        method: body ? 'POST' : 'GET', headers: headers(profile, !!body),
        body: body ? JSON.stringify(body) : undefined, signal: controller.signal,
        credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer'
      };
      var response = await (useNative ? nativeFetch(bridge, profile.baseUrl + path, init, timeoutMs) : cpGlobal.fetch(profile.baseUrl + path, init));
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
        if (/failed to fetch|networkerror|network request failed|load failed/i.test(text)) text += useNative ? ' Check the URL, TLS certificate and Android network access.' : ' Check the URL, TLS certificate, CORS permissions and Android network access. HTTP endpoints may be blocked by mixed-content rules.';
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
    if (opts.agentMode) {
      var mode = cpStore.agentModes().filter(function (m) { return m.id === opts.agentMode; })[0];
      if (!mode) throw new Error('Unknown agent mode.');
      system = [mode.systemPrompt, system].filter(Boolean).join('\n\n');
    }
    var items = messages.map(function (m) {
      if (!m || !/^(system|developer|user|assistant)$/.test(m.role)) throw new Error('Supported message roles: system, developer, user, assistant.');
      return { role: m.role, content: textContent(m.content) };
    });
    var modelId = cpText(opts.model || profile.model, 500).trim();
    if (!modelId) throw new Error('Choose a model ID in Providers before sending a message.');
    var model = cpSelectedModel(profile, modelId);
    var body = { model: modelId, stream: opts.stream !== false && model.capabilities.streaming };
    if (!body.model) throw new Error('Choose a model ID in Providers before sending a message.');
    body.max_tokens = cpNumber(opts.maxOutputTokens === undefined ? opts.maxTokens : opts.maxOutputTokens, model.maxOutputTokens, 1, 1000000, true, 'Max tokens');
    var temperature = cpNumber(opts.temperature, model.temperature, 0, profile.protocol === 'anthropic' ? 1 : 2, false, 'Temperature');
    if (temperature !== null) body.temperature = temperature;
    var topP = cpNumber(opts.topP, model.topP, 0, 1, false, 'Top P');
    if (topP !== null) body.top_p = topP;
    var effort = opts.reasoningEffort === undefined ? model.reasoningEffort : opts.reasoningEffort;
    if (cpEfforts.indexOf(effort) < 0) throw new Error('Invalid reasoning effort.');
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
      if (model.capabilities.thinking && effort !== 'none') {
        var budgets = { low: 1024, medium: 4096, high: 8192, xhigh: 16384 };
        var budget = cpNumber(opts.thinkingBudget, model.thinkingBudget, 0, 1000000, true, 'Thinking budget');
        if (budget === null) budget = Math.min(budgets[effort], body.max_tokens - 1);
        body.thinking = { type: 'enabled', budget_tokens: budget };
      }
    } else {
      body.messages = system ? [{ role: 'system', content: system }].concat(items) : items;
      ['frequencyPenalty', 'presencePenalty'].forEach(function (key) {
        var val = cpNumber(opts[key], model[key], -2, 2, false, key);
        if (val !== null) body[key === 'frequencyPenalty' ? 'frequency_penalty' : 'presence_penalty'] = val;
      });
      if (model.capabilities.thinking && effort !== 'none') body.reasoning_effort = effort;
      // Official reasoning models reject the legacy max_tokens field.
      if (new URL(profile.baseUrl).hostname === 'api.openai.com' && /^(?:o\d|gpt-[5-9])/.test(modelId)) {
        body.max_completion_tokens = body.max_tokens; delete body.max_tokens;
      }
      if (body.stream) body.stream_options = { include_usage: true };
    }
    if (!items.some(function (m) { return m.role === 'user'; })) throw new Error('At least one user message is required.');
    var extra = cpMerge(model.extraBody, cpJsonObject(opts.extraBody));
    // Routing, transcript and streaming are owned by this client, not extraBody.
    ['model', 'messages', 'system', 'stream'].forEach(function (key) { if (Object.prototype.hasOwnProperty.call(extra, key)) throw new Error('extraBody cannot override ' + key + '; use the matching chat option.'); });
    body = cpMerge(body, extra);
    if (profile.protocol === 'openai' && Object.prototype.hasOwnProperty.call(extra, 'max_completion_tokens')) delete body.max_tokens;
    else if (profile.protocol === 'openai' && Object.prototype.hasOwnProperty.call(extra, 'max_tokens')) delete body.max_completion_tokens;
    if (profile.protocol === 'anthropic') {
      if (body.thinking && body.thinking.type !== 'enabled') delete body.thinking.budget_tokens;
      if (body.thinking && (body.thinking.type === 'enabled' || body.thinking.type === 'adaptive')) {
        delete body.temperature; delete body.top_p; delete body.top_k;
      }
      if (body.thinking && body.thinking.type === 'enabled') {
        var n = body.thinking.budget_tokens;
        if (!Number.isInteger(n) || n < 1024 || n >= body.max_tokens) throw new Error('Anthropic thinking budget must be at least 1024 and below max output tokens.');
      }
    }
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
      var startedAt = Date.now(), firstTokenAt = null;
      var result = { content: '', reasoning: '', model: body.model, providerId: profile.id, usage: null, finishReason: null, latencyMs: null, tokensPerSecond: null };
      var terminal = false;
      function stamp() { if (firstTokenAt === null) firstTokenAt = Date.now(); }
      function append(text) {
        if (!text || typeof text !== 'string') return;
        stamp();
        result.content += text;
        if (result.content.length > 2000000) throw new Error('Provider response exceeds the 2 MB safety limit.');
        if (typeof opts.onToken === 'function') opts.onToken(text, result.content);
      }
      function appendReasoning(text) {
        if (!text || typeof text !== 'string') return;
        stamp(); result.reasoning += text;
        if (result.reasoning.length > 2000000) throw new Error('Provider reasoning exceeds the 2 MB safety limit.');
        if (typeof opts.onReasoning === 'function') opts.onReasoning(text, result.reasoning);
      }
      function reasoning(delta) {
        // Providers sometimes send both a summary and details for the same tokens.
        var text = delta.reasoning_content || delta.reasoning || delta.reasoning_text || delta.thinking;
        if (typeof text === 'string') appendReasoning(text);
        else if (Array.isArray(delta.reasoning_details)) delta.reasoning_details.forEach(function (item) {
          if (item && (item.type === 'reasoning.text' || item.type === 'reasoning.summary')) appendReasoning(item.text || item.summary);
        });
      }
      function block(item) {
        if (!item) return;
        if (item.type === 'text' || item.type === 'output_text') append(item.text);
        if (item.type === 'thinking') appendReasoning(item.thinking);
        if (item.type === 'tool_use') throw new Error('This text chat has no tool runner. Disable tools / tool_choice in extraBody or use the main agent.');
      }
      function hasTools(message) { return (Array.isArray(message.tool_calls) ? message.tool_calls.length > 0 : !!message.tool_calls) || !!message.function_call; }
      function consume(event, data) {
        if (data.trim() === '[DONE]') { terminal = true; return false; }
        var json;
        try { json = JSON.parse(data); } catch (e) { throw new Error('Invalid JSON in provider stream event.'); }
        if (!json || typeof json !== 'object') throw new Error('Invalid provider stream event.');
        if (event === 'error' || json.error || json.type === 'error') throw new Error(safeError(profile, (json.error && (json.error.message || json.error)) || json.message || 'Provider stream error.'));
        if (json.model) result.model = json.model;
        if (json.usage) result.usage = Object.assign({}, result.usage || {}, json.usage);
        if (/^response\.(reasoning_summary_text|reasoning_text)\.delta$/.test(json.type)) appendReasoning(json.delta);
        if (json.type === 'response.output_text.delta') append(json.delta);
        if (json.type === 'response.failed' || json.type === 'response.incomplete') throw new Error('Provider response failed or was incomplete.');
        if (json.type === 'response.completed') {
          if (json.response && json.response.usage) result.usage = json.response.usage;
          terminal = true; return false;
        }
        if (profile.protocol === 'anthropic') {
          if (json.type === 'message_start' && json.message) {
            if (json.message.model) result.model = json.message.model;
            if (json.message.usage) result.usage = Object.assign({}, result.usage || {}, json.message.usage);
          }
          if (json.type === 'content_block_start') block(json.content_block);
          if (json.type === 'content_block_delta' && json.delta && json.delta.type === 'text_delta') append(json.delta.text);
          if (json.type === 'content_block_delta' && json.delta && json.delta.type === 'thinking_delta') appendReasoning(json.delta.thinking);
          if (json.type === 'message_delta' && json.delta) result.finishReason = json.delta.stop_reason || result.finishReason;
          if (json.type === 'message_stop') { terminal = true; return false; }
        } else if (Array.isArray(json.choices) && json.choices[0]) {
          var choice = json.choices[0];
          var delta = choice.delta || choice.message || {};
          reasoning(delta);
          if (hasTools(delta)) throw new Error('This text chat has no tool runner. Disable tools / tool_choice in extraBody or use the main agent.');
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
            json.content.forEach(block);
            result.finishReason = json.stop_reason || null;
          } else if (Array.isArray(json.choices) && json.choices[0]) {
            var choice = json.choices[0];
            if (choice.message) {
              reasoning(choice.message);
              if (hasTools(choice.message)) throw new Error('This text chat has no tool runner. Use the main agent for tool execution.');
            }
            append(textContent((choice.message && (choice.message.content || choice.message.refusal)) || ''));
            result.finishReason = choice.finish_reason || null;
          } else throw new Error('The provider returned an unsupported chat response. Check the selected protocol.');
        }
        result.durationMs = Math.max(1, Date.now() - startedAt);
        result.latencyMs = Math.max(0, (firstTokenAt === null ? Date.now() : firstTokenAt) - startedAt);
        var completion = result.usage && (result.usage.completion_tokens === undefined ? result.usage.output_tokens : result.usage.completion_tokens);
        if (typeof completion === 'number' && isFinite(completion) && completion >= 0) result.tokensPerSecond = Math.round(completion / (result.durationMs / 1000) * 10) / 10;
        if (typeof opts.onUsage === 'function' && result.usage) opts.onUsage(cpClone(result.usage));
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
  var editingModelId = '', reasoningOpen = Object.create(null), transferFormat = 'native';
  var agentPromptDirty = false;
  var modelFields = ['displayName', 'contextWindow', 'reasoningEffort', 'thinkingBudget', 'temperature', 'topP', 'frequencyPenalty', 'presencePenalty'];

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
    fillOptions(field('fetchedModel'), models.map(function (m) { return { id: m.modelId, name: m.displayName === m.modelId ? m.modelId : m.displayName + ' (' + m.modelId + ')' }; }), editingModelId, models.length ? 'Choose a catalog model…' : 'Fetch Models or add a model');
    refs.models.replaceChildren();
    models.forEach(function (m) { var option = cpElement('option'); option.value = m.modelId; refs.models.appendChild(option); });
  }
  function fillModel(model) {
    editingModelId = model ? model.modelId : '';
    var m = model || cpNormalizeModel({ modelId: 'new-model' }, draft);
    field('model').value = model ? m.modelId : '';
    modelFields.forEach(function (key) { field(key).value = m[key] == null ? '' : m[key]; });
    field('maxTokens').value = m.maxOutputTokens;
    field('extraBody').value = JSON.stringify(m.extraBody, null, 2);
    ['streaming', 'thinking', 'vision', 'tools'].forEach(function (key) { field('cap-' + key).checked = m.capabilities[key]; });
  }
  function loadDraft(profile) {
    if (formRequest) { formRequest.abort(); formRequest = null; }
    formRevision++;
    draft = cpClone(profile); dirty = false;
    ['name', 'baseUrl', 'apiKey', 'protocol', 'systemPrompt', 'clientIdentity', 'customUserAgent'].forEach(function (name) { field(name).value = draft[name] == null ? '' : draft[name]; });
    updateIdentity();
    fillModel(draft.model ? cpSelectedModel(draft) : null);
    field('customHeaders').value = JSON.stringify(draft.customHeaders || {}, null, 2);
    field('temperature').max = draft.protocol === 'anthropic' ? '1' : '2';
    field('apiKey').type = 'password'; action('reveal-key').textContent = 'Show';
    modelOptions(); refresh(); status('', 'info', true);
    action('fetch-models').disabled = busy;
    action('test').disabled = busy;
  }
  function readDraft() {
    var next = cpClone(draft);
    ['name', 'baseUrl', 'apiKey', 'protocol', 'systemPrompt', 'customHeaders', 'clientIdentity', 'customUserAgent'].forEach(function (name) { next[name] = field(name).value; });
    var id = field('model').value.trim();
    if (id) {
      var m = { modelId: id, maxOutputTokens: field('maxTokens').value, extraBody: field('extraBody').value, capabilities: {} };
      modelFields.forEach(function (key) { m[key] = field(key).value; });
      ['streaming', 'thinking', 'vision', 'tools'].forEach(function (key) { m.capabilities[key] = field('cap-' + key).checked; });
      var index = next.models.map(function (model) { return model.modelId; }).indexOf(editingModelId);
      if (index < 0) next.models.push(m); else next.models[index] = m;
      next.model = id;
    } else if (editingModelId) throw new Error('Model ID is required. Use Remove model to delete it.');
    return cpNormalizeProfile(next);
  }
  function updateIdentity() {
    var custom = field('clientIdentity').value === 'custom';
    find('custom-user-agent').hidden = !custom;
    field('customUserAgent').required = custom;
    field('customUserAgent').disabled = !custom || busy;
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
    var model = active && active.model ? cpSelectedModel(active) : null;
    refs.providerLabel.textContent = model ? model.displayName : (active ? active.name : 'Choose a model');
    refs.modelPicker.title = active ? active.name + (active.model ? ': ' + active.model : '') : 'Connect a provider in Settings';
    fillOptions(refs.quickModel, active ? active.models.map(function (m) { return { id: m.modelId, name: m.displayName }; }) : [], active && active.model, active && active.models.length ? undefined : 'No models');
    refs.quickModel.disabled = busy || !active || !active.models.length;
    refs.effortLabel.textContent = model ? ({ none: 'off', medium: 'med' }[model.reasoningEffort] || model.reasoningEffort) : 'off';
    root.querySelectorAll('[data-cp-effort]').forEach(function (button) {
      button.setAttribute('aria-pressed', String(!!model && model.reasoningEffort === button.dataset.cpEffort));
      button.disabled = busy || !model || !model.capabilities.thinking;
    });
    var mode = cpStore.agentMode();
    fillOptions(refs.agentMode, cpStore.agentModes(), mode.id);
    refs.modelInfo.textContent = model ? (model.contextWindow ? model.contextWindow.toLocaleString() + ' context, ' : '') + model.maxOutputTokens.toLocaleString() + ' max output' + (model.capabilities.thinking ? '' : ', thinking disabled') : 'Configure a model in Settings';
    if (draft && !dirty) {
      var savedDraft = cpStore.get(draft.id);
      if (savedDraft) { draft = savedDraft; fillModel(draft.model ? cpSelectedModel(draft) : null); modelOptions(); }
    }
    if (refs.agentPrompt.dataset.mode !== mode.id || !agentPromptDirty) { refs.agentPrompt.value = mode.systemPrompt; refs.agentPrompt.dataset.mode = mode.id; agentPromptDirty = false; }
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
    var author = cpElement('div', 'agy-cp-message-author');
    author.appendChild(cpElement('span', '', message.role === 'user' ? 'You' : 'Assistant'));
    if (message.model) { var modelName = cpElement('span', 'agy-cp-message-model', message.model); modelName.title = message.agentMode || ''; author.appendChild(modelName); }
    heading.appendChild(author);
    var copy = cpElement('button', 'agy-cp-copy', 'Copy'); copy.type = 'button';
    copy.setAttribute('aria-label', 'Copy ' + (message.role === 'user' ? 'message' : 'response'));
    copy.addEventListener('click', function () { cpCopyText(message.content, copy); }); heading.appendChild(copy);
    article.appendChild(heading);
    if (message.reasoning) {
      var details = cpElement('details', 'agy-cp-reasoning');
      var key = conversation ? conversation.id + ':' + conversation.messages.indexOf(message) : '';
      details.open = !!reasoningOpen[key];
      details.addEventListener('toggle', function () { reasoningOpen[key] = details.open; });
      details.appendChild(cpElement('summary', '', 'Reasoning'));
      details.appendChild(cpElement('div', 'agy-cp-reasoning-text', message.reasoning));
      article.appendChild(details);
    }
    var body = cpElement('div', 'agy-cp-markdown');
    if (message.content) {
      if (message.role === 'assistant') cpRenderMarkdown(body, message.content);
      else body.textContent = message.content;
    } else body.textContent = busy ? 'Thinking…' : 'No response received.';
    article.appendChild(body);
    if (message.usage) {
      var input = message.usage.prompt_tokens === undefined ? message.usage.input_tokens : message.usage.prompt_tokens;
      var output = message.usage.completion_tokens === undefined ? message.usage.output_tokens : message.usage.completion_tokens;
      var stats = [];
      if (typeof input === 'number') stats.push(input.toLocaleString() + ' prompt');
      if (typeof output === 'number') stats.push(output.toLocaleString() + ' completion');
      if (typeof message.tokensPerSecond === 'number') stats.push(message.tokensPerSecond.toFixed(1) + ' tok/s');
      if (typeof message.latencyMs === 'number') stats.push(message.latencyMs + ' ms latency');
      var metrics = cpElement('small', 'agy-cp-metrics');
      stats.forEach(function (text) { metrics.appendChild(cpElement('span', '', text)); });
      article.appendChild(metrics);
    }
    if (message.incomplete && !busy) article.appendChild(cpElement('small', 'agy-cp-hint', 'Incomplete response. Not included in subsequent requests.'));
    return article;
  }
  function renderMessages() {
    if (!root) return;
    var nearBottom = refs.messages.scrollHeight - refs.messages.scrollTop - refs.messages.clientHeight < 110;
    refs.messages.replaceChildren();
    if (!conversation || !conversation.messages.length) {
      var empty = cpElement('div', 'agy-cp-empty');
      var active = cpStore.active();
      empty.appendChild(cpElement('h3', '', active && active.model ? 'What are you working on?' : 'Connect your model'));
      empty.appendChild(cpElement('p', '', active && active.model ? 'Ask a question or paste code to begin.' : 'Add a provider in Settings to start a conversation.'));
      if (!active || !active.model) {
        var setup = cpElement('button', 'agy-cp-button', 'Open Settings'); setup.type = 'button';
        setup.addEventListener('click', function () { selectTab('providers'); }); empty.appendChild(setup);
      }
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
    updateIdentity();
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
    var assistant = { role: 'assistant', content: '', reasoning: '', model: provider.model, agentMode: cpStore.agentMode().id, incomplete: true };
    conversation.messages.push(assistant);
    refs.prompt.value = ''; resizePrompt();
    aborter = new AbortController(); setBusy(true); renderMessages();
    status('Connecting to ' + provider.name + '…');
    persistConversation();
    try {
      var result = await cpClient.chat(outgoing, {
        provider: provider, signal: aborter.signal, agentMode: assistant.agentMode,
        onReasoning: function (_token, all) { status('Thinking with ' + provider.name + '…'); assistant.reasoning = all; scheduleMessage(); },
        onToken: function (_token, all) { if (!assistant.content) status('Receiving from ' + provider.name + '…'); assistant.content = all; scheduleMessage(); }
      });
      assistant.content = result.content; assistant.incomplete = false;
      assistant.reasoning = result.reasoning; assistant.model = result.model;
      assistant.usage = result.usage; assistant.latencyMs = result.latencyMs; assistant.tokensPerSecond = result.tokensPerSecond;
      status('Response complete.', 'success');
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
    refs.modelPicker.open = false;
    refs.effortPicker.open = false;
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
        draft = p;
        models.forEach(function (id) { if (draft.models.length < 2000 && !draft.models.some(function (m) { return m.modelId === id; })) draft.models.push(cpNormalizeModel(id, draft)); });
        if (!draft.model && draft.models.length) draft.model = draft.models[0].modelId;
        fillModel(draft.model ? cpSelectedModel(draft) : null); dirty = true;
        modelOptions();
        status(models.length ? models.length + ' models loaded. Save to keep this list.' : 'Connected, but no models were listed. Enter a model ID manually.', models.length ? 'success' : 'info', true);
      } else {
        var result = await cpClient.testConnection(p, { signal: request.signal });
        if (revision !== formRevision) return;
        status(result.ok ? 'OK, ' + result.latencyMs + ' ms, ' + result.modelCount + ' models (GET /models)' : 'Error after ' + result.latencyMs + ' ms: ' + result.error, result.ok ? 'success' : 'error', true);
      }
    } catch (e) { if (revision === formRevision) status(e.message, 'error', true); }
    finally {
      if (revision === formRevision) { formRequest = null; action('fetch-models').disabled = busy; action('test').disabled = busy; }
    }
  }
  function exportConfig(format) {
    var include = refs.includeSecrets.checked;
    if (include && !cpGlobal.confirm('This export will contain API keys and custom headers in plain text. Continue?')) return;
    transferFormat = format === 'opencode' ? 'opencode' : 'native';
    refs.transfer.value = transferFormat === 'opencode' ? cpStore.exportOpenCode(include) : cpStore.exportConfig(include);
    refs.transferDetails.open = true;
    status(include ? 'Export prepared with secrets. Keep it private.' : 'Export prepared without API keys or custom headers.', 'success', true);
  }
  function importConfig(text, format) {
    if (busy || !discardDraft()) return;
    if (!cpGlobal.confirm('Replace all saved provider profiles with this configuration? Conversation history is kept on this device.')) return;
    safely(function () {
      if (format === 'opencode') cpStore.importOpenCode(text); else cpStore.importConfig(text);
      agentPromptDirty = false;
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
    var focusable = Array.prototype.filter.call(root.querySelectorAll('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), a[href], summary, [tabindex="0"]'), function (node) {
      return !node.closest('[hidden]') && !node.classList.contains('agy-cp-copy-buffer') && (node.tagName === 'SUMMARY' || !node.closest('details') || node.closest('details').open);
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
      '<header class="agy-cp-header"><h2 id="agy-cp-title" class="agy-cp-sr">Custom AI</h2>' +
      '<details id="agy-cp-model-picker" class="agy-cp-model-picker"><summary aria-label="Choose model and provider"><span id="agy-cp-provider-label">Choose a model</span></summary>' +
      '<div class="agy-cp-model-popover"><label for="agy-cp-active">Provider</label><select id="agy-cp-active" data-cp-lock></select><label for="agy-cp-quick-model">Model</label><select id="agy-cp-quick-model" data-cp-lock></select><p class="agy-cp-hint" id="agy-cp-model-info"></p></div></details>' +
      '<div class="agy-cp-nav" role="tablist" aria-label="Custom AI views"><button type="button" id="agy-cp-tab-chat" role="tab" data-cp-tab="chat" aria-controls="agy-cp-chat-panel" aria-selected="true">Chat</button><button type="button" id="agy-cp-tab-providers" role="tab" data-cp-tab="providers" aria-controls="agy-cp-providers-panel" aria-selected="false" tabindex="-1">Settings</button></div>' +
      '<button type="button" class="agy-cp-close" data-cp-action="close" aria-label="Close custom AI">×</button></header>' +
      '<div id="agy-cp-chat-panel" class="agy-cp-chat-panel" role="tabpanel" aria-labelledby="agy-cp-tab-chat">' +
      '<div class="agy-cp-mode-toolbar"><details id="agy-cp-effort-picker" class="agy-cp-effort-picker"><summary>Reasoning <span id="agy-cp-effort-label">off</span></summary>' +
      '<div class="agy-cp-efforts" role="group" aria-label="Reasoning effort"><button type="button" data-cp-effort="none" data-cp-lock aria-label="Reasoning off">off</button><button type="button" data-cp-effort="low" data-cp-lock>low</button><button type="button" data-cp-effort="medium" data-cp-lock aria-label="Medium reasoning">med</button><button type="button" data-cp-effort="high" data-cp-lock>high</button><button type="button" data-cp-effort="xhigh" data-cp-lock aria-label="Extra high reasoning">xhigh</button></div></details>' +
      '<label class="agy-cp-sr" for="agy-cp-agent-mode">Mode</label><select id="agy-cp-agent-mode" title="Mode" data-cp-lock></select><button type="button" class="agy-cp-text-button agy-cp-new" data-cp-action="new-chat" data-cp-lock>+ New</button></div>' +
      '<div id="agy-cp-messages" class="agy-cp-messages" role="log" aria-label="Conversation" aria-live="off"></div>' +
      '<div id="agy-cp-status" class="agy-cp-status agy-cp-chat-status" role="status" aria-live="polite"></div>' +
      '<form id="agy-cp-chat-form" class="agy-cp-composer"><label class="agy-cp-sr" for="agy-cp-prompt">Message</label><div class="agy-cp-prompt-row"><textarea id="agy-cp-prompt" rows="1" maxlength="100000" placeholder="Message…" title="Enter to send, Shift+Enter for a new line"></textarea><button id="agy-cp-send" class="agy-cp-button agy-cp-primary" type="submit" aria-label="Send message">Send</button></div></form></div>' +
      '<div id="agy-cp-providers-panel" class="agy-cp-providers-panel" role="tabpanel" aria-labelledby="agy-cp-tab-providers" hidden>' +
      '<div class="agy-cp-template-row"><label for="agy-cp-template">Quick template</label><select id="agy-cp-template" data-cp-lock></select><button type="button" class="agy-cp-button" data-cp-action="add-profile" data-cp-lock>Add profile</button></div>' +
      '<div class="agy-cp-profile-row"><label class="agy-cp-sr" for="agy-cp-profiles">Saved profiles</label><select id="agy-cp-profiles" data-cp-lock></select><button type="button" class="agy-cp-text-button" data-cp-action="activate" data-cp-lock>Use in chat</button><button type="button" class="agy-cp-text-button agy-cp-danger" data-cp-action="delete-provider" data-cp-lock>Delete</button></div>' +
      '<form id="agy-cp-profile-form" class="agy-cp-profile-form" autocomplete="off">' +
      '<div class="agy-cp-form-grid"><label>Profile name<input name="name" maxlength="120" required data-cp-lock></label><label>Protocol<select name="protocol" data-cp-lock><option value="openai">OpenAI compatible</option><option value="anthropic">Anthropic compatible</option></select></label>' +
      '<label class="agy-cp-full">Client identity<select name="clientIdentity" data-cp-lock><option value="opencode">OpenCode</option><option value="claude-code">Claude Code</option><option value="codex">Codex</option><option value="cursor">Cursor</option><option value="custom">Custom</option></select><span class="agy-cp-hint">Sets User-Agent for native requests. Custom headers take priority.</span></label>' +
      '<label id="agy-cp-custom-user-agent" class="agy-cp-full" hidden>Custom User-Agent<input name="customUserAgent" maxlength="1000" placeholder="MyCodingClient/1.0" spellcheck="false" autocapitalize="none" data-cp-lock></label>' +
      '<label class="agy-cp-full">Base URL<input name="baseUrl" type="url" required placeholder="https://api.example.com/v1" spellcheck="false" autocapitalize="none" data-cp-lock></label>' +
      '<label class="agy-cp-full">API key <span class="agy-cp-hint">Optional for local servers</span><span class="agy-cp-key-row"><input name="apiKey" type="password" autocomplete="new-password" autocapitalize="none" spellcheck="false" data-cp-lock><button type="button" class="agy-cp-text-button" data-cp-action="reveal-key">Show</button></span></label>' +
      '<div class="agy-cp-catalog-title agy-cp-full"><h3>Model catalog</h3><p class="agy-cp-hint">Each model keeps its own limits, reasoning and request options. Saving selects the edited model.</p></div>' +
      '<label class="agy-cp-full">Catalog model<select name="fetchedModel" data-cp-lock></select></label>' +
      '<div class="agy-cp-full agy-cp-catalog-actions"><button type="button" class="agy-cp-text-button" data-cp-action="add-model" data-cp-lock>+ Add model</button><button type="button" class="agy-cp-text-button agy-cp-danger" data-cp-action="remove-model" data-cp-lock>Remove model</button></div>' +
      '<label>Model ID<input name="model" list="agy-cp-models" placeholder="Exact API model ID" maxlength="500" spellcheck="false" autocapitalize="none" data-cp-lock><datalist id="agy-cp-models"></datalist></label><label>Display name<input name="displayName" maxlength="500" placeholder="Friendly model name" data-cp-lock></label>' +
      '<label>Context window<input name="contextWindow" type="number" min="1" max="100000000" step="1" placeholder="Unknown / provider default" data-cp-lock></label><label>Max output tokens<input name="maxTokens" type="number" min="1" max="1000000" step="1" required data-cp-lock></label>' +
      '<label>Reasoning effort<select name="reasoningEffort" data-cp-lock><option value="none">None / provider default</option><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option><option value="xhigh">Extra high</option></select></label><label>Thinking budget (tokens)<input name="thinkingBudget" type="number" min="0" max="1000000" step="1" placeholder="Auto from effort (Anthropic ≥1024)" data-cp-lock></label>' +
      '<label>Temperature<input name="temperature" type="number" min="0" max="2" step="0.01" placeholder="Provider default" data-cp-lock></label><label>Top P<input name="topP" type="number" min="0" max="1" step="0.01" placeholder="Provider default" data-cp-lock></label>' +
      '<label>Frequency penalty<input name="frequencyPenalty" type="number" min="-2" max="2" step="0.01" placeholder="OpenAI-compatible only" data-cp-lock></label><label>Presence penalty<input name="presencePenalty" type="number" min="-2" max="2" step="0.01" placeholder="OpenAI-compatible only" data-cp-lock></label>' +
      '<fieldset class="agy-cp-full agy-cp-capabilities"><legend>Model capabilities</legend><label class="agy-cp-check"><input type="checkbox" name="cap-streaming" data-cp-lock>Streaming</label><label class="agy-cp-check"><input type="checkbox" name="cap-thinking" data-cp-lock>Thinking</label><label class="agy-cp-check"><input type="checkbox" name="cap-vision" data-cp-lock>Vision</label><label class="agy-cp-check"><input type="checkbox" name="cap-tools" data-cp-lock>Tools</label><p class="agy-cp-hint">Declare only features supported by your model. Vision/tools are catalog metadata; this drawer sends text only and does not execute tool calls. Context window is metadata, not automatic truncation.</p></fieldset>' +
      '<label class="agy-cp-full">Extra request body (JSON)<textarea name="extraBody" class="agy-cp-mono" rows="4" maxlength="100000" spellcheck="false" placeholder=\'{"provider":{"order":["provider-name"]},"options":{"num_ctx":128000}}\' data-cp-lock></textarea><span class="agy-cp-hint">Deep-merged last; arrays replace. model/messages/system/stream are reserved. Anthropic manual thinking requires a budget below max output; for adaptive-only models use {"thinking":{"type":"adaptive"},"output_config":{"effort":"high"}}. Sampling is omitted while thinking. Off omits mapped reasoning (provider default); extraBody overrides still apply.</span></label>' +
      '<label class="agy-cp-full">System prompt<textarea name="systemPrompt" rows="3" maxlength="100000" placeholder="Optional instructions for this provider" data-cp-lock></textarea></label>' +
      '<label class="agy-cp-full">Custom headers (JSON)<textarea name="customHeaders" class="agy-cp-mono" rows="3" spellcheck="false" placeholder=\'{"X-Custom-Header":"value"}\' data-cp-lock></textarea></label></div>' +
      '<div class="agy-cp-form-actions"><button type="submit" class="agy-cp-button agy-cp-primary" data-cp-lock>Save profile</button><button type="button" class="agy-cp-button" data-cp-action="fetch-models" data-cp-lock>Fetch Models</button><button type="button" class="agy-cp-button" data-cp-action="test" data-cp-lock>Test</button></div></form>' +
      '<div id="agy-cp-provider-status" class="agy-cp-status" role="status" aria-live="polite"></div>' +
      '<p class="agy-cp-hint">Test checks GET /models only; it does not generate a paid completion. A provider without model discovery can still chat with a manually entered model ID. Android uses the native HTTP bridge when available. Browser fallback requires provider CORS support; HTTPS pages may block local HTTP.</p>' +
      '<details class="agy-cp-settings-section"><summary>Conversation history</summary><div class="agy-cp-history-row"><label class="agy-cp-sr" for="agy-cp-history">Conversation history</label><select id="agy-cp-history" data-cp-lock></select><button type="button" class="agy-cp-text-button agy-cp-danger" data-cp-action="delete-chat" data-cp-lock>Delete chat</button></div></details>' +
      '<details class="agy-cp-agent-editor agy-cp-settings-section"><summary>Edit mode system prompt</summary><label for="agy-cp-agent-prompt" class="agy-cp-hint">Saved per mode. Instruction presets do not execute tools.</label><textarea id="agy-cp-agent-prompt" rows="3" maxlength="100000" data-cp-lock></textarea><button type="button" class="agy-cp-text-button" data-cp-action="save-agent-prompt" data-cp-lock>Save mode prompt</button></details>' +
      '<details id="agy-cp-transfer-details" class="agy-cp-transfer agy-cp-settings-section"><summary>Import / export</summary><p class="agy-cp-hint">Imports replace saved profiles, not history. Supports legacy provider/options and native providers/settings JSON. Environment/file references cannot resolve in this browser: enter keys manually. Other OpenCode agents, permissions and tools are not imported. Custom extraBody can contain secrets: review every export.</p><label class="agy-cp-check"><input id="agy-cp-include-secrets" type="checkbox">Include API keys and custom headers (sensitive)</label><div class="agy-cp-form-actions"><button type="button" class="agy-cp-button" data-cp-action="export" data-cp-lock>Export JSON</button><button type="button" class="agy-cp-button" data-cp-action="export-opencode" data-cp-lock>Export opencode.json</button><button type="button" class="agy-cp-button" data-cp-action="choose-file" data-cp-lock>Open JSON file</button><input id="agy-cp-import-file" type="file" accept="application/json,.json" hidden></div><label for="agy-cp-transfer">Configuration JSON</label><textarea id="agy-cp-transfer" class="agy-cp-mono" rows="6" spellcheck="false" placeholder="Export appears here, or paste opencode.json or native configuration." data-cp-lock></textarea><div class="agy-cp-form-actions"><button type="button" class="agy-cp-button" data-cp-action="copy-config">Copy JSON</button><button type="button" class="agy-cp-button" data-cp-action="download">Download JSON</button><button type="button" class="agy-cp-button" data-cp-action="import" data-cp-lock>Import JSON</button><button type="button" class="agy-cp-button" data-cp-action="import-opencode" data-cp-lock>Import from opencode.json</button></div></details>' +
      '<p class="agy-cp-privacy">Keys, custom headers and conversations are stored in this WebView’s localStorage. Other scripts running here can read them. Do not use untrusted extensions or share exports containing secrets.</p></div></section>';
    cpDoc.body.appendChild(root);
    refs = {
      active: find('active'), quickModel: find('quick-model'), modelPicker: find('model-picker'), effortPicker: find('effort-picker'), effortLabel: find('effort-label'), agentMode: find('agent-mode'), agentPrompt: find('agent-prompt'), modelInfo: find('model-info'), profiles: find('profiles'), history: find('history'), messages: find('messages'),
      prompt: find('prompt'), send: find('send'), status: find('status'), providerStatus: find('provider-status'),
      providerLabel: find('provider-label'), form: find('profile-form'), models: find('models'), template: find('template'),
      chatPanel: find('chat-panel'), providersPanel: find('providers-panel'), transfer: find('transfer'),
      transferDetails: find('transfer-details'), includeSecrets: find('include-secrets'), file: find('import-file')
    };
    fillOptions(refs.template, cpStore.templates(), 'openai');
    loadDraft(cpStore.active() || cpStore.create('openai'));
    root.addEventListener('click', function (event) {
      var button = event.target.closest('[data-cp-action]');
      var effort = event.target.closest('[data-cp-effort]');
      if (!event.target.closest('.agy-cp-model-picker')) refs.modelPicker.open = false;
      if (!event.target.closest('.agy-cp-effort-picker')) refs.effortPicker.open = false;
      if (effort && !effort.disabled && !busy) safely(function () { var active = cpStore.active(); cpStore.setReasoning(active.id, effort.dataset.cpEffort); refs.effortPicker.open = false; refs.effortPicker.querySelector('summary').focus(); status('Reasoning set to ' + effort.textContent + '. Provider support is required.'); });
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
      else if (name === 'export-opencode') exportConfig('opencode');
      else if (name === 'import') importConfig(refs.transfer.value);
      else if (name === 'import-opencode') importConfig(refs.transfer.value, 'opencode');
      else if (name === 'save-agent-prompt') safely(function () { cpStore.saveAgentPrompt(refs.agentMode.value, refs.agentPrompt.value); agentPromptDirty = false; status('Mode prompt saved.', 'success', true); });
      else if (name === 'add-model') safely(function () {
        draft = readDraft(); fillModel(null); modelOptions(); dirty = true; field('model').focus();
        status('Enter the new model ID and options, then Save profile.', 'info', true);
      });
      else if (name === 'remove-model') safely(function () {
        draft.models = draft.models.filter(function (m) { return m.modelId !== editingModelId; });
        draft.model = draft.models[0] ? draft.models[0].modelId : '';
        fillModel(draft.models[0] || null); modelOptions(); dirty = true;
        status('Model removed from draft. Save profile to apply.', 'info', true);
      });
      else if (name === 'choose-file') refs.file.click();
      else if (name === 'copy-config') cpCopyText(refs.transfer.value, button);
      else if (name === 'download') safely(function () {
        if (!refs.transfer.value.trim()) { exportConfig(); return; }
        if (transferUrl) cpGlobal.URL.revokeObjectURL(transferUrl);
        transferUrl = cpGlobal.URL.createObjectURL(new Blob([refs.transfer.value], { type: 'application/json' }));
        var link = cpElement('a'); link.href = transferUrl; link.download = transferFormat === 'opencode' ? 'opencode.json' : 'agy-custom-providers.json'; root.appendChild(link); link.click(); link.remove();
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
    refs.quickModel.addEventListener('change', function () { safely(function () { var active = cpStore.active(); cpStore.setModel(active.id, refs.quickModel.value); refs.modelPicker.open = false; refs.modelPicker.querySelector('summary').focus(); status('Model selected for the next message.'); }); });
    refs.agentMode.addEventListener('change', function () { safely(function () { cpStore.setAgentMode(refs.agentMode.value); status('Mode preset changed for the next message.'); }); });
    refs.agentPrompt.addEventListener('input', function () { agentPromptDirty = true; });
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
    field('clientIdentity').addEventListener('change', function () { dirty = true; updateIdentity(); });
    field('fetchedModel').addEventListener('change', function () {
      var id = field('fetchedModel').value;
      if (id) safely(function () { draft = readDraft(); draft.model = id; fillModel(cpSelectedModel(draft, id)); modelOptions(); dirty = true; });
    });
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
    openModel: function (providerId, modelId) {
      this.open('chat');
      if (busy) { status('Stop the current generation before changing models.'); return; }
      safely(function () { cpStore.setModel(providerId, modelId); cpStore.setActive(providerId); });
    },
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
  version: '2.0.0',
  openPanel: function (tab) { cpUI.open(typeof tab === 'object' && tab ? tab.tab : tab); },
  togglePanel: function () { cpUI.toggle(); },
  closePanel: function () { cpUI.close(); },
  getActiveProvider: function () { return cpStore.active(); },
  listProviders: function () { return cpStore.list(); },
  chat: function (messages, opts) { return cpClient.chat(messages, opts); },
  getTemplates: function () { return cpStore.templates(); },
  saveProvider: function (provider) { return cpStore.save(provider); },
  setActiveProvider: function (id) { return cpStore.setActive(id); },
  setActiveModel: function (providerId, modelId) { return cpStore.setModel(providerId, modelId); },
  setReasoningEffort: function (providerId, effort) { return cpStore.setReasoning(providerId, effort); },
  getAgentModes: function () { return cpStore.agentModes(); },
  getAgentMode: function () { return cpStore.agentMode(); },
  setAgentMode: function (id) { return cpStore.setAgentMode(id); },
  saveAgentPrompt: function (id, prompt) { return cpStore.saveAgentPrompt(id, prompt); },
  deleteProvider: function (id) { return cpStore.remove(id); },
  fetchModels: function (provider, opts) { return cpClient.fetchModels(provider, opts); },
  testConnection: function (provider, opts) { return cpClient.testConnection(provider, opts); },
  exportConfig: function (includeSecrets) { return cpStore.exportConfig(includeSecrets); },
  importConfig: function (json) { return cpStore.importConfig(json); },
  exportOpenCode: function (includeSecrets) { return cpStore.exportOpenCode(includeSecrets); },
  importOpenCode: function (json) { return cpStore.importOpenCode(json); }
});

/** Last fragment: stylesheet, optional launcher and a DOM-ready mount. */
function cpInstallModelMenu() {
  var panelSelector = '[data-testid="model-selector-panel"]';
  var menuSelector = panelSelector + ',[role="menu"],[role="listbox"],[role="dialog"],[data-slot="drawer-content"],[data-slot="sheet-content"]';
  var ownSelector = '#agy-custom-provider,#agy-custom-provider-launcher,[data-agy-cp-injected]';
  var records = new WeakMap(), timer = null, revision = 0;
  function own(node) {
    var element = node && (node.nodeType === 1 ? node : node.parentElement);
    return !!(element && element.closest(ownSelector));
  }
  function text(node) { return (node.textContent || '').replace(/\s+/g, ' ').trim(); }
  function usageRow(menu) {
    var nodes = menu.querySelectorAll('button,a,[role="menuitem"],span');
    for (var i = 0; i < nodes.length; i++) {
      if (!own(nodes[i]) && /^View Usage$/i.test(text(nodes[i]))) return nodes[i];
    }
    return null;
  }
  function isModelMenu(menu, usage) {
    if (own(menu) || menu.closest('[hidden],[aria-hidden="true"],[data-state="closed"]')) return false;
    if (menu.matches(panelSelector)) return true;
    // Prefer the inner host panel, not its popover/dialog ancestor.
    if (menu.querySelector(panelSelector)) return false;
    if (usage) return true;
    var titled = /^Models?$/i.test(menu.getAttribute('aria-label') || '');
    menu.querySelectorAll('h1,h2,h3,[role="heading"]').forEach(function (heading) { if (/^Models?$/i.test(text(heading))) titled = true; });
    var models = Array.prototype.filter.call(menu.querySelectorAll('button,[role="menuitem"],[role="option"],[data-testid="model-selector-effort-group"]'), function (row) {
      return !own(row) && /^(Gemini|Claude|GPT|OpenAI|Grok|DeepSeek|Llama)\b/i.test(text(row));
    });
    // Some menu portals put the Model heading outside the menu content.
    return models.length > 0 && (titled || models.filter(function (row) { return !models.some(function (other) { return other !== row && other.contains(row); }); }).length >= 2);
  }
  function openFromMenu(menu, providerId, modelId) {
    // Use the host's dismiss handler instead of removing React-owned nodes.
    var target = cpDoc.activeElement && menu.contains(cpDoc.activeElement) ? cpDoc.activeElement : menu;
    target.dispatchEvent(new cpGlobal.KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true }));
    cpGlobal.setTimeout(function () {
      if (providerId) cpUI.openModel(providerId, modelId);
      else cpUI.open('providers');
    }, 0);
  }
  function render(menu, usage) {
    var record = records.get(menu), section = record && record.section;
    // A host clone may preserve our marker but not its click handlers. Rebuild
    // only that foreign copy and retain the live section across normal scans.
    Array.prototype.forEach.call(menu.children, function (child) {
      if (child !== section && child.getAttribute('data-agy-cp-injected') === '1') child.remove();
    });
    if (!section || section.parentElement !== menu) {
      section = cpElement('div', 'agy-cp-menu');
      section.setAttribute('data-agy-cp-injected', '1');
      section.setAttribute('role', 'group'); section.setAttribute('aria-label', 'Custom Providers');
      record = { section: section, revision: -1 }; records.set(menu, record);
      section.addEventListener('pointerdown', function (event) { event.stopPropagation(); });
      section.addEventListener('click', function (event) {
        var button = event.target.closest('button');
        if (!button || !section.contains(button)) return;
        event.preventDefault(); event.stopPropagation();
        openFromMenu(menu, button.dataset.cpMenuProvider, button.dataset.cpMenuModel);
      });
    }
    if (record.revision !== revision) {
      section.replaceChildren(cpElement('div', 'agy-cp-menu-heading', 'Custom Providers'));
      var active = cpStore.active();
      cpStore.list().forEach(function (provider) {
        provider.models.forEach(function (model) {
          var button = cpElement('button', 'agy-cp-menu-item'); button.type = 'button';
          button.dataset.cpMenuProvider = provider.id; button.dataset.cpMenuModel = model.modelId;
          button.setAttribute('aria-pressed', String(!!active && active.id === provider.id && active.model === model.modelId));
          var label = cpElement('span', 'agy-cp-menu-label');
          label.appendChild(cpElement('span', 'agy-cp-menu-name', model.displayName || model.modelId));
          label.appendChild(cpElement('small', 'agy-cp-menu-provider', provider.name));
          button.appendChild(label); button.appendChild(cpElement('span', 'agy-cp-menu-badge', 'Custom'));
          section.appendChild(button);
        });
      });
      var manage = cpElement('button', 'agy-cp-menu-item agy-cp-menu-manage', '+ Manage Custom Providers');
      manage.type = 'button'; manage.setAttribute('data-cp-menu-manage', '1'); section.appendChild(manage);
      record.revision = revision;
    }
    // Keep the footer's own wrappers intact, with the custom catalog above it.
    var before = usage;
    while (before && before.parentElement !== menu) before = before.parentElement;
    if (section.parentElement !== menu || section.nextElementSibling !== before) menu.insertBefore(section, before);
  }
  function scan() {
    timer = null;
    var candidates = Array.prototype.filter.call(cpDoc.querySelectorAll(menuSelector), function (menu) { return isModelMenu(menu, usageRow(menu)); });
    candidates.forEach(function (menu) {
      if (!candidates.some(function (other) { return other !== menu && menu.contains(other); })) render(menu, usageRow(menu));
    });
  }
  function schedule() { if (timer === null) timer = cpGlobal.setTimeout(scan, 150); }
  cpStore.subscribe(function () { revision++; schedule(); });
  if (cpGlobal.MutationObserver) {
    var observer = new cpGlobal.MutationObserver(function (changes) {
      if (changes.some(function (change) {
        if (own(change.target)) return false;
        if (change.type !== 'childList') return true;
        return Array.prototype.some.call(change.addedNodes, function (node) { return !own(node); }) || Array.prototype.some.call(change.removedNodes, function (node) {
          return !own(node) || (node.nodeType === 1 && node.getAttribute('data-agy-cp-injected') === '1');
        });
      })) schedule();
    });
    observer.observe(cpDoc.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['hidden', 'aria-hidden', 'data-state'] });
  }
  scan();
}
function cpInstall() {
  var options = cpGlobal.__AG_CUSTOM_PROVIDER_OPTIONS__ || {};
  var started = false;
  function start() {
    if (!cpDoc.body || started) return;
    started = true;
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
    if (options.launcher === true && !cpDoc.getElementById('agy-custom-provider-launcher')) {
      var launcher = cpElement('button', 'agy-cp-launcher', '✦ Custom AI');
      launcher.id = 'agy-custom-provider-launcher'; launcher.type = 'button';
      launcher.setAttribute('aria-label', 'Open custom AI provider chat'); launcher.setAttribute('aria-haspopup', 'dialog');
      launcher.setAttribute('aria-controls', 'agy-custom-provider'); launcher.setAttribute('aria-expanded', 'false');
      launcher.addEventListener('click', function () { cpUI.toggle(); });
      cpDoc.body.appendChild(launcher);
    }
    cpUI.mount();
    cpUI.updateTheme();
    cpInstallModelMenu();
  }
  if (cpDoc.readyState === 'loading') cpDoc.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
}
cpInstall();


})();
