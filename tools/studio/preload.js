const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('studio', {
  getInfo: () => ipcRenderer.invoke('studio:get-info'),
  listProjects: () => ipcRenderer.invoke('studio:list-projects'),
  getProject: (slug) => ipcRenderer.invoke('studio:get-project', slug),
  saveEditNotes: (slug, content) => ipcRenderer.invoke('studio:save-edit-notes', { slug, content }),
  saveScript: (slug, content) => ipcRenderer.invoke('studio:save-script', { slug, content }),
  pickFile: (kind) => ipcRenderer.invoke('studio:pick-file', { kind }),
  createProject: (payload) => ipcRenderer.invoke('studio:create-project', payload),
  createScriptProject: (payload) => ipcRenderer.invoke('studio:create-script-project', payload),
  attachFootage: (payload) => ipcRenderer.invoke('studio:attach-footage', payload),
  openTeleprompter: (payload) => ipcRenderer.invoke('studio:open-teleprompter', payload),
  revealPath: (targetPath) => ipcRenderer.invoke('studio:reveal-path', targetPath),
  openPath: (targetPath) => ipcRenderer.invoke('studio:open-path', targetPath),
  openExternal: (url) => ipcRenderer.invoke('studio:open-external', url),
  getPathForFile: (file) => webUtils.getPathForFile(file),
  startPreview: (slug) => ipcRenderer.invoke('studio:preview-start', slug),
  stopPreview: () => ipcRenderer.invoke('studio:preview-stop'),
  getPreviewStatus: () => ipcRenderer.invoke('studio:preview-status'),
  startRender: (slug) => ipcRenderer.invoke('studio:render-start', slug),
  cancelRender: () => ipcRenderer.invoke('studio:render-cancel'),
  checkProject: (slug) => ipcRenderer.invoke('studio:check-project', slug),
  listPinNotes: (slug) => ipcRenderer.invoke('studio:pin-list', slug),
  addPinNote: (slug, note) => ipcRenderer.invoke('studio:pin-add', { slug, note }),
  togglePinNote: (slug, noteId) => ipcRenderer.invoke('studio:pin-toggle', { slug, noteId }),
  deletePinNote: (slug, noteId) => ipcRenderer.invoke('studio:pin-delete', { slug, noteId }),
  listSceneLibrary: () => ipcRenderer.invoke('studio:scene-library'),
  promoteScene: (slug, sceneFilename, targetName, overwrite = false) =>
    ipcRenderer.invoke('studio:scene-promote', { slug, sceneFilename, targetName, overwrite }),
  getBrandVault: () => ipcRenderer.invoke('studio:brand-get'),
  saveBrandFile: (filename, content) => ipcRenderer.invoke('studio:brand-save', { filename, content }),
  getLocalIndexStats: () => ipcRenderer.invoke('studio:local-index-stats'),
  searchLocalIndex: (options) => ipcRenderer.invoke('studio:local-index-search', options),
  rebuildLocalIndex: (force = false) => ipcRenderer.invoke('studio:local-index-rebuild', force),
  loadCaptions: (slug) => ipcRenderer.invoke('studio:captions-load', slug),
  saveCaptions: (slug, payload) => ipcRenderer.invoke('studio:captions-save', { slug, payload }),
  getAgentEnv: () => ipcRenderer.invoke('studio:agent-env'),
  getAgentConfig: () => ipcRenderer.invoke('studio:agent-config-get'),
  saveAgentConfig: (config) => ipcRenderer.invoke('studio:agent-config-save', config),
  previewAgentPrompt: (slug, mode) => ipcRenderer.invoke('studio:agent-prompt-preview', { slug, mode }),
  getProjectFingerprint: (slug) => ipcRenderer.invoke('studio:project-fingerprint', slug),
  runAgentPass: (slug, options) => ipcRenderer.invoke('studio:agent-run', { slug, options }),
  cancelAgentRun: () => ipcRenderer.invoke('studio:agent-cancel'),
  listAgentRuns: (slug) => ipcRenderer.invoke('studio:agent-runs', slug),
  openAntigravityApp: () => ipcRenderer.invoke('studio:agent-open-app'),
  copyToClipboard: (text) => ipcRenderer.invoke('studio:clipboard-copy', text),
  getAudioSyncStatus: (slug) => ipcRenderer.invoke('studio:audio-status', slug),
  syncExternalAudio: (slug, options) => ipcRenderer.invoke('studio:audio-sync', { slug, options }),
  auditClaimsGate: (slug) => ipcRenderer.invoke('studio:claims-audit', slug),
  approveClaimsGate: (slug, payload) => ipcRenderer.invoke('studio:claims-approve', { slug, payload }),
  getSdkBackendStatus: () => ipcRenderer.invoke('studio:sdk-backend-status'),
  ensureSdkBackend: () => ipcRenderer.invoke('studio:sdk-backend-ensure'),
  getWatcherStatus: () => ipcRenderer.invoke('studio:watcher-status'),
  startWatcher: () => ipcRenderer.invoke('studio:watcher-start'),
  stopWatcher: () => ipcRenderer.invoke('studio:watcher-stop'),
  getOutlierPulse: () => ipcRenderer.invoke('studio:ideas-pulse-get'),
  runOutlierPulse: (options) => ipcRenderer.invoke('studio:ideas-pulse-run', options),
  getLiveOverview: () => ipcRenderer.invoke('studio:live-overview-get'),
  runSundayLive: (payload) => ipcRenderer.invoke('studio:live-run', payload),
  promoteClipToStudio: (payload) => ipcRenderer.invoke('studio:live-clip-promote', payload),
  cancelIdeasLiveTask: () => ipcRenderer.invoke('studio:ideas-live-cancel'),
  onIdeasLiveLog: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('studio:ideas-live-log', handler);
    return () => ipcRenderer.removeListener('studio:ideas-live-log', handler);
  },
  onWatcherLog: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('studio:watcher-log', handler);
    return () => ipcRenderer.removeListener('studio:watcher-log', handler);
  },
  onProjectsChanged: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('studio:projects-changed', handler);
    return () => ipcRenderer.removeListener('studio:projects-changed', handler);
  },
  onPipelineLog: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('studio:pipeline-log', handler);
    return () => ipcRenderer.removeListener('studio:pipeline-log', handler);
  },
  onAttachLog: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('studio:attach-log', handler);
    return () => ipcRenderer.removeListener('studio:attach-log', handler);
  },
  onPreviewLog: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('studio:preview-log', handler);
    return () => ipcRenderer.removeListener('studio:preview-log', handler);
  },
  onRenderLog: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('studio:render-log', handler);
    return () => ipcRenderer.removeListener('studio:render-log', handler);
  },
  onAgentLog: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('studio:agent-log', handler);
    return () => ipcRenderer.removeListener('studio:agent-log', handler);
  },
  onPlayheadUpdate: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('studio:playhead-update', handler);
    return () => ipcRenderer.removeListener('studio:playhead-update', handler);
  },
});
