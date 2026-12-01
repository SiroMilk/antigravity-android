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
    crypto: require('node:crypto').webcrypto, AbortController, TextDecoder, Headers,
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
