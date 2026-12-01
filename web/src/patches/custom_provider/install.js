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
