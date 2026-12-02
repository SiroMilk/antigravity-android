'use strict';
// Offline regression suite. Run: node web/src/patches/custom_provider/selftest.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

function fixture(fetchImpl, initial) {
  const disk = new Map(Object.entries(initial || {}));
  const window = {
    document: { currentScript: null }, localStorage: {
      getItem: key => disk.get(key) || null,
      setItem: (key, value) => disk.set(key, value)
    }, fetch: fetchImpl || (async () => { throw new Error('Unexpected network access'); }),
    crypto: require('node:crypto').webcrypto, AbortController, TextDecoder, Headers, Response, ReadableStream, atob,
    URL, setTimeout, clearTimeout, performance, console
  };
  const context = vm.createContext({ window, console, URL, Headers, AbortController,
    TextDecoder, setTimeout, clearTimeout, performance });
  const source = ['store.js', 'client.js'].map(name => {
    const filename = path.join(__dirname, name);
    return fs.existsSync(filename) ? fs.readFileSync(filename, 'utf8') : '';
  }).join('\n');
  vm.runInContext('(function(){' + source + '\nwindow.__test = {store: typeof cpStore === "undefined" ? null : cpStore, client: typeof cpClient === "undefined" ? null : cpClient};})();', context);
  return { ...window.__test, disk, window, context };
}

function profile(store, protocol) {
  assert.ok(store, 'Custom provider store must exist');
  const p = store.create(protocol === 'anthropic' ? 'anthropic' : 'openai');
  return { ...p, name: 'Offline profile', model: 'test-model', apiKey: 'test-secret-12345' };
}

function sse(chunks) {
  const encoder = new TextEncoder();
  return new Response(new ReadableStream({
    start(controller) {
      chunks.forEach(chunk => controller.enqueue(typeof chunk === 'string' ? encoder.encode(chunk) : chunk));
      controller.close();
    }
  }), { headers: { 'Content-Type': 'text/event-stream' } });
}

test('seven templates include both protocols and the exact provider endpoints', () => {
  const { store } = fixture();
  assert.ok(store, 'Custom provider store must exist');
  assert.equal(store.templates().length, 7);
  assert.equal(store.create('gemini').baseUrl, 'https://generativelanguage.googleapis.com/v1beta/openai');
  assert.equal(store.create('anthropic').protocol, 'anthropic');
  assert.equal(store.create('local').baseUrl, 'http://127.0.0.1:11434/v1');
});

test('profiles persist at the specified key and returned objects cannot mutate state', () => {
  const { store, disk } = fixture();
  const saved = store.save(profile(store));
  assert.equal(store.active().id, saved.id);
  saved.name = 'Not persisted';
  assert.equal(store.active().name, 'Offline profile');
  const loaded = fixture(undefined, Object.fromEntries(disk)).store;
  assert.equal(loaded.active().model, 'test-model');
  assert.equal(JSON.parse(disk.get('agy_custom_providers_v1')).version, 1);
});

test('configuration import validates everything before replacing existing profiles', () => {
  const { store } = fixture();
  const p = store.save(profile(store));
  assert.throws(() => store.importConfig(JSON.stringify({ version: 1, providers: [p, { ...p, id: 'bad', baseUrl: 'javascript:alert(1)' }] })), /URL|http/i);
  assert.equal(store.list().length, 1);
  assert.equal(store.active().id, p.id);
});

test('configuration export omits keys and custom headers unless explicitly requested', () => {
  const { store } = fixture();
  store.save({ ...profile(store), customHeaders: { 'X-Secret': 'header-secret-12345' } });
  assert.doesNotMatch(store.exportConfig(), /test-secret|header-secret/);
  assert.match(store.exportConfig(true), /test-secret-12345/);
  assert.match(store.exportConfig(true), /header-secret-12345/);
});

test('invalid protocols, credentials in URLs, CRLF headers and invalid generation settings fail closed', () => {
  const { store } = fixture();
  const p = profile(store);
  for (const changes of [{ protocol: 'unknown' }, { baseUrl: 'https://user:pass@example.com/v1' },
    { customHeaders: { 'X-Test': 'a\r\nb' } }, { maxTokens: -1 }, { temperature: 9 }]) {
    assert.throws(() => store.save({ ...p, ...changes }));
  }
});

