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
