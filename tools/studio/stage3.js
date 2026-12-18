const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const pipeline = require('./pipeline');

const ROOT = pipeline.ROOT;
const VIDEOS_DIR = pipeline.VIDEOS_DIR;
const BRAND_DIR = path.join(ROOT, 'brand');
const SCENE_LIBRARY_DIR = path.join(ROOT, 'templates', 'black_flag_short', 'scene_library');
const LONGFORM_SCENE_LIBRARY_DIR = path.join(ROOT, 'templates', 'black_flag_longform', 'scene_library');
const LOCAL_INDEX_SCRIPT = path.join(ROOT, 'tools', 'local_index.py');

function resolvePythonBin() {
  const candidates = [
    '/Library/Frameworks/Python.framework/Versions/3.10/bin/python3',
    '/opt/homebrew/bin/python3',
    '/usr/local/bin/python3',
    '/usr/bin/python3',
  ];
  for (const cand of candidates) {
    if (fs.existsSync(cand)) return cand;
  }
  return 'python3';
}

function runLocalIndexCli(args = []) {
  return new Promise((resolve) => {
    const pythonBin = resolvePythonBin();
    const extraBins = [
      '/Library/Frameworks/Python.framework/Versions/3.10/bin',
      '/opt/homebrew/bin',
      '/usr/local/bin',
    ].join(':');
    const mergedPath = process.env.PATH ? `${extraBins}:${process.env.PATH}` : extraBins;

    execFile(
      pythonBin,
      [LOCAL_INDEX_SCRIPT, ...args, '--json'],
      {
        cwd: ROOT,
        env: { ...process.env, PATH: mergedPath, PYTHONUNBUFFERED: '1' },
        maxBuffer: 4 * 1024 * 1024,
        timeout: 20000,
      },
      (err, stdout, stderr) => {
        if (err) {
          resolve({
            ok: false,
            error: (stderr || err.message || 'local_index.py execution failed').trim(),
          });
          return;
        }
        try {
          const parsed = JSON.parse(String(stdout || '{}'));
          resolve({ ok: true, ...parsed });
        } catch (parseErr) {
          resolve({
            ok: false,
            error: `Invalid JSON from local_index.py: ${parseErr.message}`,
          });
        }
      }
    );
  });
}

async function getLocalIndexStats() {
  return runLocalIndexCli(['stats']);
}

async function searchLocalIndex(options = {}) {
  const query = String(options.query || '').trim();
  if (!query) {
    return { ok: true, query: '', elapsed_ms: 0, total: 0, matches: [] };
  }
  const args = ['search', query];
  if (options.pillar && String(options.pillar).trim() && options.pillar !== 'All Pillars') {
    args.push('--pillar', String(options.pillar).trim());
  }
  if (options.excludeSlug && String(options.excludeSlug).trim()) {
    args.push('--exclude', String(options.excludeSlug).trim());
  }
  const limit = Number(options.limit);
  if (Number.isFinite(limit) && limit > 0) {
    args.push('--limit', String(Math.min(Math.round(limit), 30)));
  } else {
    args.push('--limit', '12');
  }

  const res = await runLocalIndexCli(args);
  if (!res.ok) return res;
  const matches = Array.isArray(res.matches)
    ? res.matches.map((m) => ({
        ...m,
        absPath: m.rel_path ? path.resolve(ROOT, m.rel_path) : '',
      }))
    : [];
  return { ...res, matches };
}

async function rebuildLocalIndex(force = false) {
  const args = ['rebuild'];
  if (force) args.push('--force');
  const rebuildRes = await runLocalIndexCli(args);
  if (!rebuildRes.ok) return rebuildRes;
  const stats = await getLocalIndexStats();
  return { ...rebuildRes, stats: stats.ok ? stats : null };
}

const ALLOWED_PIN_SCOPES = new Set(['edit', 'brand_rule']);
const ALLOWED_BRAND_FILES = new Set(['design.md', 'outro.txt', 'design.json']);

function assertSafeSlug(slug) {
  if (!slug || typeof slug !== 'string') {
    throw new Error('Project slug is required.');
  }
  if (!/^[a-z0-9][a-z0-9-]*$/.test(slug) || slug.includes('..') || slug.includes('/') || slug.includes('\\')) {
    throw new Error(`Invalid project slug: "${slug}"`);
  }
  return slug;
}