test('storage write failure does not report a saved profile', () => {
  const { store, window } = fixture();
  window.localStorage.setItem = () => { throw new Error('Quota exceeded'); };
  assert.throws(() => store.save(profile(store)), /storage|save|quota/i);
  assert.equal(store.list().length, 0);
});

test('conversation history is bounded, persists and stays isolated by provider', () => {
  const { store, disk } = fixture();
  const p = store.save(profile(store));
  store.history.save({ id: 'chat-1', providerId: p.id, title: 'A question', messages: [{ role: 'user', content: 'Hello' }] });
  assert.equal(store.history.list(p.id).length, 1);
  assert.equal(store.history.list('another').length, 0);
  assert.equal(fixture(undefined, Object.fromEntries(disk)).store.history.get('chat-1').messages[0].content, 'Hello');
  store.remove(p.id);
  assert.equal(store.history.list(p.id).length, 0);
});

test('model discovery uses absolute URLs, vendor auth and never core CSRF or cookies', async () => {
  let request;
  const { store, client } = fixture(async (url, init) => {
    request = { url, init };
    return Response.json({ data: [{ id: 'b-model' }, { id: 'a-model' }, { id: 'a-model' }] });
  });
  const models = await client.fetchModels(profile(store, 'anthropic'));
  assert.equal(Array.from(models).join(','), 'a-model,b-model');
  assert.equal(request.url, 'https://api.anthropic.com/v1/models');
  assert.equal(request.init.headers.get('x-api-key'), 'test-secret-12345');
  assert.equal(request.init.headers.get('anthropic-version'), '2023-06-01');
  assert.equal(request.init.headers.has('x-codeium-csrf-token'), false);
  assert.equal(request.init.credentials, 'omit');
  assert.equal(request.init.redirect, 'error');
});

test('provider identity sends the chosen User-Agent for discovery and chat and persists with the profile', async () => {
  const requests = [];
  const { store, client, disk } = fixture(async (_url, init) => {
    requests.push(init);
    return init.method === 'GET' ? Response.json({ data: [] }) : Response.json({ choices: [{ message: { content: 'OK' } }] });
  });
  const original = profile(store);
  const cases = [
    [undefined, 'opencode/1.0.0'], ['opencode', 'opencode/1.0.0'],
    ['claude-code', 'claude-code/1.0.0'], ['codex', 'codex_cli_rs/0.1.0'],
    ['cursor', 'Cursor/0.45.0'], ['custom', 'MyCodingClient/2.0']
  ];
  for (const [clientIdentity, want] of cases) {
    const p = store.save({ ...original, clientIdentity, customUserAgent: clientIdentity === 'custom' ? want : '' });
    await client.fetchModels(p);
    await client.chat([{ role: 'user', content: 'Hi' }], { provider: p, stream: false });
    assert.equal(requests.at(-2).headers.get('User-Agent'), want);
    assert.equal(requests.at(-1).headers.get('User-Agent'), want);
    const loaded = fixture(undefined, Object.fromEntries(disk)).store.active();
    assert.equal(loaded.clientIdentity, clientIdentity || 'opencode');
    assert.equal(loaded.customUserAgent, clientIdentity === 'custom' ? want : '');
  }
});

test('explicit mixed-case User-Agent headers override provider identity without combining values', async () => {
  let headers;
  const { store, client } = fixture(async (_url, init) => { headers = init.headers; return Response.json({ data: [] }); });
  for (const name of ['User-Agent', 'user-agent', 'uSeR-aGeNt']) {
    await client.fetchModels({ ...profile(store), clientIdentity: 'codex', customHeaders: { [name]: 'ExplicitClient/3.0' } });
    assert.equal(headers.get('user-agent'), 'ExplicitClient/3.0');
  }
});

test('unknown identities and unsafe or empty custom User-Agents fail before saving', () => {
  const { store } = fixture();
  const p = profile(store);
  for (const changes of [{ clientIdentity: 'unknown' }, { clientIdentity: 'custom' },
    { clientIdentity: 'custom', customUserAgent: 'bad\r\nX-Injected: true' },
    { clientIdentity: 'custom', customUserAgent: 'x'.repeat(1001) }]) {
    assert.throws(() => store.save({ ...p, ...changes }), /identity|User-Agent/i);
  }
  assert.equal(store.list().length, 0);
});

