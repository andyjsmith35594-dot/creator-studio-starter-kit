const {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  globalShortcut,
  screen,
  shell,
  session,
  systemPreferences,
} = require('electron');
const path = require('path');
const fs = require('fs');
const { execFile, spawn } = require('child_process');
const readline = require('readline');
const { MobileCompanionServer } = require('./mobile_server');
const agentBackend = require('../agent_backend/client_launcher');

const WORKSPACE_ROOT = path.resolve(__dirname, '..', '..');
const RAW_FOOTAGE_DIR = path.join(WORKSPACE_ROOT, '01_raw_footage');
const VIDEOS_DIR = path.join(WORKSPACE_ROOT, 'videos');

const MODE_SIZES = {
  notch: { width: 760, height: 290, minWidth: 480, minHeight: 210 },
  studio: { width: 960, height: 740, minWidth: 680, minHeight: 540 },
};

let mainWindow = null;
let currentMode = 'notch';
let voiceWorker = null;
let voiceWorkerModel = null;
let voiceWorkerReady = false;
let mobileServer = null;

function getTopCenterBounds(width, height) {
  const cursorPoint = screen.getCursorScreenPoint();
  const display = screen.getDisplayNearestPoint(cursorPoint) || screen.getPrimaryDisplay();
  const { x, y, width: areaWidth, height: areaHeight } = display.workArea;
  const clampedW = Math.min(width, areaWidth - 24);
  const clampedH = Math.min(height, areaHeight - 16);
  const posX = Math.round(x + (areaWidth - clampedW) / 2);
  const posY = Math.round(y);
  return { x: posX, y: posY, width: clampedW, height: clampedH };
}