function assertProjectDir(slug) {
  assertSafeSlug(slug);
  const projectRoot = path.join(VIDEOS_DIR, slug);
  if (!fs.existsSync(projectRoot)) {
    throw new Error(`Project not found: ${slug}`);
  }
  return projectRoot;
}

function sanitizeSceneName(name) {
  return String(name || '')
    .trim()
    .replace(/\.html$/i, '')
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
    .replace(/[^a-z0-9_]+/g, '')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function formatDateYMD(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function readPinNotesFile(pinPath) {
  if (!fs.existsSync(pinPath)) return [];
  try {
    const raw = fs.readFileSync(pinPath, 'utf8');
    if (!raw.trim()) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writePinNotesFile(pinPath, notes) {
  fs.writeFileSync(pinPath, JSON.stringify(notes, null, 2) + '\n', 'utf8');
}

function listPinNotes(slug) {
  const projectRoot = assertProjectDir(slug);
  const pinPath = path.join(projectRoot, 'pin_notes.json');
  return readPinNotesFile(pinPath);
}

function appendBrandRuleToDesignMd(ruleText) {
  const designMdPath = path.join(BRAND_DIR, 'design.md');
  const dateStr = formatDateYMD();
  const singleLine = String(ruleText).replace(/\s+/g, ' ').trim();
  const bulletLine = `- **Studio Rule (\`${dateStr}\`):** ${singleLine}`;

  let content = fs.existsSync(designMdPath) ? fs.readFileSync(designMdPath, 'utf8') : '';
  if (!content.trim()) {
    fs.mkdirSync(BRAND_DIR, { recursive: true });
    fs.writeFileSync(designMdPath, `## Editing Rules\n${bulletLine}\n`, 'utf8');
    return;
  }

  const lines = content.split(/\r?\n/);
  const editingIdx = lines.findIndex((line) => /^##\s+Editing Rules\b/i.test(line.trim()));

  if (editingIdx === -1) {
    const trimmedEnd = content.replace(/\s+$/, '');
    const updated = `${trimmedEnd}\n\n## Editing Rules\n${bulletLine}\n`;
    fs.writeFileSync(designMdPath, updated, 'utf8');
    return;
  }

  // Prefer inserting right before ## Thumbnails if present after ## Editing Rules
  let insertHeadingIdx = -1;
  for (let i = editingIdx + 1; i < lines.length; i += 1) {
    if (/^##\s+Thumbnails\b/i.test(lines[i].trim())) {
      insertHeadingIdx = i;
      break;
    }
  }
  if (insertHeadingIdx === -1) {
    for (let i = editingIdx + 1; i < lines.length; i += 1) {
      if (/^##\s+/.test(lines[i].trim())) {
        insertHeadingIdx = i;
        break;
      }
    }
  }

  if (insertHeadingIdx !== -1) {
    let insertAt = insertHeadingIdx;
    while (insertAt > editingIdx + 1 && lines[insertAt - 1].trim() === '') {
      insertAt -= 1;
    }
    lines.splice(insertAt, 0, bulletLine);
    fs.writeFileSync(designMdPath, lines.join('\n').replace(/\s*$/, '\n'), 'utf8');
  } else {
    const trimmedLines = [...lines];
    while (trimmedLines.length > 0 && trimmedLines[trimmedLines.length - 1].trim() === '') {
      trimmedLines.pop();
    }
    trimmedLines.push(bulletLine);
    fs.writeFileSync(designMdPath, trimmedLines.join('\n') + '\n', 'utf8');
  }
}

function appendPinNoteToEditNotes(projectRoot, slug, note) {
  const notesPath = path.join(projectRoot, 'EDIT_NOTES.md');
  const singleLine = String(note.text).replace(/\s+/g, ' ').trim();
  const sceneLabel = note.scene || 'general';
  const timeLabel = note.endTimestamp ? `${note.timestamp}–${note.endTimestamp}` : note.timestamp;
  const bulletLine = `- [ ] [${timeLabel}] (${sceneLabel}) ${singleLine}`;

  if (!fs.existsSync(notesPath)) {
    const initial = `# ${slug} — Edit Notes\n\n## Pin Notes\n${bulletLine}\n`;
    fs.writeFileSync(notesPath, initial, 'utf8');
    return;
  }

  const content = fs.readFileSync(notesPath, 'utf8');
  const lines = content.split(/\r?\n/);
  const pinIdx = lines.findIndex((line) => /^##\s+Pin Notes\b/i.test(line.trim()));

  if (pinIdx === -1) {
    const trimmed = content.replace(/\s+$/, '');
    const updated = `${trimmed}\n\n## Pin Notes\n${bulletLine}\n`;
    fs.writeFileSync(notesPath, updated, 'utf8');
    return;
  }

  let nextHeadingIdx = -1;
  for (let i = pinIdx + 1; i < lines.length; i += 1) {
    if (/^##\s+/.test(lines[i].trim())) {
      nextHeadingIdx = i;
      break;
    }
  }

  if (nextHeadingIdx !== -1) {
    let insertAt = nextHeadingIdx;
    while (insertAt > pinIdx + 1 && lines[insertAt - 1].trim() === '') {
      insertAt -= 1;
    }
    lines.splice(insertAt, 0, bulletLine);
    fs.writeFileSync(notesPath, lines.join('\n').replace(/\s*$/, '\n'), 'utf8');
  } else {
    const trimmedLines = [...lines];
    while (trimmedLines.length > 0 && trimmedLines[trimmedLines.length - 1].trim() === '') {
      trimmedLines.pop();
    }
    trimmedLines.push(bulletLine);
    fs.writeFileSync(notesPath, trimmedLines.join('\n') + '\n', 'utf8');
  }
}

function addPinNote(slug, payload = {}) {
  const projectRoot = assertProjectDir(slug);
  const text = String(payload.text || '').trim();
  const scope = String(payload.scope || '').trim();
  const timestamp = String(payload.timestamp || '').trim() || '0:00';
  const endTimestamp = String(payload.endTimestamp || '').trim() || null;
  const scene = String(payload.scene || '').trim() || 'general';

  if (!text) {
    return { ok: false, error: 'Pin note text is required.' };
  }
  if (!ALLOWED_PIN_SCOPES.has(scope)) {
    return { ok: false, error: 'Pin note scope must be "edit" or "brand_rule".' };
  }

  const note = {
    id: `pin_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    timestamp,
    ...(endTimestamp ? { endTimestamp } : {}),
    scene,
    text,
    scope,
    resolved: false,
    createdAt: new Date().toISOString(),
  };

  const pinPath = path.join(projectRoot, 'pin_notes.json');
  const notes = readPinNotesFile(pinPath);
  notes.push(note);
  writePinNotesFile(pinPath, notes);

  if (scope === 'brand_rule') {
    appendBrandRuleToDesignMd(text);
  } else {
    appendPinNoteToEditNotes(projectRoot, slug, note);
  }

  return { ok: true, note, notes };
}

function togglePinNoteResolved(slug, noteId) {
  const projectRoot = assertProjectDir(slug);
  const pinPath = path.join(projectRoot, 'pin_notes.json');
  const notes = readPinNotesFile(pinPath);
  const target = notes.find((n) => n.id === noteId);
  if (!target) {
    return { ok: false, error: 'Pin note not found.' };
  }
  target.resolved = !Boolean(target.resolved);
  writePinNotesFile(pinPath, notes);
  return { ok: true, notes };
}

function deletePinNote(slug, noteId) {
  const projectRoot = assertProjectDir(slug);
  const pinPath = path.join(projectRoot, 'pin_notes.json');
  const notes = readPinNotesFile(pinPath);
  const next = notes.filter((n) => n.id !== noteId);
  if (next.length === notes.length) {
    return { ok: false, error: 'Pin note not found.' };
  }
  writePinNotesFile(pinPath, next);
  return { ok: true, notes: next };
}

function detectProjectAspect(projectRoot) {
  const indexHtmlPath = path.join(projectRoot, 'project', 'index.html');
  try {
    if (fs.existsSync(indexHtmlPath)) {
      const html = fs.readFileSync(indexHtmlPath, 'utf8');
      const rootMatch = html.match(/<div\b[^>]*\bid=["']root["'][^>]*>/i);
      const target = rootMatch ? rootMatch[0] : html;
      const wMatch = target.match(/\bdata-width=["'](\d+)["']/i) || html.match(/\bdata-width=["'](\d+)["']/i);
      const hMatch = target.match(/\bdata-height=["'](\d+)["']/i) || html.match(/\bdata-height=["'](\d+)["']/i);
      const w = wMatch ? parseInt(wMatch[1], 10) : NaN;
      const h = hMatch ? parseInt(hMatch[1], 10) : NaN;
      if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
        return w > h ? '16:9' : '9:16';
      }
      if (/\bdata-width=["']1920["']/i.test(html)) {
        return '16:9';
      }
    }
  } catch {
    // Fall back to studio.json
  }

  try {
    const studioPath = path.join(projectRoot, 'studio.json');
    if (fs.existsSync(studioPath)) {
      const meta = JSON.parse(fs.readFileSync(studioPath, 'utf8'));
      if (meta && meta.aspect === '16:9') return '16:9';
    }
  } catch {
    // Ignore
  }
  return '9:16';
}

function readSceneLibraryDir(dirPath, aspect) {
  if (!fs.existsSync(dirPath)) return [];
  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    const items = [];
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      if (!entry.isFile() && !entry.isSymbolicLink()) continue;
      if (path.extname(entry.name).toLowerCase() !== '.html') continue;
      const fullPath = path.join(dirPath, entry.name);
      try {
        const stat = fs.statSync(fullPath);
        items.push({
          filename: entry.name,
          id: path.basename(entry.name, '.html'),
          sizeBytes: stat.size,
          mtimeMs: stat.mtimeMs,
          path: fullPath,
          aspect,
        });
      } catch {
        // Skip unreadable entry
      }
    }
    return items;
  } catch {
    return [];
  }
}

function listSceneLibrary(aspect = null) {
  const items = [];
  if (!aspect || aspect === '9:16') {
    items.push(...readSceneLibraryDir(SCENE_LIBRARY_DIR, '9:16'));
  }
  if (!aspect || aspect === '16:9') {
    items.push(...readSceneLibraryDir(LONGFORM_SCENE_LIBRARY_DIR, '16:9'));
  }
  items.sort((a, b) => a.filename.localeCompare(b.filename));
  return items;
}

function promoteScene(slug, sceneFilename, targetName, overwrite = false) {
  const projectRoot = assertProjectDir(slug);
  if (!sceneFilename || typeof sceneFilename !== 'string') {
    return { ok: false, error: 'Source scene filename is required.' };
  }
  if (
    sceneFilename.includes('/') ||
    sceneFilename.includes('\\') ||
    sceneFilename.includes('..') ||
    path.extname(sceneFilename).toLowerCase() !== '.html'
  ) {
    return { ok: false, error: `Invalid scene filename: "${sceneFilename}"` };
  }

  const srcPath = path.join(projectRoot, 'project', 'compositions', sceneFilename);
  if (!fs.existsSync(srcPath)) {
    return { ok: false, error: `Scene not found: ${sceneFilename}` };
  }

  const sanitized = sanitizeSceneName(targetName || path.basename(sceneFilename, '.html'));
  if (!sanitized) {
    return { ok: false, error: 'Target scene name must contain letters or numbers.' };
  }

  const aspect = detectProjectAspect(projectRoot);
  const targetLibDir = aspect === '16:9' ? LONGFORM_SCENE_LIBRARY_DIR : SCENE_LIBRARY_DIR;

  fs.mkdirSync(targetLibDir, { recursive: true });
  const destFilename = `${sanitized}.html`;
  const destPath = path.join(targetLibDir, destFilename);

  if (fs.existsSync(destPath) && !overwrite) {
    return {
      ok: false,
      exists: true,
      error: 'A scene with that name already exists in scene_library.',
    };
  }

  let content = fs.readFileSync(srcPath, 'utf8');
  const compIdMatch = content.match(/data-composition-id="([^"]+)"/);
  const originalCompId = compIdMatch ? compIdMatch[1] : null;

  if (originalCompId !== sanitized) {
    content = content.replace(/data-composition-id="[^"]+"/, `data-composition-id="${sanitized}"`);
    content = content.replace(/window\.__timelines\[["'][^"']+["']\]/, `window.__timelines["${sanitized}"]`);
  }

  fs.writeFileSync(destPath, content, 'utf8');
  return {
    ok: true,
    filename: destFilename,
    id: sanitized,
    aspect,
    library: listSceneLibrary(),
  };
}

function readTextIfExists(filePath) {
  if (!fs.existsSync(filePath)) return '';
  return fs.readFileSync(filePath, 'utf8');
}

function getBrandVault() {
  const designJsonPath = path.join(BRAND_DIR, 'design.json');
  const designMdPath = path.join(BRAND_DIR, 'design.md');
  const outroTxtPath = path.join(BRAND_DIR, 'outro.txt');

  const designJsonRaw = readTextIfExists(designJsonPath);
  const designMd = readTextIfExists(designMdPath);
  const outroTxt = readTextIfExists(outroTxtPath);

  let design = null;
  if (designJsonRaw.trim()) {
    try {
      design = JSON.parse(designJsonRaw);
    } catch {
      design = null;
    }
  }

  return {
    ok: true,
    brandDir: BRAND_DIR,
    sceneLibraryDir: SCENE_LIBRARY_DIR,
    design,
    designJsonRaw,
    designMd,
    outroTxt,
    files: {
      'design.md': designMd,
      'outro.txt': outroTxt,
      'design.json': designJsonRaw,
    },
    sceneLibrary: listSceneLibrary(),
  };
}

function saveBrandFile(filename, content) {
  if (!ALLOWED_BRAND_FILES.has(filename)) {
    return { ok: false, error: `Unsupported brand file: "${filename}"` };
  }

  const text = String(content ?? '');
  if (filename === 'design.json') {
    try {
      JSON.parse(text);
    } catch (err) {
      return { ok: false, error: `Invalid JSON in design.json: ${err.message}` };
    }
  }

  fs.mkdirSync(BRAND_DIR, { recursive: true });
  const targetPath = path.join(BRAND_DIR, filename);
  fs.writeFileSync(targetPath, text, 'utf8');
  return { ok: true, filename, path: targetPath };
}

function parseCueMap(raw) {
  const cueMap = new Map();
  const cuesMatch = raw.match(/const\s+cues\s*=\s*\[([\s\S]*?)\];/);
  if (cuesMatch) {
    const rowRe = /\[\s*["']#?([^"']+)["']\s*,\s*([0-9]+(?:\.[0-9]+)?)\s*,\s*([0-9]+(?:\.[0-9]+)?)\s*\]/g;
    let m;
    while ((m = rowRe.exec(cuesMatch[1])) !== null) {
      cueMap.set(m[1], {
        start: Number(m[2]),
        end: Number(m[3]),
      });
    }
  }

  // Fallback for legacy tl.set("#cN", { opacity: 1|0 }, time) timelines
  if (cueMap.size === 0) {
    const tlRe = /tl\.set\(\s*["']#?([^"']+)["']\s*,\s*\{\s*opacity\s*:\s*([01])\s*\}\s*,\s*([0-9]+(?:\.[0-9]+)?)\s*\)/g;
    let m;
    while ((m = tlRe.exec(raw)) !== null) {
      const id = m[1];
      const op = Number(m[2]);
      const t = Number(m[3]);
      const existing = cueMap.get(id) || { start: 0, end: 0 };
      if (op === 1) existing.start = t;
      else existing.end = t;
      cueMap.set(id, existing);
    }
  }

  return cueMap;
}

function loadCaptions(slug) {
  const projectRoot = assertProjectDir(slug);
  const captionsPath = path.join(projectRoot, 'project', 'compositions', 'captions.html');
  if (!fs.existsSync(captionsPath)) {
    return { ok: false, error: `Missing captions file: videos/${slug}/project/compositions/captions.html` };
  }

  const raw = fs.readFileSync(captionsPath, 'utf8');
  const hasCapGroup = /\.cap-group\s*\{/.test(raw);
  const hasCapLine = /\.cap-line\s*\{/.test(raw);
  const isCapLine = !hasCapGroup && hasCapLine;

  const cueMap = parseCueMap(raw);
  const className = isCapLine ? 'cap-line' : 'cap-group';

  const groups = [];
  const divRe = new RegExp(
    `<div\\s+([^>]*\\bclass=["'][^"']*\\b${className}\\b[^"']*["'][^>]*)>([\\s\\S]*?)<\\/div>`,
    'gi'
  );
  let dm;
  while ((dm = divRe.exec(raw)) !== null) {
    const attrs = dm[1];
    const idMatch = attrs.match(/\bid=["']([^"']+)["']/i);
    if (!idMatch) continue;

    const id = idMatch[1];
    const cue = cueMap.get(id);
    groups.push({
      id,
      start: cue ? cue.start : 0,
      end: cue ? cue.end : 0,
      html: dm[2],
    });
  }

  if (isCapLine) {
    let bottomPx = 62;
    const capLineRuleMatch = raw.match(/\.cap-line\s*\{([^}]*)\}/);
    if (capLineRuleMatch) {
      const bottomMatch = capLineRuleMatch[1].match(/\bbottom\s*:\s*(\d+(?:\.\d+)?)px/i);
      if (bottomMatch) {
        bottomPx = Math.round(Number(bottomMatch[1]));
      }
    }
    return {
      ok: true,
      mode: '16:9',
      positionProp: 'bottom',
      positionPx: bottomPx,
      topPx: bottomPx,
      bottomPx,
      groups,
    };
  }

  let topPx = 1175;
  const capGroupRuleMatch = raw.match(/\.cap-group\s*\{([^}]*)\}/);
  if (capGroupRuleMatch) {
    const topMatch = capGroupRuleMatch[1].match(/\btop\s*:\s*(\d+(?:\.\d+)?)px/i);
    if (topMatch) {
      topPx = Math.round(Number(topMatch[1]));
    }
  }

  return {
    ok: true,
    mode: '9:16',
    positionProp: 'top',
    positionPx: topPx,
    topPx,
    groups,
  };
}

function saveCaptions(slug, payload = {}) {
  const projectRoot = assertProjectDir(slug);
  const captionsPath = path.join(projectRoot, 'project', 'compositions', 'captions.html');
  if (!fs.existsSync(captionsPath)) {
    return { ok: false, error: `Missing captions file: videos/${slug}/project/compositions/captions.html` };
  }

  const groups = Array.isArray(payload.groups) ? payload.groups : null;
  if (!groups) {
    return { ok: false, error: 'groups array is required.' };
  }

  let raw = fs.readFileSync(captionsPath, 'utf8');
  const hasCapGroup = /\.cap-group\s*\{/.test(raw);
  const hasCapLine = /\.cap-line\s*\{/.test(raw);
  const isCapLine = !hasCapGroup && hasCapLine;

  let positionPx;
  if (isCapLine) {
    const rawBottom = Number(payload.positionPx ?? payload.bottomPx ?? payload.topPx);
    if (!Number.isFinite(rawBottom)) {
      return { ok: false, error: 'bottomPx must be a valid number.' };
    }
    positionPx = Math.round(rawBottom);
    if (positionPx < 20 || positionPx > 400) {
      return { ok: false, error: 'bottomPx must be between 20 and 400.' };
    }

    const capRuleRe = /(\.cap-line\s*\{)([^}]*)(\})/;
    if (!capRuleRe.test(raw)) {
      return { ok: false, error: 'Could not find .cap-line CSS rule in captions.html.' };
    }
    raw = raw.replace(capRuleRe, (_full, open, body, close) => {
      if (/\bbottom\s*:\s*[^;]+;/i.test(body)) {
        return open + body.replace(/\bbottom\s*:\s*[^;]+;/i, `bottom: ${positionPx}px;`) + close;
      }
      return open + `${body.trimEnd()} bottom: ${positionPx}px;` + close;
    });
  } else {
    const rawTop = Number(payload.positionPx ?? payload.topPx);
    if (!Number.isFinite(rawTop)) {
      return { ok: false, error: 'topPx must be a valid number.' };
    }
    positionPx = Math.round(rawTop);
    if (positionPx < 400 || positionPx > 1700) {
      return { ok: false, error: 'topPx must be between 400 and 1700.' };
    }

    const capRuleRe = /(\.cap-group\s*\{)([^}]*)(\})/;
    if (!capRuleRe.test(raw)) {
      return { ok: false, error: 'Could not find .cap-group CSS rule in captions.html.' };
    }
    raw = raw.replace(capRuleRe, (_full, open, body, close) => {
      if (/\btop\s*:\s*[^;]+;/i.test(body)) {
        return open + body.replace(/\btop\s*:\s*[^;]+;/i, `top: ${positionPx}px;`) + close;
      }
      return open + `${body.trimEnd()} top: ${positionPx}px;` + close;
    });
  }

  // 2. Build div lines & cue lines
  const normalizedGroups = groups.map((g, idx) => {
    const rawId = String(g.id || `c${idx + 1}`).replace(/[^a-zA-Z0-9_-]/g, '');
    const id = rawId || `c${idx + 1}`;
    const start = Number(g.start);
    const end = Number(g.end);
    return {
      id,
      start: Number.isFinite(start) ? start : 0,
      end: Number.isFinite(end) ? end : 0,
      html: String(g.html ?? ''),
    };
  });

  const className = isCapLine ? 'cap-line' : 'cap-group';
  const divBlock = normalizedGroups
    .map((g) => `    <div id="${g.id}" class="${className}">${g.html}</div>`)
    .join('\n');

  const rootRe = /(<div\s+id="root"[^>]*>)([\s\S]*?)(<\/div>\s*<script>)/;
  if (!rootRe.test(raw)) {
    return { ok: false, error: 'Could not locate <div id="root"> container in captions.html.' };
  }
  raw = raw.replace(rootRe, (_full, rootOpen, prevInner, rootCloseAndScript) => {
    const scrimMatch = isCapLine
      ? prevInner.match(/<div\s+id=["']cap-scrim["'][^>]*>[\s\S]*?<\/div>/i)
      : null;
    const scrimLine = scrimMatch ? `    ${scrimMatch[0].trim()}\n` : '';
    const contentLines = `${scrimLine}${divBlock ? `${divBlock}\n` : ''}`;
    const inner = contentLines ? `\n${contentLines}  ` : '\n  ';
    return `${rootOpen}${inner}${rootCloseAndScript}`;
  });

  // 3. Update const cues = [ ... ]; (or fallback tl.set timeline)
  const cuesRe = /(const\s+cues\s*=\s*\[)[\s\S]*?(\];)/;
  if (cuesRe.test(raw)) {
    const cueLines = normalizedGroups
      .map((g) => `      ["#${g.id}", ${g.start.toFixed(2)}, ${g.end.toFixed(2)}]`)
      .join(',\n');
    raw = raw.replace(cuesRe, (_full, prefix, suffix) => {
      return cueLines ? `${prefix}\n${cueLines}\n    ${suffix}` : `${prefix}${suffix}`;
    });
  } else {
    const tlRe = /(const\s+tl\s*=\s*gsap\.timeline\([^)]*\);\s*)[\s\S]*?(window\.__timelines)/;
    if (!tlRe.test(raw)) {
      return { ok: false, error: 'Could not locate const cues = [...] in captions.html.' };
    }
    const tlLines = normalizedGroups
      .map(
        (g) =>
          `    tl.set("#${g.id}", { opacity: 1 }, ${g.start.toFixed(3)});\n` +
          `    tl.set("#${g.id}", { opacity: 0 }, ${g.end.toFixed(3)});`
      )
      .join('\n');
    raw = raw.replace(tlRe, (_full, prefix, suffix) => {
      return tlLines ? `${prefix}\n${tlLines}\n    ${suffix}` : `${prefix}${suffix}`;
    });
  }

  fs.writeFileSync(captionsPath, raw, 'utf8');
  if (isCapLine) {
    return {
      ok: true,
      mode: '16:9',
      positionProp: 'bottom',
      positionPx,
      count: normalizedGroups.length,
      topPx: positionPx,
      bottomPx: positionPx,
    };
  }
  return {
    ok: true,
    mode: '9:16',
    positionProp: 'top',
    positionPx,
    count: normalizedGroups.length,
    topPx: positionPx,
  };
}

module.exports = {
  BRAND_DIR,
  SCENE_LIBRARY_DIR,
  LONGFORM_SCENE_LIBRARY_DIR,
  detectProjectAspect,
  sanitizeSceneName,
  listPinNotes,
  addPinNote,
  togglePinNoteResolved,
  deletePinNote,
  listSceneLibrary,
  promoteScene,
  getBrandVault,
  saveBrandFile,
  loadCaptions,
  saveCaptions,
  getLocalIndexStats,
  searchLocalIndex,
  rebuildLocalIndex,
};
