const api = window.teleprompterAPI;
const { VoiceScriptMatcher } = window.VoiceMatcher;

const DEFAULT_SCRIPT = `# VOICETRACK MODE
Hit Listen below and start talking. [PAUSE]

This prompter listens to your voice and scrolls at your exact pace.

Slow right down to make a point, and it waits for you. [PAUSE]

Go off-script for a couple of sentences or throw in an ad-lib, and it holds your place until you weave right back in.

# AUTHENTIC DELIVERY
Click any word to jump straight there for a quick retake. [PAUSE]

Switch between Voice mode and Auto WPM anytime with Command + Shift + V, or drop any .md or .txt script onto this window. [SMILE]`;

const STORAGE_KEY = 'bfp_teleprompter_state_v1';
const voiceMatcher = new VoiceScriptMatcher();

const state = {
  mode: 'notch',
  scrollMode: 'voice', // 'voice' | 'auto'
  voiceModel: 'tiny.en',
  dimSpoken: true,
  showHeard: true,
  beatBreaks: true,
  scriptName: 'Welcome Script',
  scriptText: DEFAULT_SCRIPT,
  wpm: 145,
  fontSize: 34,
  columnWidth: 75,
  opacity: 90,
  lineHeight: 1.5,
  countdownEnabled: true,
  mirrorText: false,
  alwaysOnTop: true,
  stealth: false,
  isPlaying: false,
  isCountingDown: false,
  scrollPos: 0,
  targetScrollPos: 0,
  lastFrameTime: null,
  wordCount: 0,
  wordElements: [],
  activeWordIdx: -1,
  lastPromptCursor: -999,
  // VoiceTrack audio capture state
  voiceReady: false,
  voiceWorkerState: 'idle',
  voiceAudioCtx: null,
  voiceProcessor: null,
  voiceSource: null,
  voiceOwnStream: null,
  voiceScrollRafId: null,
  // Studio / Webcam state
  mediaStream: null,
  mediaRecorder: null,
  recordedChunks: [],
  isRecording: false,
  recStartTime: 0,
  recTimerInterval: null,
  audioCtx: null,
  audioAnalyser: null,
  meterRafId: null,
  lastSavedPath: null,
};

// ---- DOM Elements ----
const elApp = document.getElementById('app');
const elScriptName = document.getElementById('script-name');
const elStage = document.getElementById('prompter-stage');
const elScroll = document.getElementById('prompter-scroll');
const elText = document.getElementById('prompter-text');
const elCountdown = document.getElementById('countdown-overlay');
const elCountdownNum = document.getElementById('countdown-number');
const elDropOverlay = document.getElementById('drop-overlay');
const elProgressTrack = document.getElementById('progress-track');
const elProgressFill = document.getElementById('progress-fill');
const elTimeReadout = document.getElementById('time-readout');

const btnClose = document.getElementById('btn-close');
const btnMinimize = document.getElementById('btn-minimize');
const btnModeNotch = document.getElementById('mode-notch');
const btnModeStudio = document.getElementById('mode-studio');
const btnSnap = document.getElementById('btn-snap');
const btnQuickTime = document.getElementById('btn-quicktime');
const btnIphone = document.getElementById('btn-iphone');
const btnScripts = document.getElementById('btn-scripts');
const scriptsMenu = document.getElementById('scripts-menu');
const menuOpenFile = document.getElementById('menu-open-file');
const menuEditScript = document.getElementById('menu-edit-script');
const workspaceScriptsList = document.getElementById('workspace-scripts-list');
const btnPin = document.getElementById('btn-pin');
const btnStealth = document.getElementById('btn-stealth');
const btnSettings = document.getElementById('btn-settings');
const settingsPopover = document.getElementById('settings-popover');

const btnPlay = document.getElementById('btn-play');
const btnScrollVoice = document.getElementById('scroll-mode-voice');
const btnScrollAuto = document.getElementById('scroll-mode-auto');
const btnReset = document.getElementById('btn-reset');
const btnEdit = document.getElementById('btn-edit');

const wpmSliderWrap = document.getElementById('wpm-slider-wrap');
const voiceLevelWrap = document.getElementById('voice-level-wrap');
const voiceMiniFill = document.getElementById('voice-mini-fill');
const voicePill = document.getElementById('voice-pill');
const voiceStatusText = document.getElementById('voice-status-text');
const voiceHeardText = document.getElementById('voice-heard-text');

const sliderWpm = document.getElementById('slider-wpm');
const valWpm = document.getElementById('val-wpm');
const sliderSize = document.getElementById('slider-size');
const valSize = document.getElementById('val-size');
const sliderWidth = document.getElementById('slider-width');
const valWidth = document.getElementById('val-width');
const sliderOpacity = document.getElementById('slider-opacity');
const valOpacity = document.getElementById('val-opacity');

const chkCountdown = document.getElementById('chk-countdown');
const chkMirrorText = document.getElementById('chk-mirror-text');
const selectLeading = document.getElementById('select-leading');
const selectVoiceModel = document.getElementById('select-voice-model');
const chkDimSpoken = document.getElementById('chk-dim-spoken');
const chkShowHeard = document.getElementById('chk-show-heard');
const chkBeatBreaks = document.getElementById('chk-beat-breaks');

// Studio elements
const studioPanel = document.getElementById('studio-panel');
const selectCamera = document.getElementById('select-camera');
const selectMic = document.getElementById('select-mic');
const micMeterFill = document.getElementById('mic-meter-fill');
const selectGuide = document.getElementById('select-guide');
const chkMirrorCam = document.getElementById('chk-mirror-cam');
const chkSyncScroll = document.getElementById('chk-sync-scroll');
const btnRecord = document.getElementById('btn-record');
const recTimer = document.getElementById('rec-timer');
const webcamVideo = document.getElementById('webcam-video');
const guideShorts = document.getElementById('guide-shorts');
const guideThirds = document.getElementById('guide-thirds');
const webcamStatus = document.getElementById('webcam-status');

// Editor modal
const editorModal = document.getElementById('editor-modal');
const scriptTextarea = document.getElementById('script-textarea');
const editorBeatBreaks = document.getElementById('editor-beat-breaks');
const editorOpenFile = document.getElementById('editor-open-file');
const editorClose = document.getElementById('editor-close');
const editorWordCount = document.getElementById('editor-word-count');
const editorEstTime = document.getElementById('editor-est-time');

