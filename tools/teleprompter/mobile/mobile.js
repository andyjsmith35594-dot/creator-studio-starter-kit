(function () {
  const { VoiceScriptMatcher } = window.VoiceMatcher;
  const matcher = new VoiceScriptMatcher();

  const STORAGE_KEY = 'bfp_mobile_teleprompter_v1';
  const DEFAULT_SCRIPT = `# VOICETRACK ON IPHONE
Tap Listen below and start speaking naturally. [PAUSE]

This prompter follows your voice at your exact pace.

Slow down to let a point land, or go off-script for an ad-lib, and it holds your place until you jump right back in. [SMILE]`;

  const state = {
    viewMode: 'prompter', // 'prompter' | 'camera'
    scrollMode: 'voice', // 'voice' | 'auto'
    voiceEngine: 'mac', // 'mac' | 'safari'
    scriptName: 'Welcome Script',
    scriptText: DEFAULT_SCRIPT,
    wpm: 145,
    fontSize: 30,
    opacity: 68,
    countdown: true,
    dimSpoken: true,
    showHeard: true,
    mirrorText: false,
    isPlaying: false,
    isCountingDown: false,
    scrollPos: 0,
    targetScrollPos: 0,
    lastFrameTime: null,
    wordElements: [],
    activeWordIdx: -1,
    lastPromptCursor: -999,
    // WebSocket to Mac
    ws: null,
    wsConnected: false,
    // Audio / Voice capture
    audioCtx: null,
    processor: null,
    source: null,
    ownAudioStream: null,
    safariRec: null,
    voiceRafId: null,
    wakeLock: null,
    // Camera / Recording
    camStream: null,
    recorder: null,
    recordedChunks: [],
    lastBlob: null,
    isRecording: false,
    recStart: 0,
    recTimer: null,
  };

  // DOM refs
  const elApp = document.getElementById('app');
  const camVideo = document.getElementById('cam-video');
  const tabPrompter = document.getElementById('tab-prompter');
  const tabCamera = document.getElementById('tab-camera');
  const btnScripts = document.getElementById('btn-scripts');
  const btnSettings = document.getElementById('btn-settings');

  const scrollBox = document.getElementById('scroll-box');
  const scriptEl = document.getElementById('script-text');
  const voicePill = document.getElementById('voice-pill');
  const voiceStatus = document.getElementById('voice-status');
  const voiceHeard = document.getElementById('voice-heard');
  const countdownEl = document.getElementById('countdown');
  const countdownNum = document.getElementById('countdown-num');
  const progressFill = document.getElementById('progress-fill');

  const btnModeVoice = document.getElementById('mode-voice');
  const btnModeAuto = document.getElementById('mode-auto');
  const micMeter = document.getElementById('mic-meter');
  const micFill = document.getElementById('mic-fill');
  const wpmWrap = document.getElementById('wpm-wrap');
  const sliderWpm = document.getElementById('slider-wpm');
  const valWpm = document.getElementById('val-wpm');
  const connBadge = document.getElementById('conn-badge');

  const btnReset = document.getElementById('btn-reset');
  const btnListen = document.getElementById('btn-listen');
  const btnRecord = document.getElementById('btn-record');
  const recTimer = document.getElementById('rec-timer');

  // Sheets
  const sheetScripts = document.getElementById('sheet-scripts');
  const closeScripts = document.getElementById('close-scripts');
  const workspaceList = document.getElementById('workspace-list');
  const scriptEditor = document.getElementById('script-editor');
  const btnBeatBreaks = document.getElementById('btn-beat-breaks');

  const sheetSettings = document.getElementById('sheet-settings');
  const closeSettings = document.getElementById('close-settings');
  const selEngine = document.getElementById('sel-engine');
  const sliderSize = document.getElementById('slider-size');
  const valSize = document.getElementById('val-size');
  const sliderOpacity = document.getElementById('slider-opacity');
  const valOpacity = document.getElementById('val-opacity');
  const chkCountdown = document.getElementById('chk-countdown');
  const chkDim = document.getElementById('chk-dim');
  const chkHeard = document.getElementById('chk-heard');
  const chkMirror = document.getElementById('chk-mirror');

  const sheetSave = document.getElementById('sheet-save');
  const closeSave = document.getElementById('close-save');
  const saveInfo = document.getElementById('save-info');
  const btnSaveMac = document.getElementById('btn-save-mac');
  const btnSavePhone = document.getElementById('btn-save-phone');

  const toastEl = document.getElementById('toast');
  let toastTimer = null;

  function showToast(msg) {
    clearTimeout(toastTimer);
    toastEl.textContent = msg;
    toastEl.classList.remove('hidden');
    toastTimer = setTimeout(() => toastEl.classList.add('hidden'), 2600);
  }

  function loadPrefs() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
      if (typeof saved.wpm === 'number') state.wpm = saved.wpm;
      if (typeof saved.fontSize === 'number') state.fontSize = saved.fontSize;
      if (typeof saved.opacity === 'number') state.opacity = saved.opacity;
      if (typeof saved.countdown === 'boolean') state.countdown = saved.countdown;
      if (typeof saved.dimSpoken === 'boolean') state.dimSpoken = saved.dimSpoken;
      if (typeof saved.showHeard === 'boolean') state.showHeard = saved.showHeard;
      if (typeof saved.mirrorText === 'boolean') state.mirrorText = saved.mirrorText;
      if (saved.voiceEngine === 'mac' || saved.voiceEngine === 'safari') state.voiceEngine = saved.voiceEngine;
    } catch {
      // ignore
    }
  }

  function savePrefs() {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          wpm: state.wpm,
          fontSize: state.fontSize,
          opacity: state.opacity,
          countdown: state.countdown,
          dimSpoken: state.dimSpoken,
          showHeard: state.showHeard,
          mirrorText: state.mirrorText,
          voiceEngine: state.voiceEngine,
        })
      );
    } catch {
      // ignore
    }
  }

  function applySettings() {
    document.documentElement.style.setProperty('--font-size', `${state.fontSize}px`);
    document.documentElement.style.setProperty('--stage-opacity', String(state.opacity / 100));
    scriptEl.classList.toggle('dim-spoken', state.dimSpoken);
    scriptEl.classList.toggle('mirrored', state.mirrorText);

    const isVoice = state.scrollMode === 'voice';
    btnModeVoice.classList.toggle('active', isVoice);
    btnModeAuto.classList.toggle('active', !isVoice);
    micMeter.classList.toggle('hidden', !isVoice);
    wpmWrap.classList.toggle('hidden', isVoice);

    if (!state.isPlaying) {
      btnListen.textContent = isVoice ? '▶ Listen' : '▶ Play';
    }

    sliderWpm.value = state.wpm;
    valWpm.textContent = state.wpm;
    sliderSize.value = state.fontSize;
    valSize.textContent = state.fontSize;
    sliderOpacity.value = state.opacity;
    valOpacity.textContent = state.opacity;
    selEngine.value = state.voiceEngine;
    chkCountdown.checked = state.countdown;
    chkDim.checked = state.dimSpoken;
    chkHeard.checked = state.showHeard;
    chkMirror.checked = state.mirrorText;
  }

  function escapeHtml(str) {
    return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function renderScript() {
    const lines = state.scriptText.replace(/\r\n/g, '\n').split('\n');
    const blocks = [];
    const spokenWords = [];
    let para = [];

    const renderInline = (text) => {
      const stripped = text.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/\*([^*]+)\*/g, '$1');
      const parts = stripped.split(/(\[[^\]]+\])/g);
      let out = '';
      for (const part of parts) {
        if (!part) continue;
        if (part.startsWith('[') && part.endsWith(']')) {
          out += `<span class="cue-tag">${escapeHtml(part.slice(1, -1))}</span>`;
        } else {
          const toks = part.split(/(\s+)/);
          for (const tok of toks) {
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

    const flush = () => {
      if (!para.length) return;
      blocks.push(`<p>${renderInline(para.join(' '))}</p>`);
      para = [];
    };

    for (const raw of lines) {
      const line = raw.trim();
      if (!line) {
        flush();
      } else if (line.startsWith('#')) {
        flush();
        blocks.push(`<div class="section-heading">${escapeHtml(line.replace(/^#+\s*/, ''))}</div>`);
      } else if (line === '---' || line === '***') {
        flush();
      } else {
        para.push(line);
      }
    }
    flush();

    scriptEl.innerHTML = blocks.join('') || '<p>Open Scripts to load or paste your script…</p>';
    state.wordElements = Array.from(scriptEl.querySelectorAll('.word'));
    matcher.setScriptWords(spokenWords);
    state.activeWordIdx = -1;
    state.lastPromptCursor = -999;
    updateWordHighlights();
    updateProgress();
  }

  function getMaxScroll() {
    return Math.max(1, scrollBox.scrollHeight - scrollBox.clientHeight);
  }

  function updateProgress() {
    const ratio = Math.min(1, Math.max(0, scrollBox.scrollTop / getMaxScroll()));
    progressFill.style.width = `${(ratio * 100).toFixed(1)}%`;
  }

  function updateWordHighlights() {
    const active = state.activeWordIdx;
    for (let i = 0; i < state.wordElements.length; i += 1) {
      const el = state.wordElements[i];
      el.classList.toggle('spoken', active >= 0 && i < active);
      el.classList.toggle('active-word', i === active);
    }
  }

  function computeScrollForWord(idx) {
    const el = state.wordElements[idx];
    if (!el) return 0;
    const eyelineOffset = (scrollBox.clientHeight || 220) * 0.24;
    return Math.max(0, Math.min(getMaxScroll(), el.offsetTop - eyelineOffset));
  }

  function setVoicePill(kind, text, heard = null) {
    voicePill.className = `voice-pill state-${kind}`;
    voiceStatus.textContent = text;
    if (heard !== null) {
      voiceHeard.textContent = state.showHeard && heard ? `“${heard}”` : '';
    }
    voicePill.classList.remove('hidden');
  }

  function wsSend(payload) {
    if (state.ws && state.ws.readyState === WebSocket.OPEN) {
      state.ws.send(JSON.stringify(payload));
    }
  }

  function syncMacPrompt(force = false) {
    if (!state.isPlaying || state.scrollMode !== 'voice' || state.voiceEngine !== 'mac') return;
    if (force || Math.abs(matcher.cursor - state.lastPromptCursor) >= 5) {
      state.lastPromptCursor = matcher.cursor;
      wsSend({ type: 'voice:prompt', text: matcher.getPromptContext(5, 40) });
    }
  }

  function jumpToWord(idx, immediate = true) {
    if (!state.wordElements.length) return;
    const clamped = Math.max(0, Math.min(state.wordElements.length - 1, idx));
    matcher.setCursor(clamped);
    state.activeWordIdx = clamped;
    updateWordHighlights();
    const target = computeScrollForWord(clamped);
    state.targetScrollPos = target;
    if (immediate) {
      state.scrollPos = target;
      scrollBox.scrollTop = target;
      updateProgress();
    }
    if (state.isPlaying && state.scrollMode === 'voice' && state.voiceEngine === 'mac') {
      wsSend({ type: 'voice:reset' });
      syncMacPrompt(true);
    }
  }

  function handleTranscriptText(text) {
    const res = matcher.processTranscript(text);
    const snippet = text.split(/\s+/).slice(-5).join(' ');
    if (res.matched) {
      state.activeWordIdx = res.cursor;
      updateWordHighlights();
      state.targetScrollPos = computeScrollForWord(res.cursor);
      syncMacPrompt(false);
      setVoicePill('tracking', 'Following', snippet);
    } else if (res.state === 'adlib') {
      setVoicePill('adlib', 'Off-script · Holding', snippet);
    } else {
      setVoicePill('listening', 'Listening…', snippet);
    }
  }

  // ---- WebSocket to Mac Companion ----
  function connectWebSocket() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${location.host}/ws`);
    state.ws = ws;

    ws.onopen = () => {
      state.wsConnected = true;
      connBadge.textContent = '● Mac Linked';
      connBadge.classList.add('ok');
    };

    ws.onclose = () => {
      state.wsConnected = false;
      connBadge.textContent = 'Reconnecting…';
      connBadge.classList.remove('ok');
      setTimeout(connectWebSocket, 1800);
    };

    ws.onmessage = (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }

      if (msg.type === 'script:sync' && typeof msg.text === 'string' && msg.text.trim()) {
        if (!state.isPlaying && msg.text !== state.scriptText) {
          state.scriptName = msg.name || 'Mac Script';
          state.scriptText = msg.text;
          renderScript();
          showToast(`Synced: ${state.scriptName}`);
        }
      } else if (msg.type === 'voice:event' && msg.payload) {
        const ev = msg.payload;
        if (ev.type === 'status') {
          if (ev.state === 'ready' && state.isPlaying && state.scrollMode === 'voice') {
            setVoicePill('listening', 'Listening', '');
            syncMacPrompt(true);
          } else if (ev.state === 'loading' && state.isPlaying) {
            setVoicePill('loading', 'Loading Whisper…', '');
          } else if (ev.state === 'error') {
            setVoicePill('error', ev.message || 'Voice error', '');
          }
        } else if (ev.type === 'activity' && state.isPlaying && state.scrollMode === 'voice') {
          if (!ev.speaking && matcher.state === 'tracking') {
            matcher.markPaused();
            setVoicePill('paused', 'Paused — waiting');
          }
        } else if (ev.type === 'transcript' && ev.text && state.isPlaying && state.scrollMode === 'voice') {
          handleTranscriptText(ev.text);
        }
      }
    };
  }

  // ---- Audio Downsampling for Mac VoiceTrack ----
  function downsampleTo16kInt16Base64(input, inputRate) {
    const targetRate = 16000;
    let samples;
    if (inputRate === targetRate) {
      samples = input;
    } else {
      const ratio = inputRate / targetRate;
      const newLen = Math.max(1, Math.round(input.length / ratio));
      samples = new Float32Array(newLen);
      for (let i = 0; i < newLen; i += 1) {
        const start = Math.floor(i * ratio);
        const end = Math.min(input.length, Math.floor((i + 1) * ratio));
        let sum = 0;
        let count = 0;
        for (let j = start; j < end; j += 1) {
          sum += input[j];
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

  async function startMacVoiceCapture() {
    stopVoiceCapture();
    let stream = null;
    if (state.camStream && state.camStream.getAudioTracks().length) {
      stream = new MediaStream(state.camStream.getAudioTracks());
    } else {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
      state.ownAudioStream = stream;
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const ctx = new AudioCtx();
    if (ctx.state === 'suspended') await ctx.resume();

    const source = ctx.createMediaStreamSource(stream);
    const processor = ctx.createScriptProcessor(4096, 1, 1);

    processor.onaudioprocess = (e) => {
      if (!state.isPlaying || state.scrollMode !== 'voice' || state.voiceEngine !== 'mac') return;
      const input = e.inputBuffer.getChannelData(0);
      let sumSq = 0;
      for (let i = 0; i < input.length; i += 1) sumSq += input[i] * input[i];
      const rms = Math.sqrt(sumSq / input.length);
      micFill.style.width = `${Math.min(100, Math.round(rms * 520))}%`;
      wsSend({ type: 'voice:audio', pcm16: downsampleTo16kInt16Base64(input, ctx.sampleRate) });
    };

    source.connect(processor);
    const silent = ctx.createGain();
    silent.gain.value = 0;
    processor.connect(silent);
    silent.connect(ctx.destination);

    state.audioCtx = ctx;
    state.source = source;
    state.processor = processor;

    wsSend({ type: 'voice:start', model: 'tiny.en' });
    syncMacPrompt(true);
  }

  function startSafariSpeech() {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      showToast('Safari Speech unavailable — using Mac Whisper');
      state.voiceEngine = 'mac';
      applySettings();
      return startMacVoiceCapture();
    }

    const rec = new SpeechRec();
    rec.lang = 'en-US';
    rec.continuous = true;
    rec.interimResults = true;

    rec.onstart = () => setVoicePill('listening', 'Safari Listening', '');
    rec.onresult = (event) => {
      if (!state.isPlaying) return;
      let text = '';
      for (let i = Math.max(0, event.results.length - 3); i < event.results.length; i += 1) {
        text += ' ' + event.results[i][0].transcript;
      }
      if (text.trim()) handleTranscriptText(text.trim());
    };
    rec.onerror = (e) => {
      if (e.error !== 'no-speech') setVoicePill('error', `Speech: ${e.error}`, '');
    };
    rec.onend = () => {
      if (state.isPlaying && state.scrollMode === 'voice' && state.voiceEngine === 'safari') {
        try {
          rec.start();
        } catch {
          // ignore
        }
      }
    };

    state.safariRec = rec;
    rec.start();
  }

  function stopVoiceCapture() {
    if (state.voiceRafId) {
      cancelAnimationFrame(state.voiceRafId);
      state.voiceRafId = null;
    }
    if (state.safariRec) {
      try {
        state.safariRec.stop();
      } catch {
        // ignore
      }
      state.safariRec = null;
    }
    if (state.processor) {
      try {
        state.processor.disconnect();
      } catch {}
      state.processor = null;
    }
    if (state.source) {
      try {
        state.source.disconnect();
      } catch {}
      state.source = null;
    }
    if (state.audioCtx) {
      state.audioCtx.close().catch(() => {});
      state.audioCtx = null;
    }
    if (state.ownAudioStream) {
      for (const t of state.ownAudioStream.getTracks()) t.stop();
      state.ownAudioStream = null;
    }
    micFill.style.width = '0%';
  }

  function voiceScrollLoop() {
    if (!state.isPlaying || state.scrollMode !== 'voice') {
      state.voiceRafId = null;
      return;
    }
    const diff = state.targetScrollPos - state.scrollPos;
    if (Math.abs(diff) > 0.4) {
      const factor = Math.abs(diff) > 120 ? 0.16 : 0.11;
      state.scrollPos += diff * factor;
      scrollBox.scrollTop = state.scrollPos;
      updateProgress();
    }
    state.voiceRafId = requestAnimationFrame(voiceScrollLoop);
  }

  function autoScrollLoop(ts) {
    if (!state.isPlaying || state.scrollMode !== 'auto') {
      state.lastFrameTime = null;
      return;
    }
    if (state.lastFrameTime === null) state.lastFrameTime = ts;
    const dt = Math.min(0.1, (ts - state.lastFrameTime) / 1000);
    state.lastFrameTime = ts;

    const maxScroll = getMaxScroll();
    const totalSec = Math.max(4, ((state.wordElements.length || 60) / state.wpm) * 60);
    state.scrollPos += (maxScroll / totalSec) * dt;
    if (state.scrollPos >= maxScroll) {
      state.scrollPos = maxScroll;
      scrollBox.scrollTop = maxScroll;
      updateProgress();
      pauseAll();
      return;
    }
    scrollBox.scrollTop = state.scrollPos;
    updateProgress();
    requestAnimationFrame(autoScrollLoop);
  }

  async function requestWakeLock() {
    try {
      if ('wakeLock' in navigator) {
        state.wakeLock = await navigator.wakeLock.request('screen');
      }
    } catch {
      // ignore on unsupported iOS versions
    }
  }

  function releaseWakeLock() {
    if (state.wakeLock) {
      state.wakeLock.release().catch(() => {});
      state.wakeLock = null;
    }
  }

  function runCountdown(onDone) {
    if (!state.countdown) {
      onDone();
      return;
    }
    state.isCountingDown = true;
    let n = 3;
    countdownNum.textContent = String(n);
    countdownEl.classList.remove('hidden');
    const step = () => {
      if (!state.isCountingDown) return;
      n -= 1;
      if (n <= 0) {
        state.isCountingDown = false;
        countdownEl.classList.add('hidden');
        onDone();
      } else {
        countdownNum.textContent = String(n);
        setTimeout(step, 750);
      }
    };
    setTimeout(step, 750);
  }

  async function startPlayback(skipCountdown = false) {
    if (state.isPlaying || state.isCountingDown) return;

    const begin = async () => {
      state.isPlaying = true;
      state.scrollPos = scrollBox.scrollTop;
      state.targetScrollPos = scrollBox.scrollTop;
      btnListen.textContent = '❚❚ Pause';
      btnListen.classList.add('playing');
      requestWakeLock();

      if (state.scrollMode === 'auto') {
        requestAnimationFrame(autoScrollLoop);
        return;
      }

      if (state.activeWordIdx < 0 && state.wordElements.length) {
        state.activeWordIdx = matcher.cursor;
        updateWordHighlights();
      }

      try {
        if (state.voiceEngine === 'safari' && state.viewMode !== 'camera') {
          startSafariSpeech();
        } else {
          setVoicePill('loading', 'Starting mic…', '');
          await startMacVoiceCapture();
          setVoicePill('listening', 'Listening', '');
        }
        state.voiceRafId = requestAnimationFrame(voiceScrollLoop);
      } catch (err) {
        pauseAll();
        showToast(`Mic error: ${err.message}`);
      }
    };

    if (skipCountdown) {
      begin();
    } else {
      runCountdown(begin);
    }
  }

  function pauseAll() {
    state.isCountingDown = false;
    countdownEl.classList.add('hidden');
    state.isPlaying = false;
    state.lastFrameTime = null;
    stopVoiceCapture();
    wsSend({ type: 'voice:stop' });
    voicePill.classList.add('hidden');
    releaseWakeLock();
    btnListen.textContent = state.scrollMode === 'voice' ? '▶ Listen' : '▶ Play';
    btnListen.classList.remove('playing');
  }

  function resetAll() {
    pauseAll();
    state.scrollPos = 0;
    state.targetScrollPos = 0;
    scrollBox.scrollTop = 0;
    matcher.setCursor(0);
    state.activeWordIdx = -1;
    state.lastPromptCursor = -999;
    updateWordHighlights();
    updateProgress();
  }

  // ---- iPhone Front Camera Mode ----
  async function startCamera() {
    try {
      stopCamera();
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      state.camStream = stream;
      camVideo.srcObject = stream;
      camVideo.classList.remove('hidden');
    } catch (err) {
      showToast(`Camera unavailable: ${err.message}`);
      setViewMode('prompter');
    }
  }

  function stopCamera() {
    if (state.camStream) {
      for (const t of state.camStream.getTracks()) t.stop();
      state.camStream = null;
    }
    camVideo.srcObject = null;
    camVideo.classList.add('hidden');
  }

  async function setViewMode(mode) {
    state.viewMode = mode;
    elApp.classList.toggle('mode-prompter', mode === 'prompter');
    elApp.classList.toggle('mode-camera', mode === 'camera');
    tabPrompter.classList.toggle('active', mode === 'prompter');
    tabCamera.classList.toggle('active', mode === 'camera');
    btnRecord.classList.toggle('hidden', mode !== 'camera');

    if (mode === 'camera') {
      await startCamera();
    } else if (!state.isRecording) {
      stopCamera();
    }
  }

  function toggleRecord() {
    if (state.isRecording) {
      pauseAll();
      if (state.recorder && state.recorder.state !== 'inactive') {
        state.recorder.stop();
      }
      return;
    }
    if (!state.camStream) {
      showToast('Starting camera first…');
      return;
    }

    runCountdown(() => {
      const mimes = ['video/mp4', 'video/webm;codecs=vp8,opus', 'video/webm'];
      const mimeType = mimes.find((m) => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || '';
      state.recordedChunks = [];
      const rec = new MediaRecorder(state.camStream, mimeType ? { mimeType } : {});

      rec.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) state.recordedChunks.push(e.data);
      };

      rec.onstop = () => {
        clearInterval(state.recTimer);
        state.isRecording = false;
        btnRecord.textContent = '● Rec';
        btnRecord.classList.remove('recording');
        recTimer.classList.add('hidden');

        if (!state.recordedChunks.length) return;
        const blob = new Blob(state.recordedChunks, { type: rec.mimeType || 'video/mp4' });
        state.lastBlob = blob;
        const mb = (blob.size / (1024 * 1024)).toFixed(1);
        saveInfo.textContent = `Recorded ${mb} MB clip. Send directly to your Mac's 01_raw_footage/ folder or save on your iPhone.`;
        sheetSave.classList.remove('hidden');
      };

      state.recorder = rec;
      state.isRecording = true;
      state.recStart = Date.now();
      btnRecord.textContent = '■ Stop';
      btnRecord.classList.add('recording');
      recTimer.textContent = '00:00';
      recTimer.classList.remove('hidden');

      state.recTimer = setInterval(() => {
        const s = Math.floor((Date.now() - state.recStart) / 1000);
        recTimer.textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
      }, 250);

      rec.start(250);
      startPlayback(true);
    });
  }

  // ---- Workspace Script Sync ----
  async function loadInitialState() {
    try {
      const res = await fetch('/api/state');
      const data = await res.json();
      if (data.scriptText && data.scriptText.trim()) {
        state.scriptName = data.scriptName || 'Mac Script';
        state.scriptText = data.scriptText;
        renderScript();
      }
      renderWorkspaceList(data.scripts || []);
    } catch {
      renderScript();
    }
  }

  function renderWorkspaceList(scripts) {
    workspaceList.innerHTML = '';
    if (!scripts.length) {
      workspaceList.innerHTML = '<span style="font-size:12px;color:#9ca3af">No scripts in videos/ yet</span>';
      return;
    }
    for (const s of scripts) {
      const btn = document.createElement('button');
      btn.className = 'ws-item';
      btn.textContent = s.relativePath.replace(/^videos\//, '');
      btn.addEventListener('click', async () => {
        const res = await fetch(`/api/script?path=${encodeURIComponent(s.relativePath)}`);
        const data = await res.json();
        if (data.content) {
          state.scriptName = data.name;
          state.scriptText = data.content;
          scriptEditor.value = data.content;
          resetAll();
          renderScript();
          showToast(`Loaded: ${data.name}`);
        }
      });
      workspaceList.appendChild(btn);
    }
  }

  // ---- Event Wiring ----
  tabPrompter.addEventListener('click', () => setViewMode('prompter'));
  tabCamera.addEventListener('click', () => setViewMode('camera'));

  btnListen.addEventListener('click', () => {
    if (state.isPlaying || state.isCountingDown) pauseAll();
    else startPlayback(false);
  });
  btnReset.addEventListener('click', resetAll);
  btnRecord.addEventListener('click', toggleRecord);

  btnModeVoice.addEventListener('click', () => {
    const wasPlaying = state.isPlaying;
    if (wasPlaying) pauseAll();
    state.scrollMode = 'voice';
    applySettings();
    if (wasPlaying) startPlayback(true);
  });

  btnModeAuto.addEventListener('click', () => {
    const wasPlaying = state.isPlaying;
    if (wasPlaying) pauseAll();
    state.scrollMode = 'auto';
    applySettings();
    if (wasPlaying) startPlayback(true);
  });

  // Tap any word to jump cursor right there
  scriptEl.addEventListener('click', (e) => {
    const wordEl = e.target.closest('.word');
    if (wordEl && wordEl.dataset.idx !== undefined) {
      jumpToWord(Number(wordEl.dataset.idx), true);
      showToast('Jumped to tapped word');
    }
  });

  scrollBox.addEventListener('scroll', () => {
    if (!state.isPlaying) {
      state.scrollPos = scrollBox.scrollTop;
      state.targetScrollPos = scrollBox.scrollTop;
    }
    updateProgress();
  });

  btnScripts.addEventListener('click', () => {
    pauseAll();
    scriptEditor.value = state.scriptText;
    loadInitialState();
    sheetScripts.classList.remove('hidden');
  });

  closeScripts.addEventListener('click', () => {
    state.scriptText = scriptEditor.value;
    renderScript();
    sheetScripts.classList.add('hidden');
  });

  btnBeatBreaks.addEventListener('click', () => {
    scriptEditor.value = scriptEditor.value
      .replace(/([.!?]["'”]?)\s+(?=[A-Z\[])/g, '$1\n\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    showToast('Added beat breaks');
  });

  btnSettings.addEventListener('click', () => sheetSettings.classList.remove('hidden'));
  closeSettings.addEventListener('click', () => sheetSettings.classList.add('hidden'));

  sliderWpm.addEventListener('input', () => {
    state.wpm = Number(sliderWpm.value);
    applySettings();
    savePrefs();
  });
  sliderSize.addEventListener('input', () => {
    state.fontSize = Number(sliderSize.value);
    applySettings();
    savePrefs();
  });
  sliderOpacity.addEventListener('input', () => {
    state.opacity = Number(sliderOpacity.value);
    applySettings();
    savePrefs();
  });
  selEngine.addEventListener('change', () => {
    state.voiceEngine = selEngine.value;
    savePrefs();
  });
  chkCountdown.addEventListener('change', () => {
    state.countdown = chkCountdown.checked;
    savePrefs();
  });
  chkDim.addEventListener('change', () => {
    state.dimSpoken = chkDim.checked;
    applySettings();
    savePrefs();
  });
  chkHeard.addEventListener('change', () => {
    state.showHeard = chkHeard.checked;
    if (!state.showHeard) voiceHeard.textContent = '';
    savePrefs();
  });
  chkMirror.addEventListener('change', () => {
    state.mirrorText = chkMirror.checked;
    applySettings();
    savePrefs();
  });

  // Save Recording actions
  closeSave.addEventListener('click', () => {
    state.lastBlob = null;
    sheetSave.classList.add('hidden');
  });

  btnSaveMac.addEventListener('click', async () => {
    if (!state.lastBlob) return;
    btnSaveMac.disabled = true;
    btnSaveMac.textContent = 'Uploading to Mac…';
    try {
      const res = await fetch('/api/recording', {
        method: 'POST',
        headers: { 'Content-Type': state.lastBlob.type || 'video/mp4' },
        body: state.lastBlob,
      });
      const data = await res.json();
      if (data.ok) {
        showToast(`Saved on Mac: ${data.filename}`);
        sheetSave.classList.add('hidden');
        state.lastBlob = null;
      } else {
        showToast(data.error || 'Upload failed');
      }
    } catch (err) {
      showToast(`Upload error: ${err.message}`);
    } finally {
      btnSaveMac.disabled = false;
      btnSaveMac.textContent = '⬆ Save to Mac (01_raw_footage/)';
    }
  });

  btnSavePhone.addEventListener('click', async () => {
    if (!state.lastBlob) return;
    const ext = (state.lastBlob.type || '').includes('mp4') ? 'mp4' : 'webm';
    const file = new File([state.lastBlob], `bfp_take_${Date.now()}.${ext}`, {
      type: state.lastBlob.type || 'video/mp4',
    });

    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: 'Teleprompter Clip' });
        return;
      } catch {
        // user cancelled share sheet
      }
    }
    const url = URL.createObjectURL(state.lastBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = file.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  });

  // ---- Boot ----
  loadPrefs();
  applySettings();
  renderScript();
  loadInitialState();
  connectWebSocket();
})();