test('OpenAI streaming handles byte-split UTF-8, CRLF, comments and missing final newline', async () => {
  const text = ': ping\r\ndata: {"choices":[{"delta":{"content":"Chào "}}]}\r\n\r\ndata: {"choices":[{"delta":{"content":"bạn"},"finish_reason":"stop"}]}\r\n\r\ndata: [DONE]';
  const bytes = new TextEncoder().encode(text);
  const chunks = Array.from(bytes, byte => new Uint8Array([byte]));
  let request;
  const { store, client } = fixture(async (url, init) => { request = { url, init }; return sse(chunks); });
  store.save(profile(store));
  const tokens = [];
  const result = await client.chat([{ role: 'user', content: 'Hi' }], { onToken: token => tokens.push(token) });
  assert.equal(result.content, 'Chào bạn');
  assert.equal(tokens.join(''), 'Chào bạn');
  assert.equal(request.url, 'https://api.openai.com/v1/chat/completions');
  assert.equal(JSON.parse(request.init.body).stream, true);
});

test('Anthropic streaming extracts initial text and deltas, combines system messages', async () => {
  let sent;
  const { store, client } = fixture(async (_url, init) => {
    sent = JSON.parse(init.body);
    return sse(['event: message_start\ndata: {"type":"message_start","message":{"model":"actual","usage":{"input_tokens":4}}}\n\n',
      'event: content_block_start\ndata: {"type":"content_block_start","content_block":{"type":"text","text":"Hello"}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":" world"}}\n\n',
      'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":2}}\n\n',
      'event: message_stop\ndata: {"type":"message_stop"}\n\n']);
  });
  store.save({ ...profile(store, 'anthropic'), systemPrompt: 'Be concise.' });
  const result = await client.chat([{ role: 'system', content: 'Use plain text.' }, { role: 'user', content: 'Hi' }]);
  assert.equal(result.content, 'Hello world');
  assert.match(sent.system, /Be concise\./);
  assert.match(sent.system, /Use plain text\./);
  assert.equal(sent.messages[0].role, 'user');
  assert.equal(result.usage.output_tokens, 2);
});

test('non-stream JSON responses work and respect generation overrides including zero', async () => {
  let sent;
  const { store, client } = fixture(async (_url, init) => {
    sent = JSON.parse(init.body);
    return Response.json({ model: 'actual', choices: [{ message: { content: 'Done' }, finish_reason: 'stop' }], usage: { total_tokens: 3 } });
  });
  store.save(profile(store));
  const result = await client.chat([{ role: 'user', content: 'Hi' }], { stream: false, temperature: 0, maxTokens: 7 });
  assert.equal(result.content, 'Done');
  assert.equal(sent.temperature, 0);
  assert.equal(sent.max_tokens, 7);
  assert.equal(result.usage.total_tokens, 3);
});

test('stream errors and HTTP errors are actionable and redact provider secrets', async () => {
  const { store, client } = fixture(async () => sse(['event: error\ndata: {"error":{"message":"invalid test-secret-12345"}}\n\n']));
  store.save(profile(store));
  await assert.rejects(client.chat([{ role: 'user', content: 'Hi' }]), error => /invalid/.test(error.message) && !error.message.includes('test-secret'));
  const failed = fixture(async () => Response.json({ error: { message: 'Bad key test-secret-12345' } }, { status: 401 }));
  const tested = await failed.client.testConnection(profile(failed.store));
  assert.equal(tested.ok, false);
  assert.equal(tested.status, 401);
  assert.ok(tested.latencyMs >= 0);
  assert.doesNotMatch(tested.error, /test-secret/);
});

test('malformed SSE data rejects instead of silently returning a partial answer', async () => {
  const { store, client } = fixture(async () => sse(['data: {not-json}\n\n']));
  store.save(profile(store));
  await assert.rejects(client.chat([{ role: 'user', content: 'Hi' }]), /stream|JSON|event/i);
});

test('an interrupted SSE stream does not mark a partial answer complete', async () => {
  const { store, client } = fixture(async () => sse(['data: {"choices":[{"delta":{"content":"Partial"}}]}\n\n']));
  store.save(profile(store));
  await assert.rejects(client.chat([{ role: 'user', content: 'Hi' }]), /incomplete|ended|interrupt/i);
});

