const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('teleprompterAPI', {
  snapToNotch: () => ipcRenderer.invoke('window:snap-notch'),
  setMode: (mode) => ipcRenderer.invoke('window:set-mode', mode),
  setAlwaysOnTop: (enabled) => ipcRenderer.invoke('window:set-always-on-top', enabled),
  setContentProtection: (enabled) => ipcRenderer.invoke('window:set-content-protection', enabled),
  minimize: () => ipcRenderer.invoke('window:minimize'),
  close: () => ipcRenderer.invoke('window:close'),

  openQuickTime: () => ipcRenderer.invoke('quicktime:open'),
  requestMediaAccess: () => ipcRenderer.invoke('media:request-access'),

  openScriptDialog: () => ipcRenderer.invoke('script:open-dialog'),
  listWorkspaceScripts: () => ipcRenderer.invoke('script:list-workspace'),
  readScriptFile: (filePath) => ipcRenderer.invoke('script:read-file', filePath),
  getInitialScript: () => ipcRenderer.invoke('script:get-initial'),

  saveRecording: (payload) => ipcRenderer.invoke('recording:save', payload),
  revealInFinder: (filePath) => ipcRenderer.invoke('shell:reveal', filePath),

  voiceStart: (opts) => ipcRenderer.invoke('voice:start', opts),
  voiceStop: () => ipcRenderer.invoke('voice:stop'),
  voiceSendAudio: (pcm16Base64) => ipcRenderer.send('voice:audio', pcm16Base64),
  voiceSendPrompt: (text) => ipcRenderer.send('voice:prompt', text),
  voiceReset: () => ipcRenderer.send('voice:reset'),
  onVoiceEvent: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('voice:event', handler);
    return () => ipcRenderer.removeListener('voice:event', handler);
  },

  mobileStart: () => ipcRenderer.invoke('mobile:start'),
  mobileStop: () => ipcRenderer.invoke('mobile:stop'),
  mobileSyncScript: (payload) => ipcRenderer.send('mobile:sync-script', payload),
  onMobileClients: (callback) => {
    const handler = (_event, count) => callback(count);
    ipcRenderer.on('mobile:clients', handler);
    return () => ipcRenderer.removeListener('mobile:clients', handler);
  },

  onHotkey: (callback) => {
    const handler = (_event, action) => callback(action);
    ipcRenderer.on('hotkey:trigger', handler);
    return () => ipcRenderer.removeListener('hotkey:trigger', handler);
  },

  agentStatus: () => ipcRenderer.invoke('agent:status'),
  agentEnsure: () => ipcRenderer.invoke('agent:ensure'),
});
