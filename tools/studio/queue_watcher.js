const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const pipeline = require('./pipeline');
const stage4 = require('./stage4');

const ROOT = pipeline.ROOT;
const VIDEOS_DIR = pipeline.VIDEOS_DIR;
const QUEUE_DIR = path.join(ROOT, '01b_ready_to_edit');
const SHORTS_DIR = path.join(QUEUE_DIR, 'shorts');
const LONGFORM_DIR = path.join(QUEUE_DIR, 'longform');
const PROCESSED_DIR = path.join(QUEUE_DIR, 'processed');
const WATCH_SCRIPT = path.join(ROOT, 'tools', 'watch_edit_queue.py');

let watcherChild = null;
let videosFsWatcher = null;
let debounceTimer = null;
let startedAt = null;
let lastEvent = '';
let stopPromise = null;

function ensureQueueDirs() {
  for (const dir of [
    SHORTS_DIR,
    LONGFORM_DIR,
    path.join(PROCESSED_DIR, 'shorts'),
    path.join(PROCESSED_DIR, 'longform'),
    VIDEOS_DIR,
  ]) {
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch {
      // Ignore directory creation errors
    }
  }
}

function isRunning() {
  return Boolean(watcherChild && watcherChild.exitCode === null && watcherChild.signalCode === null);
}

function getStatus() {
  ensureQueueDirs();
  return {
    running: isRunning(),
    pid: isRunning() ? watcherChild.pid : null,
    shortsDir: SHORTS_DIR,
    longformDir: LONGFORM_DIR,
    processedDir: PROCESSED_DIR,
    startedAt: isRunning() ? startedAt : null,
    lastEvent: lastEvent || '',
  };
}

function closeVideosFsWatcher() {
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  if (videosFsWatcher) {
    try {
      videosFsWatcher.close();
    } catch {
      // Ignore watcher close errors
    }
    videosFsWatcher = null;
  }
}

function start(onLog = () => {}, onProjectsChanged = () => {}) {
  ensureQueueDirs();

  if (isRunning()) {
    return { ok: true, alreadyRunning: true, status: getStatus() };
  }

  const emitLog = (type, text) => {
    const clean = stage4.stripAnsi(text);
    if (!clean) return;
    const lines = clean
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length > 0) {
      lastEvent = lines[lines.length - 1].slice(0, 180);
    }
    try {
      onLog({ type, text: clean, lastEvent, ts: new Date().toISOString() });
    } catch {
      // Ignore callback errors
    }
  };

  let knownDirs = new Set();
  try {
    for (const entry of fs.readdirSync(VIDEOS_DIR, { withFileTypes: true })) {
      if (entry.isDirectory() && !entry.name.startsWith('.')) {
        knownDirs.add(entry.name);
      }
    }
  } catch {
    // Ignore
  }

  const scheduleProjectsChanged = (reason = 'fs') => {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      try {
        onProjectsChanged({ reason, ts: Date.now() });
      } catch {
        // Ignore callback errors
      }
    }, 600);
  };

  try {
    videosFsWatcher = fs.watch(VIDEOS_DIR, (eventType, filename) => {
      if (!filename || String(filename).startsWith('.')) return;
      const name = String(filename);
      const full = path.join(VIDEOS_DIR, name);
      try {
        if (fs.existsSync(full) && fs.statSync(full).isDirectory()) {
          if (!knownDirs.has(name)) {
            knownDirs.add(name);
            scheduleProjectsChanged('new-project-dir');
            return;
          }
        }
      } catch {
        // Directory may have been removed or is transient
      }
      if (eventType === 'rename') {
        scheduleProjectsChanged('videos-rename');
      }
    });
    videosFsWatcher.on('error', () => {});
  } catch {
    // fs.watch is best-effort; stdout completion detection still fires
  }

  const child = spawn('python3', [WATCH_SCRIPT], {
    cwd: ROOT,
    env: stage4.getMergedEnv({ PYTHONUNBUFFERED: '1' }),
  });

  watcherChild = child;
  startedAt = new Date().toISOString();
  lastEvent = 'Watching 01b_ready_to_edit/{shorts,longform}/';
  emitLog('status', 'Queue Watcher started.');

  const checkCompletionLine = (text) => {
    const clean = stage4.stripAnsi(text);
    if (
      /Moved\s+.+\s*->\s*01b_ready_to_edit\/processed\//i.test(clean) ||
      /Wrote\s+videos\/.+\/EDIT_NOTES\.md/i.test(clean) ||
      /scaffold_bfp_/i.test(clean)
    ) {
      scheduleProjectsChanged('watcher-completed');
    }
  };

  child.stdout.on('data', (chunk) => {
    const str = chunk.toString('utf8');
    emitLog('stdout', str);
    checkCompletionLine(str);
  });

  child.stderr.on('data', (chunk) => {
    const str = chunk.toString('utf8');
    emitLog('stderr', str);
    checkCompletionLine(str);
  });

  child.on('error', (err) => {
    if (watcherChild === child) {
      watcherChild = null;
      startedAt = null;
    }
    closeVideosFsWatcher();
    lastEvent = `Watcher error: ${err.message}`;
    emitLog('status', lastEvent);
  });

  child.on('close', (code, signal) => {
    if (watcherChild === child) {
      watcherChild = null;
      startedAt = null;
    }
    closeVideosFsWatcher();
    lastEvent = `Watcher stopped (code ${code ?? 'null'}${signal ? `, ${signal}` : ''})`;
    emitLog('status', lastEvent);
  });

  return { ok: true, alreadyRunning: false, status: getStatus() };
}

function stop() {
  closeVideosFsWatcher();

  if (!isRunning()) {
    watcherChild = null;
    startedAt = null;
    return Promise.resolve({ ok: true, stopped: false, status: getStatus() });
  }

  if (stopPromise) {
    return stopPromise;
  }

  const child = watcherChild;
  stopPromise = new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(killTimer);
      if (watcherChild === child) {
        watcherChild = null;
        startedAt = null;
      }
      stopPromise = null;
      lastEvent = 'Watcher stopped';
      resolve({ ok: true, stopped: true, status: getStatus() });
    };

    child.once('exit', finish);
    child.once('close', finish);

    try {
      child.kill('SIGTERM');
    } catch {
      finish();
      return;
    }

    const killTimer = setTimeout(() => {
      if (settled) return;
      try {
        if (child.exitCode === null && child.signalCode === null) {
          child.kill('SIGKILL');
        }
      } catch {
        // Ignore
      }
      finish();
    }, 1500);
  });

  return stopPromise;
}

module.exports = {
  getStatus,
  start,
  stop,
};