test('custom template requires an explicitly entered Base URL', () => {
  const { store } = fixture();
  const p = store.create('custom');
  assert.equal(p.baseUrl, '');
  assert.throws(() => store.save(p), /URL/i);
});

test('caller cancellation and request deadlines abort the underlying fetch', async () => {
  let requests = 0;
  const { store, client } = fixture((_url, init) => {
    requests++;
    return new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true }));
  });
  store.save(profile(store));
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(client.chat([{ role: 'user', content: 'Hi' }], { signal: controller.signal }), /abort|cancel/i);
  assert.equal(requests, 0);
  await assert.rejects(client.fetchModels(store.active(), { timeoutMs: 10 }), /time|deadline/i);
  assert.equal(requests, 1);
});

test('legacy model IDs migrate to an editable multi-model catalog without losing options', () => {
  const { store } = fixture();
  const p = store.save({ ...profile(store), models: ['test-model', 'other-model'], temperature: 0, maxTokens: 8192 });
  assert.equal(p.models[0].modelId, 'test-model');
  assert.equal(p.models[0].maxOutputTokens, 8192);
  assert.equal(p.models[0].temperature, 0);
  store.save({ ...p, models: p.models.map(m => ({ ...m, contextWindow: 200000, displayName: 'Coder' })) });
  const active = store.setModel(p.id, 'other-model');
  assert.equal(active.model, 'other-model');
  assert.equal(active.models[1].contextWindow, 200000);
  assert.throws(() => store.setModel(p.id, 'missing'), /model/i);
});

test('per-model options are validated and extraBody rejects prototype pollution recursively', () => {
  const { store } = fixture();
  for (const changes of [{ contextWindow: -1 }, { topP: 2 }, { thinkingBudget: -1 },
    { reasoningEffort: 'impossible' }, { frequencyPenalty: 9 }, { extraBody: '[]' },
    { extraBody: '{"options":{"__proto__":{"polluted":true}}}' }]) {
    assert.throws(() => store.save({ ...profile(store), models: [{ modelId: 'test-model', ...changes }] }));
  }
  assert.equal({}.polluted, undefined);
});

test('OpenCode legacy and native config import/export preserve catalog limits, settings and default model', () => {
  const { store } = fixture();
  store.importOpenCode(JSON.stringify({ model: 'gateway/vendor/coder', provider: { gateway: {
    name: 'Gateway', npm: '@ai-sdk/openai-compatible', options: { baseURL: 'https://gateway.invalid/v1', apiKey: '{env:KEY}' },
    models: { 'vendor/coder': { name: 'Coder Pro', limit: { context: 1000000, output: 32768 },
      options: { reasoningEffort: 'xhigh', topP: 0.8, extraBody: { provider: { order: ['x'] } } }, reasoning: true, tool_call: true } }
  } } }));
  assert.equal(store.active().model, 'vendor/coder');
  assert.equal(store.active().apiKey, ''); // Browser must not send unresolved env/file placeholders.
  assert.equal(store.active().models[0].contextWindow, 1000000);
  assert.equal(store.active().models[0].reasoningEffort, 'xhigh');
  const exported = JSON.parse(store.exportOpenCode());
  assert.equal(exported.providers.gateway.models['vendor/coder'].limit.output, 32768);
  assert.equal(exported.providers.gateway.settings.apiKey, undefined);
  store.importOpenCode(JSON.stringify(exported));
  assert.equal(store.active().models[0].capabilities.tools, true);
  const before = store.exportConfig();
  assert.throws(() => store.importOpenCode('{"provider":{"bad":{"options":{"baseURL":"javascript:bad"}}}}'));
  assert.equal(store.exportConfig(), before);
});

test('editable agent presets persist and do not claim tool execution', () => {
  const { store, disk } = fixture();
  assert.equal(store.agentModes().map(m => m.id).join(','), 'build,plan,debug,review,custom');
  store.setAgentMode('plan');
  store.saveAgentPrompt('plan', 'Plan carefully; do not edit.');
  const reloaded = fixture(undefined, Object.fromEntries(disk)).store;
  assert.equal(reloaded.agentMode().id, 'plan');
  assert.equal(reloaded.agentMode().systemPrompt, 'Plan carefully; do not edit.');
});

