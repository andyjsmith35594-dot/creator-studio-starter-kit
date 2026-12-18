const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const pipeline = require('./pipeline');
const { getMergedEnv, stripAnsi } = require('./stage4');

const ROOT = pipeline.ROOT;
const PULSE_DIR = path.join(ROOT, 'research', 'outlier_pulse');
const LATEST_JSON_PATH = path.join(PULSE_DIR, 'latest.json');
const LATEST_MD_PATH = path.join(PULSE_DIR, 'latest.md');
const ROLLING_MD_PATH = path.join(ROOT, 'research', 'outlier_pulse.md');
const OUTLIER_PULSE_SCRIPT = path.join(ROOT, 'tools', 'outlier_pulse.py');

const LIVE_DIR = path.join(ROOT, 'live');
const SEASON_CALENDAR_PATH = path.join(LIVE_DIR, 'season_1_calendar.md');
const PREP_STATE_PATH = path.join(LIVE_DIR, '.sunday_prep_state.json');
const SUNDAY_LIVE_SCRIPT = path.join(ROOT, 'tools', 'sunday_live.py');
const LIVE_CLIPS_DIR = path.join(ROOT, '01b_ready_to_edit', 'processed', 'live_clips');

let activeChild = null;
let cancelRequested = false;

function isChildRunning() {
  return Boolean(activeChild && activeChild.exitCode === null && activeChild.signalCode === null);
}

function makeEmitter(onLog = () => {}) {
  return (type, text) => {
    try {
      onLog({ type, text: stripAnsi(text) });
    } catch {
      // Ignore callback errors
    }
  };
}

function resolveProjectPath(inputPath) {
  if (!inputPath || typeof inputPath !== 'string') return '';
  const trimmed = inputPath.trim();
  if (!trimmed) return '';
  return path.isAbsolute(trimmed) ? path.resolve(trimmed) : path.resolve(ROOT, trimmed);
}

function sanitizeSlug(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/[^a-z0-9-]+/g, '')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function getOutlierPulse() {
  const base = {
    present: false,
    runDate: null,
    runTimestampLocal: null,
    dataSource: null,
    channels: [],
    outliers: [],
    discovery: [],
    warnings: [],
    latestJsonPath: LATEST_JSON_PATH,
    latestMdPath: LATEST_MD_PATH,
    rollingMdPath: ROLLING_MD_PATH,
  };

  if (!fs.existsSync(LATEST_JSON_PATH)) {
    return base;
  }

  try {
    const raw = fs.readFileSync(LATEST_JSON_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      ...base,
      present: true,
      runDate: parsed.run_date || null,
      runTimestampLocal: parsed.run_timestamp_local || null,
      dataSource: parsed.data_source || null,
      channels: Array.isArray(parsed.channels) ? parsed.channels : [],
      outliers: Array.isArray(parsed.outliers) ? parsed.outliers : [],
      discovery: Array.isArray(parsed.discovery) ? parsed.discovery : [],
      warnings: Array.isArray(parsed.warnings) ? parsed.warnings : [],
    };
  } catch (err) {
    return {
      ...base,
      warnings: [`Failed to parse ${LATEST_JSON_PATH}: ${err.message}`],
    };
  }
}

function spawnTracked(cmd, args, emit, label) {
  return new Promise((resolve) => {
    cancelRequested = false;
    emit('stdout', `$ ${label || [cmd, ...args].join(' ')}\n`);

    const child = spawn(cmd, args, {
      cwd: ROOT,
      env: getMergedEnv({ PYTHONUNBUFFERED: '1' }),
    });
    activeChild = child;

    child.stdout.on('data', (chunk) => {
      emit('stdout', chunk.toString('utf8'));
    });

    child.stderr.on('data', (chunk) => {
      emit('stderr', chunk.toString('utf8'));
    });

    child.on('error', (err) => {
      if (activeChild === child) activeChild = null;
      emit('stderr', `Failed to start ${cmd}: ${err.message}\n`);
      resolve({ ok: false, exitCode: 1, error: err.message });
    });

    child.on('close', (code, signal) => {
      const wasCanceled = cancelRequested;
      if (activeChild === child) {
        activeChild = null;
      }
      cancelRequested = false;

      if (wasCanceled) {
        emit('status', 'Task canceled.');
        resolve({ ok: false, exitCode: code ?? 130, error: 'Task canceled by user.', canceled: true });
        return;
      }

      if (code === 0) {
        resolve({ ok: true, exitCode: 0, error: null });
      } else {
        const msg = signal
          ? `${path.basename(cmd)} terminated by signal ${signal}`
          : `${path.basename(cmd)} exited with code ${code}`;
        resolve({ ok: false, exitCode: code ?? 1, error: msg });
      }
    });
  });
}

