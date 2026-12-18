const fs = require('fs');
const path = require('path');
const os = require('os');
const net = require('net');
const http = require('http');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const VIDEOS_DIR = path.join(ROOT, 'videos');
const NEW_VIDEO_SCRIPT = path.join(ROOT, 'tools', 'new_bfp_video.py');
const MANDATORY_DISCLAIMER =
  'General education only, not medical, nutrition, or individual training advice. Talk to your doctor with health questions.';

let activePreview = null;
let activeRender = null;

function getMergedEnv(extra = {}) {
  const pathPrefix = '/opt/homebrew/bin:/usr/local/bin';
  const currentPath = process.env.PATH || '';
  const mergedPath = currentPath ? `${pathPrefix}:${currentPath}` : pathPrefix;
  return {
    ...process.env,
    PATH: mergedPath,
    ...extra,
  };
}

function stripAnsi(text) {
  return String(text || '').replace(/\x1B\[[0-9;?]*[ -/]*[@-~]/g, '');
}

function isExecutableFile(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return false;
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return false;
    fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function resolveHyperframesCommand() {
  const pathDirs = [
    '/opt/homebrew/bin',
    '/usr/local/bin',
    ...(process.env.PATH ? process.env.PATH.split(path.delimiter) : []),
  ];
  const seen = new Set();

  for (const dir of pathDirs) {
    if (!dir || seen.has(dir)) continue;
    seen.add(dir);
    const candidate = path.join(dir, 'hyperframes');
    if (isExecutableFile(candidate)) {
      return { bin: candidate, prefixArgs: [] };
    }
  }

  const npxRoot = path.join(os.homedir(), '.npm', '_npx');
  try {
    if (fs.existsSync(npxRoot)) {
      const entries = fs.readdirSync(npxRoot, { withFileTypes: true });
      let bestCandidate = null;
      let bestMtime = -1;

      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const candidate = path.join(npxRoot, entry.name, 'node_modules', '.bin', 'hyperframes');
        if (!isExecutableFile(candidate)) continue;
        try {
          const stat = fs.statSync(candidate);
          const lstat = fs.lstatSync(candidate);
          const mtime = Math.max(stat.mtimeMs || 0, lstat.mtimeMs || 0);
          if (mtime > bestMtime) {
            bestMtime = mtime;
            bestCandidate = candidate;
          }
        } catch {
          // Skip unreadable candidate
        }
      }

      if (bestCandidate) {
        return { bin: bestCandidate, prefixArgs: [] };
      }
    }
  } catch {
    // Fall back to npx below
  }

  return { bin: 'npx', prefixArgs: ['--yes', 'hyperframes'] };
}

function findFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = addr && typeof addr === 'object' ? addr.port : null;
      server.close((closeErr) => {
        if (closeErr) return reject(closeErr);
        if (!port) return reject(new Error('Failed to allocate a free local port.'));
        resolve(port);
      });
    });
  });
}

function killProcessCleanly(child, timeoutMs = 1500) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null || child.signalCode !== null) {
      resolve();
      return;
    }

    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(killTimer);
      resolve();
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
    }, timeoutMs);
  });
}