test('selected model maps reasoning and sampling and deeply merges extraBody without changing message routing', async () => {
  let sent;
  const { store, client } = fixture(async (_url, init) => {
    sent = JSON.parse(init.body);
    return Response.json({ choices: [{ message: { content: 'Done' } }], usage: { prompt_tokens: 10, completion_tokens: 4 } });
  });
  store.save({ ...profile(store), models: [{ modelId: 'test-model', maxOutputTokens: 16384, reasoningEffort: 'xhigh',
    topP: 0.7, temperature: 0, frequencyPenalty: 0.2, presencePenalty: -0.3, capabilities: { streaming: false, thinking: true },
    extraBody: { provider: { order: ['a'], allow_fallbacks: false }, options: { num_ctx: 128000 } } }] });
  const result = await client.chat([{ role: 'user', content: 'Hi' }], { extraBody: { provider: { order: ['b'] } } });
  assert.equal(sent.stream, false);
  assert.equal(sent.max_tokens, 16384);
  assert.equal(sent.reasoning_effort, 'xhigh');
  assert.equal(sent.top_p, 0.7);
  assert.equal(sent.temperature, 0);
  assert.equal(sent.frequency_penalty, 0.2);
  assert.equal(sent.presence_penalty, -0.3);
  assert.deepEqual(sent.provider, { order: ['b'], allow_fallbacks: false });
  assert.equal(sent.options.num_ctx, 128000);
  assert.ok(result.latencyMs >= 0);
  assert.ok(result.tokensPerSecond >= 0);
});

test('Anthropic thinking maps effort to a valid budget and incompatible sampling is omitted', async () => {
  let sent;
  const { store, client } = fixture(async (_url, init) => {
    sent = JSON.parse(init.body);
    return Response.json({ content: [{ type: 'thinking', thinking: 'Visible summary' }, { type: 'text', text: 'Done' }], usage: { input_tokens: 4, output_tokens: 2 } });
  });
  const p = store.save({ ...profile(store, 'anthropic'), models: [{ modelId: 'test-model', maxOutputTokens: 16384,
    reasoningEffort: 'high', thinkingBudget: 8192, temperature: 0.5, topP: 0.8 }] });
  const result = await client.chat([{ role: 'user', content: 'Hi' }], { stream: false });
  assert.deepEqual(sent.thinking, { type: 'enabled', budget_tokens: 8192 });
  assert.equal(sent.temperature, undefined);
  assert.equal(sent.top_p, undefined);
  assert.equal(sent.reasoning_effort, undefined);
  assert.equal(result.reasoning, 'Visible summary');
  await assert.rejects(client.chat([{ role: 'user', content: 'Hi' }], { provider: { ...p, models: [{ ...p.models[0], thinkingBudget: 20000 }] } }), /budget|max.*tokens/i);
});

test('OpenAI-compatible SSE separates reasoning_content, OpenRouter reasoning details and usage-only tail', async () => {
  const { store, client } = fixture(async () => sse([
    'data: {"choices":[{"delta":{"reasoning_content":"First "}}]}\n\n',
    'data: {"choices":[{"delta":{"reasoning_details":[{"type":"reasoning.text","text":"second"}]}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"Answer"},"finish_reason":"stop"}]}\n\n',
    'data: {"choices":[],"usage":{"prompt_tokens":12,"completion_tokens":6}}\n\ndata: [DONE]\n\n'
  ]));
  store.save(profile(store));
  const reasoning = [];
  const result = await client.chat([{ role: 'user', content: 'Hi' }], { onReasoning: text => reasoning.push(text) });
  assert.equal(result.reasoning, 'First second');
  assert.equal(reasoning.join(''), result.reasoning);
  assert.equal(result.content, 'Answer');
  assert.equal(result.usage.prompt_tokens, 12);
  assert.equal(result.usage.completion_tokens, 6);
});

test('Anthropic thinking deltas and OpenAI reasoning summary events are collected separately', async () => {
  const f = fixture(async () => sse([
    'data: {"type":"content_block_start","content_block":{"type":"thinking","thinking":"Think "}}\n\n',
    'data: {"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"more"}}\n\n',
    'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Done"}}\n\n',
    'data: {"type":"message_stop"}\n\n'
  ]));
  f.store.save(profile(f.store, 'anthropic'));
  assert.equal((await f.client.chat([{ role: 'user', content: 'Hi' }])).reasoning, 'Think more');
  const g = fixture(async () => sse(['data: {"type":"response.reasoning_summary_text.delta","delta":"Summary"}\n\ndata: {"type":"response.output_text.delta","delta":"Done"}\n\ndata: {"type":"response.completed","response":{"usage":{"input_tokens":2,"output_tokens":3}}}\n\n']));
  g.store.save(profile(g.store));
  const result = await g.client.chat([{ role: 'user', content: 'Hi' }]);
  assert.equal(result.reasoning, 'Summary');
  assert.equal(result.content, 'Done');
});