function createWindow() {
  const initial = MODE_SIZES.notch;
  const bounds = getTopCenterBounds(initial.width, initial.height);

  mainWindow = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    minWidth: initial.minWidth,
    minHeight: initial.minHeight,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: true,
    resizable: true,
    alwaysOnTop: true,
    fullscreenable: false,
    skipTaskbar: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  // Float cleanly above QuickTime Player and full-screen spaces on macOS
  mainWindow.setAlwaysOnTop(true, 'floating');
  mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

  const uiEntry = process.env.BFP_UI === 'v1' ? 'index.v1.html' : 'index.html';
  mainWindow.loadFile(path.join(__dirname, uiEntry));

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function registerGlobalHotkeys() {
  const shortcuts = [
    ['CommandOrControl+Shift+Space', 'toggle-play'],
    ['CommandOrControl+Shift+Up', 'speed-up'],
    ['CommandOrControl+Shift+Down', 'speed-down'],
    ['CommandOrControl+Shift+R', 'reset'],
    ['CommandOrControl+Shift+V', 'toggle-voice'],
    ['CommandOrControl+Shift+H', 'toggle-visibility'],
  ];

  for (const [accelerator, action] of shortcuts) {
    try {
      globalShortcut.register(accelerator, () => {
        if (!mainWindow || mainWindow.isDestroyed()) return;
        if (action === 'toggle-visibility') {
          if (mainWindow.isVisible()) {
            mainWindow.hide();
          } else {
            mainWindow.showInactive();
          }
          return;
        }
        mainWindow.webContents.send('hotkey:trigger', action);
      });
    } catch (err) {
      console.error(`Failed to register shortcut ${accelerator}:`, err.message);
    }
  }
}

function findFfmpegPath() {
  const candidates = ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg', 'ffmpeg'];
  for (const candidate of candidates) {
    if (candidate === 'ffmpeg' || fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

function findPythonPath() {
  const candidates = [
    '/Library/Frameworks/Python.framework/Versions/3.10/bin/python3',
    '/opt/homebrew/bin/python3',
    '/usr/local/bin/python3',
    'python3',
  ];
  for (const candidate of candidates) {
    if (candidate === 'python3' || fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return 'python3';
}

function sendVoiceWorkerCmd(payload) {
  if (!voiceWorker || voiceWorker.killed || !voiceWorker.stdin || voiceWorker.stdin.destroyed) {
    return false;
  }
  try {
    voiceWorker.stdin.write(JSON.stringify(payload) + '\n');
    return true;
  } catch {
    return false;
  }
}

function stopVoiceWorker() {
  if (!voiceWorker) return;
  const proc = voiceWorker;
  voiceWorker = null;
  voiceWorkerModel = null;
  voiceWorkerReady = false;
  try {
    proc.stdin.write(JSON.stringify({ type: 'quit' }) + '\n');
  } catch {
    // ignore
  }
  setTimeout(() => {
    try {
      if (!proc.killed) proc.kill('SIGTERM');
    } catch {
      // ignore
    }
  }, 400);
}

function ensureVoiceWorker(modelName = 'tiny.en') {
  if (voiceWorker && !voiceWorker.killed && voiceWorkerModel === modelName) {
    if (voiceWorkerReady && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('voice:event', {
        type: 'status',
        state: 'ready',
        model: modelName,
      });
    }
    return { ok: true, reused: true, ready: voiceWorkerReady };
  }

  stopVoiceWorker();

  const pythonBin = findPythonPath();
  const workerScript = path.join(__dirname, 'voice_worker.py');
  if (!fs.existsSync(workerScript)) {
    return { ok: false, error: 'voice_worker.py not found' };
  }

  voiceWorkerModel = modelName;
  voiceWorkerReady = false;
  voiceWorker = spawn(pythonBin, [workerScript, '--model', modelName], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, PYTHONUNBUFFERED: '1' },
  });

  const rl = readline.createInterface({ input: voiceWorker.stdout });
  rl.on('line', (line) => {
    if (!line.trim()) return;
    try {
      const msg = JSON.parse(line);
      if (msg.type === 'status' && msg.state === 'ready') {
        voiceWorkerReady = true;
      }
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('voice:event', msg);
      }
      if (mobileServer) {
        mobileServer.forwardVoiceEvent(msg);
      }
    } catch {
      // ignore non-json stdout noise
    }
  });

  voiceWorker.stderr.on('data', (chunk) => {
    const text = chunk.toString().trim();
    if (text && !text.includes('ctranslate2') && !text.includes('HF Hub')) {
      console.error('[voice_worker]', text);
    }
  });

  voiceWorker.on('exit', (code) => {
    const wasCurrent = voiceWorker !== null;
    if (wasCurrent) {
      voiceWorker = null;
      voiceWorkerReady = false;
      if (mainWindow && !mainWindow.isDestroyed() && code !== 0 && code !== null) {
        mainWindow.webContents.send('voice:event', {
          type: 'status',
          state: 'error',
          message: `Voice worker exited (code ${code})`,
        });
      }
    }
  });

  return { ok: true, reused: false, ready: false };
}

function listWorkspaceScripts() {
  const results = [];
  const exts = new Set(['.md', '.txt']);

  function scanDir(dir, depth) {
    if (depth > 2 || !fs.existsSync(dir)) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        scanDir(fullPath, depth + 1);
      } else if (exts.has(path.extname(entry.name).toLowerCase())) {
        const rel = path.relative(WORKSPACE_ROOT, fullPath);
        results.push({
          name: entry.name,
          relativePath: rel,
          fullPath,
          mtimeMs: fs.statSync(fullPath).mtimeMs,
        });
      }
    }
  }

  scanDir(VIDEOS_DIR, 0);
  results.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return results.slice(0, 25);
}

app.whenReady().then(() => {
  // Allow camera & microphone requests inside the renderer
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => {
    if (permission === 'media' || permission === 'camera' || permission === 'microphone') {
      return true;
    }
    return false;
  });

  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    if (permission === 'media' || permission === 'camera' || permission === 'microphone') {
      callback(true);
    } else {
      callback(false);
    }
  });

  createWindow();
  registerGlobalHotkeys();
  agentBackend.ensureBackendStarted().catch(() => {});

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    } else if (mainWindow) {
      mainWindow.show();
    }
  });
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  stopVoiceWorker();
  if (mobileServer) mobileServer.stop();
  agentBackend.stopBackendIfOwned();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

