'use strict';
// Optional DOM integration suite: AGY_TEST_JSDOM=/path/to/jsdom node --test <this file>
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { test } = require('node:test');
let JSDOM;
try { ({ JSDOM } = require(process.env.AGY_TEST_JSDOM || 'jsdom')); } catch (_) { /* Optional test dependency. */ }
const domTest = JSDOM ? test : test.skip;

function setup(options) {
  const dom = new JSDOM('<!doctype html><html><body class="theme-dark"><button id="before">Before</button></body></html>', {
    url: 'https://agy.invalid/web/index.html', runScripts: 'outside-only', pretendToBeVisual: true
  });
  const w = dom.window;
  w.__AG_CUSTOM_PROVIDER_OPTIONS__ = options || {};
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
    assert.equal(f.doc.querySelectorAll('#agy-custom-provider-launcher').length, 0);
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

domTest('Settings saves a client identity and discloses the custom User-Agent field only when needed', () => {
  const f = setup();
  try {
    const api = f.w.AgyCustomProvider;
    api.openPanel('settings');
    const form = f.doc.querySelector('#agy-cp-profile-form');
    const identity = form.elements.namedItem('clientIdentity');
    const custom = form.elements.namedItem('customUserAgent');
    assert.ok(identity, 'Provider settings must expose a client identity selector');
    assert.ok(custom);
    assert.equal(identity.value, 'opencode');
    assert.ok(custom.closest('[hidden]'));
    identity.value = 'custom';
    identity.dispatchEvent(new f.w.Event('change', { bubbles: true }));
    assert.equal(custom.closest('[hidden]'), null);
    custom.value = 'LocalCoder/7.0';
    form.dispatchEvent(new f.w.Event('submit', { bubbles: true, cancelable: true }));
    assert.equal(api.getActiveProvider().clientIdentity, 'custom');
    assert.equal(api.getActiveProvider().customUserAgent, 'LocalCoder/7.0');
    identity.value = 'claude-code';
    identity.dispatchEvent(new f.w.Event('change', { bubbles: true }));
    form.dispatchEvent(new f.w.Event('submit', { bubbles: true, cancelable: true }));
    assert.equal(api.getActiveProvider().clientIdentity, 'claude-code');
    assert.ok(custom.closest('[hidden]'));
  } finally { f.close(); }
});

domTest('compact chat keeps advanced editors in Settings and has one integrated composer', () => {
  const f = setup();
  try {
    const api = f.w.AgyCustomProvider;
    api.saveProvider({ ...api.getTemplates()[0], model: 'one' });
    api.openPanel();
    const chat = f.doc.querySelector('#agy-cp-chat-panel');
    const settings = f.doc.querySelector('#agy-cp-providers-panel');
    const header = f.doc.querySelector('.agy-cp-header');
    assert.ok(header.querySelector('[data-cp-tab="chat"]'));
    assert.ok(header.querySelector('[data-cp-tab="providers"]'));
    assert.ok(header.querySelector('#agy-cp-quick-model'));
    assert.equal(chat.querySelector('#agy-cp-agent-prompt'), null);
    assert.ok(settings.querySelector('#agy-cp-agent-prompt'));
    assert.ok(settings.querySelector('#agy-cp-history'));
    const send = f.doc.querySelector('#agy-cp-send');
    assert.ok(send.closest('.agy-cp-prompt-row'));
    assert.ok(send.closest('.agy-cp-prompt-row').querySelector('#agy-cp-prompt'));
    assert.equal(f.doc.querySelector('.agy-cp-composer small'), null);
    const previous = f.doc.querySelector('#agy-cp-prompt');
    previous.value = 'unsent draft';
    header.querySelector('[data-cp-tab="providers"]').click();
    header.querySelector('[data-cp-tab="chat"]').click();
    assert.equal(previous.value, 'unsent draft');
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

domTest('header switches catalog models, reasoning and modes without opening Settings', () => {
  const f = setup();
  try {
    const api = f.w.AgyCustomProvider;
    const p = api.saveProvider({ ...api.getTemplates()[0], id: 'pro', model: 'one', models: [
      { modelId: 'one', displayName: 'First' }, { modelId: 'two', displayName: 'Second', reasoningEffort: 'high' }
    ] });
    api.setActiveProvider(p.id); api.openPanel();
    const model = f.doc.querySelector('#agy-cp-quick-model');
    assert.ok(model);
    model.value = 'two'; model.dispatchEvent(new f.w.Event('change', { bubbles: true }));
    assert.equal(api.getActiveProvider().model, 'two');
    f.doc.querySelector('[data-cp-effort="xhigh"]').click();
    assert.equal(api.getActiveProvider().models[1].reasoningEffort, 'xhigh');
    const mode = f.doc.querySelector('#agy-cp-agent-mode'); mode.value = 'plan';
    mode.dispatchEvent(new f.w.Event('change', { bubbles: true }));
    assert.equal(api.getAgentMode().id, 'plan');
    assert.equal(f.doc.querySelector('#agy-cp-providers-panel').hidden, true);
  } finally { f.close(); }
});

domTest('chat renders safe collapsible reasoning and persisted token/speed metrics', async () => {
  const f = setup();
  try {
    const api = f.w.AgyCustomProvider;
    api.saveProvider({ ...api.getTemplates()[0], id: 'metrics', model: 'one' });
    let sent;
    f.w.fetch = async (_url, init) => {
      sent = JSON.parse(init.body);
      return Response.json({ choices: [{ message: { content: 'Done', reasoning_content: '<img onerror=alert(1)>summary' } }], usage: { prompt_tokens: 12, completion_tokens: 6 } });
    };
    api.openPanel();
    f.doc.querySelector('#agy-cp-prompt').value = 'Hi';
    f.doc.querySelector('#agy-cp-chat-form').dispatchEvent(new f.w.Event('submit', { bubbles: true, cancelable: true }));
    await new Promise(resolve => setTimeout(resolve, 30));
    const log = f.doc.querySelector('#agy-cp-messages');
    assert.ok(log.querySelector('details.agy-cp-reasoning'));
    assert.equal(log.querySelectorAll('img,[onerror]').length, 0);
    assert.match(log.textContent, /12.*prompt.*6.*completion.*tok\/s.*ms/);
    assert.match(sent.messages[0].content, /implement|engineer/i);
    const saved = JSON.parse(f.w.localStorage.getItem('agy_custom_provider_history_v1'))[0].messages[1];
    assert.match(saved.reasoning, /summary/);
    assert.equal(saved.usage.prompt_tokens, 12);
  } finally { f.close(); }
});

domTest('provider form saves per-model settings, adds models and imports OpenCode via explicit button', () => {
  const f = setup();
  try {
    const api = f.w.AgyCustomProvider; api.openPanel('providers');
    const form = f.doc.querySelector('#agy-cp-profile-form');
    form.elements.namedItem('model').value = 'one';
    form.elements.namedItem('displayName').value = 'First model';
    form.elements.namedItem('contextWindow').value = '200000';
    form.elements.namedItem('extraBody').value = '{"provider":{"order":["a"]}}';
    form.dispatchEvent(new f.w.Event('submit', { bubbles: true, cancelable: true }));
    assert.equal(api.getActiveProvider().models[0].contextWindow, 200000);
    f.doc.querySelector('[data-cp-action="add-model"]').click();
    form.elements.namedItem('model').value = 'two';
    form.dispatchEvent(new f.w.Event('submit', { bubbles: true, cancelable: true }));
    assert.equal(api.getActiveProvider().models.length, 2);
    f.doc.querySelector('#agy-cp-transfer').value = JSON.stringify({ provider: { local: { options: { baseURL: 'http://localhost:11434/v1' }, models: { coder: { name: 'Local coder' } } } } });
    f.doc.querySelector('[data-cp-action="import-opencode"]').click();
    assert.equal(api.getActiveProvider().model, 'coder');
  } finally { f.close(); }
});

domTest('the floating launcher is opt-in and the drawer stacks above other patch controls', () => {
  const f = setup({ launcher: true });
  try {
    assert.equal(f.doc.querySelectorAll('#agy-custom-provider-launcher').length, 1);
    const style = f.doc.createElement('style');
    style.textContent = fs.readFileSync(path.join(__dirname, '../../..', 'custom_provider.css'), 'utf8');
    f.doc.head.appendChild(style);
    const overlay = f.doc.createElement('button'); overlay.style.cssText = 'position:fixed;z-index:2147483003';
    f.doc.body.appendChild(overlay);
    f.w.AgyCustomProvider.openPanel();
    assert.ok(Number(f.w.getComputedStyle(f.doc.getElementById('agy-custom-provider')).zIndex) > Number(f.w.getComputedStyle(overlay).zIndex));
  } finally { f.close(); }
});

function modelMenu(f, markup) {
  const menu = f.doc.createElement('div');
  menu.setAttribute('role', 'menu');
  menu.innerHTML = markup || '<div data-testid="model-selector-panel"><div class="models"><button data-testid="model-selector-item">Gemini 4 Neon</button><button>Claude Sonnet 5.5</button></div><div class="footer"><button role="menuitem"><span>View Usage</span></button></div></div>';
  f.doc.body.appendChild(menu);
  return menu;
}

const menuSettled = () => new Promise(resolve => setTimeout(resolve, 240));

domTest('native model menus insert one live custom catalog above View Usage and open the selected chat', async () => {
  const f = setup();
  try {
    const api = f.w.AgyCustomProvider;
    api.saveProvider({ ...api.getTemplates()[0], id: 'first', name: 'First provider', model: 'one' });
    const p = api.saveProvider({ ...api.getTemplates()[0], id: 'xingchi', name: 'Xingchi API', model: 'old', models: [
      { modelId: 'old' }, { modelId: 'sol6.1', displayName: 'Sol 6.1 <img src=x onerror=alert(1)>' }
    ] });
    const menu = modelMenu(f);
    let dismissed = 0;
    menu.addEventListener('keydown', event => { if (event.key === 'Escape') dismissed++; });
    await menuSettled();
    const panel = menu.querySelector('[data-testid="model-selector-panel"]');
    const section = panel.querySelector('[data-agy-cp-injected="1"]');
    assert.ok(section, 'Custom models must appear inside the native menu');
    assert.equal(menu.querySelectorAll('[data-agy-cp-injected="1"]').length, 1);
    assert.equal(section.nextElementSibling.className, 'footer');
    assert.match(section.textContent, /Custom Providers.*Xingchi API.*Custom/);
    assert.equal(section.querySelectorAll('img,[onerror]').length, 0);
    assert.equal(section.querySelectorAll('[data-cp-menu-model]').length, 3);
    section.querySelector('[data-cp-menu-model="sol6.1"]').click();
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.ok(dismissed > 0, 'The host menu closes before opening the custom drawer');
    assert.equal(api.getActiveProvider().id, p.id);
    assert.equal(api.getActiveProvider().model, 'sol6.1');
    assert.equal(f.doc.getElementById('agy-custom-provider').hidden, false);
    assert.equal(f.doc.getElementById('agy-cp-chat-panel').hidden, false);
    api.closePanel();
    api.saveProvider({ ...api.getActiveProvider(), name: 'Renamed Xingchi', models: [{ modelId: 'sol6.1', displayName: 'Updated model' }] });
    await menuSettled();
    assert.equal(menu.querySelectorAll('[data-agy-cp-injected="1"]').length, 1);
    assert.match(menu.querySelector('[data-agy-cp-injected]').textContent, /Updated model.*Renamed Xingchi/);
    assert.equal(menu.querySelector('[data-cp-menu-model="old"]'), null);
    api.deleteProvider('xingchi');
    await menuSettled();
    assert.equal(menu.querySelector('[data-cp-menu-model="sol6.1"]'), null);
    menu.querySelector('[data-cp-menu-manage]').click();
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(f.doc.getElementById('agy-cp-providers-panel').hidden, false);
  } finally { f.close(); }
});

domTest('semantic Model bottom sheets work without usage and unrelated menus stay untouched', async () => {
  const f = setup();
  try {
    const unrelated = modelMenu(f, '<button>History</button><p>Claude wrote this message</p>');
    const sheet = f.doc.createElement('section'); sheet.setAttribute('role', 'dialog');
    sheet.innerHTML = '<h2>Model</h2><div><button>Gemini 4 Neon</button><button>Claude Sonnet 5.5</button></div>';
    f.doc.body.appendChild(sheet);
    const usageOnly = modelMenu(f, '<button role="menuitem">View Usage</button>');
    await menuSettled();
    assert.equal(unrelated.querySelector('[data-agy-cp-injected]'), null);
    assert.equal(sheet.querySelectorAll('[data-agy-cp-injected="1"]').length, 1);
    assert.equal(usageOnly.querySelectorAll('[data-agy-cp-injected="1"]').length, 1);
    assert.equal(usageOnly.firstElementChild.getAttribute('data-agy-cp-injected'), '1');
    sheet.querySelector('[data-cp-menu-manage]').click();
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(f.doc.getElementById('agy-cp-providers-panel').hidden, false);
  } finally { f.close(); }
});

domTest('host rerenders and cloned menus recover without duplicate sections or mutation loops', async () => {
  const f = setup();
  try {
    const menu = modelMenu(f);
    await menuSettled();
    menu.querySelector('[data-agy-cp-injected]').remove();
    await menuSettled();
    assert.equal(menu.querySelectorAll('[data-agy-cp-injected="1"]').length, 1, 'Repair a section removed by a host update');
    const clone = menu.cloneNode(true); f.doc.body.appendChild(clone);
    await menuSettled();
    assert.equal(clone.querySelectorAll('[data-agy-cp-injected="1"]').length, 1, 'A cloned marker must not create a second section');
    clone.querySelector('[data-cp-menu-manage]').click();
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(f.doc.getElementById('agy-cp-providers-panel').hidden, false, 'Cloned sections must have working actions');
    let mutations = 0;
    const observer = new f.w.MutationObserver(changes => { mutations += changes.length; });
    observer.observe(menu, { childList: true, subtree: true });
    menu.setAttribute('data-state', 'open');
    await menuSettled(); await menuSettled(); observer.disconnect();
    assert.equal(mutations, 0, 'An unchanged menu is not rebuilt on observer scans');
  } finally { f.close(); }
});

domTest('native menu items are recognized without a title and hidden menus wait until opened', async () => {
  const f = setup();
  try {
    const menu = modelMenu(f, '<button role="menuitem">Gemini 4 Neon</button><button role="menuitem">Claude Sonnet 5.5</button>');
    menu.hidden = true;
    await menuSettled();
    assert.equal(menu.querySelector('[data-agy-cp-injected]'), null);
    menu.hidden = false;
    await menuSettled();
    assert.equal(menu.querySelectorAll('[data-agy-cp-injected="1"]').length, 1);
  } finally { f.close(); }
});

domTest('selecting a custom menu model during generation does not reroute the in-flight conversation', async () => {
  const f = setup();
  try {
    const api = f.w.AgyCustomProvider;
    api.saveProvider({ ...api.getTemplates()[0], id: 'generating', model: 'one' });
    api.saveProvider({ ...api.getTemplates()[0], id: 'other', model: 'two' });
    const menu = modelMenu(f);
    await menuSettled();
    f.w.fetch = (_url, init) => new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true }));
    api.openPanel(); f.doc.querySelector('#agy-cp-prompt').value = 'Keep generating';
    f.doc.querySelector('#agy-cp-chat-form').dispatchEvent(new f.w.Event('submit', { bubbles: true, cancelable: true }));
    api.closePanel();
    menu.querySelector('[data-cp-menu-model="two"]').click();
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(api.getActiveProvider().id, 'generating');
    assert.match(f.doc.querySelector('#agy-cp-status').textContent, /Stop.*generation/);
    f.doc.querySelector('#agy-cp-send').click();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.doc.querySelector('#agy-cp-send').textContent, 'Send');
  } finally { f.close(); }
});
