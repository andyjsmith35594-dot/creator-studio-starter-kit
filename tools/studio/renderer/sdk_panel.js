(() => {
  'use strict';

  let baseUrl = 'http://127.0.0.1:8787';
  let currentSlug = null;
  let scopeFilter = 'project'; // 'project' | 'all'
  let sessions = [];
  let activeSessionId = null;
  let activeSession = null;
  let activeRunId = null;
  let activeEventSource = null;
  let streamingAssistantEl = null;
  let streamingBuffer = '';

  const el = {
    pill: document.getElementById('sdkBackendPill'),
    quotaPill: document.getElementById('sdkQuotaPill'),
    btnReconnect: document.getElementById('btnSdkReconnect'),
    btnAudit: document.getElementById('btnSdkAuditClaims'),
    btnDraftScript: document.getElementById('btnSdkDraftScript'),
    btnCards: document.getElementById('btnSdkStudyCards'),
    btnFrameQa: document.getElementById('btnSdkFrameQa'),
    btnToggleScaffold: document.getElementById('btnSdkToggleScaffold'),
    btnCancel: document.getElementById('btnSdkCancelRun'),
    scaffoldForm: document.getElementById('sdkScaffoldForm'),
    scaffoldFootage: document.getElementById('sdkScaffoldFootage'),
    btnPickFootage: document.getElementById('btnSdkPickFootage'),
    scaffoldSlug: document.getElementById('sdkScaffoldSlug'),
    scaffoldDropRetakes: document.getElementById('sdkScaffoldDropRetakes'),
    btnScaffoldCancel: document.getElementById('btnSdkScaffoldCancel'),
    btnScaffoldRun: document.getElementById('btnSdkScaffoldRun'),
    btnScopeToggle: document.getElementById('btnSdkScopeToggle'),
    btnNewSession: document.getElementById('btnSdkNewSession'),
    sessionList: document.getElementById('sdkSessionList'),
    streamDot: document.getElementById('sdkStreamDot'),
    streamTitle: document.getElementById('sdkStreamTitle'),
    convBadge: document.getElementById('sdkConvBadge'),
    toolTrace: document.getElementById('sdkToolTrace'),
    messages: document.getElementById('sdkStreamMessages'),
    followupForm: document.getElementById('sdkFollowupForm'),
    followupInput: document.getElementById('sdkFollowupInput'),
    btnSendFollowup: document.getElementById('btnSdkSendFollowup'),
  };

  if (!el.pill || !el.messages) return;

  function setStatus(state, text) {
    el.streamDot.className = `status-dot dot-${state}`;
    if (text) el.streamTitle.textContent = text;
  }

  function setRunningUI(running) {
    el.btnAudit.disabled = running;
    if (el.btnDraftScript) el.btnDraftScript.disabled = running;
    el.btnCards.disabled = running;
    if (el.btnFrameQa) el.btnFrameQa.disabled = running;
    el.btnScaffoldRun.disabled = running;
    el.btnSendFollowup.disabled = running;
    el.btnCancel.classList.toggle('hidden', !running);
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
      // backend may still be starting
    }
  }

  async function ensureBackend() {
    el.pill.textContent = 'Starting SDK…';
    el.pill.className = 'transport-pill';
    try {
      const res = await window.studio.ensureSdkBackend();
      if (res && res.ok) {
        baseUrl = res.url || baseUrl;
        const hasKey = res.health ? res.health.has_api_key : true;
        el.pill.textContent = hasKey ? 'SDK Ready · :8787' : 'SDK Ready (No API Key)';
        el.pill.className = `transport-pill ${hasKey ? 'pill-cli' : 'pill-warn'}`;
        if (res.health && res.health.quota) {
          updateQuotaPill(res.health.quota);
        } else {
          await refreshQuota();
        }
        await refreshSessions();
        return true;
      }
      el.pill.textContent = 'SDK Offline';
      el.pill.className = 'transport-pill pill-warn';
      return false;
    } catch {
      el.pill.textContent = 'SDK Offline';
      el.pill.className = 'transport-pill pill-warn';
      return false;
    }
  }

  async function apiFetch(path, opts = {}) {
    const resp = await fetch(`${baseUrl}${path}`, {
      headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
      ...opts,
    });
    return resp.json();
  }

  async function refreshSessions() {
    try {
      const params = new URLSearchParams({ limit: '40' });
      if (scopeFilter === 'project' && currentSlug) {
        params.set('project_slug', currentSlug);
      }
      const data = await apiFetch(`/api/sessions?${params.toString()}`);
      if (data && data.ok) {
        sessions = data.sessions || [];
        renderSessionList();
      }
    } catch {
      // backend may still be starting
    }
  }

  function formatRelativeTime(iso) {
    if (!iso) return '';
    const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
    if (diffSec < 60) return `${diffSec}s ago`;
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
    return `${Math.floor(diffSec / 86400)}d ago`;
  }

  function renderSessionList() {
    el.sessionList.innerHTML = '';
    if (!sessions.length) {
      const empty = document.createElement('li');
      empty.className = 'sdk-session-empty';
      empty.textContent =
        scopeFilter === 'project' && currentSlug
          ? `No sessions for ${currentSlug} yet.`
          : 'No saved SDK sessions yet.';
      el.sessionList.appendChild(empty);
      return;
    }

    for (const s of sessions) {
      const li = document.createElement('li');
      li.className = `sdk-session-item${s.id === activeSessionId ? ' active' : ''}`;

      const mainBtn = document.createElement('button');
      mainBtn.type = 'button';
      mainBtn.className = 'sdk-session-btn';
      mainBtn.addEventListener('click', () => loadSession(s.id));

      const title = document.createElement('div');
      title.className = 'sdk-session-title';
      title.textContent = s.title || s.action;

      const meta = document.createElement('div');
      meta.className = 'sdk-session-meta';
      const sourceTag = s.app_source === 'teleprompter' ? 'TP' : 'Studio';
      meta.textContent = `${sourceTag} · ${s.status || 'idle'} · ${formatRelativeTime(s.updated_at)}`;

      mainBtn.appendChild(title);
      mainBtn.appendChild(meta);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'sdk-session-del';
      delBtn.title = 'Delete session';
      delBtn.textContent = '×';
      delBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        await apiFetch(`/api/sessions/${s.id}`, { method: 'DELETE' });
        if (activeSessionId === s.id) {
          clearActiveSession();
        }
        await refreshSessions();
      });

      li.appendChild(mainBtn);
      li.appendChild(delBtn);
      el.sessionList.appendChild(li);
    }
  }

  function clearActiveSession() {
    activeSessionId = null;
    activeSession = null;
    el.convBadge.textContent = '';
    el.toolTrace.innerHTML = '';
    el.toolTrace.classList.add('hidden');
    el.messages.innerHTML =
      '<div class="sdk-empty-state">Click <strong>Audit Claims</strong>, <strong>Generate Study Cards</strong>, or <strong>Tighten &amp; Scaffold Short</strong> to stream an SDK agent with live tool execution and persistent history.</div>';
    setStatus('idle', 'Select an action or session');
    renderSessionList();
  }

  function appendMessageBubble(role, text, toolEvents = []) {
    const empty = el.messages.querySelector('.sdk-empty-state');
    if (empty) empty.remove();

    const wrap = document.createElement('div');
    wrap.className = `sdk-msg sdk-msg-${role}`;

    const header = document.createElement('div');
    header.className = 'sdk-msg-role';
    header.textContent = role === 'user' ? 'YOU' : 'ANTIGRAVITY SDK';
    wrap.appendChild(header);

    if (toolEvents && toolEvents.length > 0) {
      const toolsRow = document.createElement('div');
      toolsRow.className = 'sdk-msg-tools';
      const starts = toolEvents.filter((t) => t.phase === 'start');
      for (const t of starts) {
        const chip = document.createElement('span');
        chip.className = 'sdk-tool-chip done';
        chip.textContent = `⚙ ${t.tool}`;
        toolsRow.appendChild(chip);
      }
      if (starts.length) wrap.appendChild(toolsRow);
    }

    const body = document.createElement('pre');
    body.className = 'sdk-msg-body';
    body.textContent = text;
    wrap.appendChild(body);

    el.messages.appendChild(wrap);
    el.messages.scrollTop = el.messages.scrollHeight;
    return body;
  }

  async function loadSession(sessionId) {
    try {
      const data = await apiFetch(`/api/sessions/${sessionId}`);
      if (!data || !data.ok || !data.session) return;
      activeSession = data.session;
      activeSessionId = activeSession.id;
      el.messages.innerHTML = '';
      el.toolTrace.innerHTML = '';
      el.toolTrace.classList.add('hidden');

      for (const m of activeSession.messages || []) {
        appendMessageBubble(m.role, m.content, m.tool_events || []);
      }
      el.convBadge.textContent = activeSession.conversation_id
        ? `conv: ${activeSession.conversation_id.slice(0, 10)}`
        : '';
      const dotState =
        activeSession.status === 'completed'
          ? 'done'
          : activeSession.status === 'error'
          ? 'error'
          : 'idle';
      setStatus(dotState, activeSession.title || 'Session loaded');
      renderSessionList();
    } catch {
      // ignore
    }
  }

  function addToolBadge(toolName, status = 'running') {
    el.toolTrace.classList.remove('hidden');
    const chip = document.createElement('span');
    chip.className = `sdk-tool-chip ${status}`;
    chip.dataset.tool = toolName;
    chip.textContent = status === 'running' ? `◌ ${toolName}…` : `✓ ${toolName}`;
    el.toolTrace.appendChild(chip);
    el.toolTrace.scrollLeft = el.toolTrace.scrollWidth;
  }

  function markLastToolDone(toolName, isError = false) {
    const chips = el.toolTrace.querySelectorAll('.sdk-tool-chip.running');
    const target = Array.from(chips)
      .reverse()
      .find((c) => !toolName || c.dataset.tool === toolName) || chips[chips.length - 1];
    if (target) {
      target.classList.remove('running');
      target.classList.add(isError ? 'error' : 'done');
      target.textContent = isError ? `✕ ${target.dataset.tool}` : `✓ ${target.dataset.tool}`;
    }
  }

  function closeStream() {
    if (activeEventSource) {
      activeEventSource.close();
      activeEventSource = null;
    }
  }

  async function startActionRun(action, extraPayload = {}) {
    const ready = await ensureBackend();
    if (!ready) {
      appendMessageBubble('assistant', 'Error: Local SDK Backend is offline. Click ↻ to start it.');
      return;
    }

    closeStream();
    el.toolTrace.innerHTML = '';
    el.toolTrace.classList.add('hidden');
    streamingBuffer = '';

    const isFollowup = action === 'chat' && Boolean(activeSessionId);
    if (!isFollowup) {
      activeSessionId = null;
      el.messages.innerHTML = '';
      el.convBadge.textContent = '';
    }

    const userLabel =
      extraPayload.prompt ||
      (action === 'audit_claims'
        ? `Audit Claims (${currentSlug || 'workspace'})`
        : action === 'draft_script'
        ? `Draft Script (${extraPayload.project_slug || currentSlug || 'workspace'})`
        : action === 'generate_study_cards'
        ? `Generate Study Cards (${currentSlug || 'workspace'})`
        : action === 'frame_qa'
        ? `Run Frame QA (${currentSlug || 'workspace'})`
        : action === 'tighten_scaffold'
        ? `Tighten & Scaffold Short (${extraPayload.project_slug || 'new short'})`
        : action);

    appendMessageBubble('user', userLabel);
    streamingAssistantEl = appendMessageBubble('assistant', 'Thinking…');
    setStatus('running', `Running ${action.replace(/_/g, ' ')}…`);
    setRunningUI(true);

    const payload = {
      action,
      app_source: 'studio',
      project_slug: extraPayload.project_slug !== undefined ? extraPayload.project_slug : currentSlug || '',
      session_id: isFollowup ? activeSessionId : '',
      ...extraPayload,
    };

    try {
      const startRes = await apiFetch('/api/runs', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      if (!startRes || !startRes.ok) {
        streamingAssistantEl.textContent = `Error: ${(startRes && startRes.error) || 'Failed to start run'}`;
        setStatus('error', 'Run failed to start');
        setRunningUI(false);
        return;
      }

      activeRunId = startRes.run_id;
      activeSessionId = startRes.session_id;
      await refreshSessions();

      const es = new EventSource(`${baseUrl}/api/runs/${activeRunId}/stream`);
      activeEventSource = es;

      es.addEventListener('session', (e) => {
        const d = JSON.parse(e.data);
        if (d.conversation_id) {
          el.convBadge.textContent = `conv: ${d.conversation_id.slice(0, 10)}`;
        }
      });

      es.addEventListener('status', (e) => {
        const d = JSON.parse(e.data);
        if (d.message) setStatus('running', d.message);
      });

      es.addEventListener('tool_start', (e) => {
        const d = JSON.parse(e.data);
        addToolBadge(d.tool || 'tool', 'running');
        setStatus('running', `Calling ${d.tool}…`);
      });

      es.addEventListener('tool_end', (e) => {
        const d = JSON.parse(e.data);
        markLastToolDone(d.tool, false);
      });

      es.addEventListener('tool_error', (e) => {
        const d = JSON.parse(e.data);
        markLastToolDone('', true);
        if (d.error) setStatus('error', `Tool error: ${d.error}`);
      });

      es.addEventListener('token', (e) => {
        const d = JSON.parse(e.data);
        if (!d.text) return;
        streamingBuffer += d.text;
        streamingAssistantEl.textContent = streamingBuffer;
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
        if (d.text && !streamingBuffer) {
          streamingAssistantEl.textContent = d.text;
        }
        if (d.conversation_id) {
          el.convBadge.textContent = `conv: ${d.conversation_id.slice(0, 10)}`;
        }
        setStatus('done', 'Completed');
        setRunningUI(false);
        activeRunId = null;
        closeStream();
        await refreshSessions();
        window.dispatchEvent(
          new CustomEvent('studio:sdk-run-completed', {
            detail: {
              action,
              projectSlug: payload.project_slug || currentSlug || '',
              text: streamingBuffer || d.text || '',
            },
          })
        );
      });

      es.addEventListener('cancelled', async () => {
        if (!streamingBuffer) streamingAssistantEl.textContent = '(Run cancelled)';
        setStatus('idle', 'Cancelled');
        setRunningUI(false);
        activeRunId = null;
        closeStream();
        await refreshSessions();
      });

      es.addEventListener('error', async (e) => {
        if (e && e.data) {
          try {
            const d = JSON.parse(e.data);
            streamingAssistantEl.textContent = `Error: ${d.error || 'Agent run failed'}`;
          } catch {
            // ignore
          }
        }
        setStatus('error', 'Run error');
        setRunningUI(false);
        activeRunId = null;
        closeStream();
        await refreshSessions();
      });
    } catch (err) {
      streamingAssistantEl.textContent = `Error: ${err.message || err}`;
      setStatus('error', 'Connection error');
      setRunningUI(false);
      activeRunId = null;
    }
  }

  async function populateRawFootage() {
    el.scaffoldFootage.innerHTML = '<option value="">Loading 01_raw_footage/…</option>';
    try {
      const data = await apiFetch('/api/raw-footage?limit=25');
      el.scaffoldFootage.innerHTML = '';
      const files = (data && data.files) || [];
      if (!files.length) {
        el.scaffoldFootage.innerHTML = '<option value="">No recordings in 01_raw_footage/ — click Browse…</option>';
        return;
      }
      for (const f of files) {
        const opt = document.createElement('option');
        opt.value = f.path;
        opt.textContent = `${f.filename} (${f.size_mb} MB)`;
        el.scaffoldFootage.appendChild(opt);
      }
    } catch {
      el.scaffoldFootage.innerHTML = '<option value="">Backend offline — click Browse…</option>';
    }
  }

  // Event bindings
  el.btnReconnect.addEventListener('click', ensureBackend);

  el.btnAudit.addEventListener('click', () => {
    startActionRun('audit_claims');
  });

  if (el.btnDraftScript) {
    el.btnDraftScript.addEventListener('click', () => {
      startActionRun('draft_script');
    });
  }

  el.btnCards.addEventListener('click', () => {
    startActionRun('generate_study_cards');
  });

  if (el.btnFrameQa) {
    el.btnFrameQa.addEventListener('click', () => {
      startActionRun('frame_qa');
    });
  }

  el.btnToggleScaffold.addEventListener('click', async () => {
    const opening = el.scaffoldForm.classList.contains('hidden');
    el.scaffoldForm.classList.toggle('hidden', !opening);
    if (opening) {
      await ensureBackend();
      await populateRawFootage();
    }
  });

  el.btnScaffoldCancel.addEventListener('click', () => {
    el.scaffoldForm.classList.add('hidden');
  });

  el.btnPickFootage.addEventListener('click', async () => {
    const res = await window.studio.pickFile('video');
    if (res && !res.canceled && res.filePaths && res.filePaths.length > 0) {
      const chosen = res.filePaths[0];
      const opt = document.createElement('option');
      opt.value = chosen;
      opt.textContent = chosen.split(/[\\/]/).pop();
      el.scaffoldFootage.prepend(opt);
      el.scaffoldFootage.value = chosen;
    }
  });

  el.btnScaffoldRun.addEventListener('click', () => {
    const footage_path = el.scaffoldFootage.value.trim();
    const project_slug = el.scaffoldSlug.value.trim();
    const drop_retakes = Boolean(el.scaffoldDropRetakes.checked);
    el.scaffoldForm.classList.add('hidden');
    startActionRun('tighten_scaffold', {
      footage_path,
      project_slug,
      tighten: true,
      drop_retakes,
    });
  });

  el.btnCancel.addEventListener('click', async () => {
    if (!activeRunId) return;
    try {
      await apiFetch(`/api/runs/${activeRunId}/cancel`, { method: 'POST' });
    } catch {
      // ignore
    }
  });

  el.btnScopeToggle.addEventListener('click', () => {
    scopeFilter = scopeFilter === 'project' ? 'all' : 'project';
    el.btnScopeToggle.textContent = scopeFilter === 'project' ? 'Project' : 'All';
    refreshSessions();
  });

  el.btnNewSession.addEventListener('click', clearActiveSession);

  el.followupForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = el.followupInput.value.trim();
    if (!text) return;
    el.followupInput.value = '';
    startActionRun('chat', { prompt: text });
  });

  window.addEventListener('studio:project-selected', (e) => {
    currentSlug = (e.detail && e.detail.slug) || null;
    refreshSessions();
  });

  window.__studioSdk = {
    runAction: (action, extraPayload = {}) => startActionRun(action, extraPayload),
    refreshSessions,
  };

  // Boot check
  ensureBackend();
})();
