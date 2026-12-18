const https = require('https');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync, execFile } = require('child_process');
const { WebSocketServer } = require('ws');
const QRCode = require('qrcode');

const CERTS_DIR = path.join(__dirname, '.certs');
const MOBILE_DIR = path.join(__dirname, 'mobile');
const DEFAULT_PORT = 8765;

function getLanIp() {
  const nets = os.networkInterfaces();
  // Prefer en0 (MacBook Wi-Fi) first
  const preferredOrder = ['en0', 'en1', ...Object.keys(nets)];
  for (const name of preferredOrder) {
    const list = nets[name];
    if (!list) continue;
    for (const iface of list) {
      if (iface.family === 'IPv4' && !iface.internal) {
        return iface.address;
      }
    }
  }
  return '127.0.0.1';
}

function findOpenSslPath() {
  const candidates = ['/opt/homebrew/bin/openssl', '/usr/local/bin/openssl', '/usr/bin/openssl', 'openssl'];
  for (const c of candidates) {
    if (c === 'openssl' || fs.existsSync(c)) return c;
  }
  return 'openssl';
}

function ensureTlsCert(lanIp) {
  fs.mkdirSync(CERTS_DIR, { recursive: true });
  const keyPath = path.join(CERTS_DIR, 'key.pem');
  const certPath = path.join(CERTS_DIR, 'cert.pem');
  const ipPath = path.join(CERTS_DIR, 'ip.txt');

  const existingIp = fs.existsSync(ipPath) ? fs.readFileSync(ipPath, 'utf8').trim() : '';
  if (fs.existsSync(keyPath) && fs.existsSync(certPath) && existingIp === lanIp) {
    return {
      key: fs.readFileSync(keyPath),
      cert: fs.readFileSync(certPath),
    };
  }

  const openssl = findOpenSslPath();
  const san = `IP:${lanIp},IP:127.0.0.1,DNS:localhost`;

  execFileSync(
    openssl,
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-sha256',
      '-days',
      '365',
      '-nodes',
      '-keyout',
      keyPath,
      '-out',
      certPath,
      '-subj',
      `/CN=${lanIp}`,
      '-addext',
      `subjectAltName=${san}`,
    ],
    { stdio: 'pipe' }
  );

  fs.writeFileSync(ipPath, lanIp, 'utf8');
  return {
    key: fs.readFileSync(keyPath),
    cert: fs.readFileSync(certPath),
  };
}

class MobileCompanionServer {
  /**
   * @param {object} deps
   * @param {() => Array} deps.listWorkspaceScripts
   * @param {string} deps.videosDir
   * @param {string} deps.rawFootageDir
   * @param {() => string|null} deps.findFfmpegPath
   * @param {(model: string) => {ok: boolean, ready?: boolean, error?: string}} deps.ensureVoiceWorker
   * @param {(payload: object) => boolean} deps.sendVoiceWorkerCmd
   * @param {(event: object) => void} [deps.onClientCountChange]
   */
  constructor(deps) {
    this.deps = deps;
    this.server = null;
    this.wss = null;
    this.port = DEFAULT_PORT;
    this.lanIp = null;
    this.url = null;
    this.qrSvg = null;
    this.clients = new Set();
    this.currentScript = {
      name: 'Welcome Script',
      text: '',
    };
  }

  setCurrentScript(name, text) {
    this.currentScript = {
      name: name || 'Untitled Script',
      text: text || '',
    };
    this.broadcast({
      type: 'script:sync',
      name: this.currentScript.name,
      text: this.currentScript.text,
    });
  }

  broadcast(payload) {
    const raw = JSON.stringify(payload);
    for (const ws of this.clients) {
      if (ws.readyState === 1) {
        try {
          ws.send(raw);
        } catch {
          // ignore
        }
      }
    }
  }

  forwardVoiceEvent(eventPayload) {
    if (!this.clients.size) return;
    this.broadcast({
      type: 'voice:event',
      payload: eventPayload,
    });
  }

  getStatus() {
    return {
      running: Boolean(this.server && this.server.listening),
      url: this.url,
      lanIp: this.lanIp,
      port: this.port,
      qrSvg: this.qrSvg,
      clientCount: this.clients.size,
    };
  }