function checkHttpReady(url) {
  return new Promise((resolve) => {
    const req = http.get(url, (res) => {
      res.resume();
      resolve(res.statusCode >= 200 && res.statusCode < 500);
    });
    req.setTimeout(500, () => {
      req.destroy();
      resolve(false);
    });
    req.on('error', () => {
      resolve(false);
    });
  });
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function stopPreview() {
  const current = activePreview;
  if (!current) return { ok: true, stopped: false };

  current.stopping = true;
  activePreview = null;

  await killProcessCleanly(current.child, 1500);
  return { ok: true, stopped: true, slug: current.slug };
}

function getPreviewStatus() {
  if (!activePreview || activePreview.stopping) {
    return { running: false, slug: null, port: null, url: null };
  }
  const alive = activePreview.child && activePreview.child.exitCode === null && activePreview.child.signalCode === null;
  if (!alive) {
    return { running: false, slug: null, port: null, url: null };
  }
  return {
    running: Boolean(activePreview.ready),
    slug: activePreview.slug,
    port: activePreview.port,
    url: activePreview.url,
  };
}

async function startPreview(slug, onLog = () => {}) {
  const emit = (type, text) => {
    try {
      onLog({ type, text: stripAnsi(text) });
    } catch {
      // Ignore callback errors
    }
  };

  try {
    assertSafeSlug(slug);
  } catch (err) {
    return { ok: false, error: err.message };
  }

  await stopPreview();

  const projectDir = path.join(VIDEOS_DIR, slug, 'project');
  const indexHtml = path.join(projectDir, 'index.html');
  if (!fs.existsSync(indexHtml)) {
    return { ok: false, error: `Missing HyperFrames project entry: videos/${slug}/project/index.html` };
  }

  let port;
  try {
    port = await findFreePort();
  } catch (err) {
    return { ok: false, error: `Could not allocate port: ${err.message}` };
  }

  const { bin, prefixArgs } = resolveHyperframesCommand();
  const args = [...prefixArgs, 'preview', '--foreground', '--no-open', `--port=${port}`, '.'];
  const url = `http://127.0.0.1:${port}`;

  emit('status', `Starting HyperFrames preview for ${slug} on ${url}...`);
  emit('stdout', `$ ${bin} ${args.join(' ')}\n`);

  const child = spawn(bin, args, {
    cwd: projectDir,
    env: getMergedEnv(),
  });

  const session = {
    slug,
    port,
    url,
    child,
    ready: false,
    stopping: false,
  };
  activePreview = session;

  let spawnError = null;
  let earlyExitCode = null;
  let earlyExitSignal = null;
  let exitedEarly = false;

  child.stdout.on('data', (chunk) => {
    emit('stdout', chunk.toString('utf8'));
  });

  child.stderr.on('data', (chunk) => {
    emit('stderr', chunk.toString('utf8'));
  });

  child.on('error', (err) => {
    spawnError = err;
    exitedEarly = true;
    emit('stderr', `Failed to start HyperFrames preview: ${err.message}\n`);
  });

  child.on('exit', (code, signal) => {
    earlyExitCode = code;
    earlyExitSignal = signal;
    exitedEarly = true;
    if (activePreview === session) {
      const wasStopping = session.stopping;
      activePreview = null;
      if (!wasStopping && session.ready) {
        emit('status', `Preview server stopped (code=${code ?? 'null'}).`);
      }
    }
  });

  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (session.stopping || activePreview !== session) {
      return { ok: false, error: 'Preview startup was canceled.' };
    }
    if (spawnError) {
      await stopPreview();
      return { ok: false, error: `Failed to spawn HyperFrames: ${spawnError.message}` };
    }
    if (exitedEarly) {
      await stopPreview();
      return {
        ok: false,
        error: `HyperFrames preview exited early (code=${earlyExitCode ?? 'null'}, signal=${earlyExitSignal ?? 'none'}).`,
      };
    }

    const ready = await checkHttpReady(`${url}/`);
    if (ready) {
      if (session.stopping || activePreview !== session) {
        return { ok: false, error: 'Preview startup was canceled.' };
      }
      session.ready = true;
      emit('status', `Preview ready at ${url}`);
      return { ok: true, slug, port, url };
    }

    await delay(250);
  }

  await stopPreview();
  return { ok: false, error: 'Timed out waiting 15s for HyperFrames preview server to respond.' };
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getNextRenderFilename(slug) {
  assertSafeSlug(slug);
  const rendersDir = path.join(VIDEOS_DIR, slug, 'renders');
  const pattern = new RegExp(`^${escapeRegExp(slug)}_v(\\d+)\\.mp4$`, 'i');
  let maxVersion = 0;

  if (fs.existsSync(rendersDir)) {
    try {
      const entries = fs.readdirSync(rendersDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile() && !entry.isSymbolicLink()) continue;
        const match = entry.name.match(pattern);
        if (match) {
          const num = parseInt(match[1], 10);
          if (Number.isFinite(num) && num > maxVersion) {
            maxVersion = num;
          }
        }
      }
    } catch {
      // Treat unreadable renders dir as 0
    }
  }

  const nextNum = maxVersion + 1;
  return `${slug}_v${String(nextNum).padStart(2, '0')}.mp4`;
}

function parseProgressPercent(text) {
  const matches = [...String(text || '').matchAll(/(\d{1,3})%/g)];
  if (matches.length === 0) return null;
  const last = parseInt(matches[matches.length - 1][1], 10);
  if (!Number.isFinite(last)) return null;
  return Math.max(0, Math.min(100, last));
}

