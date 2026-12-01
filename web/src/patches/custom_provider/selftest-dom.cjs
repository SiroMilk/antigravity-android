'use strict';
// Optional DOM integration suite: AGY_TEST_JSDOM=/path/to/jsdom node --test <this file>
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { test } = require('node:test');
let JSDOM;
try { ({ JSDOM } = require(process.env.AGY_TEST_JSDOM || 'jsdom')); } catch (_) { /* Optional test dependency. */ }
const domTest = JSDOM ? test : test.skip;

function setup() {
  const dom = new JSDOM('<!doctype html><html><body class="theme-dark"><button id="before">Before</button></body></html>', {
    url: 'https://agy.invalid/web/index.html', runScripts: 'outside-only', pretendToBeVisual: true
  });
  const w = dom.window;
  w.Headers = Headers; w.AbortController = AbortController; w.TextDecoder = TextDecoder;
  w.fetch = async () => Response.json({ data: [{ id: 'offline-model' }] });
  w.confirm = () => true;
  w.HTMLElement.prototype.scrollIntoView = function () {};
  Object.defineProperty(w.navigator, 'clipboard', { value: { writeText: async text => { w.__copied = text; } } });
  const source = ['store.js', 'client.js', 'markdown.js', 'ui.js', 'public-api.js', 'install.js'].map(name => {
    const filename = path.join(__dirname, name);
    return fs.existsSync(filename) ? fs.readFileSync(filename, 'utf8') : '';
  }).join('\n');
  w.eval('(function(){' + source + '\nwindow.__cpMarkdown = typeof cpRenderMarkdown === "undefined" ? null : cpRenderMarkdown;})();');
  w.document.dispatchEvent(new w.Event('DOMContentLoaded'));
  return { w, doc: w.document, close: () => dom.window.close(), source };
}

domTest('safe Markdown renders code, lists and links without executing provider HTML', () => {
  const f = setup();
  try {
    assert.equal(typeof f.w.__cpMarkdown, 'function', 'A safe Markdown renderer must exist');
    const node = f.doc.createElement('div');
    f.w.__cpMarkdown(node, '# Heading\n\n**Bold** and `code`\n\n- first\n- second\n\n[unsafe](javascript:alert(1)) <img src=x onerror=alert(1)>\n\n```js\nconst x = "<script>";\n```');
    assert.equal(node.querySelector('h3').textContent, 'Heading');
    assert.equal(node.querySelector('strong').textContent, 'Bold');
    assert.equal(node.querySelectorAll('li').length, 2);
    assert.equal(node.querySelector('pre code').textContent, 'const x = "<script>";');
    assert.equal(node.querySelectorAll('script,img,[onerror],a[href^="javascript:"]').length, 0);
    assert.ok(node.querySelector('button').textContent.includes('Copy'));
  } finally { f.close(); }
});

domTest('public API opens an accessible drawer, toggles, restores focus and installs once', () => {
  const f = setup();
  try {
    const api = f.w.AgyCustomProvider;
    assert.ok(api, 'window.AgyCustomProvider must be published');
    for (const name of ['openPanel', 'togglePanel', 'getActiveProvider', 'listProviders', 'chat']) assert.equal(typeof api[name], 'function');
    f.doc.getElementById('before').focus();
    api.openPanel();
    const root = f.doc.getElementById('agy-custom-provider');
    assert.equal(root.hidden, false);
    assert.equal(root.querySelector('[role="dialog"]').getAttribute('aria-modal'), 'true');
    f.doc.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(root.hidden, true);
    assert.equal(f.doc.activeElement.id, 'before');
    api.togglePanel();
    assert.equal(root.hidden, false);
    f.w.eval('(function(){' + f.source + '})();');
    assert.equal(f.doc.querySelectorAll('#agy-custom-provider-launcher').length, 1);
    assert.equal(f.doc.querySelectorAll('#agy-custom-provider-style').length, 1);
  } finally { f.close(); }
});

domTest('profile form saves, selects a fetched model and reports a tested connection', async () => {
  const f = setup();
  try {
    const api = f.w.AgyCustomProvider;
    assert.ok(api, 'Custom provider public API must exist');
    api.openPanel('providers');
    const form = f.doc.querySelector('#agy-cp-profile-form');
    assert.ok(form);
    form.elements.namedItem('name').value = 'DOM provider';
    form.elements.namedItem('apiKey').value = 'offline-secret';
    form.elements.namedItem('model').value = 'offline-model';
    form.dispatchEvent(new f.w.Event('submit', { bubbles: true, cancelable: true }));
    assert.equal(api.getActiveProvider().name, 'DOM provider');
    f.doc.querySelector('[data-cp-action="fetch-models"]').click();
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(Array.from(f.doc.querySelector('[name="fetchedModel"]').options).some(o => o.value === 'offline-model'));
    f.doc.querySelector('[data-cp-action="test"]').click();
    await new Promise(resolve => setImmediate(resolve));
    assert.match(f.doc.querySelector('#agy-cp-provider-status').textContent, /OK.*ms/);
    assert.equal(f.doc.querySelectorAll('input[type="password"]').length, 1);
  } finally { f.close(); }
});

domTest('chat streams to the drawer, preserves history, and code Copy copies literal text', async () => {
  const f = setup();
  try {
    const api = f.w.AgyCustomProvider;
    assert.ok(api, 'Custom provider public API must exist');
    const p = api.saveProvider({ ...api.getTemplates()[0], id: 'dom-provider', model: 'offline-model' });
    api.setActiveProvider(p.id);
    f.w.fetch = async () => new Response('data: {"choices":[{"delta":{"content":"Hello\\n\\n```js\\n1 < 2\\n```"}}]}\n\ndata: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
    api.openPanel();
    const input = f.doc.querySelector('#agy-cp-prompt');
    input.value = 'Hi';
    f.doc.querySelector('#agy-cp-chat-form').dispatchEvent(new f.w.Event('submit', { bubbles: true, cancelable: true }));
    await new Promise(resolve => setTimeout(resolve, 90));
    const log = f.doc.querySelector('#agy-cp-messages');
    assert.match(log.textContent, /Hello/);
    assert.equal(log.querySelector('pre code').textContent, '1 < 2');
    log.querySelector('pre').parentElement.querySelector('button').click();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.w.__copied, '1 < 2');
    const histories = JSON.parse(f.w.localStorage.getItem('agy_custom_provider_history_v1'));
    assert.equal(histories.length, 1);
    assert.equal(histories[0].messages.length, 2);
    assert.match(histories[0].messages[1].content, /Hello/);
  } finally { f.close(); }
});

domTest('editing a profile during model discovery aborts and ignores stale model results', async () => {
  const f = setup();
  try {
    assert.ok(f.w.AgyCustomProvider);
    f.w.AgyCustomProvider.openPanel('providers');
    let resolveModels, signal;
    f.w.fetch = (_url, init) => { signal = init.signal; return new Promise(resolve => { resolveModels = resolve; }); };
    f.doc.querySelector('[data-cp-action="fetch-models"]').click();
    const base = f.doc.querySelector('[name="baseUrl"]');
    base.value = 'https://different.invalid/v1';
    base.dispatchEvent(new f.w.Event('input', { bubbles: true }));
    assert.equal(signal.aborted, true);
    resolveModels(Response.json({ data: [{ id: 'stale-model' }] }));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.doc.querySelector('[name="fetchedModel"]').textContent.includes('stale-model'), false);
    assert.equal(f.doc.querySelector('[data-cp-action="fetch-models"]').disabled, false);
  } finally { f.close(); }
});
