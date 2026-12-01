# Custom Provider handoff

Standalone patch for Antigravity Android's WebUI. It has no core namespace,
CSRF, framework or npm runtime dependency. Requests prefer `window.AgyNativeHttp`
when the Android host provides it, otherwise use absolute provider URLs through
`window.fetch`. Custom models appear in the native **Model** menu above **View
Usage**; selecting one opens a **separate direct chat**, not an override for the
built-in agent's transport or execution tools.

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
  launcher: true, // opt-in: the floating Custom AI button is hidden by default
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
// result: { content, reasoning, model, providerId, usage, finishReason,
//           latencyMs, durationMs, tokensPerSecond }
// controller.abort() cancels native HTTP/fetch and the reader. Requests are never retried.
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

## Pro provider / model configuration (v2 API)

- Existing v1 profiles, selected model IDs, cached string model lists and
  histories are migrated on read; the storage keys and version-1 import shape
  remain compatible. Models are now objects, not strings. Model discovery
  **merges** IDs into the catalog without replacing existing model settings.
- Each model has `modelId`, `displayName`, `contextWindow`, `maxOutputTokens`,
  `reasoningEffort` (`none`, `low`, `medium`, `high`, `xhigh`), `thinkingBudget`,
  `temperature`, `topP`, `frequencyPenalty`, `presencePenalty`, `extraBody`, and
  boolean `capabilities.streaming/thinking/vision/tools`. Blank sampling values
  omit that parameter. Context windows are declared metadata, not token counting
  or automatic conversation truncation. Unknown limits are left blank.
- The chat header selects provider, catalog model, reasoning effort and
  Build/Plan/Debug/Review/Custom instruction presets. Every mode prompt is
  editable and persisted independently; the provider system prompt is appended.
  These modes do **not** add filesystem, shell or autonomous tool execution.
- OpenAI-compatible requests map effort to `reasoning_effort`. Anthropic manual
  thinking maps effort to a budget (low 1024 / medium 4096 / high 8192 / xhigh
  16384, capped below max output); an explicit budget must be at least 1024 and
  below max output. Sampling controls are omitted while thinking. For a model
  that only supports adaptive thinking, explicitly use an `extraBody` override:
  `{"thinking":{"type":"adaptive"},"output_config":{"effort":"high"}}`.
  No model-specific adaptive mode or unsupported effort level is guessed.
- Off/none omits mapped reasoning fields: it keeps provider defaults rather
  than promising that a reasoning-only model stops thinking. The Thinking
  capability toggle gates automatic mapping; explicit extraBody overrides still
  apply. Vendor/model support remains necessary.
- `extraBody` is JSON-validated and deep-merged last (arrays replace). For
  example, `{"provider":{"order":["provider-name"]}}` for routing, or
  `{"options":{"num_ctx":128000}}` for a server accepting Ollama options.
  Prototype keys and overriding `model/messages/system/stream` are rejected.
  Use matching chat options for those reserved fields. Official OpenAI reasoning
  model IDs use `max_completion_tokens`; other endpoints can opt in through
  extraBody. Streaming requests ask for usage via `stream_options.include_usage`;
  a server that rejects it can override that object in extraBody.
- Provider-supplied `reasoning_content`, `reasoning`, `reasoning_text`,
  OpenRouter reasoning details, Anthropic thinking blocks/deltas and OpenAI
  summary SSE events are rendered as a safe, collapsible text block. The client
  does not invent or expose hidden thinking that the API does not return.
- Usage tails (including usage-only SSE events) are retained with each reply.
  Prompt/completion counts use the API's counters. `tok/s` is completion tokens
  divided by total request duration; latency is time to first content/reasoning
  token. Missing counts are not estimated. These metrics and visible reasoning
  survive history reload. Tool-use responses fail explicitly: tools/vision
  capability flags are catalog metadata, not a tool runner or image composer.

New public helpers: `setActiveModel(providerId, modelId)`,
`setReasoningEffort(providerId, effort)`, `getAgentModes()`, `getAgentMode()`,
`setAgentMode(id)`, `saveAgentPrompt(id, text)`, `importOpenCode(jsonText)` and
`exportOpenCode(includeSecrets = false)`. `chat()` additionally accepts `topP`,
`frequencyPenalty`, `presencePenalty`, `reasoningEffort`, `thinkingBudget`,
`maxOutputTokens`, `extraBody`, `agentMode`, `onReasoning(delta, accumulated)` and
`onUsage(usage)`. Library calls do not prepend a mode unless `agentMode` is set.

### OpenCode interoperability

The explicit **Import from opencode.json** button (and automatic JSON import)
accepts legacy `provider.<id>.options.baseURL/apiKey/models` and native
`providers.<id>.settings/body/models` configurations. Model aliases (`modelID`),
display names, context/output limits, sampling, reasoning/thinking controls and
supported capability metadata are imported. Root default selection can be a
`provider/model` string or `{providerID, model}`. Provider-level generation
defaults apply before per-model settings. Export emits the native
`providers/settings/body` format; the app's own JSON is the lossless backup for
all drawer-specific fields and presets.

The import is a supported **text API subset**, not an OpenCode runtime:
OpenAI-compatible/OpenRouter/DeepSeek and Anthropic transports are supported;
Responses-only, Google-native, Bedrock, OAuth/plugin runtimes are not. JSONC
comments must be removed. Environment/file references are not resolved or sent
as credentials; re-enter the key locally. Agents, permissions, plugins,
variants, per-model transports/headers and other runtime settings are not
imported. No scripts or packages from a config are executed or installed.
Custom extraBody may itself contain secrets; review it before sharing even a
default key-redacted export. API keys and custom headers are still opt-in.

Reference shapes verified against the official OpenCode `/docs/providers` and
`/docs/models` guides, including native package, modelID, settings/body and
capabilities layouts. Manual/adaptive thinking constraints were checked in the
official Claude extended-thinking guide. No live paid API call was made.

## Safety and compatibility

- User configuration must explicitly save a profile; no startup requests,
  telemetry or third-party Markdown assets are loaded.
- API keys, custom headers and conversations are plaintext localStorage data.
  Public profile getters contain credentials for trusted in-page consumers.
  Exports omit keys **and all custom headers** unless explicitly requested.
  The UI requires confirmation for sensitive export and replacement import.
- Only absolute HTTP(S) Base URLs are accepted; credentials, query strings
  and fragments in Base URLs are rejected. Profile Custom starts with no URL.
- Browser requests omit cookies/core CSRF, disallow redirects, set no-referrer
  and have abortable deadlines. On Android, an available `AgyNativeHttp` bridge
  handles chat, model discovery and connection tests outside browser CORS and
  mixed-content enforcement. TLS and native Android network policy still apply.
  Browser fallback still requires provider CORS/mixed-content permission.
  A native error is never retried via fetch. Anthropic browser opt-in is set.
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

Implementation verification: all JS/CJS fragments passed syntax checks;
35 client/storage/native-transport plus 14 DOM integration regressions passed.
The existing web build selftest also passed on a disposable copy. A native
Chromium smoke attempt could not launch because the environment's
`libcairo.so.2` dependency was unavailable; no rendered-screen/device or live
paid-provider result is claimed. The unrelated native runtime/E2E master suite
was not run because it assembles/starts a core runtime outside this task.