test('explicit adaptive thinking extraBody replaces the generated manual thinking budget', async () => {
  let sent;
  const { store, client } = fixture(async (_url, init) => { sent = JSON.parse(init.body); return Response.json({ content: [{ type: 'text', text: 'OK' }] }); });
  store.save({ ...profile(store, 'anthropic'), models: [{ modelId: 'test-model', reasoningEffort: 'high', maxOutputTokens: 8192,
    thinkingBudget: 4096, temperature: 0.2, extraBody: { thinking: { type: 'adaptive' }, output_config: { effort: 'high' } } }] });
  await client.chat([{ role: 'user', content: 'Hi' }], { stream: false });
  assert.deepEqual(sent.thinking, { type: 'adaptive' });
  assert.equal(sent.temperature, undefined);
  assert.deepEqual(JSON.parse(store.exportOpenCode()).providers[store.active().id].models['test-model'].body.thinking, { type: 'adaptive' });
});

test('OpenCode import honors expanded aliases, provider generation defaults and DeepSeek runtime packages', () => {
  const { store } = fixture();
  store.importOpenCode(JSON.stringify({ model: { providerID: 'deepseek', model: 'selected' }, providers: {
    deepseek: { package: '@ai-sdk/deepseek', settings: { apiKey: 'imported-fake', temperature: 0, reasoningEffort: 'high' },
      models: { first: {}, selected: { modelID: 'reasoner', settings: { topP: 0.8 } } } }
  } }));
  const p = store.active();
  assert.equal(p.model, 'reasoner');
  assert.equal(p.models[1].reasoningEffort, 'high');
  assert.equal(p.models[1].temperature, 0);
  assert.equal(p.models[1].topP, 0.8);
  assert.equal(p.models[1].extraBody.apiKey, undefined);
});

test('reserved extraBody transcript overrides fail before any request', async () => {
  let requests = 0;
  const { store, client } = fixture(async () => { requests++; throw new Error('Not expected'); });
  store.save(profile(store));
  for (const key of ['model', 'messages', 'system', 'stream']) {
    await assert.rejects(client.chat([{ role: 'user', content: 'Hi' }], { extraBody: { [key]: 'bad' } }), /cannot override/);
  }
  assert.equal(requests, 0);
});

test('OpenCode Anthropic manual thinking imports as editable model controls and roundtrips budget', () => {
  const { store } = fixture();
  store.importOpenCode(JSON.stringify({ provider: { anthropic: { models: { claude: { options: { thinking: { type: 'enabled', budget_tokens: 2048 } }, limit: { output: 8192 } } } } } }));
  let model = store.active().models[0];
  assert.equal(model.reasoningEffort, 'high');
  assert.equal(model.thinkingBudget, 2048);
  assert.equal(model.extraBody.thinking, undefined);
  store.importOpenCode(store.exportOpenCode());
  model = store.active().models[0];
  assert.equal(model.thinkingBudget, 2048);
  assert.equal(model.extraBody.thinking, undefined);
});

test('an empty tool_calls list is not a tool execution request', async () => {
  const { store, client } = fixture(async () => Response.json({ choices: [{ message: { content: 'Text only', tool_calls: [] } }] }));
  store.save(profile(store));
  assert.equal((await client.chat([{ role: 'user', content: 'Hi' }])).content, 'Text only');
});

test('official OpenAI reasoning models use max_completion_tokens but an explicit max_tokens override is exclusive', async () => {
  let sent;
  const { store, client } = fixture(async (_url, init) => { sent = JSON.parse(init.body); return Response.json({ choices: [{ message: { content: 'OK' } }] }); });
  store.save({ ...profile(store), model: 'o3', maxTokens: 8192 });
  await client.chat([{ role: 'user', content: 'Hi' }], { stream: false });
  assert.equal(sent.max_completion_tokens, 8192);
  assert.equal(sent.max_tokens, undefined);
  await client.chat([{ role: 'user', content: 'Hi' }], { stream: false, extraBody: { max_tokens: 42 } });
  assert.equal(sent.max_tokens, 42);
  assert.equal(sent.max_completion_tokens, undefined);
});