async function runOutlierPulse(options = {}, onLog = () => {}) {
  if (isChildRunning()) {
    return { ok: false, error: 'An Ideas/Live background process is already running.' };
  }
  if (!fs.existsSync(OUTLIER_PULSE_SCRIPT)) {
    return { ok: false, error: `Script not found: ${OUTLIER_PULSE_SCRIPT}` };
  }

  const emit = makeEmitter(onLog);
  const args = [OUTLIER_PULSE_SCRIPT];
  if (options.days !== undefined && options.days !== null && String(options.days).trim() !== '') {
    const daysNum = Number(options.days);
    if (Number.isFinite(daysNum) && daysNum > 0) {
      args.push('--days', String(Math.floor(daysNum)));
    }
  }
  if (options.noTranscripts) args.push('--no-transcripts');
  if (options.allRecent) args.push('--all-recent');

  emit('status', 'Running Outlier Pulse...');
  const res = await spawnTracked(
    'python3',
    args,
    emit,
    `python3 tools/outlier_pulse.py ${args.slice(1).join(' ')}`.trim()
  );

  if (res.ok) {
    emit('status', 'Outlier Pulse completed.');
    return { ok: true, pulse: getOutlierPulse() };
  }
  emit('status', res.error || 'Outlier Pulse failed.');
  return { ok: false, exitCode: res.exitCode, error: res.error, pulse: getOutlierPulse() };
}

function parseSeasonOverviewTable() {
  if (!fs.existsSync(SEASON_CALENDAR_PATH)) return [];
  try {
    const lines = fs.readFileSync(SEASON_CALENDAR_PATH, 'utf8').split(/\r?\n/);
    const weeks = [];
    let inSection = false;

    for (const line of lines) {
      const trimmed = line.trim();
      if (/^##\s+Season Overview\b/i.test(trimmed)) {
        inSection = true;
        continue;
      }
      if (inSection && /^##\s+/.test(trimmed)) {
        break;
      }
      if (!inSection || !trimmed.startsWith('|')) {
        continue;
      }
      const cols = trimmed
        .split('|')
        .slice(1, -1)
        .map((c) => c.trim());
      if (cols.length < 6) continue;
      if (/^week$/i.test(cols[0]) || /^-+$/.test(cols[0])) continue;

      const weekNum = Number.parseInt(cols[0], 10);
      weeks.push({
        week: Number.isFinite(weekNum) ? weekNum : cols[0],
        date: cols[1],
        track: cols[2],
        title: cols[3],
        prepLoad: cols[4],
        done: /\[x\]/i.test(cols[5]),
      });
    }
    return weeks;
  } catch {
    return [];
  }
}

function parseClipCandidatesFile(filePath) {
  if (!fs.existsSync(filePath)) {
    return { clips: [], sourceVideo: '', podcastMp3: '' };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (Array.isArray(parsed)) {
      return {
        clips: parsed,
        sourceVideo: '',
        podcastMp3: '',
      };
    }
    if (parsed && typeof parsed === 'object') {
      return {
        clips: Array.isArray(parsed.clips) ? parsed.clips : [],
        sourceVideo: typeof parsed.source_video === 'string' ? parsed.source_video : '',
        podcastMp3: typeof parsed.podcast_mp3 === 'string' ? parsed.podcast_mp3 : '',
      };
    }
  } catch {
    // Return empty on malformed JSON
  }
  return { clips: [], sourceVideo: '', podcastMp3: '' };
}