// iPhone Companion modal
const iphoneModal = document.getElementById('iphone-modal');
const iphoneQr = document.getElementById('iphone-qr');
const iphoneUrl = document.getElementById('iphone-url');
const iphoneClientStatus = document.getElementById('iphone-client-status');
const iphoneStop = document.getElementById('iphone-stop');
const iphoneClose = document.getElementById('iphone-close');

// Toast
const elToast = document.getElementById('toast');
const elToastMsg = document.getElementById('toast-msg');
const elToastAction = document.getElementById('toast-action');
let toastTimeout = null;

// ---- Persistence ----
function loadSavedState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw);
    if (typeof saved.scriptText === 'string' && saved.scriptText.trim()) {
      state.scriptText = saved.scriptText;
    }
    if (typeof saved.scriptName === 'string') state.scriptName = saved.scriptName;
    if (typeof saved.wpm === 'number') state.wpm = saved.wpm;
    if (typeof saved.fontSize === 'number') state.fontSize = saved.fontSize;
    if (typeof saved.columnWidth === 'number') state.columnWidth = saved.columnWidth;
    if (typeof saved.opacity === 'number') state.opacity = saved.opacity;
    if (typeof saved.lineHeight === 'number') state.lineHeight = saved.lineHeight;
    if (typeof saved.countdownEnabled === 'boolean') state.countdownEnabled = saved.countdownEnabled;
    if (typeof saved.mirrorText === 'boolean') state.mirrorText = saved.mirrorText;
    if (saved.scrollMode === 'voice' || saved.scrollMode === 'auto') state.scrollMode = saved.scrollMode;
    if (saved.voiceModel === 'tiny.en' || saved.voiceModel === 'small.en') state.voiceModel = saved.voiceModel;
    if (typeof saved.dimSpoken === 'boolean') state.dimSpoken = saved.dimSpoken;
    if (typeof saved.showHeard === 'boolean') state.showHeard = saved.showHeard;
    if (typeof saved.beatBreaks === 'boolean') state.beatBreaks = saved.beatBreaks;
  } catch {
    // ignore corrupt storage
  }
}

function saveState() {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        scriptText: state.scriptText,
        scriptName: state.scriptName,
        scrollMode: state.scrollMode,
        voiceModel: state.voiceModel,
        dimSpoken: state.dimSpoken,
        showHeard: state.showHeard,
        beatBreaks: state.beatBreaks,
        wpm: state.wpm,
        fontSize: state.fontSize,
        columnWidth: state.columnWidth,
        opacity: state.opacity,
        lineHeight: state.lineHeight,
        countdownEnabled: state.countdownEnabled,
        mirrorText: state.mirrorText,
      })
    );
  } catch {
    // ignore storage errors
  }
}