function nativeBridge(f, respond) {
  const requests = [], aborted = [];
  const token = 'native-http-test-capability';
  f.window.__AG_NATIVE_BRIDGE_TOKEN__ = token;
  f.window.AgyNativeHttp = {
    startRequest(actualToken, id, json) {
      assert.equal(actualToken, token, 'Native requests require the top-level capability token');
      const request = JSON.parse(json);
      requests.push({ id, ...request });
      if (respond) respond(id, request, (type, payload) => f.window.__agyNativeHttpEvent(id, type, payload));
    },
    abortRequest(actualToken, id) {
      assert.equal(actualToken, token, 'Native cancellation requires the top-level capability token');
      aborted.push(id);
    }
  };
  return { requests, aborted };
}

test('native bridge without a capability token falls back to fetch without calling native methods', async () => {
  for (const token of [undefined, '']) {
    let fetches = 0, nativeCalls = 0;
    const f = fixture(async () => {
      fetches++;
      return Response.json({ data: [{ id: 'fetch-model' }] });
    });
    f.window.__AG_NATIVE_BRIDGE_TOKEN__ = token;
    f.window.AgyNativeHttp = {
      startRequest() { nativeCalls++; throw new Error('Unauthorized native request'); },
      abortRequest() { nativeCalls++; }
    };
    assert.equal(Array.from(await f.client.fetchModels(profile(f.store))).join(','), 'fetch-model');
    assert.equal(fetches, 1);
    assert.equal(nativeCalls, 0);
  }
});

test('a capability token without a callable native startRequest still uses fetch', async () => {
  for (const bridge of [undefined, {}, { startRequest: true }]) {
    let fetches = 0;
    const f = fixture(async () => {
      fetches++;
      return Response.json({ data: ['fetch-model'] });
    });
    f.window.__AG_NATIVE_BRIDGE_TOKEN__ = 'native-http-test-capability';
    f.window.AgyNativeHttp = bridge;
    assert.equal(Array.from(await f.client.fetchModels(profile(f.store))).join(','), 'fetch-model');
    assert.equal(fetches, 1);
  }
});

test('native bridge handles discovery, connection tests and JSON chat without fetch or CORS', async () => {
  const f = fixture();
  const native = nativeBridge(f, (_id, request, event) => {
    event('open', { status: 200, statusText: 'OK', headers: { 'content-type': 'application/json' } });
    const text = request.method === 'GET' ? '{"data":[{"id":"native-model"}]}' : '{"choices":[{"message":{"content":"Chào bạn 🌸"}}]}';
    event('chunk', Buffer.from(text).toString('base64'));
    event('end', null);
  });
  f.window.fetch = undefined; // The bridge is independent of browser fetch availability.
  const p = f.store.save({ ...profile(f.store), baseUrl: 'http://127.0.0.1:11434/v1', customHeaders: { 'X-Provider': 'native' } });
  assert.equal(Array.from(await f.client.fetchModels(p)).join(','), 'native-model');
  assert.equal((await f.client.testConnection(p)).ok, true);
  assert.equal((await f.client.chat([{ role: 'user', content: 'Hi' }], { stream: false })).content, 'Chào bạn 🌸');
  assert.equal(native.requests.length, 3);
  assert.equal(native.requests[0].url, 'http://127.0.0.1:11434/v1/models');
  assert.equal(native.requests[0].headers.authorization, 'Bearer test-secret-12345');
  assert.equal(native.requests[0].headers['x-provider'], 'native');
  assert.equal(native.requests[0].timeoutMs, 20000);
  assert.equal(native.requests[2].method, 'POST');
  assert.equal(JSON.parse(native.requests[2].body).model, 'test-model');
  assert.equal(native.requests[2].timeoutMs, 180000);
  assert.equal(new Set(native.requests.map(r => r.id)).size, 3);
});