  async start(port = DEFAULT_PORT) {
    if (this.server && this.server.listening) {
      return this.getStatus();
    }

    this.port = port;
    this.lanIp = getLanIp();
    const creds = ensureTlsCert(this.lanIp);

    this.server = https.createServer(creds, (req, res) => {
      this._handleHttp(req, res);
    });

    this.wss = new WebSocketServer({ server: this.server, path: '/ws' });
    this.wss.on('connection', (ws) => {
      this.clients.add(ws);
      if (this.deps.onClientCountChange) {
        this.deps.onClientCountChange(this.clients.size);
      }

      // Immediately push current script on connect
      ws.send(
        JSON.stringify({
          type: 'script:sync',
          name: this.currentScript.name,
          text: this.currentScript.text,
        })
      );

      ws.on('message', (data) => {
        let msg;
        try {
          msg = JSON.parse(data.toString());
        } catch {
          return;
        }

        if (msg.type === 'voice:start') {
          const model = typeof msg.model === 'string' ? msg.model : 'tiny.en';
          const result = this.deps.ensureVoiceWorker(model);
          ws.send(JSON.stringify({ type: 'voice:started', result }));
        } else if (msg.type === 'voice:audio' && msg.pcm16) {
          this.deps.sendVoiceWorkerCmd({ type: 'audio', pcm16: msg.pcm16 });
        } else if (msg.type === 'voice:prompt') {
          this.deps.sendVoiceWorkerCmd({ type: 'prompt', text: msg.text || '' });
        } else if (msg.type === 'voice:reset' || msg.type === 'voice:stop') {
          this.deps.sendVoiceWorkerCmd({ type: 'reset' });
        }
      });

      ws.on('close', () => {
        this.clients.delete(ws);
        if (this.deps.onClientCountChange) {
          this.deps.onClientCountChange(this.clients.size);
        }
      });
    });

    await new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(this.port, '0.0.0.0', () => {
        this.server.removeListener('error', reject);
        resolve();
      });
    });

    this.url = `https://${this.lanIp}:${this.port}`;
    this.qrSvg = await QRCode.toString(this.url, {
      type: 'svg',
      margin: 1,
      width: 220,
      color: {
        dark: '#141414',
        light: '#ffffff',
      },
    });

    return this.getStatus();
  }

  stop() {
    if (this.wss) {
      for (const ws of this.clients) {
        try {
          ws.close();
        } catch {
          // ignore
        }
      }
      this.clients.clear();
      this.wss.close();
      this.wss = null;
    }
    if (this.server) {
      this.server.close();
      this.server = null;
    }
    if (this.deps.onClientCountChange) {
      this.deps.onClientCountChange(0);
    }
  }

  _serveFile(res, filePath, contentType) {
    if (!fs.existsSync(filePath)) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': 'no-cache',
    });
    fs.createReadStream(filePath).pipe(res);
  }

  _handleHttp(req, res) {
    const parsed = new URL(req.url, `https://${req.headers.host || 'localhost'}`);
    const pathname = parsed.pathname;

    if (req.method === 'GET') {
      if (pathname === '/' || pathname === '/index.html') {
        return this._serveFile(res, path.join(MOBILE_DIR, 'index.html'), 'text/html; charset=utf-8');
      }
      if (pathname === '/mobile.css') {
        return this._serveFile(res, path.join(MOBILE_DIR, 'mobile.css'), 'text/css; charset=utf-8');
      }
      if (pathname === '/mobile.js') {
        return this._serveFile(res, path.join(MOBILE_DIR, 'mobile.js'), 'application/javascript; charset=utf-8');
      }
      if (pathname === '/voice_matcher.js') {
        return this._serveFile(res, path.join(__dirname, 'voice_matcher.js'), 'application/javascript; charset=utf-8');
      }
      if (pathname === '/manifest.webmanifest') {
        res.writeHead(200, { 'Content-Type': 'application/manifest+json' });
        res.end(
          JSON.stringify({
            name: 'Black Flag Teleprompter',
            short_name: 'BFP Prompter',
            start_url: '/',
            display: 'standalone',
            background_color: '#101010',
            theme_color: '#101010',
          })
        );
        return;
      }
      if (pathname === '/api/state') {
        const scripts = this.deps.listWorkspaceScripts().map((s) => ({
          name: s.name,
          relativePath: s.relativePath,
        }));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            scriptName: this.currentScript.name,
            scriptText: this.currentScript.text,
            scripts,
          })
        );
        return;
      }
      if (pathname === '/api/script') {
        const rel = parsed.searchParams.get('path') || '';
        const resolved = path.resolve(this.deps.videosDir, '..', rel);
        const videosPrefix = path.resolve(this.deps.videosDir) + path.sep;
        if (!resolved.startsWith(videosPrefix) || !fs.existsSync(resolved)) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Script not found' }));
          return;
        }
        const content = fs.readFileSync(resolved, 'utf8');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ name: path.basename(resolved), content }));
        return;
      }
    }

    if (req.method === 'POST' && pathname === '/api/recording') {
      const chunks = [];
      let total = 0;
      const MAX_BYTES = 500 * 1024 * 1024; // 500MB cap

      req.on('data', (chunk) => {
        total += chunk.length;
        if (total > MAX_BYTES) {
          res.writeHead(413, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'Recording too large' }));
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });

      req.on('end', () => {
        if (res.writableEnded) return;
        const mimeType = req.headers['content-type'] || 'video/mp4';
        const isMp4 = mimeType.includes('mp4');
        const ext = isMp4 ? 'mp4' : 'webm';

        fs.mkdirSync(this.deps.rawFootageDir, { recursive: true });
        const now = new Date();
        const pad = (n) => String(n).padStart(2, '0');
        const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(
          now.getHours()
        )}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;

        const rawPath = path.join(this.deps.rawFootageDir, `iphone_${stamp}.${ext}`);
        const mp4Path = path.join(this.deps.rawFootageDir, `iphone_${stamp}.mp4`);
        fs.writeFileSync(rawPath, Buffer.concat(chunks));

        if (isMp4) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, filename: path.basename(rawPath), savedPath: rawPath }));
          return;
        }

        const ffmpeg = this.deps.findFfmpegPath();
        if (!ffmpeg) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, filename: path.basename(rawPath), savedPath: rawPath }));
          return;
        }

        execFile(
          ffmpeg,
          ['-y', '-i', rawPath, '-c:v', 'libx264', '-preset', 'fast', '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', mp4Path],
          (err) => {
            if (err) {
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ ok: true, filename: path.basename(rawPath), savedPath: rawPath }));
            } else {
              try {
                fs.unlinkSync(rawPath);
              } catch {
                // ignore
              }
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ ok: true, filename: path.basename(mp4Path), savedPath: mp4Path }));
            }
          }
        );
      });
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
  }
}

module.exports = { MobileCompanionServer, getLanIp };