// ---- IPC Handlers ----

ipcMain.handle('window:snap-notch', () => {
  if (!mainWindow) return;
  const [w, h] = mainWindow.getSize();
  const bounds = getTopCenterBounds(w, h);
  mainWindow.setBounds(bounds, true);
});

ipcMain.handle('window:set-mode', (_event, mode) => {
  if (!mainWindow || !MODE_SIZES[mode]) return currentMode;
  currentMode = mode;
  const spec = MODE_SIZES[mode];
  mainWindow.setMinimumSize(spec.minWidth, spec.minHeight);
  const bounds = getTopCenterBounds(spec.width, spec.height);
  mainWindow.setBounds(bounds, true);
  return currentMode;
});

ipcMain.handle('window:set-always-on-top', (_event, enabled) => {
  if (!mainWindow) return false;
  mainWindow.setAlwaysOnTop(Boolean(enabled), 'floating');
  return Boolean(enabled);
});

ipcMain.handle('window:set-content-protection', (_event, enabled) => {
  if (!mainWindow) return false;
  mainWindow.setContentProtection(Boolean(enabled));
  return Boolean(enabled);
});

ipcMain.handle('window:minimize', () => {
  if (mainWindow) mainWindow.minimize();
});

ipcMain.handle('window:close', () => {
  if (mainWindow) mainWindow.close();
});

ipcMain.handle('quicktime:open', () => {
  return new Promise((resolve) => {
    const script = [
      'tell application "QuickTime Player"',
      '  activate',
      '  new movie recording',
      'end tell',
    ].join('\n');

    execFile('osascript', ['-e', script], (err) => {
      if (err) {
        resolve({ ok: false, error: err.message });
      } else {
        // Keep teleprompter visible above QuickTime without stealing focus
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.setAlwaysOnTop(true, 'floating');
          mainWindow.showInactive();
        }
        resolve({ ok: true });
      }
    });
  });
});

ipcMain.handle('media:request-access', async () => {
  if (process.platform !== 'darwin') {
    return { camera: true, microphone: true };
  }
  const camera = await systemPreferences.askForMediaAccess('camera');
  const microphone = await systemPreferences.askForMediaAccess('microphone');
  return { camera, microphone };
});

ipcMain.handle('script:open-dialog', async () => {
  const defaultPath = fs.existsSync(VIDEOS_DIR) ? VIDEOS_DIR : WORKSPACE_ROOT;
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Open Teleprompter Script',
    defaultPath,
    properties: ['openFile'],
    filters: [
      { name: 'Scripts', extensions: ['md', 'txt'] },
      { name: 'All Files', extensions: ['*'] },
    ],
  });

  if (result.canceled || !result.filePaths.length) return null;
  const filePath = result.filePaths[0];
  const content = fs.readFileSync(filePath, 'utf8');
  return {
    filePath,
    name: path.basename(filePath),
    content,
  };
});

ipcMain.handle('script:list-workspace', () => {
  return listWorkspaceScripts();
});

ipcMain.handle('script:read-file', (_event, filePath) => {
  if (!filePath || !fs.existsSync(filePath)) return null;
  const content = fs.readFileSync(filePath, 'utf8');
  return {
    filePath,
    name: path.basename(filePath),
    content,
  };
});

function resolveInitialScriptPath() {
  const argMatch = process.argv.find((a) => typeof a === 'string' && a.startsWith('--script='));
  const raw = (argMatch ? argMatch.slice('--script='.length) : '') || process.env.BFP_INITIAL_SCRIPT || '';
  if (!raw.trim()) return null;
  const resolved = path.resolve(raw.trim());
  if (!fs.existsSync(resolved)) return null;
  return resolved;
}

