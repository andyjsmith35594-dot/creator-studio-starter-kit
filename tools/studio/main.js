const { app, BrowserWindow, ipcMain, dialog, shell, session, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const { pathToFileURL } = require('url');
const pipeline = require('./pipeline');
const stage3 = require('./stage3');
const stage4 = require('./stage4');
const queueWatcher = require('./queue_watcher');
const agentBackend = require('../agent_backend/client_launcher');
const ideasLive = require('./ideas_live');

let mainWindow = null;
let isCreatingProject = false;
let isRenderingOrChecking = false;
let playheadTimer = null;
let playheadInFlight = false;
let lastPlayheadFormatted = null;

function formatPlayheadTime(seconds) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return null;
  const clamped = Math.max(0, seconds);
  const mins = Math.floor(clamped / 60);
  const secs = clamped - mins * 60;
  const whole = Math.floor(secs);
  const tenths = Math.floor((secs - whole) * 10 + 1e-6);
  const paddedSecs = String(whole).padStart(2, '0');
  return `${mins}:${paddedSecs}.${tenths}`;
}

const PLAYHEAD_PROBE_JS = `(() => {
  try {
    if (window.__timelines && window.__timelines.main && typeof window.__timelines.main.time === 'function') {
      const t = window.__timelines.main.time();
      if (typeof t === 'number' && Number.isFinite(t)) return { seconds: t, source: 'gsap' };
    }
    if (window.__playerStore && typeof window.__playerStore.getState === 'function') {
      const st = window.__playerStore.getState();
      if (st && typeof st.currentTime === 'number' && Number.isFinite(st.currentTime)) {
        return { seconds: st.currentTime, source: 'store' };
      }
    }
    const vid = document.querySelector('#speaker-video, video');
    if (vid && typeof vid.currentTime === 'number' && Number.isFinite(vid.currentTime)) {
      return { seconds: vid.currentTime, source: 'video' };
    }
  } catch {}
  return null;
})()`;

async function readPreviewPlayhead() {
  if (!mainWindow || mainWindow.isDestroyed()) return null;
  const status = pipeline.getPreviewStatus();
  if (!status.running) return null;

  const mainFrame = mainWindow.webContents.mainFrame;
  if (!mainFrame || !Array.isArray(mainFrame.framesInSubtree)) return null;

  // Check nested frames (composition iframe first, then studio iframe)
  const subframes = mainFrame.framesInSubtree.filter((f) => f !== mainFrame);
  for (let i = subframes.length - 1; i >= 0; i -= 1) {
    const frame = subframes[i];
    try {
      const res = await frame.executeJavaScript(PLAYHEAD_PROBE_JS, true);
      if (res && typeof res.seconds === 'number' && Number.isFinite(res.seconds)) {
        return res;
      }
    } catch {
      // Frame may be navigating or disposed
    }
  }
  return null;
}

function stopPlayheadPolling() {
  if (playheadTimer) {
    clearInterval(playheadTimer);
    playheadTimer = null;
  }
  playheadInFlight = false;
  lastPlayheadFormatted = null;
}

function startPlayheadPolling() {
  stopPlayheadPolling();
  playheadTimer = setInterval(async () => {
    if (playheadInFlight || !mainWindow || mainWindow.isDestroyed()) return;
    if (!pipeline.getPreviewStatus().running) {
      stopPlayheadPolling();
      return;
    }
    playheadInFlight = true;
    try {
      const hit = await readPreviewPlayhead();
      if (hit && mainWindow && !mainWindow.isDestroyed()) {
        const formatted = formatPlayheadTime(hit.seconds);
        if (formatted && formatted !== lastPlayheadFormatted) {
          lastPlayheadFormatted = formatted;
          mainWindow.webContents.send('studio:playhead-update', {
            seconds: Math.round(hit.seconds * 100) / 100,
            formatted,
            source: hit.source,
          });
        }
      }
    } finally {
      playheadInFlight = false;
    }
  }, 150);
}