function getLiveOverview() {
  const calendarWeeks = parseSeasonOverviewTable();
  const episodes = [];

  if (fs.existsSync(LIVE_DIR)) {
    const entries = fs
      .readdirSync(LIVE_DIR, { withFileTypes: true })
      .filter((d) => d.isDirectory() && /^ep/i.test(d.name))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

    for (const entry of entries) {
      const fullPath = path.join(LIVE_DIR, entry.name);
      const runOfShowPath = path.join(fullPath, 'run_of_show.md');
      const notebookLmPrepPath = path.join(fullPath, 'notebooklm_prep');
      const clipCandidatesPath = path.join(fullPath, 'post_live', 'clip_candidates.json');

      const hasRunOfShow = fs.existsSync(runOfShowPath);
      const hasNotebookLmPrep = fs.existsSync(notebookLmPrepPath);

      let pdfCount = 0;
      if (hasNotebookLmPrep) {
        try {
          pdfCount = fs
            .readdirSync(notebookLmPrepPath)
            .filter((name) => name.toLowerCase().endsWith('.pdf')).length;
        } catch {
          pdfCount = 0;
        }
      }

      const hasClipCandidates = fs.existsSync(clipCandidatesPath);
      const parsedClips = hasClipCandidates
        ? parseClipCandidatesFile(clipCandidatesPath)
        : { clips: [], sourceVideo: '', podcastMp3: '' };

      episodes.push({
        dirName: entry.name,
        fullPath,
        hasRunOfShow,
        runOfShowPath,
        hasNotebookLmPrep,
        notebookLmPrepPath,
        pdfCount,
        hasClipCandidates,
        clipCandidatesPath,
        clips: parsedClips.clips,
        sourceVideo: parsedClips.sourceVideo,
        podcastMp3: parsedClips.podcastMp3,
      });
    }
  }

  let prepState = null;
  if (fs.existsSync(PREP_STATE_PATH)) {
    try {
      prepState = JSON.parse(fs.readFileSync(PREP_STATE_PATH, 'utf8'));
    } catch {
      prepState = null;
    }
  }

  return {
    liveDir: LIVE_DIR,
    calendarWeeks,
    episodes,
    prepState,
  };
}

async function runSundayLive(payload = {}, onLog = () => {}) {
  if (isChildRunning()) {
    return {
      ok: false,
      exitCode: 1,
      error: 'An Ideas/Live background process is already running.',
      overview: getLiveOverview(),
    };
  }
  if (!fs.existsSync(SUNDAY_LIVE_SCRIPT)) {
    return {
      ok: false,
      exitCode: 1,
      error: `Script not found: ${SUNDAY_LIVE_SCRIPT}`,
      overview: getLiveOverview(),
    };
  }

  const mode = payload.mode;
  const emit = makeEmitter(onLog);
  const args = [SUNDAY_LIVE_SCRIPT];

  if (mode === 'pre-live') {
    args.push('pre-live');
    const epNum = Number(payload.ep);
    if (Number.isFinite(epNum) && epNum > 0) {
      args.push('--ep', String(Math.floor(epNum)));
    }
    if (payload.noUpload) args.push('--no-upload');
    if (payload.dryRun) args.push('--dry-run');
    emit('status', 'Running Sunday Pre-Live Prep...');
  } else if (mode === 'post-live') {
    const resolvedVideo = resolveProjectPath(payload.videoPath);
    if (!resolvedVideo || !fs.existsSync(resolvedVideo)) {
      return {
        ok: false,
        exitCode: 1,
        error: 'Post-Live requires an existing OBS recording video file.',
        overview: getLiveOverview(),
      };
    }
    // tools/sunday_live.py post-live accepts recording as a positional argument
    args.push('post-live', resolvedVideo);
    const epNum = Number(payload.ep);
    if (Number.isFinite(epNum) && epNum > 0) {
      args.push('--ep', String(Math.floor(epNum)));
    }
    if (payload.dryRun) args.push('--dry-run');
    emit('status', 'Running Post-Live Clip Miner...');
  } else {
    return {
      ok: false,
      exitCode: 1,
      error: `Invalid Sunday Live mode: ${String(mode || '')}`,
      overview: getLiveOverview(),
    };
  }

  const res = await spawnTracked(
    'python3',
    args,
    emit,
    `python3 tools/sunday_live.py ${args.slice(1).join(' ')}`
  );

  emit('status', res.ok ? `Sunday Live (${mode}) completed.` : res.error || `Sunday Live (${mode}) failed.`);
  return {
    ok: res.ok,
    exitCode: res.exitCode,
    error: res.error,
    overview: getLiveOverview(),
  };
}