ipcMain.handle('script:get-initial', () => {
  try {
    const filePath = resolveInitialScriptPath();
    if (!filePath) return { ok: false };
    const content = fs.readFileSync(filePath, 'utf8');
    return {
      ok: true,
      path: filePath,
      name: path.basename(filePath),
      content,
    };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('recording:save', async (_event, { buffer, mimeType }) => {
  fs.mkdirSync(RAW_FOOTAGE_DIR, { recursive: true });

  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(
    now.getHours()
  )}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;

  const isMp4 = typeof mimeType === 'string' && mimeType.includes('mp4');
  const rawExt = isMp4 ? 'mp4' : 'webm';
  const rawPath = path.join(RAW_FOOTAGE_DIR, `teleprompter_${stamp}.${rawExt}`);
  const mp4Path = path.join(RAW_FOOTAGE_DIR, `teleprompter_${stamp}.mp4`);

  fs.writeFileSync(rawPath, Buffer.from(buffer));

  if (isMp4) {
    return {
      ok: true,
      savedPath: rawPath,
      filename: path.basename(rawPath),
      converted: false,
    };
  }

  const ffmpeg = findFfmpegPath();
  if (!ffmpeg) {
    return {
      ok: true,
      savedPath: rawPath,
      filename: path.basename(rawPath),
      converted: false,
    };
  }

  return new Promise((resolve) => {
    execFile(
      ffmpeg,
      [
        '-y',
        '-i',
        rawPath,
        '-c:v',
        'libx264',
        '-preset',
        'fast',
        '-crf',
        '18',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-movflags',
        '+faststart',
        mp4Path,
      ],
      (err) => {
        if (err) {
          resolve({
            ok: true,
            savedPath: rawPath,
            filename: path.basename(rawPath),
            converted: false,
          });
        } else {
          try {
            fs.unlinkSync(rawPath);
          } catch {
            // ignore cleanup error
          }
          resolve({
            ok: true,
            savedPath: mp4Path,
            filename: path.basename(mp4Path),
            converted: true,
          });
        }
      }
    );
  });
});

ipcMain.handle('shell:reveal', (_event, filePath) => {
  if (filePath && fs.existsSync(filePath)) {
    shell.showItemInFolder(filePath);
  } else {
    shell.openPath(RAW_FOOTAGE_DIR);
  }
});

// ---- VoiceTrack IPC Handlers ----

ipcMain.handle('voice:start', (_event, opts = {}) => {
  const model = typeof opts.model === 'string' ? opts.model : 'tiny.en';
  return ensureVoiceWorker(model);
});

ipcMain.handle('voice:stop', () => {
  // Keep worker warm in memory for instant restart, just reset its audio buffer
  sendVoiceWorkerCmd({ type: 'reset' });
  return { ok: true };
});

ipcMain.on('voice:audio', (_event, pcm16Base64) => {
  sendVoiceWorkerCmd({ type: 'audio', pcm16: pcm16Base64 });
});

ipcMain.on('voice:prompt', (_event, text) => {
  sendVoiceWorkerCmd({ type: 'prompt', text });
});

ipcMain.on('voice:reset', () => {
  sendVoiceWorkerCmd({ type: 'reset' });
});

// ---- iPhone Companion Server IPC ----

function getMobileServer() {
  if (!mobileServer) {
    mobileServer = new MobileCompanionServer({
      listWorkspaceScripts,
      videosDir: VIDEOS_DIR,
      rawFootageDir: RAW_FOOTAGE_DIR,
      findFfmpegPath,
      ensureVoiceWorker,
      sendVoiceWorkerCmd,
      onClientCountChange: (count) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('mobile:clients', count);
        }
      },
    });
  }
  return mobileServer;
}

ipcMain.handle('mobile:start', async () => {
  try {
    const srv = getMobileServer();
    const status = await srv.start(8765);
    return { ok: true, ...status };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('mobile:stop', () => {
  if (mobileServer) mobileServer.stop();
  return { ok: true };
});

ipcMain.on('mobile:sync-script', (_event, { name, text }) => {
  if (mobileServer) {
    mobileServer.setCurrentScript(name, text);
  }
});

// ---- Local Antigravity SDK Agent Backend IPC ----

ipcMain.handle('agent:status', async () => {
  return agentBackend.checkHealth();
});

ipcMain.handle('agent:ensure', async () => {
  return agentBackend.ensureBackendStarted();
});