function resolveBrandLogoDataUrl() {
  const logoPath = path.join(pipeline.ROOT, 'brand', 'logo.png');
  try {
    if (fs.existsSync(logoPath)) {
      const buf = fs.readFileSync(logoPath);
      return `data:image/png;base64,${buf.toString('base64')}`;
    }
  } catch {
    // Fall back to file URL below
  }
  return fs.existsSync(logoPath) ? pathToFileURL(logoPath).href : null;
}

function createWindow() {
  const isMac = process.platform === 'darwin';
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: '#181818',
    title: 'Black Flag Studio',
    ...(isMac
      ? {
          titleBarStyle: 'hiddenInset',
          trafficLightPosition: { x: 18, y: 18 },
        }
      : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  mainWindow.on('closed', () => {
    stopPlayheadPolling();
    mainWindow = null;
  });
}

ipcMain.handle('studio:get-info', () => {
  return {
    root: pipeline.ROOT,
    brandLogoPath: resolveBrandLogoDataUrl(),
    platform: process.platform,
  };
});

ipcMain.handle('studio:list-projects', () => {
  return pipeline.listProjects();
});

ipcMain.handle('studio:get-project', (_event, slug) => {
  return pipeline.getProjectDetails(slug);
});

ipcMain.handle('studio:save-edit-notes', (_event, { slug, content }) => {
  return pipeline.saveEditNotes(slug, content);
});

ipcMain.handle('studio:save-script', (_event, { slug, content }) => {
  return pipeline.saveScript(slug, content);
});

ipcMain.handle('studio:pick-file', async (_event, options = {}) => {
  const kind = options.kind || 'footage';
  const parentWin = BrowserWindow.getFocusedWindow() || mainWindow;

  const dialogConfigs = {
    footage: {
      title: 'Select A-Roll Footage',
      properties: ['openFile'],
      filters: [
        { name: 'Video Files', extensions: ['mp4', 'mov', 'm4v', 'mkv', 'webm', 'avi'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    },
    audio: {
      title: 'Select Separate Mic Audio',
      properties: ['openFile'],
      filters: [
        { name: 'Audio Files', extensions: ['wav', 'mp3', 'm4a', 'aac', 'flac', 'aiff'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    },
    assets: {
      title: 'Select B-Roll & Video Assets',
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: 'Media & Documents',
          extensions: ['mp4', 'mov', 'm4v', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'pdf', 'wav', 'mp3'],
        },
        { name: 'All Files', extensions: ['*'] },
      ],
    },
  };

  const cfg = dialogConfigs[kind] || dialogConfigs.footage;
  const result = await dialog.showOpenDialog(parentWin, cfg);
  return {
    canceled: result.canceled,
    filePaths: result.filePaths || [],
  };
});

ipcMain.handle('studio:create-project', async (event, payload) => {
  if (isCreatingProject) {
    return { ok: false, error: 'A project creation pipeline is already running.' };
  }
  isCreatingProject = true;
  try {
    return await pipeline.createProject(payload, (logEntry) => {
      if (!event.sender.isDestroyed()) {
        event.sender.send('studio:pipeline-log', logEntry);
      }
    });
  } finally {
    isCreatingProject = false;
  }
});

ipcMain.handle('studio:create-script-project', (_event, payload) => {
  return pipeline.createScriptProject(payload);
});

ipcMain.handle('studio:attach-footage', async (event, payload) => {
  if (isCreatingProject) {
    return { ok: false, error: 'Another project creation or attach-footage pipeline is already running.' };
  }
  isCreatingProject = true;
  try {
    return await pipeline.attachFootageToProject(payload, (logEntry) => {
      if (!event.sender.isDestroyed()) {
        event.sender.send('studio:attach-log', logEntry);
      }
    });
  } finally {
    isCreatingProject = false;
  }
});

ipcMain.handle('studio:open-teleprompter', (_event, payload) => {
  const teleprompterDir = path.join(pipeline.ROOT, 'tools', 'teleprompter');
  if (!fs.existsSync(teleprompterDir)) {
    return { ok: false, error: 'Teleprompter app directory not found.' };
  }

  let scriptPath = '';
  if (typeof payload === 'string') {
    const candidate = path.join(pipeline.VIDEOS_DIR, payload, 'SCRIPT.md');
    scriptPath = fs.existsSync(candidate) ? candidate : path.resolve(payload);
  } else if (payload && typeof payload === 'object') {
    if (payload.scriptPath) {
      scriptPath = path.resolve(String(payload.scriptPath));
    } else if (payload.slug) {
      scriptPath = path.join(pipeline.VIDEOS_DIR, String(payload.slug), 'SCRIPT.md');
    }
  }

  if (scriptPath && !fs.existsSync(scriptPath)) {
    return { ok: false, error: `Script file not found: ${scriptPath}` };
  }

  const env = stage4.getMergedEnv(scriptPath ? { BFP_INITIAL_SCRIPT: scriptPath } : {});
  const localElectron = path.join(teleprompterDir, 'node_modules', '.bin', 'electron');
  const useLocal = fs.existsSync(localElectron);
  const bin = useLocal ? localElectron : 'npm';
  const args = useLocal ? ['.'] : ['start'];

  try {
    const child = spawn(bin, args, {
      cwd: teleprompterDir,
      env,
      detached: true,
      stdio: 'ignore',
    });
    child.unref();
    return { ok: true, scriptPath: scriptPath || null };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('studio:reveal-path', (_event, targetPath) => {
  if (!targetPath) return false;
  shell.showItemInFolder(path.resolve(targetPath));
  return true;
});

ipcMain.handle('studio:open-path', async (_event, targetPath) => {
  if (!targetPath) return '';
  return shell.openPath(path.resolve(targetPath));
});

ipcMain.handle('studio:open-external', async (_event, targetUrl) => {
  if (!targetUrl || typeof targetUrl !== 'string') return false;
  if (!/^https?:\/\//i.test(targetUrl)) return false;
  await shell.openExternal(targetUrl);
  return true;
});

ipcMain.handle('studio:preview-start', async (event, slug) => {
  stopPlayheadPolling();
  const res = await pipeline.startPreview(slug, (logEntry) => {
    if (!event.sender.isDestroyed()) {
      event.sender.send('studio:preview-log', logEntry);
    }
  });
  if (res && res.ok) {
    startPlayheadPolling();
  }
  return res;
});

ipcMain.handle('studio:preview-stop', async () => {
  stopPlayheadPolling();
  return pipeline.stopPreview();
});

ipcMain.handle('studio:preview-status', () => {
  return pipeline.getPreviewStatus();
});

ipcMain.handle('studio:render-start', async (event, slug) => {
  if (isRenderingOrChecking) {
    return { ok: false, error: 'A render or check task is already running.', canceled: false };
  }
  isRenderingOrChecking = true;
  try {
    return await pipeline.renderProject(slug, (logEntry) => {
      if (!event.sender.isDestroyed()) {
        event.sender.send('studio:render-log', logEntry);
      }
    });
  } finally {
    isRenderingOrChecking = false;
  }
});

ipcMain.handle('studio:render-cancel', async () => {
  return pipeline.cancelRender();
});

ipcMain.handle('studio:check-project', async (event, slug) => {
  if (isRenderingOrChecking) {
    return { ok: false, exitCode: 1, error: 'A render or check task is already running.' };
  }
  isRenderingOrChecking = true;
  try {
    return await pipeline.checkProject(slug, (logEntry) => {
      if (!event.sender.isDestroyed()) {
        event.sender.send('studio:render-log', logEntry);
      }
    });
  } finally {
    isRenderingOrChecking = false;
  }
});

// Stage 3 IPC handlers
ipcMain.handle('studio:pin-list', (_event, slug) => {
  return stage3.listPinNotes(slug);
});

ipcMain.handle('studio:pin-add', (_event, { slug, note }) => {
  return stage3.addPinNote(slug, note);
});

ipcMain.handle('studio:pin-toggle', (_event, { slug, noteId }) => {
  return stage3.togglePinNoteResolved(slug, noteId);
});

ipcMain.handle('studio:pin-delete', (_event, { slug, noteId }) => {
  return stage3.deletePinNote(slug, noteId);
});

ipcMain.handle('studio:scene-library', () => {
  return stage3.listSceneLibrary();
});

ipcMain.handle('studio:scene-promote', (_event, { slug, sceneFilename, targetName, overwrite }) => {
  return stage3.promoteScene(slug, sceneFilename, targetName, Boolean(overwrite));
});

ipcMain.handle('studio:brand-get', () => {
  return stage3.getBrandVault();
});

ipcMain.handle('studio:brand-save', (_event, { filename, content }) => {
  return stage3.saveBrandFile(filename, content);
});

ipcMain.handle('studio:local-index-stats', () => {
  return stage3.getLocalIndexStats();
});

ipcMain.handle('studio:local-index-search', (_event, options) => {
  return stage3.searchLocalIndex(options || {});
});

ipcMain.handle('studio:local-index-rebuild', (_event, force) => {
  return stage3.rebuildLocalIndex(Boolean(force));
});

ipcMain.handle('studio:captions-load', (_event, slug) => {
  return stage3.loadCaptions(slug);
});

ipcMain.handle('studio:captions-save', (_event, { slug, payload }) => {
  return stage3.saveCaptions(slug, payload);
});

// Stage 4 IPC handlers — Local AI Agent Bridge, Audio Sync & Claims Gate
ipcMain.handle('studio:agent-env', () => {
  return stage4.detectAgentEnvironment();
});

ipcMain.handle('studio:agent-config-get', () => {
  return stage4.getAgentConfig();
});

ipcMain.handle('studio:agent-config-save', (_event, config) => {
  return stage4.saveAgentConfig(config);
});

ipcMain.handle('studio:agent-prompt-preview', (_event, { slug, mode }) => {
  return stage4.buildAgentPrompt(slug, mode);
});

ipcMain.handle('studio:project-fingerprint', (_event, slug) => {
  return stage4.getProjectEditFingerprint(slug);
});

ipcMain.handle('studio:agent-run', async (event, { slug, options }) => {
  const res = await stage4.runAgentPass(slug, options || {}, (logEntry) => {
    if (!event.sender.isDestroyed()) {
      event.sender.send('studio:agent-log', logEntry);
    }
  });
  if (res && res.ok && res.transport === 'handoff' && res.prompt) {
    clipboard.writeText(res.prompt);
    if (res.autoOpenAntigravity && res.antigravityAppPath) {
      shell.openPath(res.antigravityAppPath).catch(() => {});
    }
  }
  return res;
});

ipcMain.handle('studio:agent-cancel', async () => {
  return stage4.cancelAgentRun();
});

ipcMain.handle('studio:agent-runs', (_event, slug) => {
  return stage4.listAgentRuns(slug);
});

ipcMain.handle('studio:agent-open-app', async () => {
  const env = stage4.detectAgentEnvironment();
  if (!env.antigravityAppPath) {
    return { ok: false, error: 'Antigravity.app was not found in /Applications.' };
  }
  const errMsg = await shell.openPath(env.antigravityAppPath);
  return { ok: !errMsg, error: errMsg || '' };
});

ipcMain.handle('studio:clipboard-copy', (_event, text) => {
  clipboard.writeText(String(text || ''));
  return { ok: true };
});

ipcMain.handle('studio:audio-status', (_event, slug) => {
  return stage4.getAudioSyncStatus(slug);
});

ipcMain.handle('studio:audio-sync', async (event, { slug, options }) => {
  return stage4.syncExternalAudio(slug, options || {}, (logEntry) => {
    if (!event.sender.isDestroyed()) {
      event.sender.send('studio:agent-log', logEntry);
    }
  });
});

ipcMain.handle('studio:claims-audit', (_event, slug) => {
  return stage4.auditClaimsGate(slug);
});

ipcMain.handle('studio:claims-approve', (_event, { slug, payload }) => {
  return stage4.setClaimsGateApproval(slug, payload || {});
});

ipcMain.handle('studio:sdk-backend-status', async () => {
  return agentBackend.checkHealth();
});

ipcMain.handle('studio:sdk-backend-ensure', async () => {
  return agentBackend.ensureBackendStarted();
});

// Queue Watcher IPC handlers
ipcMain.handle('studio:watcher-status', () => {
  return queueWatcher.getStatus();
});

ipcMain.handle('studio:watcher-start', (event) => {
  return queueWatcher.start(
    (logEntry) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('studio:watcher-log', logEntry);
      } else if (!event.sender.isDestroyed()) {
        event.sender.send('studio:watcher-log', logEntry);
      }
    },
    (changePayload) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('studio:projects-changed', changePayload);
      } else if (!event.sender.isDestroyed()) {
        event.sender.send('studio:projects-changed', changePayload);
      }
    }
  );
});

ipcMain.handle('studio:watcher-stop', async () => {
  return queueWatcher.stop();
});

// Ideas & Live IPC handlers
function sendIdeasLiveLog(event, logEntry) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('studio:ideas-live-log', logEntry);
  } else if (event && event.sender && !event.sender.isDestroyed()) {
    event.sender.send('studio:ideas-live-log', logEntry);
  }
}

ipcMain.handle('studio:ideas-pulse-get', () => {
  return ideasLive.getOutlierPulse();
});

ipcMain.handle('studio:ideas-pulse-run', async (event, options = {}) => {
  return ideasLive.runOutlierPulse(options, (logEntry) => sendIdeasLiveLog(event, logEntry));
});

ipcMain.handle('studio:live-overview-get', () => {
  return ideasLive.getLiveOverview();
});

ipcMain.handle('studio:live-run', async (event, payload = {}) => {
  return ideasLive.runSundayLive(payload, (logEntry) => sendIdeasLiveLog(event, logEntry));
});

ipcMain.handle('studio:live-clip-promote', async (event, payload = {}) => {
  const res = await ideasLive.promoteClipToStudio(payload, (logEntry) => sendIdeasLiveLog(event, logEntry));
  if (res && res.ok) {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('studio:projects-changed', { slug: res.slug, source: 'live-clip' });
    } else if (event && event.sender && !event.sender.isDestroyed()) {
      event.sender.send('studio:projects-changed', { slug: res.slug, source: 'live-clip' });
    }
  }
  return res;
});

ipcMain.handle('studio:ideas-live-cancel', () => {
  return ideasLive.cancelTask();
});

app.on('before-quit', () => {
  stopPlayheadPolling();
  pipeline.stopPreview();
  pipeline.cancelRender();
  stage4.cancelAgentRun();
  queueWatcher.stop();
  ideasLive.cancelTask();
  agentBackend.stopBackendIfOwned();
});

function allowLocalPreviewFraming() {
  session.defaultSession.webRequest.onHeadersReceived(
    { urls: ['http://127.0.0.1:*/*', 'http://localhost:*/*'] },
    (details, callback) => {
      const status = pipeline.getPreviewStatus();
      const urlObj = (() => {
        try {
          return new URL(details.url);
        } catch {
          return null;
        }
      })();

      if (!status.running || !urlObj || Number(urlObj.port) !== status.port) {
        callback({ responseHeaders: details.responseHeaders });
        return;
      }

      const headers = { ...(details.responseHeaders || {}) };
      for (const key of Object.keys(headers)) {
        const lower = key.toLowerCase();
        if (lower === 'x-frame-options') {
          delete headers[key];
        } else if (lower === 'content-security-policy') {
          const rewritten = headers[key]
            .map((val) => val.replace(/frame-ancestors[^;]*(;|$)/gi, '').trim())
            .filter(Boolean);
          if (rewritten.length > 0) {
            headers[key] = rewritten;
          } else {
            delete headers[key];
          }
        }
      }
      callback({ responseHeaders: headers });
    }
  );
}

app.whenReady().then(() => {
  allowLocalPreviewFraming();
  createWindow();
  agentBackend.ensureBackendStarted().catch(() => {});

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
