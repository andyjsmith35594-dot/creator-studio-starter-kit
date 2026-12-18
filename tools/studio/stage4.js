const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');
const pipeline = require('./pipeline');
const stage3 = require('./stage3');

const ROOT = pipeline.ROOT;
const VIDEOS_DIR = pipeline.VIDEOS_DIR;
const CONFIG_PATH = path.join(__dirname, 'studio_config.json');
const SYNC_AUDIO_SCRIPT = path.join(ROOT, 'tools', 'sync_audio.py');
const AUDIT_SCRIPT = path.join(ROOT, 'tools', 'audit_script.py');

const MANDATORY_DISCLAIMER =
  'General education only, not medical, nutrition, or individual training advice. Talk to your doctor with health questions.';

const AUDIO_EXTS = ['.wav', '.mp3', '.m4a', '.aac', '.flac', '.aiff'];

const CLI_PRESETS = [
  { id: 'claude', name: 'Claude Code CLI', binName: 'claude', args: ['-p', '{{PROMPT}}'] },
  { id: 'codex', name: 'OpenAI Codex CLI', binName: 'codex', args: ['exec', '{{PROMPT}}'] },
  { id: 'gemini', name: 'Gemini CLI', binName: 'gemini', args: ['-p', '{{PROMPT}}'] },
  { id: 'agy', name: 'Antigravity CLI (agy)', binName: 'agy', args: ['--prompt', '{{PROMPT}}'] },
];

let activeAgentChild = null;
let activeAgentMeta = null;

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
  const dir = path.join(VIDEOS_DIR, slug);
  if (!fs.existsSync(dir)) {
    throw new Error(`Project not found: ${slug}`);
  }
  return dir;
}