function renderProject(slug, onLog = () => {}) {
  const emit = (type, text, progress = null) => {
    try {
      onLog({ type, text: stripAnsi(text), progress });
    } catch {
      // Ignore callback errors
    }
  };

  try {
    assertSafeSlug(slug);
  } catch (err) {
    return Promise.resolve({ ok: false, error: err.message, canceled: false });
  }

  if (activeRender) {
    return Promise.resolve({ ok: false, error: 'Another render is already running.', canceled: false });
  }

  const videoDir = path.join(VIDEOS_DIR, slug);
  const projectDir = path.join(videoDir, 'project');
  const indexHtml = path.join(projectDir, 'index.html');
  if (!fs.existsSync(indexHtml)) {
    return Promise.resolve({
      ok: false,
      error: `Missing HyperFrames project entry: videos/${slug}/project/index.html`,
      canceled: false,
    });
  }

  const rendersDir = path.join(videoDir, 'renders');
  fs.mkdirSync(rendersDir, { recursive: true });

  const filename = getNextRenderFilename(slug);
  const outFile = path.join(rendersDir, filename);
  const { bin, prefixArgs } = resolveHyperframesCommand();
  const args = [...prefixArgs, 'render', '.', '-o', outFile];

  emit('status', `Rendering ${filename}...`, 0);
  emit('stdout', `$ ${bin} ${args.join(' ')}\n`);

  return new Promise((resolve) => {
    const child = spawn(bin, args, {
      cwd: projectDir,
      env: getMergedEnv(),
    });

    const renderSession = { slug, child, canceled: false, outFile };
    activeRender = renderSession;

    const handleOutput = (type, chunk) => {
      const clean = stripAnsi(chunk.toString('utf8'));
      const progress = parseProgressPercent(clean);
      emit(type, clean, progress);
    };

    child.stdout.on('data', (chunk) => handleOutput('stdout', chunk));
    child.stderr.on('data', (chunk) => handleOutput('stderr', chunk));

    child.on('error', (err) => {
      if (activeRender === renderSession) activeRender = null;
      emit('stderr', `Failed to start HyperFrames render: ${err.message}\n`);
      resolve({ ok: false, error: err.message, canceled: renderSession.canceled });
    });

    child.on('close', (code) => {
      if (activeRender === renderSession) activeRender = null;

      if (renderSession.canceled) {
        emit('status', 'Render canceled.');
        resolve({ ok: false, error: 'Render canceled by user.', canceled: true });
        return;
      }

      if (code === 0 && fs.existsSync(outFile)) {
        emit('status', `Render complete: renders/${filename}`, 100);
        resolve({ ok: true, slug, outputPath: outFile, filename });
      } else if (code === 0) {
        emit('status', `Render exited 0, but output file was not found: ${outFile}`);
        resolve({ ok: false, error: `Output file not created: ${filename}`, canceled: false });
      } else {
        emit('status', `Render failed with exit code ${code}.`);
        resolve({ ok: false, error: `hyperframes render exited with code ${code}`, canceled: false });
      }
    });
  });
}

async function cancelRender() {
  const current = activeRender;
  if (!current || !current.child) {
    return { ok: false, error: 'No render is currently running.' };
  }
  current.canceled = true;
  await killProcessCleanly(current.child, 1500);
  return { ok: true, slug: current.slug };
}

function checkProject(slug, onLog = () => {}) {
  const emit = (type, text) => {
    try {
      onLog({ type, text: stripAnsi(text), progress: null });
    } catch {
      // Ignore callback errors
    }
  };

  try {
    assertSafeSlug(slug);
  } catch (err) {
    return Promise.resolve({ ok: false, exitCode: 1, error: err.message });
  }

  const projectDir = path.join(VIDEOS_DIR, slug, 'project');
  const indexHtml = path.join(projectDir, 'index.html');
  if (!fs.existsSync(indexHtml)) {
    return Promise.resolve({
      ok: false,
      exitCode: 1,
      error: `Missing HyperFrames project entry: videos/${slug}/project/index.html`,
    });
  }

  const { bin, prefixArgs } = resolveHyperframesCommand();
  const args = [...prefixArgs, 'check', '.'];

  emit('status', `Running HyperFrames check on ${slug}...`);
  emit('stdout', `$ ${bin} ${args.join(' ')}\n`);

  return new Promise((resolve) => {
    const child = spawn(bin, args, {
      cwd: projectDir,
      env: getMergedEnv(),
    });

    child.stdout.on('data', (chunk) => emit('stdout', chunk.toString('utf8')));
    child.stderr.on('data', (chunk) => emit('stderr', chunk.toString('utf8')));

    child.on('error', (err) => {
      emit('stderr', `Failed to run hyperframes check: ${err.message}\n`);
      resolve({ ok: false, exitCode: 1, error: err.message });
    });

    child.on('close', (code) => {
      const exitCode = code ?? 1;
      emit('status', exitCode === 0 ? 'HyperFrames check passed.' : `HyperFrames check finished with exit code ${exitCode}.`);
      resolve({ ok: exitCode === 0, exitCode });
    });
  });
}

function slugify(name) {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/[^a-z0-9-]+/g, '')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function assertSafeSlug(slug) {
  if (!slug || typeof slug !== 'string') {
    throw new Error('Project slug is required.');
  }
  if (!/^[a-z0-9][a-z0-9-]*$/.test(slug) || slug.includes('..') || slug.includes('/') || slug.includes('\\')) {
    throw new Error(`Invalid project slug: "${slug}"`);
  }
  return slug;
}

