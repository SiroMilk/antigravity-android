# Custom Provider handoff

Standalone patch for Antigravity Android's WebUI. It has no core namespace,
CSRF, native bridge, framework or npm runtime dependency. Requests use absolute
provider URLs through `window.fetch`; the existing core rewrite leaves these
URLs alone. This drawer is a **separate direct chat**, not an override for the
built-in agent's transport or model menu.

## Integration (Master-owned; not changed by this patch)

`web/build.sh` consumes `web/src.manifest`. Append this manifest block after
the core bundle (after the other patches is also fine):

```text
bundle iife patches/custom_provider.js
src/patches/custom_provider/store.js
src/patches/custom_provider/client.js
src/patches/custom_provider/markdown.js
src/patches/custom_provider/ui.js
src/patches/custom_provider/public-api.js
src/patches/custom_provider/install.js
```

Load `./generated/patches/custom_provider.js` from the WebUI. **Do not put test
files into the manifest.** The fragments share one IIFE, not the core IIFE.
The install fragment loads `web/custom_provider.css` automatically from the
web asset root. A manually added stylesheet link can use the ID
`agy-custom-provider-style` to prevent duplicate loading.

Optional settings, assigned before loading the generated patch:

```js
window.__AG_CUSTOM_PROVIDER_OPTIONS__ = {
  launcher: false, // omit to show the floating Custom AI button
  cssUrl: './custom_provider.css' // omit for automatic asset-root resolution
};
```

No edits were made to build.sh, src.manifest, index.html or src/core/.

## Public API

```js
AgyCustomProvider.openPanel();
AgyCustomProvider.openPanel('providers'); // also accepts { tab: 'providers' }
AgyCustomProvider.togglePanel();
AgyCustomProvider.closePanel();
AgyCustomProvider.getActiveProvider(); // cloned profile, or null
AgyCustomProvider.listProviders();     // cloned profiles

const controller = new AbortController();
const result = await AgyCustomProvider.chat([
  { role: 'user', content: 'Explain this function.' }
], {
  // All optional: defaults to the active saved provider.
  providerId: 'saved-profile-id',
  // provider: profileObject, // alternatively a full profile or saved ID
  // model: 'exact-model-id',
  // temperature: 0,
  // maxTokens: 4096,
  // systemPrompt: 'Be concise.',
  stream: true,
  signal: controller.signal,
  timeoutMs: 180000,
  onToken: function (token, accumulatedText) { /* update caller UI */ }
});
// result: { content, model, providerId, usage, finishReason }
// controller.abort() cancels fetch and the reader. Requests are never retried.
```

Additional integration helpers: `getTemplates()`, `saveProvider(profile)`,
`setActiveProvider(id)`, `deleteProvider(id)`, `fetchModels(profileOrId, opts)`,
`testConnection(profileOrId, opts)`, `exportConfig(includeSecrets = false)`,
`importConfig(jsonText)`. Template IDs: `openai`, `openrouter`, `deepseek`,
`anthropic`, `gemini`, `local`, `custom`. Template objects supply a name, Base
URL and protocol; saved profiles also accept API key, model, custom headers,
temperature, max tokens, system prompt and a cached model list.

The library-level `chat()` does not write conversation history. The drawer
does: up to 30 conversations and 200 messages per conversation in
`agy_custom_provider_history_v1`. Incomplete/stopped assistant responses remain
visible but are not resent. Profiles use exactly `agy_custom_providers_v1`.

## Safety and compatibility

- User configuration must explicitly save a profile; no startup requests,
  telemetry or third-party Markdown assets are loaded.
- API keys, custom headers and conversations are plaintext localStorage data.
  Public profile getters contain credentials for trusted in-page consumers.
  Exports omit keys **and all custom headers** unless explicitly requested.
  The UI requires confirmation for sensitive export and replacement import.
- Only absolute HTTP(S) Base URLs are accepted; credentials, query strings
  and fragments in Base URLs are rejected. Profile Custom starts with no URL.
- Requests omit cookies/core CSRF, disallow redirects, set no-referrer and have
  abortable deadlines. Direct requests still require working provider CORS,
  TLS, Android network permissions, and (for HTTP) mixed-content policy. No
  proxy or bypass is silently installed. Anthropic browser opt-in is set.
- Test uses **GET /models**, not a potentially billed generation. A successful
  models response does not prove model-specific completion permissions.
  Providers without `/models` can still be used with a manual model ID.
  Discovery reads the returned model page; enter an ID manually if a vendor
  paginates and the desired model is not in that page.
- Chat supports OpenAI Chat Completions and Anthropic Messages text protocols,
  SSE and non-stream JSON. It is not a Responses API, tool-use or image client.
  Vendor/model-specific parameter restrictions can still cause a provider HTTP
  error; leave temperature empty to omit it. No model IDs are hardcoded.
- Markdown is a safe subset: headings, paragraphs, emphasis, inline/fenced
  code, lists, quotes, rules and safe links. HTML is text; external images are
  not loaded. Code and response Copy include clipboard fallback for WebViews.
- Desktop/mobile drawer, runtime theme updates, reduced motion, labeled form
  controls, tab navigation, Escape, focus trapping and focus restoration are
  implemented without changing host body styles or scroll settings.
- JSON can be pasted, copied, imported from a file, or requested as a download.
  If the Android host does not handle Blob downloads, Copy JSON remains usable.

## Verification

```sh
for f in web/src/patches/custom_provider/*.js web/src/patches/custom_provider/*.cjs; do
  node --check "$f" || exit
done
node --test web/src/patches/custom_provider/selftest.cjs
# Optional DOM test dependency supplied by the test environment, not the app:
AGY_TEST_JSDOM=/path/to/node_modules/jsdom \
  node --test web/src/patches/custom_provider/selftest-dom.cjs
bash web/tests/selftest.sh
```

Implementation verification: all eight JS/CJS files passed syntax checks;
16 client/storage plus 5 DOM integration regressions passed (21 total).
The existing web build selftest also passed on a disposable copy. A native
Chromium smoke attempt could not launch because the environment's
`libcairo.so.2` dependency was unavailable; no rendered-screen/device or live
paid-provider result is claimed. The unrelated native runtime/E2E master suite
was not run because it assembles/starts a core runtime outside this task.