async function promoteClipToStudio(payload = {}, onLog = () => {}) {
  if (isChildRunning()) {
    return {
      ok: false,
      slug: null,
      projectDir: null,
      error: 'An Ideas/Live background process is already running.',
    };
  }

  const {
    sourceVideo,
    startTime,
    endTime,
    slug: rawSlug,
    title = '',
    hookLine = '',
  } = payload || {};

  const emit = makeEmitter(onLog);
  const resolvedSource = resolveProjectPath(sourceVideo);
  if (!resolvedSource || !fs.existsSync(resolvedSource)) {
    return {
      ok: false,
      slug: null,
      projectDir: null,
      error: `Source video not found: ${sourceVideo || '(empty)'}`,
    };
  }

  const safeSlug = sanitizeSlug(rawSlug || title || 'live-clip');
  if (!safeSlug) {
    return {
      ok: false,
      slug: null,
      projectDir: null,
      error: 'Clip slug must produce a valid kebab-case identifier (a-z, 0-9, -).',
    };
  }

  const targetProjectDir = path.join(pipeline.VIDEOS_DIR, safeSlug);
  if (fs.existsSync(targetProjectDir)) {
    return {
      ok: false,
      slug: safeSlug,
      projectDir: targetProjectDir,
      error: `Project folder already exists: videos/${safeSlug}`,
    };
  }

  const startStr = String(startTime ?? '').trim();
  const endStr = String(endTime ?? '').trim();
  if (!startStr || !endStr) {
    return {
      ok: false,
      slug: safeSlug,
      projectDir: null,
      error: 'Both startTime and endTime are required to cut the clip.',
    };
  }

  fs.mkdirSync(LIVE_CLIPS_DIR, { recursive: true });
  const outClip = path.join(LIVE_CLIPS_DIR, `${safeSlug}_clip.mp4`);

  const ffmpegArgs = [
    '-y',
    '-ss',
    startStr,
    '-to',
    endStr,
    '-i',
    resolvedSource,
    '-c:v',
    'libx264',
    '-preset',
    'fast',
    '-crf',
    '18',
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    outClip,
  ];

  emit('status', `Cutting clip ${startStr} → ${endStr} for ${safeSlug}...`);
  const cutRes = await spawnTracked('ffmpeg', ffmpegArgs, emit, `ffmpeg ${ffmpegArgs.join(' ')}`);
  if (!cutRes.ok) {
    return {
      ok: false,
      slug: safeSlug,
      projectDir: null,
      error: cutRes.error || 'ffmpeg failed to cut clip.',
    };
  }

  const goal = [title, hookLine ? `Hook: ${hookLine}` : ''].filter(Boolean).join(' — ');
  emit('status', `Creating Studio project videos/${safeSlug}...`);

  const createRes = await pipeline.createProject(
    {
      name: safeSlug,
      footagePath: outClip,
      goal,
      editGoal: goal,
    },
    emit
  );

  if (!createRes || !createRes.ok) {
    return {
      ok: false,
      slug: safeSlug,
      projectDir: null,
      error: (createRes && createRes.error) || 'Failed to create Studio project from clip.',
    };
  }

  const finalSlug = createRes.slug || safeSlug;
  return {
    ok: true,
    slug: finalSlug,
    projectDir: path.join(pipeline.VIDEOS_DIR, finalSlug),
    error: null,
  };
}

function cancelTask() {
  if (!isChildRunning()) {
    return { ok: true, canceled: false };
  }
  cancelRequested = true;
  const child = activeChild;
  try {
    child.kill('SIGTERM');
    setTimeout(() => {
      try {
        if (child.exitCode === null && child.signalCode === null) {
          child.kill('SIGKILL');
        }
      } catch {
        // Ignore
      }
    }, 1500);
    return { ok: true, canceled: true };
  } catch (err) {
    return { ok: false, canceled: false, error: err.message };
  }
}

module.exports = {
  getOutlierPulse,
  runOutlierPulse,
  getLiveOverview,
  runSundayLive,
  promoteClipToStudio,
  cancelTask,
};