function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function listFiles(dirPath, { ext = null } = {}) {
  try {
    if (!fs.existsSync(dirPath)) return [];
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    return entries
      .filter((entry) => !entry.name.startsWith('.') && (entry.isFile() || entry.isSymbolicLink()))
      .map((entry) => entry.name)
      .filter((name) => (!ext ? true : path.extname(name).toLowerCase() === ext.toLowerCase()))
      .sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
}

function detectProjectDimensions(indexHtmlPath, studioMeta = null) {
  const fallbackAspect = studioMeta && studioMeta.aspect === '16:9' ? '16:9' : '9:16';
  let width = fallbackAspect === '16:9' ? 1920 : 1080;
  let height = fallbackAspect === '16:9' ? 1080 : 1920;
  let aspect = fallbackAspect;

  try {
    if (fs.existsSync(indexHtmlPath)) {
      const html = fs.readFileSync(indexHtmlPath, 'utf8');
      const rootMatch = html.match(/<div\b[^>]*\bid=["']root["'][^>]*>/i);
      const target = rootMatch ? rootMatch[0] : html;
      const wMatch = target.match(/\bdata-width=["'](\d+)["']/i) || html.match(/\bdata-width=["'](\d+)["']/i);
      const hMatch = target.match(/\bdata-height=["'](\d+)["']/i) || html.match(/\bdata-height=["'](\d+)["']/i);
      const parsedW = wMatch ? parseInt(wMatch[1], 10) : NaN;
      const parsedH = hMatch ? parseInt(hMatch[1], 10) : NaN;
      if (Number.isFinite(parsedW) && parsedW > 0 && Number.isFinite(parsedH) && parsedH > 0) {
        width = parsedW;
        height = parsedH;
        aspect = width > height ? '16:9' : '9:16';
      }
    }
  } catch {
    // Fall back to studioMeta / defaults
  }

  return { width, height, aspect };
}

function buildProjectSummary(slug, direntStat = null) {
  const dir = path.join(VIDEOS_DIR, slug);
  const stat = direntStat || fs.statSync(dir);

  const indexHtml = path.join(dir, 'project', 'index.html');
  const speakerMp4 = path.join(dir, 'project', 'assets', 'speaker.mp4');
  const wordsJson = path.join(dir, 'audio', 'words.json');
  const scriptMd = path.join(dir, 'SCRIPT.md');
  const compositionsDir = path.join(dir, 'project', 'compositions');
  const rendersDir = path.join(dir, 'renders');
  const inboxDir = path.join(dir, 'assets_inbox');
  const studioJsonPath = path.join(dir, 'studio.json');
  const studioMeta = readJsonSafe(studioJsonPath);
  const { width, height, aspect } = detectProjectDimensions(indexHtml, studioMeta);
  const hasHyperframes = fs.existsSync(indexHtml);

  return {
    slug,
    dir,
    mtimeMs: stat.mtimeMs,
    aspect,
    width,
    height,
    stage: hasHyperframes ? 'edit' : 'script',
    hasHyperframes,
    hasScript: fs.existsSync(scriptMd),
    hasSpeaker: fs.existsSync(speakerMp4),
    hasTranscript: fs.existsSync(wordsJson),
    scenes: listFiles(compositionsDir, { ext: '.html' }),
    renders: listFiles(rendersDir, { ext: '.mp4' }),
    inboxAssets: listFiles(inboxDir),
    studioMeta,
  };
}

function listProjects() {
  if (!fs.existsSync(VIDEOS_DIR)) return [];
  const entries = fs.readdirSync(VIDEOS_DIR, { withFileTypes: true });
  const projects = [];

  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    if (!entry.isDirectory()) continue;
    const fullDir = path.join(VIDEOS_DIR, entry.name);
    try {
      const stat = fs.statSync(fullDir);
      projects.push(buildProjectSummary(entry.name, stat));
    } catch {
      // Skip unreadable entries
    }
  }

  projects.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return projects;
}

function getProjectDetails(slug) {
  assertSafeSlug(slug);
  const dir = path.join(VIDEOS_DIR, slug);
  if (!fs.existsSync(dir)) {
    throw new Error(`Project not found: ${slug}`);
  }

  const summary = buildProjectSummary(slug);
  const notesPath = path.join(dir, 'EDIT_NOTES.md');
  let editNotes = '';
  if (fs.existsSync(notesPath)) {
    editNotes = fs.readFileSync(notesPath, 'utf8');
  }

  const scriptPath = path.join(dir, 'SCRIPT.md');
  const hasScript = fs.existsSync(scriptPath);
  let scriptContent = '';
  if (hasScript) {
    scriptContent = fs.readFileSync(scriptPath, 'utf8');
  }

  return {
    ...summary,
    editNotes,
    hasEditNotes: fs.existsSync(notesPath),
    notesPath,
    scriptContent,
    hasScript,
    scriptPath,
    rendersDir: path.join(dir, 'renders'),
    projectDir: path.join(dir, 'project'),
    inboxDir: path.join(dir, 'assets_inbox'),
    nextRenderFilename: getNextRenderFilename(slug),
  };
}

function saveEditNotes(slug, content) {
  assertSafeSlug(slug);
  const dir = path.join(VIDEOS_DIR, slug);
  if (!fs.existsSync(dir)) {
    throw new Error(`Project not found: ${slug}`);
  }
  const notesPath = path.join(dir, 'EDIT_NOTES.md');
  fs.writeFileSync(notesPath, String(content ?? ''), 'utf8');
  return { ok: true, notesPath };
}

function saveScript(slug, content) {
  assertSafeSlug(slug);
  const dir = path.join(VIDEOS_DIR, slug);
  if (!fs.existsSync(dir)) {
    throw new Error(`Project not found: ${slug}`);
  }
  const scriptPath = path.join(dir, 'SCRIPT.md');
  fs.writeFileSync(scriptPath, String(content ?? ''), 'utf8');
  return { ok: true, scriptPath };
}

function uniqueDestPath(destDir, originalFilename) {
  const ext = path.extname(originalFilename);
  const base = path.basename(originalFilename, ext);
  let candidate = path.join(destDir, originalFilename);
  let counter = 2;
  while (fs.existsSync(candidate)) {
    candidate = path.join(destDir, `${base}_${counter}${ext}`);
    counter += 1;
  }
  return candidate;
}

function injectEditGoalIntoNotes(notesPath, slug, editGoal) {
  if (!editGoal || !fs.existsSync(notesPath)) return;
  const raw = fs.readFileSync(notesPath, 'utf8');
  const goalBlock = `## Edit Goal\n${editGoal.trim()}\n`;

  if (raw.includes('## Edit Goal')) return;

  const lines = raw.split('\n');
  const titleIndex = lines.findIndex((line) => line.trim().startsWith(`# ${slug}`));
  const insertAfter = titleIndex >= 0 ? titleIndex + 1 : 0;

  // Insert cleanly right under the title heading
  const before = lines.slice(0, insertAfter);
  const after = lines.slice(insertAfter);
  if (after.length > 0 && after[0].trim() === '') {
    after.shift();
  }
  const updated = [...before, '', goalBlock.trimEnd(), '', ...after].join('\n');
  fs.writeFileSync(notesPath, updated, 'utf8');
}

function buildReferenceSectionLines(reference) {
  if (!reference || typeof reference !== 'object') return [];
  const lines = ['## Outlier Reference'];
  if (reference.title) lines.push(`- **Title:** ${reference.title}`);
  if (reference.channel) {
    const scoreStr = Number.isFinite(Number(reference.outlierScore))
      ? ` (${Number(reference.outlierScore).toFixed(1)}× outlier)`
      : '';
    lines.push(`- **Channel:** ${reference.channel}${scoreStr}`);
  }
  if (reference.url) lines.push(`- **URL:** ${reference.url}`);
  if (reference.archetype) lines.push(`- **Hook Archetype:** ${reference.archetype}`);
  if (Array.isArray(reference.pillars) && reference.pillars.length > 0) {
    lines.push(`- **Pillars:** ${reference.pillars.join(', ')}`);
  }
  if (reference.track) lines.push(`- **Track:** ${reference.track}`);
  if (reference.openingHook) lines.push(`- **Opening Hook:** "${reference.openingHook}"`);
  return lines;
}

function createScriptProject(options) {
  const {
    name,
    aspect = '9:16',
    editGoal = '',
    extraAssetPaths = [],
    reference = null,
  } = options || {};

  const normalizedAspect = aspect === '16:9' ? '16:9' : '9:16';
  const slug = slugify(name);
  if (!slug) {
    return { ok: false, error: 'Project name must produce a valid slug (letters or numbers).' };
  }

  const projectDir = path.join(VIDEOS_DIR, slug);
  if (fs.existsSync(projectDir)) {
    return { ok: false, error: `Project folder already exists: videos/${slug}` };
  }

  const validExtraAssets = Array.isArray(extraAssetPaths)
    ? extraAssetPaths.filter((p) => typeof p === 'string' && p.trim() && fs.existsSync(p))
    : [];

  fs.mkdirSync(projectDir, { recursive: true });
  const inboxDir = path.join(projectDir, 'assets_inbox');
  fs.mkdirSync(inboxDir, { recursive: true });

  const copiedAssets = [];
  for (const assetSrc of validExtraAssets) {
    const destAsset = uniqueDestPath(inboxDir, path.basename(assetSrc));
    fs.copyFileSync(assetSrc, destAsset);
    copiedAssets.push(path.basename(destAsset));
  }

  const trimmedGoal = String(editGoal || '').trim();
  const normalizedRef = reference && typeof reference === 'object' ? reference : null;
  const studioMeta = {
    slug,
    displayName: String(name || slug).trim(),
    stage: 'script',
    aspect: normalizedAspect,
    editGoal: trimmedGoal,
    reference: normalizedRef,
    inboxAssets: copiedAssets,
    createdAt: new Date().toISOString(),
    version: 1,
  };
  fs.writeFileSync(path.join(projectDir, 'studio.json'), JSON.stringify(studioMeta, null, 2) + '\n', 'utf8');

  const refLines = buildReferenceSectionLines(normalizedRef);
  const editNotesParts = [
    `# ${slug}`,
    '',
    '## Edit Goal',
    trimmedGoal || '_Add your 1-line edit goal here._',
  ];
  if (refLines.length > 0) {
    editNotesParts.push('', ...refLines);
  }
  editNotesParts.push(
    '',
    '## 1. Claims & Conflicts Audit (required before rendering)',
    '| # | Claim / number (exact words) | Time | Source (DOI / PMID / link) | Status |',
    '|---|---|---|---|---|',
    '| 1 |  |  |  | ⬜ verified · ⚠️ flagged |',
    '',
    'Flagged items must be resolved with the creator before filming or rendering.',
    '',
    '### Pre-Production Checklist',
    '- [ ] Script drafted in `SCRIPT.md` with `[PAUSE]`, `[B-ROLL]`, `[STUDY CARD]` cues',
    '- [ ] Claims & Conflicts Gate verified (every stat backed by real PMID/DOI)',
    '- [ ] Mandatory Video Disclaimer included verbatim',
    '- [ ] Filmed in Teleprompter and A-roll footage attached',
    ''
  );
  fs.writeFileSync(path.join(projectDir, 'EDIT_NOTES.md'), editNotesParts.join('\n'), 'utf8');

  const titleDisplay = String(name || slug).trim() || slug;
  const formatLine =
    normalizedAspect === '16:9'
      ? '**Format:** 16:9 Long-Form · **Target Length:** 5–12 min (~750–1,800 words)'
      : '**Format:** 9:16 Short · **Target Length:** 45–60s (~110–145 words @ 145 WPM)';

  const scriptParts = [`# ${titleDisplay}`, '', formatLine];
  if (trimmedGoal) {
    scriptParts.push(`**Goal:** ${trimmedGoal}`);
  }
  if (normalizedRef) {
    scriptParts.push('', '> **Reference Inspiration**');
    if (normalizedRef.channel || normalizedRef.title) {
      const score = Number.isFinite(Number(normalizedRef.outlierScore))
        ? ` (${Number(normalizedRef.outlierScore).toFixed(1)}× outlier)`
        : '';
      scriptParts.push(`> - Source: ${normalizedRef.channel || 'Creator'}${score} — ${normalizedRef.title || ''}`);
    }
    if (normalizedRef.archetype) {
      scriptParts.push(`> - Hook Archetype: ${normalizedRef.archetype}`);
    }
    if (normalizedRef.openingHook) {
      scriptParts.push(`> - Reference Opening Hook: "${normalizedRef.openingHook}"`);
    }
    if (normalizedRef.url) {
      scriptParts.push(`> - Link: ${normalizedRef.url}`);
    }
  }

  scriptParts.push(
    '',
    '## Hook (0–3s)',
    '[PAUSE]',
    '_Write your pattern-interrupt opening line here — sharp, calm, zero hype._',
    '',
    '## Core Argument & Evidence',
    '[STUDY CARD]',
    '_Present the peer-reviewed mechanism or study data here (cite exact PMID/DOI)._',
    '',
    '[B-ROLL]',
    '_Deliver the key counter-intuitive insight or myth-busting comparison._',
    '',
    '## Practical Takeaway',
    '[PAUSE]',
    '_Give the viewer one concrete, evidence-based takeaway they can apply today._',
    '',
    '## Mandatory On-Screen Disclaimer',
    MANDATORY_DISCLAIMER,
    ''
  );

  fs.writeFileSync(path.join(projectDir, 'SCRIPT.md'), scriptParts.join('\n'), 'utf8');
  return { ok: true, slug, projectDir };
}

function attachFootageToProject(options, onLog = () => {}) {
  const {
    slug,
    footagePath,
    audioPath = '',
    transcribe = true,
    includeOutro = true,
    aspect,
    tighten = false,
    dropRetakes = false,
  } = options || {};

  const emit = (type, text) => {
    try {
      onLog({ type, text: String(text) });
    } catch {
      // Ignore callback errors
    }
  };

  try {
    assertSafeSlug(slug);
  } catch (err) {
    return Promise.resolve({ ok: false, error: err.message });
  }

  const projectDir = path.join(VIDEOS_DIR, slug);
  if (!fs.existsSync(projectDir)) {
    return Promise.resolve({ ok: false, error: `Project folder not found: videos/${slug}` });
  }

  const indexHtml = path.join(projectDir, 'project', 'index.html');
  if (fs.existsSync(indexHtml)) {
    return Promise.resolve({
      ok: false,
      error: `Project videos/${slug} already has a HyperFrames composition (project/index.html).`,
    });
  }

  if (!footagePath || !fs.existsSync(footagePath)) {
    return Promise.resolve({ ok: false, error: 'A-roll footage file is required and must exist on disk.' });
  }

  if (audioPath && !fs.existsSync(audioPath)) {
    return Promise.resolve({ ok: false, error: `Separate audio file not found: ${audioPath}` });
  }

  const existingMeta = readJsonSafe(path.join(projectDir, 'studio.json')) || {};
  const requestedAspect = aspect || existingMeta.aspect || '9:16';
  const normalizedAspect = requestedAspect === '16:9' ? '16:9' : '9:16';
  const resolvedFootage = path.resolve(footagePath);

  const args = [
    NEW_VIDEO_SCRIPT,
    slug,
    '--footage',
    resolvedFootage,
    '--aspect',
    normalizedAspect,
    '--existing',
  ];
  if (!transcribe) args.push('--no-transcribe');
  if (!includeOutro) args.push('--no-outro');
  if (tighten) args.push('--tighten');
  if (dropRetakes) args.push('--drop-retakes');

  const logFlags = [
    `--aspect ${normalizedAspect}`,
    '--existing',
    !transcribe ? '--no-transcribe' : '',
    !includeOutro ? '--no-outro' : '',
    tighten ? '--tighten' : '',
    dropRetakes ? '--drop-retakes' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const pathPrefix = '/opt/homebrew/bin:/usr/local/bin';
  const currentPath = process.env.PATH || '';
  const mergedPath = currentPath ? `${pathPrefix}:${currentPath}` : pathPrefix;

  emit('status', `Attaching footage & scaffolding ${normalizedAspect} timeline for videos/${slug}...`);
  emit('stdout', `$ python3 tools/new_bfp_video.py ${slug} --footage "${resolvedFootage}" ${logFlags}\n`);

  return new Promise((resolve) => {
    const child = spawn('python3', args, {
      cwd: ROOT,
      env: {
        ...process.env,
        PATH: mergedPath,
        PYTHONUNBUFFERED: '1',
      },
    });

    child.stdout.on('data', (chunk) => {
      emit('stdout', chunk.toString('utf8'));
    });

    child.stderr.on('data', (chunk) => {
      emit('stderr', chunk.toString('utf8'));
    });

    child.on('error', (err) => {
      emit('stderr', `Failed to spawn python3: ${err.message}\n`);
      resolve({ ok: false, error: `Failed to spawn python3: ${err.message}` });
    });

    child.on('close', (code) => {
      if (code !== 0) {
        emit('status', `Attach footage pipeline failed with exit code ${code}.`);
        resolve({ ok: false, error: `new_bfp_video.py exited with code ${code}` });
        return;
      }

      try {
        let externalAudioRel = existingMeta.externalAudio || existingMeta.separateAudio || null;
        if (audioPath) {
          const audioDir = path.join(projectDir, 'audio');
          fs.mkdirSync(audioDir, { recursive: true });
          const ext = path.extname(audioPath) || '.wav';
          const destAudio = path.join(audioDir, `external_mic${ext}`);
          fs.copyFileSync(audioPath, destAudio);
          externalAudioRel = path.join('audio', `external_mic${ext}`);
          emit('status', `Copied separate mic audio → ${externalAudioRel}`);
        }

        const updatedMeta = {
          ...existingMeta,
          slug,
          stage: 'edit',
          aspect: normalizedAspect,
          footageSource: resolvedFootage,
          footageAttachedAt: new Date().toISOString(),
          externalAudio: externalAudioRel,
          separateAudio: externalAudioRel,
          inboxAssets: listFiles(path.join(projectDir, 'assets_inbox')),
          createdAt: existingMeta.createdAt || new Date().toISOString(),
        };

        fs.writeFileSync(
          path.join(projectDir, 'studio.json'),
          JSON.stringify(updatedMeta, null, 2) + '\n',
          'utf8'
        );

        emit('status', `Timeline built for videos/${slug}.`);
        resolve({ ok: true, slug, projectDir });
      } catch (postErr) {
        emit('stderr', `Post-processing error: ${postErr.message}\n`);
        resolve({ ok: false, error: postErr.message });
      }
    });
  });
}

function createProject(options, onLog = () => {}) {
  const {
    name,
    footagePath,
    audioPath = '',
    extraAssetPaths = [],
    editGoal = '',
    transcribe = true,
    includeOutro = true,
    aspect = '9:16',
    tighten = false,
    dropRetakes = false,
  } = options || {};

  const normalizedAspect = aspect === '16:9' ? '16:9' : '9:16';
  const useTighten = Boolean(tighten);
  const useDropRetakes = Boolean(dropRetakes);

  const emit = (type, text) => {
    try {
      onLog({ type, text: String(text) });
    } catch {
      // Ignore callback errors
    }
  };

  const slug = slugify(name);
  if (!slug) {
    return Promise.resolve({ ok: false, error: 'Project name must produce a valid slug (letters or numbers).' });
  }

  if (!footagePath || !fs.existsSync(footagePath)) {
    return Promise.resolve({ ok: false, error: 'A-roll footage file is required and must exist on disk.' });
  }

  if (audioPath && !fs.existsSync(audioPath)) {
    return Promise.resolve({ ok: false, error: `Separate audio file not found: ${audioPath}` });
  }

  const validExtraAssets = Array.isArray(extraAssetPaths)
    ? extraAssetPaths.filter((p) => typeof p === 'string' && p.trim() && fs.existsSync(p))
    : [];

  const projectDir = path.join(VIDEOS_DIR, slug);
  if (fs.existsSync(projectDir)) {
    return Promise.resolve({ ok: false, error: `Project folder already exists: videos/${slug}` });
  }

  const args = [NEW_VIDEO_SCRIPT, slug, '--footage', path.resolve(footagePath), '--aspect', normalizedAspect];
  if (!transcribe) args.push('--no-transcribe');
  if (!includeOutro) args.push('--no-outro');
  if (useTighten) args.push('--tighten');
  if (useDropRetakes) args.push('--drop-retakes');

  const logFlags = [
    `--aspect ${normalizedAspect}`,
    !transcribe ? '--no-transcribe' : '',
    !includeOutro ? '--no-outro' : '',
    useTighten ? '--tighten' : '',
    useDropRetakes ? '--drop-retakes' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const pathPrefix = '/opt/homebrew/bin:/usr/local/bin';
  const currentPath = process.env.PATH || '';
  const mergedPath = currentPath ? `${pathPrefix}:${currentPath}` : pathPrefix;

  emit('status', `Starting ${normalizedAspect} pipeline for videos/${slug}...`);
  emit('stdout', `$ python3 tools/new_bfp_video.py ${slug} --footage "${path.resolve(footagePath)}" ${logFlags}\n`);

  return new Promise((resolve) => {
    const child = spawn('python3', args, {
      cwd: ROOT,
      env: {
        ...process.env,
        PATH: mergedPath,
        PYTHONUNBUFFERED: '1',
      },
    });

    child.stdout.on('data', (chunk) => {
      emit('stdout', chunk.toString('utf8'));
    });

    child.stderr.on('data', (chunk) => {
      emit('stderr', chunk.toString('utf8'));
    });

    child.on('error', (err) => {
      emit('stderr', `Failed to spawn python3: ${err.message}\n`);
      resolve({ ok: false, error: `Failed to spawn python3: ${err.message}` });
    });

    child.on('close', (code) => {
      if (code !== 0) {
        emit('status', `Pipeline failed with exit code ${code}.`);
        resolve({ ok: false, error: `new_bfp_video.py exited with code ${code}` });
        return;
      }

      try {
        let separateAudioRel = null;
        if (audioPath) {
          const audioDir = path.join(projectDir, 'audio');
          fs.mkdirSync(audioDir, { recursive: true });
          const ext = path.extname(audioPath) || '.wav';
          const destAudio = path.join(audioDir, `external_mic${ext}`);
          fs.copyFileSync(audioPath, destAudio);
          separateAudioRel = path.join('audio', `external_mic${ext}`);
          emit('status', `Copied separate mic audio → ${separateAudioRel}`);
        }

        const copiedAssets = [];
        if (validExtraAssets.length > 0) {
          const inboxDir = path.join(projectDir, 'assets_inbox');
          fs.mkdirSync(inboxDir, { recursive: true });
          for (const assetSrc of validExtraAssets) {
            const destAsset = uniqueDestPath(inboxDir, path.basename(assetSrc));
            fs.copyFileSync(assetSrc, destAsset);
            copiedAssets.push(path.basename(destAsset));
          }
          emit('status', `Copied ${copiedAssets.length} asset(s) → assets_inbox/`);
        }

        const trimmedGoal = String(editGoal || '').trim();
        const studioMeta = {
          slug,
          displayName: String(name).trim(),
          aspect: normalizedAspect,
          editGoal: trimmedGoal,
          createdAt: new Date().toISOString(),
          separateAudio: separateAudioRel,
          inboxAssets: copiedAssets,
          version: 1,
        };
        fs.writeFileSync(
          path.join(projectDir, 'studio.json'),
          JSON.stringify(studioMeta, null, 2) + '\n',
          'utf8'
        );

        const notesPath = path.join(projectDir, 'EDIT_NOTES.md');
        if (trimmedGoal && fs.existsSync(notesPath)) {
          injectEditGoalIntoNotes(notesPath, slug, trimmedGoal);
        }

        emit('status', `Project videos/${slug} created successfully.`);
        resolve({ ok: true, slug });
      } catch (postErr) {
        emit('stderr', `Post-processing error: ${postErr.message}\n`);
        resolve({ ok: false, error: postErr.message });
      }
    });
  });
}

module.exports = {
  ROOT,
  VIDEOS_DIR,
  slugify,
  listProjects,
  getProjectDetails,
  saveEditNotes,
  saveScript,
  createProject,
  createScriptProject,
  attachFootageToProject,
  resolveHyperframesCommand,
  findFreePort,
  startPreview,
  stopPreview,
  getPreviewStatus,
  getNextRenderFilename,
  renderProject,
  cancelRender,
  checkProject,
};