// ---- Formatting & Rendering Script ----
function escapeHtml(str) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function countSpokenWords(text) {
  // Exclude markdown heading markers and [CUE] tags from spoken word count
  const cleaned = text
    .replace(/^#+\s.*$/gm, '')
    .replace(/\[[^\]]+\]/g, ' ')
    .replace(/[*_`>#-]/g, ' ')
    .trim();
  if (!cleaned) return 0;
  return cleaned.split(/\s+/).filter(Boolean).length;
}

function formatDuration(seconds) {
  const s = Math.max(0, Math.round(seconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function renderScript() {
  const lines = state.scriptText.replace(/\r\n/g, '\n').split('\n');
  const blocks = [];
  const spokenWords = [];
  let paragraphLines = [];

  const renderInlineTokens = (rawText) => {
    // Strip markdown bold/italic markers while preserving spoken text
    const stripped = rawText
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/\*([^*]+)\*/g, '$1');

    // Split on [CUE] tags so stage cues aren't counted as spoken words
    const parts = stripped.split(/(\[[^\]]+\])/g);
    let out = '';

    for (const part of parts) {
      if (!part) continue;
      if (part.startsWith('[') && part.endsWith(']')) {
        const cue = escapeHtml(part.slice(1, -1));
        out += `<span class="cue-tag">${cue}</span>`;
      } else {
        // Wrap each spoken word in a clickable/highlightable span
        const tokens = part.split(/(\s+)/);
        for (const tok of tokens) {
          if (!tok) continue;
          if (/^\s+$/.test(tok)) {
            out += tok;
          } else {
            const idx = spokenWords.length;
            spokenWords.push(tok);
            out += `<span class="word" data-idx="${idx}">${escapeHtml(tok)}</span>`;
          }
        }
      }
    }
    return out;
  };

  const flushParagraph = () => {
    if (!paragraphLines.length) return;
    const html = renderInlineTokens(paragraphLines.join(' '));
    blocks.push(`<p>${html}</p>`);
    paragraphLines = [];
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flushParagraph();
      continue;
    }
    if (line.startsWith('#')) {
      flushParagraph();
      const title = escapeHtml(line.replace(/^#+\s*/, ''));
      blocks.push(`<div class="section-heading">${title}</div>`);
    } else if (line === '---' || line === '***') {
      flushParagraph();
    } else {
      paragraphLines.push(line);
    }
  }
  flushParagraph();

  elText.innerHTML = blocks.join('') || '<p>Paste or load a script to begin…</p>';
  elScriptName.textContent = state.scriptName;

  state.wordElements = Array.from(elText.querySelectorAll('.word'));
  voiceMatcher.setScriptWords(spokenWords);
  state.wordCount = spokenWords.length;
  state.activeWordIdx = -1;
  state.lastPromptCursor = -999;

  updateWordHighlights();
  updateTimeReadout();
  updateEditorMeta();
  api.mobileSyncScript({ name: state.scriptName, text: state.scriptText });
}

function applyVisualSettings() {
  document.documentElement.style.setProperty('--font-size', `${state.fontSize}px`);
  document.documentElement.style.setProperty('--column-width', `${state.columnWidth}%`);
  document.documentElement.style.setProperty('--bg-opacity', String(state.opacity / 100));
  document.documentElement.style.setProperty('--line-height', String(state.lineHeight));

  elText.classList.toggle('mirrored', state.mirrorText);
  elText.classList.toggle('dim-spoken', state.dimSpoken);
  elText.classList.toggle('beat-breaks', state.beatBreaks);

  const isVoice = state.scrollMode === 'voice';
  btnScrollVoice.classList.toggle('active', isVoice);
  btnScrollAuto.classList.toggle('active', !isVoice);
  wpmSliderWrap.classList.toggle('hidden', isVoice);
  voiceLevelWrap.classList.toggle('hidden', !isVoice);

  if (!state.isPlaying) {
    btnPlay.textContent = isVoice ? '▶ Listen' : '▶ Play';
  }
  if (!isVoice) {
    voicePill.classList.add('hidden');
  }

  sliderWpm.value = state.wpm;
  valWpm.textContent = state.wpm;
  sliderSize.value = state.fontSize;
  valSize.textContent = state.fontSize;
  sliderWidth.value = state.columnWidth;
  valWidth.textContent = `${state.columnWidth}%`;
  sliderOpacity.value = state.opacity;
  valOpacity.textContent = `${state.opacity}%`;

  chkCountdown.checked = state.countdownEnabled;
  chkMirrorText.checked = state.mirrorText;
  selectLeading.value = String(state.lineHeight);
  selectVoiceModel.value = state.voiceModel;
  chkDimSpoken.checked = state.dimSpoken;
  chkShowHeard.checked = state.showHeard;
  chkBeatBreaks.checked = state.beatBreaks;
  updateTimeReadout();
}

function getMaxScroll() {
  return Math.max(1, elScroll.scrollHeight - elScroll.clientHeight);
}

function getTotalDurationSec() {
  if (!state.wordCount) return 0;
  return (state.wordCount / state.wpm) * 60;
}

function updateTimeReadout() {
  const totalSec = getTotalDurationSec();
  const maxScroll = getMaxScroll();
  const progress = Math.min(1, Math.max(0, elScroll.scrollTop / maxScroll));
  const remainingSec = totalSec * (1 - progress);
  elProgressFill.style.width = `${(progress * 100).toFixed(2)}%`;
  elTimeReadout.textContent = `${formatDuration(remainingSec)} / ${formatDuration(totalSec)}`;
}

// ---- Smooth WPM-Calibrated Scrolling ----
function scrollLoop(timestamp) {
  if (!state.isPlaying) {
    state.lastFrameTime = null;
    return;
  }

  if (state.lastFrameTime === null) {
    state.lastFrameTime = timestamp;
  }
  const dt = Math.min(0.1, (timestamp - state.lastFrameTime) / 1000);
  state.lastFrameTime = timestamp;

  const maxScroll = getMaxScroll();
  const totalSec = Math.max(3, getTotalDurationSec());
  const pxPerSecond = maxScroll / totalSec;

  state.scrollPos += pxPerSecond * dt;
  if (state.scrollPos >= maxScroll) {
    state.scrollPos = maxScroll;
    elScroll.scrollTop = maxScroll;
    updateTimeReadout();
    pauseScroll();
    return;
  }

  elScroll.scrollTop = state.scrollPos;
  updateTimeReadout();
  requestAnimationFrame(scrollLoop);
}

function runCountdown(onComplete) {
  if (!state.countdownEnabled) {
    onComplete();
    return;
  }
  state.isCountingDown = true;
  let count = 3;
  elCountdownNum.textContent = String(count);
  elCountdown.classList.remove('hidden');

  const tick = () => {
    if (!state.isCountingDown) return;
    count -= 1;
    if (count <= 0) {
      state.isCountingDown = false;
      elCountdown.classList.add('hidden');
      onComplete();
    } else {
      elCountdownNum.textContent = String(count);
      setTimeout(tick, 800);
    }
  };
  setTimeout(tick, 800);
}

function cancelCountdown() {
  state.isCountingDown = false;
  elCountdown.classList.add('hidden');
}

// ---- VoiceTrack Speech-Following Engine ----
function setVoicePill(pillState, label, heardSnippet = null) {
  voicePill.className = `voice-pill state-${pillState}`;
  voiceStatusText.textContent = label;
  if (heardSnippet !== null) {
    voiceHeardText.textContent = state.showHeard && heardSnippet ? `“${heardSnippet}”` : '';
  }
  voicePill.classList.remove('hidden');
}

function updateWordHighlights() {
  const words = state.wordElements;
  if (!words.length) return;
  const active = state.activeWordIdx;
  for (let i = 0; i < words.length; i += 1) {
    const el = words[i];
    el.classList.toggle('spoken', active >= 0 && i < active);
    el.classList.toggle('active-word', i === active);
  }
}

function computeScrollForWord(wordIdx) {
  const el = state.wordElements[wordIdx];
  if (!el) return 0;
  const stageHeight = elScroll.clientHeight || 200;
  // Place active word cleanly inside the top eyeline band (~16px from top, right under the camera lens)
  const eyelineOffset = 16;
  const target = el.offsetTop - eyelineOffset;
  return Math.max(0, Math.min(getMaxScroll(), target));
}

function syncVoicePrompt(force = false) {
  if (!state.isPlaying || state.scrollMode !== 'voice') return;
  if (force || Math.abs(voiceMatcher.cursor - state.lastPromptCursor) >= 5) {
    state.lastPromptCursor = voiceMatcher.cursor;
    api.voiceSendPrompt(voiceMatcher.getPromptContext(5, 42));
  }
}

function jumpToWord(wordIdx, immediateScroll = false) {
  if (!state.wordElements.length) return;
  const clamped = Math.max(0, Math.min(state.wordElements.length - 1, wordIdx));
  voiceMatcher.setCursor(clamped);
  state.activeWordIdx = clamped;
  updateWordHighlights();

  const target = computeScrollForWord(clamped);
  state.targetScrollPos = target;
  if (immediateScroll) {
    state.scrollPos = target;
    elScroll.scrollTop = target;
    updateTimeReadout();
  }
  if (state.isPlaying && state.scrollMode === 'voice') {
    api.voiceReset();
    syncVoicePrompt(true);
  }
}

function syncCursorFromScrollPosition() {
  if (!state.wordElements.length) return;
  const eyelineY = elScroll.scrollTop + 16;
  let nearestIdx = 0;
  let nearestDist = Infinity;
  for (let i = 0; i < state.wordElements.length; i += 1) {
    const d = Math.abs(state.wordElements[i].offsetTop - eyelineY);
    if (d < nearestDist) {
      nearestDist = d;
      nearestIdx = i;
    }
  }
  voiceMatcher.setCursor(nearestIdx);
  state.activeWordIdx = nearestIdx;
  updateWordHighlights();
  if (state.isPlaying && state.scrollMode === 'voice') {
    api.voiceReset();
    syncVoicePrompt(true);
  }
}

function voiceScrollLoop() {
  if (!state.isPlaying || state.scrollMode !== 'voice') {
    state.voiceScrollRafId = null;
    return;
  }

  const diff = state.targetScrollPos - state.scrollPos;
  if (Math.abs(diff) > 0.4) {
    // Smooth exponential ease: crisp catch-up on fast speech, buttery glide word-to-word
    const factor = Math.abs(diff) > 120 ? 0.16 : 0.11;
    state.scrollPos += diff * factor;
    elScroll.scrollTop = state.scrollPos;
    updateTimeReadout();
  }

  state.voiceScrollRafId = requestAnimationFrame(voiceScrollLoop);
}

function downsampleTo16kInt16Base64(float32Input, inputSampleRate) {
  const targetRate = 16000;
  let samples;
  if (inputSampleRate === targetRate) {
    samples = float32Input;
  } else {
    const ratio = inputSampleRate / targetRate;
    const newLength = Math.max(1, Math.round(float32Input.length / ratio));
    samples = new Float32Array(newLength);
    for (let i = 0; i < newLength; i += 1) {
      const start = Math.floor(i * ratio);
      const end = Math.min(float32Input.length, Math.floor((i + 1) * ratio));
      let sum = 0;
      let count = 0;
      for (let j = start; j < end; j += 1) {
        sum += float32Input[j];
        count += 1;
      }
      samples[i] = count > 0 ? sum / count : 0;
    }
  }

  const int16 = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i += 1) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    int16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }

  const bytes = new Uint8Array(int16.buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function startVoiceCapture() {
  stopVoiceCapture();
  await api.requestMediaAccess();

  // Reuse Studio mode's active mic stream if available to avoid mic contention
  let stream = null;
  if (state.mediaStream && state.mediaStream.getAudioTracks().length) {
    stream = new MediaStream(state.mediaStream.getAudioTracks());
  } else {
    const audioConstraints = {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    };
    if (selectMic && selectMic.value) {
      audioConstraints.deviceId = { exact: selectMic.value };
    }
    stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints, video: false });
    state.voiceOwnStream = stream;
  }

  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  const ctx = new AudioContextClass();
  const source = ctx.createMediaStreamSource(stream);
  // 4096 samples @ 48kHz ≈ 85ms chunks — low latency, light IPC load
  const processor = ctx.createScriptProcessor(4096, 1, 1);

  processor.onaudioprocess = (event) => {
    if (!state.isPlaying || state.scrollMode !== 'voice') return;
    const input = event.inputBuffer.getChannelData(0);

    // Live mini mic level meter
    let sumSq = 0;
    for (let i = 0; i < input.length; i += 1) {
      sumSq += input[i] * input[i];
    }
    const rms = Math.sqrt(sumSq / input.length);
    const pct = Math.min(100, Math.round(rms * 550));
    voiceMiniFill.style.width = `${pct}%`;

    const b64 = downsampleTo16kInt16Base64(input, ctx.sampleRate);
    api.voiceSendAudio(b64);
  };

  source.connect(processor);
  // Connect to destination with zero-gain so ScriptProcessor fires without audible feedback
  const silentGain = ctx.createGain();
  silentGain.gain.value = 0;
  processor.connect(silentGain);
  silentGain.connect(ctx.destination);

  state.voiceAudioCtx = ctx;
  state.voiceSource = source;
  state.voiceProcessor = processor;
}

function stopVoiceCapture() {
  if (state.voiceScrollRafId) {
    cancelAnimationFrame(state.voiceScrollRafId);
    state.voiceScrollRafId = null;
  }
  if (state.voiceProcessor) {
    try {
      state.voiceProcessor.disconnect();
    } catch {
      // ignore
    }
    state.voiceProcessor = null;
  }
  if (state.voiceSource) {
    try {
      state.voiceSource.disconnect();
    } catch {
      // ignore
    }
    state.voiceSource = null;
  }
  if (state.voiceAudioCtx) {
    state.voiceAudioCtx.close().catch(() => {});
    state.voiceAudioCtx = null;
  }
  if (state.voiceOwnStream) {
    for (const track of state.voiceOwnStream.getTracks()) {
      track.stop();
    }
    state.voiceOwnStream = null;
  }
  voiceMiniFill.style.width = '0%';
}

function handleVoiceEvent(msg) {
  if (!msg || typeof msg !== 'object') return;

  if (msg.type === 'status') {
    state.voiceWorkerState = msg.state;
    if (msg.state === 'loading') {
      state.voiceReady = false;
      if (state.isPlaying && state.scrollMode === 'voice') {
        setVoicePill('loading', `Loading ${msg.model || state.voiceModel}…`, '');
      }
    } else if (msg.state === 'ready') {
      state.voiceReady = true;
      if (state.isPlaying && state.scrollMode === 'voice') {
        setVoicePill('listening', 'Listening — speak naturally', '');
        syncVoicePrompt(true);
      }
    } else if (msg.state === 'error') {
      state.voiceReady = false;
      setVoicePill('error', `Voice error: ${msg.message || 'check mic'}`, '');
      showToast(`VoiceTrack error: ${msg.message || 'unknown'}`);
    }
    return;
  }

  if (!state.isPlaying || state.scrollMode !== 'voice') return;

  if (msg.type === 'activity') {
    if (!msg.speaking && voiceMatcher.state === 'tracking') {
      voiceMatcher.markPaused();
      setVoicePill('paused', 'Paused — waiting for you');
    }
    return;
  }

  if (msg.type === 'transcript' && msg.text) {
    const res = voiceMatcher.processTranscript(msg.text);
    const snippet = msg.text.split(/\s+/).slice(-6).join(' ');

    if (res.matched) {
      state.activeWordIdx = res.cursor;
      updateWordHighlights();
      state.targetScrollPos = computeScrollForWord(res.cursor);
      syncVoicePrompt(false);
      setVoicePill('tracking', 'VoiceTrack · Following', snippet);
    } else if (res.state === 'adlib') {
      setVoicePill('adlib', 'Off-script · Holding place', snippet);
    } else {
      setVoicePill('listening', 'Listening…', snippet);
    }
  }
}

async function startVoiceTracking() {
  state.isPlaying = true;
  state.scrollPos = elScroll.scrollTop;
  state.targetScrollPos = elScroll.scrollTop;
  btnPlay.textContent = '❚❚ Pause';
  btnPlay.classList.add('playing');

  if (state.activeWordIdx < 0 && state.wordElements.length) {
    state.activeWordIdx = voiceMatcher.cursor;
    updateWordHighlights();
  }

  setVoicePill('loading', state.voiceReady ? 'Starting mic…' : `Loading ${state.voiceModel}…`, '');

  try {
    const res = await api.voiceStart({ model: state.voiceModel });
    if (!res || !res.ok) {
      throw new Error(res?.error || 'Could not start voice worker');
    }
    await startVoiceCapture();
    if (res.ready || state.voiceReady) {
      state.voiceReady = true;
      setVoicePill('listening', 'Listening — speak naturally', '');
      syncVoicePrompt(true);
    }
    state.voiceScrollRafId = requestAnimationFrame(voiceScrollLoop);
  } catch (err) {
    pauseScroll();
    setVoicePill('error', 'Mic unavailable', '');
    showToast(`VoiceTrack failed: ${err.message}`);
  }
}

function switchScrollMode(nextMode) {
  if (nextMode !== 'voice' && nextMode !== 'auto') return;
  const wasPlaying = state.isPlaying;
  if (wasPlaying) pauseScroll();
  state.scrollMode = nextMode;
  applyVisualSettings();
  saveState();
  showToast(
    nextMode === 'voice'
      ? 'VoiceTrack ON — prompter follows your speech'
      : `Auto Scroll ON — ${state.wpm} WPM`
  );
  if (wasPlaying) startScroll(true);
}

function formatScriptWithBeatBreaks(text) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const out = [];
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed) {
      if (out.length && out[out.length - 1] !== '') out.push('');
      continue;
    }
    if (trimmed.startsWith('#') || trimmed === '---' || trimmed === '***') {
      if (out.length && out[out.length - 1] !== '') out.push('');
      out.push(trimmed);
      continue;
    }
    // Split dense paragraphs into breathable 1-sentence beats (keeps abbreviations like Dr./Mr. intact)
    const sentences = trimmed
      .replace(/([.!?]["'”]?)\s+(?=[A-Z\[])/g, '$1\n\n')
      .split('\n');
    for (const s of sentences) {
      out.push(s);
    }
    out.push('');
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function startScroll(skipCountdown = false) {
  if (state.isPlaying || state.isCountingDown) return;

  // If already at the bottom, auto-reset to top
  if (elScroll.scrollTop >= getMaxScroll() - 4 && state.wordElements.length) {
    resetScroll();
  }

  const begin = () => {
    if (state.scrollMode === 'voice') {
      startVoiceTracking();
      return;
    }
    state.isPlaying = true;
    state.scrollPos = elScroll.scrollTop;
    state.lastFrameTime = null;
    btnPlay.textContent = '❚❚ Pause';
    btnPlay.classList.add('playing');
    requestAnimationFrame(scrollLoop);
  };

  if (skipCountdown) {
    begin();
  } else {
    runCountdown(begin);
  }
}

function pauseScroll() {
  cancelCountdown();
  state.isPlaying = false;
  state.lastFrameTime = null;
  stopVoiceCapture();
  api.voiceStop().catch(() => {});
  voicePill.classList.add('hidden');
  btnPlay.textContent = state.scrollMode === 'voice' ? '▶ Listen' : '▶ Play';
  btnPlay.classList.remove('playing');
}

function togglePlay() {
  if (state.isPlaying || state.isCountingDown) {
    pauseScroll();
  } else {
    startScroll(false);
  }
}

function resetScroll() {
  pauseScroll();
  state.scrollPos = 0;
  state.targetScrollPos = 0;
  elScroll.scrollTop = 0;
  voiceMatcher.setCursor(0);
  state.activeWordIdx = -1;
  state.lastPromptCursor = -999;
  updateWordHighlights();
  updateTimeReadout();
}

function adjustWpm(delta) {
  state.wpm = Math.min(260, Math.max(60, state.wpm + delta));
  applyVisualSettings();
  saveState();
  showToast(`Speed: ${state.wpm} WPM`);
}

// ---- Toast Helper ----
function showToast(message, actionLabel = null, onAction = null) {
  clearTimeout(toastTimeout);
  elToastMsg.textContent = message;
  if (actionLabel && onAction) {
    elToastAction.textContent = actionLabel;
    elToastAction.classList.remove('hidden');
    elToastAction.onclick = () => {
      onAction();
      elToast.classList.add('hidden');
    };
  } else {
    elToastAction.classList.add('hidden');
    elToastAction.onclick = null;
  }
  elToast.classList.remove('hidden');
  toastTimeout = setTimeout(() => {
    elToast.classList.add('hidden');
  }, actionLabel ? 6500 : 2200);
}

// ---- Workspace Scripts Menu ----
async function refreshWorkspaceScripts() {
  const scripts = await api.listWorkspaceScripts();
  workspaceScriptsList.innerHTML = '';
  if (!scripts || !scripts.length) {
    workspaceScriptsList.innerHTML = '<div class="workspace-empty">No .md/.txt scripts in videos/ yet</div>';
    return;
  }
  for (const item of scripts) {
    const btn = document.createElement('button');
    btn.className = 'menu-item';
    btn.textContent = item.relativePath.replace(/^videos\//, '');
    btn.title = item.relativePath;
    btn.addEventListener('click', async () => {
      scriptsMenu.classList.add('hidden');
      const loaded = await api.readScriptFile(item.fullPath);
      if (loaded) loadScriptContent(loaded.name, loaded.content);
    });
    workspaceScriptsList.appendChild(btn);
  }
}

function loadScriptContent(name, content) {
  state.scriptName = name;
  state.scriptText = content;
  resetScroll();
  renderScript();
  saveState();
  showToast(`Loaded: ${name}`);
}

async function openScriptViaDialog() {
  const loaded = await api.openScriptDialog();
  if (loaded) {
    loadScriptContent(loaded.name, loaded.content);
    if (!editorModal.classList.contains('hidden')) {
      scriptTextarea.value = loaded.content;
      updateEditorMeta();
    }
  }
}

// ---- Script Editor ----
function updateEditorMeta() {
  const words = countSpokenWords(scriptTextarea.value || state.scriptText);
  const est = words ? formatDuration((words / state.wpm) * 60) : '0:00';
  editorWordCount.textContent = `${words} words`;
  editorEstTime.textContent = `Est. ${est} at ${state.wpm} WPM`;
}

function openEditor() {
  pauseScroll();
  scriptTextarea.value = state.scriptText;
  updateEditorMeta();
  editorModal.classList.remove('hidden');
  scriptTextarea.focus();
}

function closeEditor() {
  state.scriptText = scriptTextarea.value;
  renderScript();
  saveState();
  editorModal.classList.add('hidden');
}

// ---- Mode Switching & Studio Webcam ----
async function switchMode(mode) {
  state.mode = mode;
  elApp.classList.toggle('mode-notch', mode === 'notch');
  elApp.classList.toggle('mode-studio', mode === 'studio');
  btnModeNotch.classList.toggle('active', mode === 'notch');
  btnModeStudio.classList.toggle('active', mode === 'studio');
  studioPanel.classList.toggle('hidden', mode !== 'studio');

  await api.setMode(mode);

  if (mode === 'studio') {
    await startWebcam();
  } else {
    if (!state.isRecording) {
      stopWebcam();
    }
  }
  updateTimeReadout();
}

async function populateMediaDevices() {
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const cams = devices.filter((d) => d.kind === 'videoinput');
    const mics = devices.filter((d) => d.kind === 'audioinput');

    const prevCam = selectCamera.value;
    const prevMic = selectMic.value;

    selectCamera.innerHTML = cams
      .map((c, idx) => `<option value="${c.deviceId}">${c.label || `Camera ${idx + 1}`}</option>`)
      .join('');
    selectMic.innerHTML = mics
      .map((m, idx) => `<option value="${m.deviceId}">${m.label || `Microphone ${idx + 1}`}</option>`)
      .join('');

    if (prevCam && cams.some((c) => c.deviceId === prevCam)) selectCamera.value = prevCam;
    if (prevMic && mics.some((m) => m.deviceId === prevMic)) selectMic.value = prevMic;
  } catch {
    // ignore
  }
}

function stopAudioMeter() {
  if (state.meterRafId) {
    cancelAnimationFrame(state.meterRafId);
    state.meterRafId = null;
  }
  if (state.audioCtx) {
    state.audioCtx.close().catch(() => {});
    state.audioCtx = null;
    state.audioAnalyser = null;
  }
  micMeterFill.style.width = '0%';
}

function startAudioMeter(stream) {
  stopAudioMeter();
  if (!stream.getAudioTracks().length) return;
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    const ctx = new AudioContextClass();
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    source.connect(analyser);

    state.audioCtx = ctx;
    state.audioAnalyser = analyser;
    const data = new Uint8Array(analyser.frequencyBinCount);

    const updateMeter = () => {
      if (!state.audioAnalyser) return;
      state.audioAnalyser.getByteTimeDomainData(data);
      let peak = 0;
      for (let i = 0; i < data.length; i += 1) {
        const v = Math.abs((data[i] - 128) / 128);
        if (v > peak) peak = v;
      }
      const pct = Math.min(100, Math.round(peak * 220));
      micMeterFill.style.width = `${pct}%`;
      state.meterRafId = requestAnimationFrame(updateMeter);
    };
    updateMeter();
  } catch {
    // ignore audio meter errors
  }
}

async function startWebcam() {
  webcamStatus.textContent = 'Starting MacBook camera & microphone…';
  webcamStatus.classList.remove('hidden');

  try {
    await api.requestMediaAccess();
    stopWebcam();

    const videoConstraints = {
      width: { ideal: 1920 },
      height: { ideal: 1080 },
      frameRate: { ideal: 30 },
    };
    if (selectCamera.value) {
      videoConstraints.deviceId = { exact: selectCamera.value };
    }

    const audioConstraints = selectMic.value
      ? { deviceId: { exact: selectMic.value } }
      : true;

    const stream = await navigator.mediaDevices.getUserMedia({
      video: videoConstraints,
      audio: audioConstraints,
    });

    state.mediaStream = stream;
    webcamVideo.srcObject = stream;
    webcamStatus.classList.add('hidden');
    await populateMediaDevices();
    startAudioMeter(stream);
  } catch (err) {
    webcamStatus.textContent = `Camera/Mic unavailable: ${err.message}. Check macOS Privacy & Security → Camera & Microphone.`;
    webcamStatus.classList.remove('hidden');
  }
}

function stopWebcam() {
  stopAudioMeter();
  if (state.mediaStream) {
    for (const track of state.mediaStream.getTracks()) {
      track.stop();
    }
    state.mediaStream = null;
  }
  webcamVideo.srcObject = null;
}

function pickSupportedMimeType() {
  const candidates = [
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return '';
}

function startRecordingNow() {
  if (!state.mediaStream) {
    showToast('Camera is not active yet');
    return;
  }

  const mimeType = pickSupportedMimeType();
  state.recordedChunks = [];
  const options = mimeType ? { mimeType, videoBitsPerSecond: 8_000_000 } : {};
  const recorder = new MediaRecorder(state.mediaStream, options);

  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) {
      state.recordedChunks.push(e.data);
    }
  };

  recorder.onstop = async () => {
    clearInterval(state.recTimerInterval);
    recTimer.classList.add('hidden');
    btnRecord.textContent = '● Record';
    btnRecord.classList.remove('recording');
    state.isRecording = false;

    if (!state.recordedChunks.length) return;
    showToast('Saving clip to 01_raw_footage/…');
    const blob = new Blob(state.recordedChunks, { type: recorder.mimeType || 'video/webm' });
    const arrayBuffer = await blob.arrayBuffer();
    const res = await api.saveRecording({
      buffer: new Uint8Array(arrayBuffer),
      mimeType: blob.type,
    });

    if (res && res.ok) {
      state.lastSavedPath = res.savedPath;
      showToast(`Saved: ${res.filename}`, 'Show in Finder', () => {
        api.revealInFinder(res.savedPath);
      });
    } else {
      showToast('Failed to save recording');
    }
  };

  state.mediaRecorder = recorder;
  state.isRecording = true;
  state.recStartTime = Date.now();
  btnRecord.textContent = '■ Stop';
  btnRecord.classList.add('recording');
  recTimer.textContent = '00:00';
  recTimer.classList.remove('hidden');

  state.recTimerInterval = setInterval(() => {
    const elapsed = Math.floor((Date.now() - state.recStartTime) / 1000);
    const m = String(Math.floor(elapsed / 60)).padStart(2, '0');
    const s = String(elapsed % 60).padStart(2, '0');
    recTimer.textContent = `${m}:${s}`;
  }, 250);

  recorder.start(250);

  if (chkSyncScroll.checked) {
    startScroll(true);
  }
}

function toggleRecording() {
  if (state.isRecording) {
    if (chkSyncScroll.checked) pauseScroll();
    if (state.mediaRecorder && state.mediaRecorder.state !== 'inactive') {
      state.mediaRecorder.stop();
    }
    return;
  }

  if (state.isCountingDown) {
    cancelCountdown();
    return;
  }

  runCountdown(() => {
    startRecordingNow();
  });
}

// ---- Event Wiring ----
btnClose.addEventListener('click', () => api.close());
btnMinimize.addEventListener('click', () => api.minimize());

btnModeNotch.addEventListener('click', () => switchMode('notch'));
btnModeStudio.addEventListener('click', () => switchMode('studio'));

btnSnap.addEventListener('click', async () => {
  await api.snapToNotch();
  showToast('Snapped under MacBook webcam');
});

btnQuickTime.addEventListener('click', async () => {
  const res = await api.openQuickTime();
  if (res && res.ok) {
    showToast('QuickTime Movie Recording opened — ⌘⇧Space controls scroll');
  } else {
    showToast('Open QuickTime Player → File → New Movie Recording');
  }
});

btnIphone.addEventListener('click', async () => {
  scriptsMenu.classList.add('hidden');
  settingsPopover.classList.add('hidden');
  iphoneModal.classList.remove('hidden');
  iphoneUrl.textContent = 'Starting HTTPS server…';

  const res = await api.mobileStart();
  if (res && res.ok) {
    btnIphone.classList.add('active');
    iphoneUrl.textContent = res.url;
    iphoneQr.innerHTML = res.qrSvg || '';
    iphoneClientStatus.textContent =
      res.clientCount > 0 ? `● ${res.clientCount} iPhone connected` : 'Waiting for iPhone…';
    api.mobileSyncScript({ name: state.scriptName, text: state.scriptText });
  } else {
    iphoneUrl.textContent = `Error: ${res?.error || 'Could not start server'}`;
  }
});

iphoneClose.addEventListener('click', () => {
  iphoneModal.classList.add('hidden');
});

iphoneStop.addEventListener('click', async () => {
  await api.mobileStop();
  btnIphone.classList.remove('active');
  btnIphone.textContent = '📱 iPhone';
  iphoneModal.classList.add('hidden');
  showToast('iPhone companion server stopped');
});

api.onMobileClients((count) => {
  if (count > 0) {
    btnIphone.textContent = `📱 iPhone (${count})`;
    iphoneClientStatus.textContent = `● ${count} iPhone connected`;
  } else {
    btnIphone.textContent = '📱 iPhone';
    iphoneClientStatus.textContent = 'Waiting for iPhone…';
  }
});

btnScripts.addEventListener('click', async (e) => {
  e.stopPropagation();
  settingsPopover.classList.add('hidden');
  const willShow = scriptsMenu.classList.contains('hidden');
  scriptsMenu.classList.toggle('hidden');
  if (willShow) await refreshWorkspaceScripts();
});

menuOpenFile.addEventListener('click', () => {
  scriptsMenu.classList.add('hidden');
  openScriptViaDialog();
});

menuEditScript.addEventListener('click', () => {
  scriptsMenu.classList.add('hidden');
  openEditor();
});

btnPin.addEventListener('click', async () => {
  state.alwaysOnTop = !state.alwaysOnTop;
  await api.setAlwaysOnTop(state.alwaysOnTop);
  btnPin.classList.toggle('active', state.alwaysOnTop);
  showToast(state.alwaysOnTop ? 'Pinned above all windows' : 'Unpinned');
});

btnStealth.addEventListener('click', async () => {
  state.stealth = !state.stealth;
  await api.setContentProtection(state.stealth);
  btnStealth.classList.toggle('active', state.stealth);
  showToast(state.stealth ? 'Hidden from screen recordings' : 'Visible in screen recordings');
});

btnSettings.addEventListener('click', (e) => {
  e.stopPropagation();
  scriptsMenu.classList.add('hidden');
  settingsPopover.classList.toggle('hidden');
});

document.addEventListener('click', (e) => {
  if (!scriptsMenu.contains(e.target) && e.target !== btnScripts) {
    scriptsMenu.classList.add('hidden');
  }
  if (!settingsPopover.contains(e.target) && e.target !== btnSettings) {
    settingsPopover.classList.add('hidden');
  }
});

btnPlay.addEventListener('click', togglePlay);
btnScrollVoice.addEventListener('click', () => switchScrollMode('voice'));
btnScrollAuto.addEventListener('click', () => switchScrollMode('auto'));
btnReset.addEventListener('click', resetScroll);
btnEdit.addEventListener('click', openEditor);

elStage.addEventListener('click', (e) => {
  const wordEl = e.target.closest('.word');
  if (wordEl && wordEl.dataset.idx !== undefined) {
    const idx = Number(wordEl.dataset.idx);
    if (!Number.isNaN(idx)) {
      jumpToWord(idx, true);
      showToast(`Jumped to word ${idx + 1} / ${state.wordCount}`);
      return;
    }
  }
  togglePlay();
});

// Allow smooth manual wheel/trackpad scrolling anytime
let wheelSyncTimer = null;
elScroll.addEventListener(
  'wheel',
  () => {
    state.scrollPos = elScroll.scrollTop;
    state.targetScrollPos = elScroll.scrollTop;
    updateTimeReadout();
    clearTimeout(wheelSyncTimer);
    wheelSyncTimer = setTimeout(() => {
      if (state.scrollMode === 'voice') {
        syncCursorFromScrollPosition();
      }
    }, 180);
  },
  { passive: true }
);

elScroll.addEventListener('scroll', () => {
  if (!state.isPlaying) {
    state.scrollPos = elScroll.scrollTop;
    state.targetScrollPos = elScroll.scrollTop;
    updateTimeReadout();
  }
});

elProgressTrack.addEventListener('click', (e) => {
  const rect = elProgressTrack.getBoundingClientRect();
  const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
  state.scrollPos = ratio * getMaxScroll();
  state.targetScrollPos = state.scrollPos;
  elScroll.scrollTop = state.scrollPos;
  updateTimeReadout();
  if (state.scrollMode === 'voice') {
    syncCursorFromScrollPosition();
  }
});

// Sliders
sliderWpm.addEventListener('input', () => {
  state.wpm = Number(sliderWpm.value);
  applyVisualSettings();
  saveState();
});

sliderSize.addEventListener('input', () => {
  state.fontSize = Number(sliderSize.value);
  applyVisualSettings();
  saveState();
});

sliderWidth.addEventListener('input', () => {
  state.columnWidth = Number(sliderWidth.value);
  applyVisualSettings();
  saveState();
});

sliderOpacity.addEventListener('input', () => {
  state.opacity = Number(sliderOpacity.value);
  applyVisualSettings();
  saveState();
});

chkCountdown.addEventListener('change', () => {
  state.countdownEnabled = chkCountdown.checked;
  saveState();
});

chkMirrorText.addEventListener('change', () => {
  state.mirrorText = chkMirrorText.checked;
  applyVisualSettings();
  saveState();
});

selectLeading.addEventListener('change', () => {
  state.lineHeight = Number(selectLeading.value);
  applyVisualSettings();
  saveState();
});

selectVoiceModel.addEventListener('change', () => {
  state.voiceModel = selectVoiceModel.value;
  state.voiceReady = false;
  saveState();
  if (state.isPlaying && state.scrollMode === 'voice') {
    pauseScroll();
    startScroll(true);
  } else {
    showToast(`VoiceTrack model set to ${state.voiceModel}`);
  }
});

chkDimSpoken.addEventListener('change', () => {
  state.dimSpoken = chkDimSpoken.checked;
  applyVisualSettings();
  saveState();
});

chkShowHeard.addEventListener('change', () => {
  state.showHeard = chkShowHeard.checked;
  if (!state.showHeard) voiceHeardText.textContent = '';
  saveState();
});

chkBeatBreaks.addEventListener('change', () => {
  state.beatBreaks = chkBeatBreaks.checked;
  applyVisualSettings();
  saveState();
});

// Studio controls
selectCamera.addEventListener('change', () => startWebcam());
selectMic.addEventListener('change', () => startWebcam());

selectGuide.addEventListener('change', () => {
  const val = selectGuide.value;
  guideShorts.classList.toggle('hidden', val !== 'shorts');
  guideThirds.classList.toggle('hidden', val !== 'thirds');
});

chkMirrorCam.addEventListener('change', () => {
  webcamVideo.classList.toggle('mirrored', chkMirrorCam.checked);
});

btnRecord.addEventListener('click', toggleRecording);

// Editor modal
editorBeatBreaks.addEventListener('click', () => {
  scriptTextarea.value = formatScriptWithBeatBreaks(scriptTextarea.value);
  updateEditorMeta();
  showToast('Added breathing breaks between sentences');
});
editorOpenFile.addEventListener('click', openScriptViaDialog);
editorClose.addEventListener('click', closeEditor);
scriptTextarea.addEventListener('input', updateEditorMeta);

// Drag & Drop .md / .txt scripts onto the window
window.addEventListener('dragover', (e) => {
  e.preventDefault();
  elDropOverlay.classList.remove('hidden');
});

window.addEventListener('dragleave', (e) => {
  if (e.relatedTarget === null) {
    elDropOverlay.classList.add('hidden');
  }
});

window.addEventListener('drop', (e) => {
  e.preventDefault();
  elDropOverlay.classList.add('hidden');
  const file = e.dataTransfer?.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    if (typeof reader.result === 'string') {
      loadScriptContent(file.name, reader.result);
    }
  };
  reader.readAsText(file);
});

// Local keyboard shortcuts (when focused and not editing script)
window.addEventListener('keydown', (e) => {
  if (!editorModal.classList.contains('hidden')) {
    if (e.key === 'Escape') closeEditor();
    return;
  }
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA') {
    return;
  }

  if (e.code === 'Space') {
    e.preventDefault();
    togglePlay();
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    adjustWpm(10);
  } else if (e.key === 'ArrowDown') {
    e.preventDefault();
    adjustWpm(-10);
  } else if (e.key === 'r' || e.key === 'R') {
    e.preventDefault();
    resetScroll();
  } else if (e.key === 'v' || e.key === 'V') {
    e.preventDefault();
    switchScrollMode(state.scrollMode === 'voice' ? 'auto' : 'voice');
  } else if (e.key === ']') {
    state.fontSize = Math.min(60, state.fontSize + 2);
    applyVisualSettings();
    saveState();
  } else if (e.key === '[') {
    state.fontSize = Math.max(20, state.fontSize - 2);
    applyVisualSettings();
    saveState();
  } else if (e.key === 'Escape') {
    pauseScroll();
    settingsPopover.classList.add('hidden');
    scriptsMenu.classList.add('hidden');
  }
});

// Global hotkeys from Electron main process (work even while QuickTime has focus)
api.onHotkey((action) => {
  if (action === 'toggle-play') togglePlay();
  else if (action === 'toggle-voice') switchScrollMode(state.scrollMode === 'voice' ? 'auto' : 'voice');
  else if (action === 'speed-up') adjustWpm(10);
  else if (action === 'speed-down') adjustWpm(-10);
  else if (action === 'reset') resetScroll();
});

// VoiceTrack worker events
api.onVoiceEvent(handleVoiceEvent);

// ---- Boot ----
loadSavedState();
applyVisualSettings();
renderScript();

if (api && typeof api.getInitialScript === 'function') {
  api
    .getInitialScript()
    .then((res) => {
      if (res && res.ok && typeof res.content === 'string') {
        loadScriptContent(res.name || 'SCRIPT.md', res.content);
      }
    })
    .catch(() => {});
}

// Pre-warm VoiceTrack model quietly in background so first Listen click is instant
if (state.scrollMode === 'voice') {
  api.voiceStart({ model: state.voiceModel }).catch(() => {});
}
