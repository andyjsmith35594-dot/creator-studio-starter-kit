(() => {
  'use strict';

  let baseUrl = 'http://127.0.0.1:8787';
  let activeSessionId = '';
  let activeRunId = null;
  let activeEventSource = null;
  let streamingBodyEl = null;
  let streamingBuffer = '';

  const el = {
    btnOpen: document.getElementById('btn-ai-agent'),
    modal: document.getElementById('ai-agent-modal'),
    pill: document.getElementById('ai-backend-pill'),
    quotaPill: document.getElementById('ai-quota-pill'),
    sessionSelect: document.getElementById('ai-session-select'),
    btnNew: document.getElementById('ai-btn-new'),
    btnClose: document.getElementById('ai-btn-close'),
    btnAudit: document.getElementById('ai-act-audit'),
    btnCards: document.getElementById('ai-act-cards'),
    btnPacing: document.getElementById('ai-act-pacing'),
    btnScaffold: document.getElementById('ai-act-scaffold'),
    btnCancel: document.getElementById('ai-act-cancel'),
    scaffoldRow: document.getElementById('ai-scaffold-row'),
    scaffoldFootage: document.getElementById('ai-scaffold-footage'),
    scaffoldSlug: document.getElementById('ai-scaffold-slug'),
    scaffoldRetakes: document.getElementById('ai-scaffold-retakes'),
    scaffoldGo: document.getElementById('ai-scaffold-go'),
    toolTrace: document.getElementById('ai-tool-trace'),
    messages: document.getElementById('ai-messages'),
    followupForm: document.getElementById('ai-followup-form'),
    followupInput: document.getElementById('ai-followup-input'),
    followupSend: document.getElementById('ai-followup-send'),
    scriptName: document.getElementById('script-name'),
    scriptTextarea: document.getElementById('script-textarea'),
    prompterText: document.getElementById('prompter-text'),
  };

  if (!el.btnOpen || !el.modal) return;

  function getLoadedScript() {
    const name = (el.scriptName && el.scriptName.textContent.trim()) || 'Untitled Script';
    const raw =
      (el.scriptTextarea && el.scriptTextarea.value.trim()) ||
      (el.prompterText && el.prompterText.innerText.trim()) ||
      '';
    return { script_name: name, script_text: raw };
  }

  function setBusy(busy) {
    el.btnAudit.disabled = busy;
    el.btnCards.disabled = busy;
    el.btnPacing.disabled = busy;
    el.scaffoldGo.disabled = busy;
    el.followupSend.disabled = busy;
    el.btnCancel.classList.toggle('hidden', !busy);
  }

  async function apiFetch(path, opts = {}) {
    const resp = await fetch(`${baseUrl}${path}`, {
      headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
      ...opts,
    });
    return resp.json();
  }

  function updateQuotaPill(quota) {
    if (!el.quotaPill || !quota) return;
    const used = Number(quota.used ?? 0);
    const limit = Number(quota.limit ?? 1000);
    const tierLabel = quota.tier_label || (quota.tier === 'free' ? 'Free Tier' : 'Tier 1');
    el.quotaPill.textContent = `${tierLabel}: ${used} / ${limit}`;
    el.quotaPill.title = quota.model
      ? `Daily Gemini API call telemetry · Model: ${quota.model}`
      : 'Daily Gemini API call telemetry';
    el.quotaPill.classList.remove('quota-ok', 'quota-warn', 'quota-danger');
    if (used >= limit) {
      el.quotaPill.classList.add('quota-danger');
    } else if (used >= Math.floor(limit * 0.75)) {
      el.quotaPill.classList.add('quota-warn');
    } else {
      el.quotaPill.classList.add('quota-ok');
    }
  }

  async function refreshQuota() {
    try {
      const data = await apiFetch('/api/quota');
      if (data && data.ok) {
        updateQuotaPill(data.quota || data);
      }
    } catch {
      // ignore
    }
  }

  async function ensureBackend() {
    el.pill.textContent = 'Starting…';
    el.pill.className = 'ai-pill';
    try {
      const res = await window.teleprompterAPI.agentEnsure();
      if (res && res.ok) {
        baseUrl = res.url || baseUrl;
        el.pill.textContent = 'SDK Ready · :8787';
        el.pill.className = 'ai-pill ready';
        if (res.health && res.health.quota) {
          updateQuotaPill(res.health.quota);
        } else {
          await refreshQuota();
        }
        await refreshSessions();
        return true;
      }
      el.pill.textContent = 'Offline';
      el.pill.className = 'ai-pill error';
      return false;
    } catch {
      el.pill.textContent = 'Offline';
      el.pill.className = 'ai-pill error';
      return false;
    }
  }

  async function refreshSessions() {
    try {
      const data = await apiFetch('/api/sessions?limit=30');
      if (!data || !data.ok) return;
      const prev = activeSessionId;
      el.sessionSelect.innerHTML = '<option value="">New session</option>';
      for (const s of data.sessions || []) {
        const opt = document.createElement('option');
        opt.value = s.id;
        const src = s.app_source === 'studio' ? '[Studio] ' : '';
        opt.textContent = `${src}${s.title || s.action}`;
        el.sessionSelect.appendChild(opt);
      }
      if (prev) el.sessionSelect.value = prev;
    } catch {
      // ignore
    }
  }

  function appendBubble(role, text, toolEvents = []) {
    const empty = el.messages.querySelector('.ai-empty');
    if (empty) empty.remove();

    const card = document.createElement('div');
    card.className = `ai-msg ai-msg-${role}`;

    const meta = document.createElement('div');
    meta.className = 'ai-msg-role';
    meta.textContent = role === 'user' ? 'YOU' : 'ANTIGRAVITY SDK';
    card.appendChild(meta);

    const starts = (toolEvents || []).filter((t) => t.phase === 'start');
    if (starts.length) {
      const row = document.createElement('div');
      row.className = 'ai-msg-tools';
      for (const t of starts) {
        const chip = document.createElement('span');
        chip.className = 'ai-tool-chip done';
        chip.textContent = `⚙ ${t.tool}`;
        row.appendChild(chip);
      }
      card.appendChild(row);
    }

    const body = document.createElement('pre');
    body.className = 'ai-msg-body';
    body.textContent = text;
    card.appendChild(body);

    el.messages.appendChild(card);
    el.messages.scrollTop = el.messages.scrollHeight;
    return body;
  }

  function resetView() {
    activeSessionId = '';
    el.sessionSelect.value = '';
    el.toolTrace.innerHTML = '';
    el.toolTrace.classList.add('hidden');
    el.messages.innerHTML =
      '<div class="ai-empty">Run <strong>Audit Claims</strong>, <strong>Study Cards</strong>, or <strong>Pacing &amp; Cues</strong> on your loaded script, or <strong>Tighten &amp; Scaffold</strong> your latest take from <code>01_raw_footage/</code>. Sessions persist and sync with Black Flag Studio.</div>';
  }

  async function loadSession(sessionId) {
    if (!sessionId) {
      resetView();
      return;
    }
    try {
      const data = await apiFetch(`/api/sessions/${sessionId}`);
      if (!data || !data.ok || !data.session) return;
      activeSessionId = data.session.id;
      el.messages.innerHTML = '';
      el.toolTrace.innerHTML = '';
      el.toolTrace.classList.add('hidden');
      for (const m of data.session.messages || []) {
        appendBubble(m.role, m.content, m.tool_events || []);
      }
    } catch {
      // ignore
    }
  }

  function closeStream() {
    if (activeEventSource) {
      activeEventSource.close();
      activeEventSource = null;
    }
  }

  function addToolChip(toolName) {
    el.toolTrace.classList.remove('hidden');
    const chip = document.createElement('span');
    chip.className = 'ai-tool-chip running';
    chip.dataset.tool = toolName;
    chip.textContent = `◌ ${toolName}…`;
    el.toolTrace.appendChild(chip);
    el.toolTrace.scrollLeft = el.toolTrace.scrollWidth;
  }

  function finishToolChip(toolName, isErr = false) {
    const chips = el.toolTrace.querySelectorAll('.ai-tool-chip.running');
    const target =
      Array.from(chips)
        .reverse()
        .find((c) => !toolName || c.dataset.tool === toolName) || chips[chips.length - 1];
    if (target) {
      target.classList.remove('running');
      target.classList.add(isErr ? 'error' : 'done');
      target.textContent = isErr ? `✕ ${target.dataset.tool}` : `✓ ${target.dataset.tool}`;
    }
  }

  async function runAction(action, extra = {}) {
    const ok = await ensureBackend();
    if (!ok) {
      appendBubble('assistant', 'Error: Local SDK Backend is offline.');
      return;
    }

    closeStream();
    el.toolTrace.innerHTML = '';
    el.toolTrace.classList.add('hidden');
    streamingBuffer = '';

    const isFollowup = action === 'chat' && Boolean(activeSessionId);
    if (!isFollowup) {
      activeSessionId = '';
      el.messages.innerHTML = '';
    }

    const { script_name, script_text } = getLoadedScript();
    const label = extra.prompt || `[${action.replace(/_/g, ' ')}] ${script_name}`;
    appendBubble('user', label);
    streamingBodyEl = appendBubble('assistant', 'Running agent…');
    setBusy(true);

    try {
      const startRes = await apiFetch('/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          action,
          app_source: 'teleprompter',
          session_id: isFollowup ? activeSessionId : '',
          script_name,
          script_text: action === 'tighten_scaffold' ? '' : script_text,
          ...extra,
        }),
      });

      if (!startRes || !startRes.ok) {
        streamingBodyEl.textContent = `Error: ${(startRes && startRes.error) || 'Failed to start run'}`;
        setBusy(false);
        return;
      }

      activeRunId = startRes.run_id;
      activeSessionId = startRes.session_id;
      await refreshSessions();

      const es = new EventSource(`${baseUrl}/api/runs/${activeRunId}/stream`);
      activeEventSource = es;

      es.addEventListener('tool_start', (e) => {
        const d = JSON.parse(e.data);
        addToolChip(d.tool || 'tool');
      });

      es.addEventListener('tool_end', (e) => {
        const d = JSON.parse(e.data);
        finishToolChip(d.tool, false);
      });

      es.addEventListener('tool_error', () => {
        finishToolChip('', true);
      });

      es.addEventListener('token', (e) => {
        const d = JSON.parse(e.data);
        if (!d.text) return;
        streamingBuffer += d.text;
        streamingBodyEl.textContent = streamingBuffer;
        el.messages.scrollTop = el.messages.scrollHeight;
      });

      es.addEventListener('quota', (e) => {
        try {
          const d = JSON.parse(e.data);
          updateQuotaPill(d);
        } catch {
          // ignore
        }
      });

      es.addEventListener('done', async (e) => {
        const d = JSON.parse(e.data);
        if (d.text && !streamingBuffer) streamingBodyEl.textContent = d.text;
        setBusy(false);
        activeRunId = null;
        closeStream();
        await refreshSessions();
      });

      es.addEventListener('cancelled', async () => {
        if (!streamingBuffer) streamingBodyEl.textContent = '(Cancelled)';
        setBusy(false);
        activeRunId = null;
        closeStream();
        await refreshSessions();
      });

      es.addEventListener('error', async (e) => {
        if (e && e.data) {
          try {
            const d = JSON.parse(e.data);
            streamingBodyEl.textContent = `Error: ${d.error || 'Agent run failed'}`;
          } catch {
            // ignore
          }
        }
        setBusy(false);
        activeRunId = null;
        closeStream();
        await refreshSessions();
      });
    } catch (err) {
      streamingBodyEl.textContent = `Error: ${err.message || err}`;
      setBusy(false);
      activeRunId = null;
    }
  }

  async function populateRawFootage() {
    el.scaffoldFootage.innerHTML = '<option value="">Loading 01_raw_footage/…</option>';
    try {
      const data = await apiFetch('/api/raw-footage?limit=15');
      el.scaffoldFootage.innerHTML = '';
      const files = (data && data.files) || [];
      if (!files.length) {
        el.scaffoldFootage.innerHTML = '<option value="">No takes in 01_raw_footage/</option>';
        return;
      }
      for (const f of files) {
        const opt = document.createElement('option');
        opt.value = f.path;
        opt.textContent = `${f.filename} (${f.size_mb} MB)`;
        el.scaffoldFootage.appendChild(opt);
      }
    } catch {
      el.scaffoldFootage.innerHTML = '<option value="">Backend offline</option>';
    }
  }

  el.btnOpen.addEventListener('click', async () => {
    el.modal.classList.remove('hidden');
    await ensureBackend();
  });

  el.btnClose.addEventListener('click', () => {
    el.modal.classList.add('hidden');
  });

  el.modal.addEventListener('click', (e) => {
    if (e.target === el.modal) el.modal.classList.add('hidden');
  });

  el.btnNew.addEventListener('click', resetView);
  el.sessionSelect.addEventListener('change', (e) => loadSession(e.target.value));

  el.btnAudit.addEventListener('click', () => runAction('audit_claims'));
  el.btnCards.addEventListener('click', () => runAction('generate_study_cards'));
  el.btnPacing.addEventListener('click', () => runAction('script_check'));

  el.btnScaffold.addEventListener('click', async () => {
    const opening = el.scaffoldRow.classList.contains('hidden');
    el.scaffoldRow.classList.toggle('hidden', !opening);
    if (opening) {
      await ensureBackend();
      await populateRawFootage();
    }
  });

  el.scaffoldGo.addEventListener('click', () => {
    const footage_path = el.scaffoldFootage.value.trim();
    const project_slug = el.scaffoldSlug.value.trim();
    const drop_retakes = Boolean(el.scaffoldRetakes.checked);
    el.scaffoldRow.classList.add('hidden');
    runAction('tighten_scaffold', { footage_path, project_slug, tighten: true, drop_retakes });
  });

  el.btnCancel.addEventListener('click', async () => {
    if (!activeRunId) return;
    try {
      await apiFetch(`/api/runs/${activeRunId}/cancel`, { method: 'POST' });
    } catch {
      // ignore
    }
  });

  el.followupForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = el.followupInput.value.trim();
    if (!text) return;
    el.followupInput.value = '';
    runAction('chat', { prompt: text });
  });
})();