function stripAnsi(text) {
  return String(text || '').replace(/\x1B\[[0-9;?]*[ -/]*[@-~]/g, '');
}

function getMergedEnv(extra = {}) {
  const home = os.homedir();
  const prefixes = [
    '/opt/homebrew/bin',
    '/usr/local/bin',
    path.join(home, '.local', 'bin'),
    path.join(home, '.npm-global', 'bin'),
    path.join(home, '.gemini', 'antigravity', 'bin'),
  ];
  const currentPath = process.env.PATH || '';
  const mergedPath = [...prefixes, ...(currentPath ? [currentPath] : [])].join(':');
  return {
    ...process.env,
    PATH: mergedPath,
    ...extra,
  };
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

function findBinaryOnPath(binName) {
  const env = getMergedEnv();
  const dirs = (env.PATH || '').split(path.delimiter);
  const seen = new Set();
  for (const dir of dirs) {
    if (!dir || seen.has(dir)) continue;
    seen.add(dir);
    const candidate = path.join(dir, binName);
    if (isExecutableFile(candidate)) {
      return candidate;
    }
  }
  return null;
}

function detectAgentEnvironment() {
  const detectedClis = [];
  for (const preset of CLI_PRESETS) {
    const found = findBinaryOnPath(preset.binName);
    if (found) {
      detectedClis.push({
        id: preset.id,
        name: preset.name,
        bin: found,
        args: preset.args,
      });
    }
  }

  const antigravityAppPaths = ['/Applications/Antigravity.app', '/Applications/Antigravity IDE.app'];
  const antigravityAppPath = antigravityAppPaths.find((p) => fs.existsSync(p)) || null;

  return {
    clis: detectedClis,
    hasAntigravityApp: Boolean(antigravityAppPath),
    antigravityAppPath,
    recommendedMode: detectedClis.length > 0 ? 'cli' : 'handoff',
  };
}

function getDefaultAgentConfig() {
  return {
    mode: 'auto', // 'auto' | 'cli' | 'handoff'
    selectedCliId: 'auto', // 'auto' | 'claude' | 'codex' | 'gemini' | 'agy' | 'custom'
    customCommand: '', // e.g. 'claude -p "{{PROMPT}}"' or '/path/to/bin --file {{PROMPT_FILE}}'
    autoResolveSentNotes: true,
    openAntigravityOnHandoff: true,
  };
}

function getAgentConfig() {
  const defaults = getDefaultAgentConfig();
  if (!fs.existsSync(CONFIG_PATH)) {
    return defaults;
  }
  try {
    const raw = fs.readFileSync(CONFIG_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      ...defaults,
      ...(parsed && typeof parsed === 'object' ? parsed : {}),
    };
  } catch {
    return defaults;
  }
}

function saveAgentConfig(partial = {}) {
  const current = getAgentConfig();
  const next = {
    ...current,
    ...(partial && typeof partial === 'object' ? partial : {}),
  };
  if (!['auto', 'cli', 'handoff'].includes(next.mode)) {
    next.mode = 'auto';
  }
  next.customCommand = String(next.customCommand || '').trim();
  next.autoResolveSentNotes = Boolean(next.autoResolveSentNotes);
  next.openAntigravityOnHandoff = Boolean(next.openAntigravityOnHandoff);
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(next, null, 2) + '\n', 'utf8');
  return { ok: true, config: next };
}

function readJsonSafe(filePath, fallback = null) {
  if (!fs.existsSync(filePath)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function formatSec(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const mins = Math.floor(s / 60);
  const rem = s - mins * 60;
  return `${mins}:${rem < 10 ? '0' : ''}${rem.toFixed(1)}`;
}

function loadTranscriptSummary(projectRoot) {
  const wordsPath = path.join(projectRoot, 'audio', 'words.json');
  const raw = readJsonSafe(wordsPath);
  if (!Array.isArray(raw) || raw.length === 0) return '';

  const lines = [];
  for (const seg of raw) {
    if (typeof seg.text === 'string' && seg.text.trim()) {
      const start = formatSec(seg.start ?? seg.s ?? 0);
      const end = formatSec(seg.end ?? seg.e ?? 0);
      lines.push(`[${start}–${end}] ${seg.text.trim()}`);
    } else if (Array.isArray(seg.words) && seg.words.length > 0) {
      const start = formatSec(seg.words[0].s ?? 0);
      const end = formatSec(seg.words[seg.words.length - 1].e ?? 0);
      const text = seg.words.map((w) => String(w.w || '').trim()).filter(Boolean).join(' ');
      if (text) lines.push(`[${start}–${end}] ${text}`);
    }
  }
  return lines.join('\n');
}

function listAgentRuns(slug) {
  const projectRoot = assertProjectDir(slug);
  const runsPath = path.join(projectRoot, 'agent_runs.json');
  const runs = readJsonSafe(runsPath, []);
  return Array.isArray(runs) ? runs : [];
}

function saveAgentRun(projectRoot, runRecord) {
  const runsPath = path.join(projectRoot, 'agent_runs.json');
  const runs = readJsonSafe(runsPath, []);
  const list = Array.isArray(runs) ? runs : [];
  const idx = list.findIndex((r) => r.id === runRecord.id);
  if (idx >= 0) {
    list[idx] = runRecord;
  } else {
    list.unshift(runRecord);
  }
  fs.writeFileSync(runsPath, JSON.stringify(list.slice(0, 50), null, 2) + '\n', 'utf8');
  return list;
}

function nextVersionLabel(slug, mode) {
  const runs = listAgentRuns(slug);
  if (mode === 'draft_script') {
    return 'Script Draft';
  }
  if (mode === 'start_edit') {
    const v1Count = runs.filter((r) => r.mode === 'start_edit').length;
    return v1Count === 0 ? 'V1' : `V1.${v1Count + 1}`;
  }
  if (mode === 'fix_claims') {
    return 'Claims Fix';
  }
  const v2Count = runs.filter((r) => r.mode === 'send_notes').length;
  return `V${v2Count + 2}`;
}

function extractEntryName(entry) {
  if (typeof entry === 'string') return entry;
  if (!entry || typeof entry !== 'object') return '';
  return entry.name || entry.filename || entry.file || (entry.path ? path.basename(entry.path) : '');
}

function getProjectEditFingerprint(slug) {
  const projectRoot = assertProjectDir(slug);
  const candidates = [
    path.join(projectRoot, 'project', 'index.html'),
    path.join(projectRoot, 'pin_notes.json'),
    path.join(projectRoot, 'EDIT_NOTES.md'),
    path.join(projectRoot, 'SCRIPT.md'),
  ];

  const compsDir = path.join(projectRoot, 'project', 'compositions');
  if (fs.existsSync(compsDir)) {
    try {
      for (const entry of fs.readdirSync(compsDir)) {
        if (entry.toLowerCase().endsWith('.html')) {
          candidates.push(path.join(compsDir, entry));
        }
      }
    } catch {
      // Skip unreadable compositions directory
    }
  }

  let latestMtimeMs = 0;
  for (const filePath of candidates) {
    try {
      if (fs.existsSync(filePath)) {
        const stat = fs.statSync(filePath);
        if (stat.mtimeMs > latestMtimeMs) {
          latestMtimeMs = stat.mtimeMs;
        }
      }
    } catch {
      // Skip unreadable file
    }
  }

  const pinNotes = stage3.listPinNotes(slug);
  const unresolvedEditNotes = Array.isArray(pinNotes)
    ? pinNotes.filter((n) => !n.resolved && n.scope === 'edit').length
    : 0;

  return {
    ok: true,
    slug,
    latestMtimeMs,
    unresolvedEditNotes,
  };
}

function buildAgentPrompt(slug, mode = 'start_edit') {
  const projectRoot = assertProjectDir(slug);
  const details = pipeline.getProjectDetails(slug);
  const isLongform = details.aspect === '16:9';
  const pinNotes = stage3.listPinNotes(slug);
  const sceneLib = stage3.listSceneLibrary(isLongform ? '16:9' : '9:16');
  const audit = auditClaimsGate(slug);
  const transcript = loadTranscriptSummary(projectRoot);

  const unresolvedEditNotes = pinNotes.filter((n) => !n.resolved && n.scope === 'edit');
  const recentBrandRules = pinNotes.filter((n) => n.scope === 'brand_rule');

  const editGoal =
    details.studioMeta && details.studioMeta.editGoal ? details.studioMeta.editGoal.trim() : '(none set)';
  const inboxList =
    details.inboxAssets && details.inboxAssets.length > 0
      ? details.inboxAssets
          .map((f) => extractEntryName(f))
          .filter(Boolean)
          .map((name) => `- videos/${slug}/assets_inbox/${name}`)
          .join('\n') || '(none)'
      : '(none)';
  const sceneList =
    details.scenes && details.scenes.length > 0
      ? details.scenes
          .map((s) => extractEntryName(s))
          .filter(Boolean)
          .map((name) => `- project/compositions/${name}`)
          .join('\n') || '(none)'
      : '(none)';
  const libList =
    sceneLib.length > 0
      ? sceneLib.map((s) => `- ${s.id}`).join('\n')
      : '(none)';

  const versionLabel = nextVersionLabel(slug, mode);
  const formatLabel = isLongform ? '16:9 Long-Form (1920x1080)' : '9:16 Short (1080x1920)';
  const sceneLibRelPath = isLongform
    ? 'templates/black_flag_longform/scene_library/'
    : 'templates/black_flag_short/scene_library/';

  const headerLines = [
    `# Black Flag Studio — Agent Edit Brief (${versionLabel})`,
    `Project: \`videos/${slug}\``,
    `Format: \`${formatLabel}\``,
    `Mode: \`${mode}\``,
    `Edit Goal: ${editGoal}`,
    '',
  ];

  const rulesBlock = [
    '## Mandatory Rules (Read brand/design.md & GEMINI.md first)',
    isLongform
      ? '- Follow `brand/design.md` tokens (`#181818`, `#202020`, `#F8F8F8`, `#C49F4D`, `#88E0F8`, `#E11D2E`), `16:9` Long-Form (`1920x1080`) framing with left-rail / full-screen editorial cards, `108–115%` speaker punch-ins, and bottom `.cap-line` captions with `#cap-scrim`.'
      : '- Follow `brand/design.md` tokens (`#181818`, `#202020`, `#F8F8F8`, `#C49F4D`, `#88E0F8`, `#E11D2E`), `max_hold <= 4.0s`, face clearance (`y ≈ 1175px` captions, `y ≈ 1320–1395px` lower-third cards), and soft `0.30–0.35s` face↔graphic transitions.',
    '- Keep the creator\'s exact spoken words — never paraphrase captions.',
    `- **Mandatory Video Disclaimer:** Verify this exact string is visible on screen: "${MANDATORY_DISCLAIMER}"`,
    '- **Claims & Conflicts Gate:** Flag any unsupported number, study claim, or conflict with prior scripts in `EDIT_NOTES.md` and ask the creator before finalizing.',
    '- Run `hyperframes check .` inside `videos/' + slug + '/project` after editing and fix any errors.',
    '',
  ];

  let taskBlock = [];

  if (mode === 'draft_script') {
    const ref = details.studioMeta && details.studioMeta.reference ? details.studioMeta.reference : null;
    const refLines = [];
    if (ref) {
      refLines.push('### Outlier Reference Inspiration');
      if (ref.channel) refLines.push(`- **Channel:** ${ref.channel}`);
      if (ref.title) refLines.push(`- **Title:** ${ref.title}`);
      if (Number.isFinite(Number(ref.outlierScore))) {
        refLines.push(`- **Outlier Score:** ${Number(ref.outlierScore).toFixed(1)}×`);
      }
      if (ref.url) refLines.push(`- **URL:** ${ref.url}`);
      if (ref.archetype) refLines.push(`- **Hook Archetype:** ${ref.archetype}`);
      if (Array.isArray(ref.pillars) && ref.pillars.length > 0) {
        refLines.push(`- **Pillars:** ${ref.pillars.join(', ')}`);
      }
      if (ref.openingHook) refLines.push(`- **Reference Opening Hook:** "${ref.openingHook}"`);
      refLines.push('');
    }

    taskBlock = [
      `## Task: Draft Teleprompter-Ready Script (${versionLabel})`,
      `Write the pre-production script for \`videos/${slug}\` and save it directly to \`videos/${slug}/SCRIPT.md\`.`,
      '',
      '1. Read `brand/about_me/` (voice, positioning, competitors), `brand/hook_rubric.md`, and follow the `science-script` / `script` skill guidelines.',
      '2. Inspect any supporting files or study PDFs in `videos/' + slug + '/assets_inbox/` and `videos/' + slug + '/EDIT_NOTES.md`.',
      '3. Run the **Claims & Conflicts Gate**: verify every factual/scientific claim, sample size, and number via PubMed, DOI, or web search (`tools/audit_script.py` or direct lookup). NEVER invent statistics or citations. Log any flagged questions in `EDIT_NOTES.md`.',
      '4. Adapt the reference hook structure into an original Black Flag Performance opening (never copy word-for-word), maintaining a sharp, calm, evidence-based tone.',
      `5. Format \`videos/${slug}/SCRIPT.md\` teleprompter-ready with \`[PAUSE]\`, \`[B-ROLL]\`, and \`[STUDY CARD]\` cues, target ${isLongform ? '5–12 min (16:9 Long-Form)' : '45–60s (~110–145 words @ 145 WPM, 9:16 Short)'}, and include the exact Mandatory Video Disclaimer verbatim:`,
      `   "${MANDATORY_DISCLAIMER}"`,
      '',
      ...refLines,
    ];
  } else if (mode === 'send_notes') {
    const formattedPins =
      unresolvedEditNotes.length > 0
        ? unresolvedEditNotes
            .map((n, idx) => {
              const t = n.endTimestamp ? `${n.timestamp}–${n.endTimestamp}` : n.timestamp;
              return `${idx + 1}. **[${t}]** (scene: \`${n.scene || 'general'}\`) — ${n.text}`;
            })
            .join('\n')
        : '(No unresolved pin notes — review EDIT_NOTES.md for latest revision requests.)';

    const brandRulesText =
      recentBrandRules.length > 0
        ? '\n### Permanent Brand Rules Added During Review (already appended to brand/design.md)\n' +
          recentBrandRules.map((n) => `- ${n.text}`).join('\n')
        : '';

    taskBlock = [
      `## Task: Apply Finished Review Notes (${versionLabel} Pass)`,
      'Apply every unresolved timestamped pin note below to the HyperFrames composition in `videos/' +
        slug +
        '/project/`, update `EDIT_NOTES.md` to check off completed items, and verify with `hyperframes check .`.',
      '',
      '### Unresolved Timestamped Pin Notes',
      formattedPins,
      brandRulesText,
      '',
    ];
  } else if (mode === 'fix_claims') {
    const issues = [];
    if (!audit.disclaimerPresent) {
      issues.push(`- **MISSING MANDATORY DISCLAIMER:** Add "${MANDATORY_DISCLAIMER}" cleanly inside the safe zone.`);
    }
    for (const item of audit.uncheckedAuditItems) {
      issues.push(`- **Unchecked EDIT_NOTES audit item:** ${item}`);
    }
    if (audit.extractedClaims.length > 0) {
      issues.push(
        `- **Numeric/Scientific Claims to Verify (${audit.extractedClaims.length}):**\n` +
          audit.extractedClaims
            .slice(0, 15)
            .map((c) => `  - [${c.source}] ${c.text}`)
            .join('\n')
      );
    }

    taskBlock = [
      '## Task: Resolve Claims & Conflicts Gate Issues',
      'Audit and fix the flagged items below for `videos/' + slug + '` before rendering:',
      issues.length > 0 ? issues.join('\n') : '- Verify all claims and confirm Mandatory Video Disclaimer is present.',
      '',
    ];
  } else if (isLongform) {
    taskBlock = [
      `## Task: Build ${versionLabel} Edit (16:9 Long-Form Start Edit)`,
      `Build the full V1 16:9 Long-Form (1920x1080) HyperFrames edit for \`videos/${slug}\` using the \`edit\` skill and \`${sceneLibRelPath}\` templates:`,
      '1. Read `brand/design.md`, `videos/' + slug + '/EDIT_NOTES.md`, and `videos/' + slug + '/audio/words.json`.',
      '2. Perform the **Claims & Conflicts Gate** audit on all numbers/claims in the transcript; flag any unsupported claim to the creator.',
      '3. Plan full-runtime visual coverage across the entire timeline using left-rail and full-screen editorial cards, `108–115%` speaker punch-ins on transitions/emphasis, files in `assets_inbox/`, and reusable scenes from `' + sceneLibRelPath + '`.',
      '4. Highlight key numbers/terms in `project/compositions/captions.html` (`.cap-line` with `.hl`, `.hl-cyan`, `.hl-red`) while preserving exact spoken words.',
      '5. Ensure the Mandatory Video Disclaimer is visible cleanly inside the safe zone, then run `hyperframes check .`.',
      '',
    ];
  } else {
    taskBlock = [
      `## Task: Build ${versionLabel} Edit (Start Edit)`,
      `Build the full V1 HyperFrames edit for \`videos/${slug}\` using the \`edit\` skill and \`templates/black_flag_short/scene_library/\` templates:`,
      '1. Read `brand/design.md`, `videos/' + slug + '/EDIT_NOTES.md`, and `videos/' + slug + '/audio/words.json`.',
      '2. Perform the **Claims & Conflicts Gate** audit on all numbers/claims in the transcript; flag any unsupported claim to the creator.',
      '3. Plan visual beats (visual change every `2.5–3.8s`, `max_hold <= 4.0s`) incorporating any files in `assets_inbox/` and reusable scenes from `scene_library/` via `python3 tools/add_scene.py`.',
      '4. Highlight key numbers/terms in `project/compositions/captions.html` (`.hl`, `.hl-cyan`, `.hl-red`) while preserving exact spoken words.',
      '5. Ensure the Mandatory Video Disclaimer and 5.5s Like & Subscribe outro are wired cleanly, then run `hyperframes check .`.',
      '',
    ];
  }

  const contextBlock = [
    '## Project Context',
    '### Current Compositions (`project/compositions/`)',
    sceneList,
    '',
    `### Available Reusable Scene Library (\`${sceneLibRelPath}\`)`,
    libList,
    '',
    '### Assets Inbox (`assets_inbox/`)',
    inboxList,
    '',
    '### EDIT_NOTES.md',
    '```markdown',
    (details.editNotes || '(empty)').trim(),
    '```',
  ];

  if (mode === 'draft_script' || details.hasScript) {
    contextBlock.push(
      '',
      '### Current SCRIPT.md',
      '```markdown',
      (details.scriptContent || '(empty)').trim(),
      '```'
    );
  }

  if (transcript) {
    contextBlock.push('', '### Timestamped Transcript (`audio/words.json`)', '```text', transcript, '```');
  }

  const prompt = [...headerLines, ...taskBlock, ...rulesBlock, ...contextBlock].join('\n').trim() + '\n';
  return {
    ok: true,
    slug,
    mode,
    versionLabel,
    prompt,
    unresolvedPinIds: unresolvedEditNotes.map((n) => n.id),
    unresolvedCount: unresolvedEditNotes.length,
  };
}

function writeHandoffFile(projectRoot, mode, prompt) {
  const handoffDir = path.join(projectRoot, 'agent_handoffs');
  fs.mkdirSync(handoffDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const filename = `${mode}_${stamp}.md`;
  const fullPath = path.join(handoffDir, filename);
  fs.writeFileSync(fullPath, prompt, 'utf8');
  return { filename, fullPath };
}

function resolveCliInvocation(config, envInfo, prompt, promptPath) {
  if (config.selectedCliId === 'custom' && config.customCommand) {
    const escapedPrompt = prompt.replace(/"/g, '\\"');
    const cmdLine = config.customCommand
      .replace(/\{\{PROMPT_FILE\}\}/g, promptPath)
      .replace(/\{\{PROMPT\}\}/g, escapedPrompt);
    return {
      transport: 'cli',
      label: 'Custom CLI',
      useShell: true,
      bin: cmdLine,
      args: [],
    };
  }

  let chosen = null;
  if (config.selectedCliId && config.selectedCliId !== 'auto') {
    chosen = envInfo.clis.find((c) => c.id === config.selectedCliId) || null;
  }
  if (!chosen && envInfo.clis.length > 0) {
    chosen = envInfo.clis[0];
  }
  if (!chosen) return null;

  const args = chosen.args.map((a) =>
    a.replace(/\{\{PROMPT_FILE\}\}/g, promptPath).replace(/\{\{PROMPT\}\}/g, prompt)
  );
  return {
    transport: 'cli',
    label: chosen.name,
    useShell: false,
    bin: chosen.bin,
    args,
  };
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
      clearTimeout(timer);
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
    const timer = setTimeout(() => {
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

async function cancelAgentRun() {
  if (!activeAgentChild) {
    return { ok: true, canceled: false };
  }
  const child = activeAgentChild;
  if (activeAgentMeta) {
    activeAgentMeta.canceled = true;
  }
  await killProcessCleanly(child, 1500);
  return { ok: true, canceled: true };
}

function markPinsResolved(slug, pinIds) {
  if (!Array.isArray(pinIds) || pinIds.length === 0) return;
  const projectRoot = assertProjectDir(slug);
  const pinPath = path.join(projectRoot, 'pin_notes.json');
  const notes = readJsonSafe(pinPath, []);
  if (!Array.isArray(notes)) return;
  const idSet = new Set(pinIds);
  let changed = false;
  for (const n of notes) {
    if (idSet.has(n.id) && !n.resolved) {
      n.resolved = true;
      changed = true;
    }
  }
  if (changed) {
    fs.writeFileSync(pinPath, JSON.stringify(notes, null, 2) + '\n', 'utf8');
  }
}

async function runAgentPass(slug, options = {}, onLog = () => {}) {
  const emit = (type, text) => {
    try {
      onLog({ type, text: stripAnsi(text) });
    } catch {
      // Ignore callback errors
    }
  };

  let projectRoot;
  try {
    projectRoot = assertProjectDir(slug);
  } catch (err) {
    return { ok: false, error: err.message };
  }

  if (activeAgentChild) {
    return { ok: false, error: 'An AI agent edit pass is already running.' };
  }

  const mode = options.mode || 'start_edit';
  const built = buildAgentPrompt(slug, mode);
  if (!built.ok) return built;

  const { filename, fullPath } = writeHandoffFile(projectRoot, mode, built.prompt);
  const config = getAgentConfig();
  const envInfo = detectAgentEnvironment();

  const wantsCli =
    options.forceTransport === 'cli' ||
    (options.forceTransport !== 'handoff' &&
      (config.mode === 'cli' || (config.mode === 'auto' && envInfo.recommendedMode === 'cli')));

  const cliInvocation = wantsCli ? resolveCliInvocation(config, envInfo, built.prompt, fullPath) : null;

  const runRecord = {
    id: `run_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    slug,
    mode,
    versionLabel: built.versionLabel,
    transport: cliInvocation ? 'cli' : 'handoff',
    runnerLabel: cliInvocation ? cliInvocation.label : 'Antigravity Handoff',
    status: cliInvocation ? 'running' : 'handed_off',
    promptFile: `agent_handoffs/${filename}`,
    promptPath: fullPath,
    pinNoteIds: built.unresolvedPinIds,
    createdAt: new Date().toISOString(),
    completedAt: cliInvocation ? null : new Date().toISOString(),
  };

  if (!cliInvocation) {
    if (wantsCli && config.mode === 'cli') {
      emit(
        'status',
        'No local CLI binary detected — falling back to Antigravity Handoff (brief saved & copied to clipboard).'
      );
    } else {
      emit('status', `Saved ${built.versionLabel} brief → videos/${slug}/agent_handoffs/${filename}`);
    }
    saveAgentRun(projectRoot, runRecord);
    return {
      ok: true,
      transport: 'handoff',
      prompt: built.prompt,
      promptPath: fullPath,
      run: runRecord,
      autoOpenAntigravity: config.openAntigravityOnHandoff && envInfo.hasAntigravityApp,
      antigravityAppPath: envInfo.antigravityAppPath,
    };
  }

  saveAgentRun(projectRoot, runRecord);
  emit('status', `Starting ${built.versionLabel} pass via ${cliInvocation.label}...`);
  emit('stdout', `Brief saved: videos/${slug}/agent_handoffs/${filename}\n`);

  return new Promise((resolve) => {
    const child = cliInvocation.useShell
      ? spawn(cliInvocation.bin, {
          cwd: ROOT,
          env: getMergedEnv(),
          shell: true,
        })
      : spawn(cliInvocation.bin, cliInvocation.args, {
          cwd: ROOT,
          env: getMergedEnv(),
        });

    activeAgentChild = child;
    activeAgentMeta = { canceled: false, runRecord };

    child.stdout.on('data', (chunk) => emit('stdout', chunk.toString('utf8')));
    child.stderr.on('data', (chunk) => emit('stderr', chunk.toString('utf8')));

    child.on('error', (err) => {
      const meta = activeAgentMeta;
      activeAgentChild = null;
      activeAgentMeta = null;
      runRecord.status = 'failed';
      runRecord.completedAt = new Date().toISOString();
      runRecord.error = err.message;
      saveAgentRun(projectRoot, runRecord);
      emit('stderr', `Failed to launch ${cliInvocation.label}: ${err.message}\n`);
      resolve({ ok: false, transport: 'cli', error: err.message, run: runRecord, canceled: Boolean(meta?.canceled) });
    });

    child.on('close', (code, signal) => {
      const wasCanceled = Boolean(activeAgentMeta && activeAgentMeta.canceled);
      activeAgentChild = null;
      activeAgentMeta = null;

      runRecord.completedAt = new Date().toISOString();
      if (wasCanceled) {
        runRecord.status = 'canceled';
        saveAgentRun(projectRoot, runRecord);
        emit('status', 'Agent pass canceled.');
        resolve({ ok: false, transport: 'cli', canceled: true, error: 'Agent pass canceled.', run: runRecord });
        return;
      }

      if (code === 0) {
        runRecord.status = 'completed';
        saveAgentRun(projectRoot, runRecord);
        if (mode === 'send_notes' && config.autoResolveSentNotes && built.unresolvedPinIds.length > 0) {
          markPinsResolved(slug, built.unresolvedPinIds);
          emit('status', `Marked ${built.unresolvedPinIds.length} sent pin note(s) resolved.`);
        }
        emit('status', `${built.versionLabel} agent pass finished successfully.`);
        resolve({ ok: true, transport: 'cli', exitCode: 0, run: runRecord });
      } else {
        runRecord.status = 'failed';
        runRecord.exitCode = code;
        saveAgentRun(projectRoot, runRecord);
        const msg = `${cliInvocation.label} exited with code ${code ?? 'null'}${signal ? ` (${signal})` : ''}.`;
        emit('status', msg);
        resolve({ ok: false, transport: 'cli', exitCode: code, error: msg, run: runRecord });
      }
    });
  });
}

// ---------------------------------------------------------------------------
// External Mic Audio Sync
// ---------------------------------------------------------------------------

function findExternalMicFile(projectRoot) {
  const audioDir = path.join(projectRoot, 'audio');
  if (!fs.existsSync(audioDir)) return null;
  for (const ext of AUDIO_EXTS) {
    const candidate = path.join(audioDir, `external_mic${ext}`);
    if (fs.existsSync(candidate)) {
      return {
        filename: path.basename(candidate),
        relPath: `audio/${path.basename(candidate)}`,
        fullPath: candidate,
      };
    }
  }
  return null;
}

function getAudioSyncStatus(slug) {
  const projectRoot = assertProjectDir(slug);
  const speakerPath = path.join(projectRoot, 'project', 'assets', 'speaker.mp4');
  const backupPath = path.join(projectRoot, 'project', 'assets', 'speaker_cam_audio.mp4');
  const mic = findExternalMicFile(projectRoot);
  const meta = readJsonSafe(path.join(projectRoot, 'audio', 'sync_meta.json'), null);

  return {
    slug,
    hasSpeaker: fs.existsSync(speakerPath),
    hasBackup: fs.existsSync(backupPath),
    hasExternalMic: Boolean(mic),
    externalMic: mic,
    syncMeta: meta,
  };
}

function syncExternalAudio(slug, options = {}, onLog = () => {}) {
  const emit = (type, text) => {
    try {
      onLog({ type, text: stripAnsi(text) });
    } catch {
      // Ignore
    }
  };

  try {
    assertProjectDir(slug);
  } catch (err) {
    return Promise.resolve({ ok: false, error: err.message });
  }

  const args = [SYNC_AUDIO_SCRIPT, slug];
  if (options.micPath && typeof options.micPath === 'string' && options.micPath.trim()) {
    args.push('--mic', path.resolve(options.micPath.trim()));
  }
  if (options.retranscribe) {
    args.push('--retranscribe');
  }

  emit('status', `Syncing external mic audio for ${slug}...`);
  emit('stdout', `$ python3 tools/sync_audio.py ${slug}${options.retranscribe ? ' --retranscribe' : ''}\n`);

  return new Promise((resolve) => {
    const child = spawn('python3', args, {
      cwd: ROOT,
      env: getMergedEnv({ PYTHONUNBUFFERED: '1' }),
    });

    child.stdout.on('data', (chunk) => emit('stdout', chunk.toString('utf8')));
    child.stderr.on('data', (chunk) => emit('stderr', chunk.toString('utf8')));

    child.on('error', (err) => {
      emit('stderr', `Failed to run sync_audio.py: ${err.message}\n`);
      resolve({ ok: false, error: err.message });
    });

    child.on('close', (code) => {
      const status = getAudioSyncStatus(slug);
      if (code === 0) {
        emit('status', 'External mic audio synced to speaker.mp4 (-16 LUFS).');
        resolve({ ok: true, status });
      } else {
        emit('status', `Audio sync failed (exit code ${code}).`);
        resolve({ ok: false, exitCode: code, error: `sync_audio.py exited with code ${code}`, status });
      }
    });
  });
}

// ---------------------------------------------------------------------------
// Claims & Conflicts Gate
// ---------------------------------------------------------------------------

function normalizeWhitespace(str) {
  return String(str || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function scanDisclaimerPresence(projectRoot) {
  const projectDir = path.join(projectRoot, 'project');
  const locations = [];
  const targetNorm = MANDATORY_DISCLAIMER.toLowerCase();

  const filesToCheck = [];
  const indexHtml = path.join(projectDir, 'index.html');
  if (fs.existsSync(indexHtml)) filesToCheck.push({ label: 'project/index.html', fullPath: indexHtml });

  const compsDir = path.join(projectDir, 'compositions');
  if (fs.existsSync(compsDir)) {
    for (const entry of fs.readdirSync(compsDir)) {
      if (entry.endsWith('.html')) {
        filesToCheck.push({ label: `project/compositions/${entry}`, fullPath: path.join(compsDir, entry) });
      }
    }
  }

  for (const f of filesToCheck) {
    try {
      const norm = normalizeWhitespace(fs.readFileSync(f.fullPath, 'utf8')).toLowerCase();
      if (norm.includes(targetNorm)) {
        locations.push(f.label);
      }
    } catch {
      // Skip unreadable
    }
  }

  return {
    present: locations.length > 0,
    locations,
  };
}

const CLAIM_REGEX =
  /\b(\d+(?:\.\d+)?\s*(?:%|percent|x\b|g\/kg|mg\/kg|g\b|mg\b|mcg\b|iu\b|kg\b|lbs?\b|grams?\b|minutes?\b|mins?\b|hours?\b|hrs?\b|weeks?\b|months?\b|years?\b|days?\b|sets?\b|reps?\b|kcal|calories|ml\b)|(?:19|20)\d{2}\b|\bmeta-analysis\b|\brandomized\b|\bclinical trial\b|\bstudy\b|\bstudies\b|\bjournal\b|\bpubmed\b|\bn\s*=\s*\d+)/i;

function extractClaimsFromText(text, sourceLabel) {
  const claims = [];
  const seen = new Set();
  const sentences = String(text || '')
    .replace(/\r/g, '\n')
    .split(/(?<=[.!?])\s+|\n+/);

  for (const raw of sentences) {
    const cleaned = raw.replace(/^[-*•\d.)\s\[\]xX]+/, '').trim();
    if (cleaned.length < 12 || cleaned.length > 260) continue;
    if (/^#{1,6}\s/.test(raw.trim())) continue;
    if (/^```/.test(raw.trim())) continue;
    if (/^(project\/|videos\/|audio\/|http)/i.test(cleaned)) continue;
    // Ignore pure timing/px/render technical notes in EDIT_NOTES.md
    if (/\b(1080x1920|1920x1080|30fps|-16\s*lufs|px\b|y\s*=\s*\d+|5\.5s\s+like)/i.test(cleaned)) continue;

    if (CLAIM_REGEX.test(cleaned)) {
      const key = cleaned.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        claims.push({ source: sourceLabel, text: cleaned });
      }
    }
  }
  return claims;
}

function extractUncheckedAuditItems(editNotes) {
  const lines = String(editNotes || '').split(/\r?\n/);
  const items = [];
  let inAuditSection = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (/^##\s+/.test(trimmed)) {
      inAuditSection = /\b(claim|conflict|audit|fact|citation|disclaimer|verify)\b/i.test(trimmed);
      continue;
    }
    if (inAuditSection && /^-\s*\[\s*\]\s+/.test(trimmed)) {
      items.push(trimmed.replace(/^-\s*\[\s*\]\s+/, '').trim());
    }
  }
  return items;
}

function computeGateFingerprint(projectRoot, disclaimerPresent) {
  const hash = crypto.createHash('sha1');
  hash.update(String(disclaimerPresent));
  const candidates = [
    path.join(projectRoot, 'EDIT_NOTES.md'),
    path.join(projectRoot, 'script.md'),
    path.join(projectRoot, 'script.txt'),
    path.join(projectRoot, 'audio', 'words.json'),
    path.join(projectRoot, 'claims_audit.json'),
  ];
  for (const filePath of candidates) {
    if (fs.existsSync(filePath)) {
      try {
        hash.update(fs.readFileSync(filePath, 'utf8'));
      } catch {
        // Ignore
      }
    }
  }
  return hash.digest('hex').slice(0, 12);
}

function runSdkRenderGateCheck(slug) {
  const projectRoot = assertProjectDir(slug);
  const auditJsonPath = path.join(projectRoot, 'claims_audit.json');
  const present = fs.existsSync(auditJsonPath);

  const summary = {
    verified: 0,
    flagged: 0,
    conflicts: 0,
    studyCards: 0,
    totalClaims: 0,
    renderGatePassed: false,
  };

  if (present) {
    const data = readJsonSafe(auditJsonPath, null);
    if (data && typeof data === 'object') {
      const claims = Array.isArray(data.claims) ? data.claims : [];
      const conflicts = Array.isArray(data.conflicts) ? data.conflicts : [];
      const generatedCards = Array.isArray(data.generated_study_cards) ? data.generated_study_cards : null;
      const verifiedStudies = Array.isArray(data.verified_studies) ? data.verified_studies : [];

      summary.totalClaims = claims.length;
      summary.verified = claims.filter((c) => c && c.status === 'verified').length;
      summary.flagged = claims.filter((c) => !c || c.status !== 'verified').length;
      summary.conflicts = conflicts.length;
      summary.studyCards = generatedCards ? generatedCards.length : verifiedStudies.length;
      summary.renderGatePassed = Boolean(data.render_gate_passed);
    }
  }

  let res;
  try {
    res = spawnSync('python3', [AUDIT_SCRIPT, '--check-render', slug], {
      cwd: ROOT,
      env: getMergedEnv(),
      encoding: 'utf8',
      timeout: 10000,
    });
  } catch (err) {
    return {
      present,
      passed: false,
      exitCode: 1,
      errors: [err && err.message ? err.message : 'Failed to execute audit_script.py --check-render'],
      summary,
      output: '',
    };
  }

  const combined = stripAnsi(`${res.stdout || ''}\n${res.stderr || ''}`).trim();
  const exitCode = typeof res.status === 'number' ? res.status : 1;
  const passed = exitCode === 0;

  const errors = [];
  if (!passed) {
    for (const rawLine of combined.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      if (line.startsWith('✗')) {
        errors.push(line.replace(/^✗\s*/, '').trim());
      }
    }
    if (errors.length === 0) {
      if (res.error && res.error.message) {
        errors.push(res.error.message);
      } else if (combined) {
        errors.push(combined);
      } else {
        errors.push(`audit_script.py --check-render exited with code ${exitCode}`);
      }
    }
  }

  return {
    present,
    passed,
    exitCode,
    errors,
    summary,
    output: combined,
  };
}

function auditClaimsGate(slug) {
  const projectRoot = assertProjectDir(slug);
  const disclaimer = scanDisclaimerPresence(projectRoot);
  const notesPath = path.join(projectRoot, 'EDIT_NOTES.md');
  const editNotes = fs.existsSync(notesPath) ? fs.readFileSync(notesPath, 'utf8') : '';

  const extractedClaims = [];
  const seenText = new Set();
  const pushUnique = (list) => {
    for (const item of list) {
      const key = item.text.toLowerCase();
      if (!seenText.has(key)) {
        seenText.add(key);
        extractedClaims.push(item);
      }
    }
  };

  for (const scriptName of ['script.md', 'script.txt']) {
    const p = path.join(projectRoot, scriptName);
    if (fs.existsSync(p)) {
      pushUnique(extractClaimsFromText(fs.readFileSync(p, 'utf8'), scriptName));
    }
  }

  const transcript = loadTranscriptSummary(projectRoot);
  if (transcript) {
    const plainTranscript = transcript.replace(/\[\d+:\d+\.\d+–\d+:\d+\.\d+\]\s*/g, '');
    pushUnique(extractClaimsFromText(plainTranscript, 'audio/words.json'));
  }

  if (editNotes) {
    pushUnique(extractClaimsFromText(editNotes, 'EDIT_NOTES.md'));
  }

  const uncheckedAuditItems = extractUncheckedAuditItems(editNotes);
  const contentHash = computeGateFingerprint(projectRoot, disclaimer.present);
  const gatePath = path.join(projectRoot, 'claims_gate.json');
  const saved = readJsonSafe(gatePath, null);

  const isStale = Boolean(saved && saved.approved && saved.contentHash && saved.contentHash !== contentHash);
  const approvedAndCurrent = Boolean(saved && saved.approved && !isStale);
  const sdkGate = runSdkRenderGateCheck(slug);

  let status = 'needs_review';
  if (!disclaimer.present || (sdkGate.present && !sdkGate.passed && sdkGate.summary.conflicts > 0)) {
    status = 'blocked';
  } else if (approvedAndCurrent) {
    status = 'cleared';
  } else if (sdkGate.present && !sdkGate.passed) {
    status = 'needs_review';
  } else if (sdkGate.present && sdkGate.passed && uncheckedAuditItems.length === 0) {
    status = 'cleared';
  } else if (uncheckedAuditItems.length === 0 && extractedClaims.length === 0) {
    status = 'cleared';
  }

  return {
    slug,
    status, // 'cleared' | 'needs_review' | 'blocked'
    disclaimerPresent: disclaimer.present,
    disclaimerLocations: disclaimer.locations,
    mandatoryDisclaimer: MANDATORY_DISCLAIMER,
    uncheckedAuditItems,
    extractedClaims: extractedClaims.slice(0, 30),
    sdkGate,
    contentHash,
    approval: {
      approved: approvedAndCurrent,
      stale: isStale,
      approvedAt: saved?.approvedAt || null,
      notes: saved?.notes || '',
    },
  };
}

function setClaimsGateApproval(slug, payload = {}) {
  const projectRoot = assertProjectDir(slug);
  const current = auditClaimsGate(slug);
  const approved = Boolean(payload.approved);
  const notes = String(payload.notes || '').trim();

  if (approved && !current.disclaimerPresent) {
    return {
      ok: false,
      error: 'Cannot approve gate while the Mandatory Video Disclaimer is missing from project HTML.',
      audit: current,
    };
  }

  const gatePath = path.join(projectRoot, 'claims_gate.json');
  const record = {
    approved,
    approvedAt: approved ? new Date().toISOString() : null,
    notes,
    contentHash: current.contentHash,
  };
  fs.writeFileSync(gatePath, JSON.stringify(record, null, 2) + '\n', 'utf8');

  return {
    ok: true,
    audit: auditClaimsGate(slug),
  };
}

module.exports = {
  MANDATORY_DISCLAIMER,
  getMergedEnv,
  stripAnsi,
  detectAgentEnvironment,
  getAgentConfig,
  saveAgentConfig,
  buildAgentPrompt,
  getProjectEditFingerprint,
  runAgentPass,
  cancelAgentRun,
  listAgentRuns,
  getAudioSyncStatus,
  syncExternalAudio,
  runSdkRenderGateCheck,
  auditClaimsGate,
  setClaimsGateApproval,
};
