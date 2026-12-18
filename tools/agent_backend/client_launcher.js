/**
 * Shared Electron main-process launcher for the Black Flag Local SDK Agent Backend.
 * Used by both `tools/studio/main.js` and `tools/teleprompter/main.js`.
 */
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');

const DEFAULT_PORT = Number(process.env.BFP_AGENT_PORT || 8787);
const DEFAULT_HOST = '127.0.0.1';
const BASE_URL = `http://${DEFAULT_HOST}:${DEFAULT_PORT}`;
const SERVER_SCRIPT = path.join(__dirname, 'server.py');
const WORKSPACE_ROOT = path.resolve(__dirname, '..', '..');

let childProc = null;
let startingPromise = null;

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

function checkHealth(timeoutMs = 1200) {
  return new Promise((resolve) => {
    const req = http.get(`${BASE_URL}/health`, { timeout: timeoutMs }, (res) => {
      let body = '';
      res.on('data', (chunk) => {
        body += chunk;
      });
      res.on('end', () => {
        try {
          const parsed = JSON.parse(body);
          resolve({ ok: Boolean(parsed && parsed.ok), status: res.statusCode, data: parsed, url: BASE_URL });
        } catch {
          resolve({ ok: false, url: BASE_URL });
        }
      });
    });
    req.on('error', () => resolve({ ok: false, url: BASE_URL }));
    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, url: BASE_URL });
    });
  });
}

async function ensureBackendStarted() {
  const existing = await checkHealth(800);
  if (existing.ok) {
    return { ok: true, url: BASE_URL, spawnedByUs: Boolean(childProc), health: existing.data };
  }

  if (startingPromise) {
    return startingPromise;
  }

  startingPromise = (async () => {
    const py = findPythonPath();
    let stderrTail = '';

    childProc = spawn(py, [SERVER_SCRIPT, '--host', DEFAULT_HOST, '--port', String(DEFAULT_PORT)], {
      cwd: WORKSPACE_ROOT,
      env: { ...process.env, PYTHONUNBUFFERED: '1', NO_PROXY: '127.0.0.1,localhost' },
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    childProc.stderr.on('data', (chunk) => {
      stderrTail = (stderrTail + chunk.toString()).slice(-1500);
    });

    childProc.on('exit', () => {
      childProc = null;
    });

    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      const h = await checkHealth(600);
      if (h.ok) {
        return { ok: true, url: BASE_URL, spawnedByUs: true, health: h.data };
      }
      if (!childProc) {
        return {
          ok: false,
          url: BASE_URL,
          error: stderrTail.trim() || 'Agent backend exited before becoming ready.',
        };
      }
      await new Promise((r) => setTimeout(r, 250));
    }

    return {
      ok: false,
      url: BASE_URL,
      error: stderrTail.trim() || 'Timed out waiting for Agent Backend on ' + BASE_URL,
    };
  })();

  try {
    return await startingPromise;
  } finally {
    startingPromise = null;
  }
}

function stopBackendIfOwned() {
  if (childProc && !childProc.killed) {
    try {
      childProc.kill('SIGTERM');
    } catch {
      // ignore
    }
    childProc = null;
  }
}

module.exports = {
  BASE_URL,
  checkHealth,
  ensureBackendStarted,
  stopBackendIfOwned,
};