test('native SSE decodes byte-split UTF-8 incrementally before the request ends', async () => {
  const f = fixture();
  let emit;
  const native = nativeBridge(f, (_id, _request, event) => {
    emit = event;
    event('open', { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  });
  f.store.save(profile(f.store));
  const tokens = [];
  const pending = f.client.chat([{ role: 'user', content: 'Hi' }], { onToken: text => tokens.push(text) });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(typeof emit, 'function', 'Native transport must be selected');
  for (const byte of Buffer.from('data: {"choices":[{"delta":{"content":"Tiếng Việt 🌸"}}]}\r\n\r\n')) {
    emit('chunk', Buffer.from([byte]).toString('base64'));
  }
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(tokens.join(''), 'Tiếng Việt 🌸');
  emit('chunk', Buffer.from('data: [DONE]\n\n').toString('base64'));
  assert.equal((await pending).content, 'Tiếng Việt 🌸');
  assert.equal(native.aborted.length, 1, 'Terminal SSE markers release the still-open native request');
});

test('native errors redact secrets, expose HTTP status and do not retry via fetch', async () => {
  const f = fixture();
  const p = f.store.save(profile(f.store));
  nativeBridge(f, (_id, _request, event) => {
    event('open', { status: 401, headers: { 'content-type': 'application/json' } });
    event('chunk', Buffer.from('{"error":{"message":"Bad test-secret-12345"}}').toString('base64'));
    event('end', null);
  });
  const result = await f.client.testConnection(p);
  assert.equal(result.status, 401);
  assert.doesNotMatch(result.error, /test-secret/);
  nativeBridge(f, (_id, _request, event) => event('error', 'TLS failed test-secret-12345'));
  await assert.rejects(f.client.fetchModels(p), error => /TLS failed/.test(error.message) && !error.message.includes('test-secret'));
  nativeBridge(f, (_id, _request, event) => {
    event('open', { status: 200, headers: { 'content-type': 'text/event-stream' } });
    queueMicrotask(() => event('error', 'Connection interrupted'));
  });
  await assert.rejects(f.client.chat([{ role: 'user', content: 'Hi' }]), /interrupted/);
});

test('native cancellation before open, during body reading and deadlines release pending requests', async () => {
  const f = fixture();
  const p = f.store.save(profile(f.store));
  const native = nativeBridge(f);
  const before = new AbortController(); before.abort();
  await assert.rejects(f.client.fetchModels(p, { signal: before.signal }), /abort|cancel/i);
  assert.equal(native.requests.length, 0);
  const controller = new AbortController();
  const pending = f.client.fetchModels(p, { signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, error => error.name === 'AbortError');
  assert.equal(native.aborted.length, 1);
  await assert.rejects(f.client.fetchModels(p, { timeoutMs: 10 }), /timed out/i);
  assert.equal(native.aborted.length, 2);
  const bodyAbort = new AbortController();
  const body = f.client.fetchModels(p, { signal: bodyAbort.signal });
  const id = native.requests[native.requests.length - 1].id;
  f.window.__agyNativeHttpEvent(id, 'open', { status: 200, headers: { 'content-type': 'application/json' } });
  await new Promise(resolve => setImmediate(resolve));
  bodyAbort.abort();
  await assert.rejects(body, error => error.name === 'AbortError');
  assert.equal(native.aborted.length, 3);
  assert.doesNotThrow(() => f.window.__agyNativeHttpEvent(id, 'chunk', 'invalid late event'));
});

test('native simultaneous requests route their chunks by request ID and malformed chunks fail closed', async () => {
  const f = fixture();
  const p = f.store.save(profile(f.store));
  const native = nativeBridge(f);
  const first = f.client.fetchModels(p), second = f.client.fetchModels(p);
  const ids = native.requests.map(r => r.id);
  assert.equal(ids.length, 2);
  for (const [id, model] of [[ids[1], 'second'], [ids[0], 'first']]) {
    f.window.__agyNativeHttpEvent(id, 'open', { status: 200, headers: { 'content-type': 'application/json' } });
    f.window.__agyNativeHttpEvent(id, 'chunk', Buffer.from(JSON.stringify({ data: [model] })).toString('base64'));
    f.window.__agyNativeHttpEvent(id, 'end', null);
  }
  assert.equal(Array.from(await first).join(','), 'first');
  assert.equal(Array.from(await second).join(','), 'second');
  nativeBridge(f, (_id, _request, event) => {
    event('open', { status: 200, headers: {} }); event('chunk', '!!not base64!!');
  });
  await assert.rejects(f.client.fetchModels(p));
});
