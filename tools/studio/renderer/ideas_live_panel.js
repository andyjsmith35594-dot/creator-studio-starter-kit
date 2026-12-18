(() => {
  'use strict';

  const state = {
    activeSubTab: 'pulse', // 'pulse' | 'live'
    pulse: null,
    live: null,
    running: false,
    consoleOpen: false,
    consoleCollapsed: false,
    selectedObsVideo: '',
  };

  const el = {
    tabBtnOutlierPulse: document.getElementById('tabBtnOutlierPulse'),
    tabBtnSundayLive: document.getElementById('tabBtnSundayLive'),
    paneOutlierPulse: document.getElementById('paneOutlierPulse'),
    paneSundayLive: document.getElementById('paneSundayLive'),

    pulseLastRunBadge: document.getElementById('pulseLastRunBadge'),
    pulseDataSourceBadge: document.getElementById('pulseDataSourceBadge'),
    chkPulseNoTranscripts: document.getElementById('chkPulseNoTranscripts'),
    chkPulseAllRecent: document.getElementById('chkPulseAllRecent'),
    btnRefreshPulse: document.getElementById('btnRefreshPulse'),
    btnRevealDigest: document.getElementById('btnRevealDigest'),
    pulseWarningsBanner: document.getElementById('pulseWarningsBanner'),
    pulseChannelsCount: document.getElementById('pulseChannelsCount'),
    pulseChannelsStrip: document.getElementById('pulseChannelsStrip'),
    pulseOutliersCount: document.getElementById('pulseOutliersCount'),
    pulseOutliersGrid: document.getElementById('pulseOutliersGrid'),

    selectPreLiveEp: document.getElementById('selectPreLiveEp'),
    chkPreLiveNoUpload: document.getElementById('chkPreLiveNoUpload'),
    btnRunPreLive: document.getElementById('btnRunPreLive'),

    btnPickObsRecording: document.getElementById('btnPickObsRecording'),
    postLiveVideoLabel: document.getElementById('postLiveVideoLabel'),
    selectPostLiveEp: document.getElementById('selectPostLiveEp'),
    btnRunPostLive: document.getElementById('btnRunPostLive'),

    livePrepStateMeta: document.getElementById('livePrepStateMeta'),
    btnRevealLiveDir: document.getElementById('btnRevealLiveDir'),
    btnRefreshLiveOverview: document.getElementById('btnRefreshLiveOverview'),
    liveEpisodesContainer: document.getElementById('liveEpisodesContainer'),
    liveClipsCount: document.getElementById('liveClipsCount'),
    liveClipsContainer: document.getElementById('liveClipsContainer'),

    ideasLiveConsole: document.getElementById('ideasLiveConsole'),
    ideasLiveConsoleDot: document.getElementById('ideasLiveConsoleDot'),
    ideasLiveConsoleStatus: document.getElementById('ideasLiveConsoleStatus'),
    btnCancelIdeasLive: document.getElementById('btnCancelIdeasLive'),
    btnToggleIdeasConsole: document.getElementById('btnToggleIdeasConsole'),
    ideasLiveLogOutput: document.getElementById('ideasLiveLogOutput'),
  };

  if (!el.paneOutlierPulse || !el.paneSundayLive) return;

  function decodeEntities(text) {
    if (!text) return '';
    return String(text)
      .replace(/&gt;/g, '>')
      .replace(/&lt;/g, '<')
      .replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'");
  }

  function formatCompactNumber(num) {
    const n = Number(num);
    if (!Number.isFinite(n)) return '0';
    if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
    if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
    return String(Math.round(n));
  }

  function formatDuration(sec) {
    const n = Number(sec);
    if (!Number.isFinite(n) || n <= 0) return '';
    const mins = Math.floor(n / 60);
    const rem = Math.round(n % 60);
    if (mins === 0) return `${rem}s`;
    return `${mins}:${String(rem).padStart(2, '0')}`;
  }

  function basename(p) {
    if (!p) return '';
    const normalized = String(p).replace(/\\/g, '/');
    const idx = normalized.lastIndexOf('/');
    return idx >= 0 ? normalized.slice(idx + 1) : normalized;
  }

  function switchSubTab(tab) {
    state.activeSubTab = tab === 'live' ? 'live' : 'pulse';
    const isPulse = state.activeSubTab === 'pulse';
    el.tabBtnOutlierPulse.classList.toggle('active', isPulse);
    el.tabBtnOutlierPulse.setAttribute('aria-selected', isPulse ? 'true' : 'false');
    el.tabBtnSundayLive.classList.toggle('active', !isPulse);
    el.tabBtnSundayLive.setAttribute('aria-selected', !isPulse ? 'true' : 'false');

    el.paneOutlierPulse.classList.toggle('hidden', !isPulse);
    el.paneSundayLive.classList.toggle('hidden', isPulse);
  }

  function setRunningUI(running, statusText = '') {
    state.running = running;
    el.btnRefreshPulse.disabled = running;
    el.btnRunPreLive.disabled = running;
    el.btnRunPostLive.disabled = running || !state.selectedObsVideo;
    el.btnCancelIdeasLive.classList.toggle('hidden', !running);

    document.querySelectorAll('.btn-promote-live-clip').forEach((btn) => {
      btn.disabled = running;
    });

    if (statusText) {
      el.ideasLiveConsoleStatus.textContent = statusText;
    }
  }

  function openConsole(statusText, dotState = 'running') {
    state.consoleOpen = true;
    state.consoleCollapsed = false;
    el.ideasLiveConsole.classList.remove('hidden');
    el.ideasLiveLogOutput.classList.remove('hidden');
    el.btnToggleIdeasConsole.textContent = 'Collapse';
    el.ideasLiveConsoleDot.className = `status-dot dot-${dotState}`;
    if (statusText) {
      el.ideasLiveConsoleStatus.textContent = statusText;
    }
  }

  function clearConsoleLog() {
    el.ideasLiveLogOutput.textContent = '';
  }

  function appendConsoleLog(entry) {
    if (!entry) return;
    if (!state.consoleOpen) {
      openConsole(entry.text || 'Running...', 'running');
    }
    if (entry.type === 'status') {
      el.ideasLiveConsoleStatus.textContent = entry.text;
    }
    if (entry.text) {
      const line = entry.type === 'status' ? `\n[${entry.text}]\n` : entry.text;
      el.ideasLiveLogOutput.textContent += line;
      el.ideasLiveLogOutput.scrollTop = el.ideasLiveLogOutput.scrollHeight;
    }
  }

  // ===== Outlier Pulse Rendering =====
  function renderOutlierPulse() {
    const pulse = state.pulse;
    if (!pulse || !pulse.present) {
      el.pulseLastRunBadge.textContent = 'No pulse run yet';
      el.pulseLastRunBadge.className = 'badge-pill badge-neutral';
      el.pulseDataSourceBadge.classList.add('hidden');
      el.btnRevealDigest.disabled = true;
      el.pulseWarningsBanner.classList.add('hidden');
      el.pulseChannelsCount.textContent = '0 channels';
      el.pulseChannelsStrip.innerHTML = '<div class="empty-inline-msg">No baseline data yet. Click Refresh Pulse to run.</div>';
      el.pulseOutliersCount.textContent = '0 outliers';
      el.pulseOutliersGrid.innerHTML = '<div class="empty-inline-msg">Run Outlier Pulse to discover top competitor videos.</div>';
      return;
    }

    el.pulseLastRunBadge.textContent = `Last run: ${pulse.runTimestampLocal || pulse.runDate || 'Unknown'}`;
    el.pulseLastRunBadge.className = 'badge-pill badge-gold';

    if (pulse.dataSource) {
      el.pulseDataSourceBadge.textContent = pulse.dataSource;
      el.pulseDataSourceBadge.classList.remove('hidden');
    } else {
      el.pulseDataSourceBadge.classList.add('hidden');
    }

    el.btnRevealDigest.disabled = !(pulse.latestMdPath || pulse.rollingMdPath);

    // Warnings
    if (Array.isArray(pulse.warnings) && pulse.warnings.length > 0) {
      el.pulseWarningsBanner.innerHTML = '';
      pulse.warnings.forEach((w) => {
        const div = document.createElement('div');
        div.className = 'pulse-warning-line';
        div.textContent = `⚠ ${w}`;
        el.pulseWarningsBanner.appendChild(div);
      });
      el.pulseWarningsBanner.classList.remove('hidden');
    } else {
      el.pulseWarningsBanner.classList.add('hidden');
    }

    // Channels Strip
    const channels = pulse.channels || [];
    el.pulseChannelsCount.textContent = `${channels.length} ${channels.length === 1 ? 'channel' : 'channels'}`;
    el.pulseChannelsStrip.innerHTML = '';
    if (channels.length === 0) {
      el.pulseChannelsStrip.innerHTML = '<div class="empty-inline-msg">No channel baselines recorded.</div>';
    } else {
      channels.forEach((ch) => {
        const chip = document.createElement('div');
        chip.className = 'pulse-channel-chip';

        const top = document.createElement('div');
        top.className = 'pulse-channel-top';
        const name = document.createElement('span');
        name.className = 'pulse-channel-name';
        name.textContent = ch.channel || ch.handle || 'Channel';
        const count = document.createElement('span');
        const oc = Number(ch.outlier_count || 0);
        count.className = `pulse-channel-outliers ${oc > 0 ? 'has-outliers' : ''}`;
        count.textContent = `${oc} ${oc === 1 ? 'outlier' : 'outliers'}`;
        top.appendChild(name);
        top.appendChild(count);

        const meta = document.createElement('div');
        meta.className = 'pulse-channel-meta';
        meta.textContent = `Median ${formatCompactNumber(ch.median_views)} · ${formatCompactNumber(ch.subs)} subs`;

        chip.appendChild(top);
        chip.appendChild(meta);
        el.pulseChannelsStrip.appendChild(chip);
      });
    }

    // Outliers Grid
    const outliers = pulse.outliers || [];
    el.pulseOutliersCount.textContent = `${outliers.length} ${outliers.length === 1 ? 'outlier' : 'outliers'}`;
    el.pulseOutliersGrid.innerHTML = '';

    if (outliers.length === 0) {
      el.pulseOutliersGrid.innerHTML = '<div class="empty-inline-msg">No outlier videos matched this window. Try enabling "All Recent".</div>';
      return;
    }

    outliers.forEach((item) => {
      const card = document.createElement('article');
      card.className = 'outlier-card';

      const topRow = document.createElement('div');
      topRow.className = 'outlier-card-top';

      const scoreVal = Number(item.outlier || 0);
      const scorePill = document.createElement('span');
      scorePill.className = `outlier-score-pill ${scoreVal >= 3 ? 'is-gold' : 'is-cyan'}`;
      scorePill.textContent = `${scoreVal.toFixed(1)}×`;

      const metaLine = document.createElement('span');
      metaLine.className = 'outlier-meta-line';
      const dur = formatDuration(item.duration);
      metaLine.textContent = [
        item.channel || item.handle || '',
        `${formatCompactNumber(item.views)} views`,
        item.age || '',
        dur,
      ]
        .filter(Boolean)
        .join(' · ');

      topRow.appendChild(scorePill);
      topRow.appendChild(metaLine);
      card.appendChild(topRow);

      const titleEl = document.createElement('h3');
      titleEl.className = 'outlier-title';
      titleEl.textContent = item.title || 'Untitled video';
      card.appendChild(titleEl);

      const ha = item.hook_analysis;
      if (ha && typeof ha === 'object') {
        const hookBox = document.createElement('div');
        hookBox.className = 'outlier-hook-box';

        const tagsRow = document.createElement('div');
        tagsRow.className = 'outlier-tags-row';

        if (ha.archetype) {
          const arch = document.createElement('span');
          arch.className = 'hook-tag hook-tag-pattern';
          arch.textContent = ha.archetype;
          tagsRow.appendChild(arch);
        }
        if (Array.isArray(ha.pillars)) {
          ha.pillars.slice(0, 2).forEach((pillar) => {
            const pil = document.createElement('span');
            pil.className = 'hook-tag hook-tag-pillar';
            pil.textContent = pillar;
            tagsRow.appendChild(pil);
          });
        }
        if (ha.track) {
          const trk = document.createElement('span');
          trk.className = 'hook-tag hook-tag-track';
          trk.textContent = ha.track;
          tagsRow.appendChild(trk);
        }
        if (tagsRow.childNodes.length > 0) {
          hookBox.appendChild(tagsRow);
        }

        const hookText = decodeEntities(ha.opening_hook || '');
        if (hookText) {
          const quote = document.createElement('p');
          quote.className = 'outlier-hook-quote';
          quote.textContent = `“${hookText}”`;
          hookBox.appendChild(quote);
        }

        if (hookBox.childNodes.length > 0) {
          card.appendChild(hookBox);
        }
      }

      const actionsRow = document.createElement('div');
      actionsRow.className = 'outlier-card-actions';

      const watchBtn = document.createElement('button');
      watchBtn.type = 'button';
      watchBtn.className = 'btn btn-ghost btn-xs';
      watchBtn.textContent = 'Watch ↗';
      watchBtn.disabled = !item.url;
      watchBtn.addEventListener('click', () => {
        if (item.url) window.studio.openExternal(item.url);
      });

      const ideaBtn = document.createElement('button');
      ideaBtn.type = 'button';
      ideaBtn.className = 'btn btn-gold btn-xs';
      ideaBtn.textContent = '+ New Video Idea';
      ideaBtn.addEventListener('click', () => {
        const haObj = item.hook_analysis || {};
        const pattern = haObj.archetype ? ` [${haObj.archetype}]` : '';
        const goal = `Inspired by ${item.channel || 'outlier'} (${scoreVal.toFixed(1)}×): ${item.title}${pattern}`;
        if (window.__studioBridge && typeof window.__studioBridge.prefillNewVideo === 'function') {
          window.__studioBridge.prefillNewVideo({
            mode: 'script',
            name: item.title || 'new-video-idea',
            editGoal: goal,
            reference: {
              title: item.title,
              channel: item.channel || item.handle || '',
              url: item.url || '',
              outlierScore: scoreVal,
              views: item.views || 0,
              age: item.age || '',
              duration: item.duration || 0,
              archetype: haObj.archetype || '',
              pillars: Array.isArray(haObj.pillars) ? haObj.pillars : [],
              track: haObj.track || '',
              openingHook: decodeEntities(haObj.opening_hook || ''),
            },
          });
        }
      });

      actionsRow.appendChild(watchBtn);
      actionsRow.appendChild(ideaBtn);
      card.appendChild(actionsRow);

      el.pulseOutliersGrid.appendChild(card);
    });
  }

  async function loadOutlierPulse() {
    try {
      state.pulse = await window.studio.getOutlierPulse();
      renderOutlierPulse();
    } catch (err) {
      console.error('Failed to load Outlier Pulse:', err);
    }
  }

  async function handleRefreshPulse() {
    if (state.running) return;
    clearConsoleLog();
    openConsole('Running Outlier Pulse...', 'running');
    setRunningUI(true, 'Running Outlier Pulse...');

    try {
      const res = await window.studio.runOutlierPulse({
        noTranscripts: Boolean(el.chkPulseNoTranscripts.checked),
        allRecent: Boolean(el.chkPulseAllRecent.checked),
      });
      if (res && res.pulse) {
        state.pulse = res.pulse;
        renderOutlierPulse();
      }
      if (res && res.ok) {
        el.ideasLiveConsoleDot.className = 'status-dot dot-success';
        el.ideasLiveConsoleStatus.textContent = 'Outlier Pulse updated.';
      } else {
        el.ideasLiveConsoleDot.className = 'status-dot dot-error';
        el.ideasLiveConsoleStatus.textContent = (res && res.error) || 'Outlier Pulse failed.';
      }
    } catch (err) {
      el.ideasLiveConsoleDot.className = 'status-dot dot-error';
      el.ideasLiveConsoleStatus.textContent = err.message;
    } finally {
      setRunningUI(false);
    }
  }

  // ===== Sunday Live & Clip Miner Rendering =====
  function populateEpisodeDropdowns(calendarWeeks) {
    const populate = (selectEl, defaultLabel) => {
      const prev = selectEl.value;
      selectEl.innerHTML = '';

      const autoOpt = document.createElement('option');
      autoOpt.value = '0';
      autoOpt.textContent = defaultLabel;
      selectEl.appendChild(autoOpt);

      (calendarWeeks || []).forEach((w) => {
        const opt = document.createElement('option');
        opt.value = String(w.week);
        const epNum = String(w.week).padStart(2, '0');
        opt.textContent = `Ep ${epNum} · ${w.date} — ${w.title}`;
        selectEl.appendChild(opt);
      });

      if (prev && Array.from(selectEl.options).some((o) => o.value === prev)) {
        selectEl.value = prev;
      } else {
        selectEl.value = '0';
      }
    };

    populate(el.selectPreLiveEp, 'Auto (Next Upcoming)');
    populate(el.selectPostLiveEp, 'Auto-detect from filename');
  }

  function matchCalendarWeekForDir(dirName, calendarWeeks) {
    const m = /^ep(\d+)/i.exec(dirName || '');
    if (!m) return null;
    const epNum = Number.parseInt(m[1], 10);
    return (calendarWeeks || []).find((w) => Number(w.week) === epNum) || null;
  }

  function renderLiveOverview() {
    const live = state.live;
    if (!live) return;

    populateEpisodeDropdowns(live.calendarWeeks);

    if (live.prepState && (live.prepState.last_completed_episode || live.prepState.last_iso_week)) {
      const epStr = live.prepState.last_completed_episode
        ? `Ep ${String(live.prepState.last_completed_episode).padStart(2, '0')}`
        : '';
      const dateStr = live.prepState.last_completed_date || live.prepState.last_iso_week || '';
      el.livePrepStateMeta.textContent = `Last pre-live: ${[epStr, dateStr].filter(Boolean).join(' · ')}`;
    } else {
      el.livePrepStateMeta.textContent = `${(live.calendarWeeks || []).length} weeks scheduled`;
    }

    // Episodes & Calendar list
    el.liveEpisodesContainer.innerHTML = '';
    const episodes = live.episodes || [];
    const calendarWeeks = live.calendarWeeks || [];

    if (episodes.length === 0 && calendarWeeks.length === 0) {
      el.liveEpisodesContainer.innerHTML = '<div class="empty-inline-msg">No live episodes found in live/.</div>';
    } else {
      episodes.forEach((ep) => {
        const weekMatch = matchCalendarWeekForDir(ep.dirName, calendarWeeks);
        const row = document.createElement('div');
        row.className = 'live-ep-row';

        const left = document.createElement('div');
        left.className = 'live-ep-left';

        const titleRow = document.createElement('div');
        titleRow.className = 'live-ep-title-row';
        const dirBadge = document.createElement('span');
        dirBadge.className = 'live-ep-dir';
        dirBadge.textContent = ep.dirName;
        titleRow.appendChild(dirBadge);

        if (weekMatch) {
          const titleSpan = document.createElement('span');
          titleSpan.className = 'live-ep-title';
          titleSpan.textContent = `${weekMatch.title} (${weekMatch.date})`;
          titleRow.appendChild(titleSpan);
        }
        left.appendChild(titleRow);

        const badgesRow = document.createElement('div');
        badgesRow.className = 'live-ep-badges';

        const addStatusBadge = (label, active) => {
          const b = document.createElement('span');
          b.className = `live-status-pill ${active ? 'is-ready' : 'is-muted'}`;
          b.textContent = label;
          badgesRow.appendChild(b);
        };

        addStatusBadge(ep.hasRunOfShow ? '✓ Run of Show' : 'Run of Show', ep.hasRunOfShow);
        addStatusBadge(
          ep.hasNotebookLmPrep ? `✓ NotebookLM (${ep.pdfCount} PDF${ep.pdfCount === 1 ? '' : 's'})` : 'NotebookLM PDFs',
          ep.hasNotebookLmPrep && ep.pdfCount > 0
        );
        addStatusBadge(
          ep.hasClipCandidates ? `✓ Clip Candidates (${ep.clips.length})` : 'Clip Candidates',
          ep.hasClipCandidates && ep.clips.length > 0
        );
        left.appendChild(badgesRow);

        const actions = document.createElement('div');
        actions.className = 'live-ep-actions';

        const addRevealBtn = (label, targetPath) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'btn btn-ghost btn-xs';
          btn.textContent = label;
          btn.addEventListener('click', () => window.studio.revealPath(targetPath));
          actions.appendChild(btn);
        };

        addRevealBtn('Reveal Folder', ep.fullPath);
        if (ep.hasRunOfShow) addRevealBtn('Run of Show', ep.runOfShowPath);
        if (ep.hasNotebookLmPrep) addRevealBtn('Prep Bundle', ep.notebookLmPrepPath);
        if (ep.hasClipCandidates) addRevealBtn('Clips JSON', ep.clipCandidatesPath);

        row.appendChild(left);
        row.appendChild(actions);
        el.liveEpisodesContainer.appendChild(row);
      });

      if (calendarWeeks.length > 0) {
        const calWrap = document.createElement('div');
        calWrap.className = 'live-calendar-strip';

        const calHeader = document.createElement('div');
        calHeader.className = 'pin-field-label';
        calHeader.textContent = 'SEASON 1 CALENDAR';
        calWrap.appendChild(calHeader);

        const calGrid = document.createElement('div');
        calGrid.className = 'live-calendar-grid';
        calendarWeeks.forEach((w) => {
          const cell = document.createElement('div');
          cell.className = `live-cal-item${w.done ? ' is-done' : ''}`;

          const top = document.createElement('div');
          top.className = 'live-cal-top';
          top.textContent = `Wk ${w.week} · ${w.date}`;

          const title = document.createElement('div');
          title.className = 'live-cal-title';
          title.textContent = w.title;

          const sub = document.createElement('div');
          sub.className = 'live-cal-sub';
          sub.textContent = `${w.track} · ${w.prepLoad}`;

          cell.appendChild(top);
          cell.appendChild(title);
          cell.appendChild(sub);
          calGrid.appendChild(cell);
        });
        calWrap.appendChild(calGrid);
        el.liveEpisodesContainer.appendChild(calWrap);
      }
    }

    // Mined Short Clip Candidates
    const allClips = [];
    episodes.forEach((ep) => {
      if (Array.isArray(ep.clips) && ep.clips.length > 0) {
        ep.clips.forEach((clip) => {
          allClips.push({ ep, clip });
        });
      }
    });

    el.liveClipsCount.textContent = `${allClips.length} ${allClips.length === 1 ? 'clip' : 'clips'}`;
    el.liveClipsContainer.innerHTML = '';

    if (allClips.length === 0) {
      el.liveClipsContainer.innerHTML =
        '<div class="empty-inline-msg">No mined clip candidates yet. Select an OBS recording and click Mine Short Clips.</div>';
      return;
    }

    allClips.forEach(({ ep, clip }) => {
      const card = document.createElement('article');
      card.className = 'live-clip-card';

      const topRow = document.createElement('div');
      topRow.className = 'outlier-card-top';

      const score = Number(clip.hook_score ?? clip.hookScore ?? 0);
      const scorePill = document.createElement('span');
      scorePill.className = `outlier-score-pill ${score >= 8 ? 'is-gold' : 'is-cyan'}`;
      scorePill.textContent = `${score.toFixed(1)} / 10`;

      const start = clip.start_time || clip.startTime || '0:00';
      const end = clip.end_time || clip.endTime || '0:00';
      const dur = clip.duration_sec || clip.durationSec;
      const meta = document.createElement('span');
      meta.className = 'outlier-meta-line';
      meta.textContent = [ep.dirName, `${start} → ${end}`, dur ? `${dur}s` : ''].filter(Boolean).join(' · ');

      topRow.appendChild(scorePill);
      topRow.appendChild(meta);
      card.appendChild(topRow);

      const title = document.createElement('h3');
      title.className = 'outlier-title';
      title.textContent = clip.title || clip.slug || 'Mined Short Clip';
      card.appendChild(title);

      const hookLine = clip.hook_line || clip.hookLine || '';
      if (hookLine) {
        const hookEl = document.createElement('p');
        hookEl.className = 'outlier-hook-quote';
        hookEl.textContent = `“${hookLine}”`;
        card.appendChild(hookEl);
      }

      if (clip.why_it_works || clip.whyItWorks) {
        const whyEl = document.createElement('p');
        whyEl.className = 'live-clip-why';
        whyEl.textContent = clip.why_it_works || clip.whyItWorks;
        card.appendChild(whyEl);
      }

      const footer = document.createElement('div');
      footer.className = 'live-clip-footer';

      const promoteBtn = document.createElement('button');
      promoteBtn.type = 'button';
      promoteBtn.className = 'btn btn-gold btn-sm btn-promote-live-clip';
      promoteBtn.textContent = '→ Send to Studio Project';
      promoteBtn.disabled = state.running;
      promoteBtn.addEventListener('click', async () => {
        await handlePromoteClip(ep, clip);
      });

      footer.appendChild(promoteBtn);
      card.appendChild(footer);

      el.liveClipsContainer.appendChild(card);
    });
  }

  async function loadLiveOverview() {
    try {
      state.live = await window.studio.getLiveOverview();
      renderLiveOverview();
    } catch (err) {
      console.error('Failed to load Live overview:', err);
    }
  }

  async function handleRunPreLive() {
    if (state.running) return;
    clearConsoleLog();
    openConsole('Running Sunday Pre-Live Prep...', 'running');
    setRunningUI(true, 'Running Sunday Pre-Live Prep...');

    try {
      const ep = Number(el.selectPreLiveEp.value || 0);
      const noUpload = Boolean(el.chkPreLiveNoUpload.checked);
      const res = await window.studio.runSundayLive({
        mode: 'pre-live',
        ep,
        noUpload,
      });
      if (res && res.overview) {
        state.live = res.overview;
        renderLiveOverview();
      }
      if (res && res.ok) {
        el.ideasLiveConsoleDot.className = 'status-dot dot-success';
        el.ideasLiveConsoleStatus.textContent = 'Sunday Pre-Live Prep completed.';
      } else {
        el.ideasLiveConsoleDot.className = 'status-dot dot-error';
        el.ideasLiveConsoleStatus.textContent = (res && res.error) || 'Sunday Pre-Live Prep failed.';
      }
    } catch (err) {
      el.ideasLiveConsoleDot.className = 'status-dot dot-error';
      el.ideasLiveConsoleStatus.textContent = err.message;
    } finally {
      setRunningUI(false);
    }
  }

  async function handlePickObsRecording() {
    const res = await window.studio.pickFile('footage');
    if (res && !res.canceled && res.filePaths && res.filePaths.length > 0) {
      state.selectedObsVideo = res.filePaths[0];
      el.postLiveVideoLabel.textContent = basename(state.selectedObsVideo);
      el.postLiveVideoLabel.title = state.selectedObsVideo;
      el.btnRunPostLive.disabled = state.running || !state.selectedObsVideo;
    }
  }

  async function handleRunPostLive() {
    if (state.running || !state.selectedObsVideo) return;
    clearConsoleLog();
    openConsole('Mining Short clips from recording...', 'running');
    setRunningUI(true, 'Mining Short clips from recording...');

    try {
      const ep = Number(el.selectPostLiveEp.value || 0);
      const res = await window.studio.runSundayLive({
        mode: 'post-live',
        videoPath: state.selectedObsVideo,
        ep,
      });
      if (res && res.overview) {
        state.live = res.overview;
        renderLiveOverview();
      }
      if (res && res.ok) {
        el.ideasLiveConsoleDot.className = 'status-dot dot-success';
        el.ideasLiveConsoleStatus.textContent = 'Post-Live Clip Miner completed.';
      } else {
        el.ideasLiveConsoleDot.className = 'status-dot dot-error';
        el.ideasLiveConsoleStatus.textContent = (res && res.error) || 'Post-Live Clip Miner failed.';
      }
    } catch (err) {
      el.ideasLiveConsoleDot.className = 'status-dot dot-error';
      el.ideasLiveConsoleStatus.textContent = err.message;
    } finally {
      setRunningUI(false);
    }
  }

  async function handlePromoteClip(ep, clip) {
    if (state.running) return;
    let sourceVideo = clip.source_video || clip.sourceVideo || (ep && ep.sourceVideo) || state.selectedObsVideo || '';

    if (!sourceVideo) {
      const picked = await window.studio.pickFile('footage');
      if (!picked || picked.canceled || !picked.filePaths || picked.filePaths.length === 0) {
        return;
      }
      sourceVideo = picked.filePaths[0];
    }

    clearConsoleLog();
    openConsole(`Sending "${clip.title || clip.slug || 'clip'}" to Studio project...`, 'running');
    setRunningUI(true, 'Cutting clip & creating Studio project...');

    try {
      const res = await window.studio.promoteClipToStudio({
        sourceVideo,
        startTime: clip.start_time || clip.startTime,
        endTime: clip.end_time || clip.endTime,
        slug: clip.slug || clip.title || 'live-clip',
        title: clip.title || '',
        hookLine: clip.hook_line || clip.hookLine || '',
        whyItWorks: clip.why_it_works || clip.whyItWorks || '',
      });

      if (res && res.ok && res.slug) {
        el.ideasLiveConsoleDot.className = 'status-dot dot-success';
        el.ideasLiveConsoleStatus.textContent = `Created project videos/${res.slug}. Opening...`;
        if (window.__studioBridge && typeof window.__studioBridge.openProject === 'function') {
          await window.__studioBridge.openProject(res.slug);
        }
      } else {
        el.ideasLiveConsoleDot.className = 'status-dot dot-error';
        el.ideasLiveConsoleStatus.textContent = (res && res.error) || 'Failed to promote clip.';
      }
    } catch (err) {
      el.ideasLiveConsoleDot.className = 'status-dot dot-error';
      el.ideasLiveConsoleStatus.textContent = err.message;
    } finally {
      setRunningUI(false);
    }
  }

  // ===== Event Wiring =====
  el.tabBtnOutlierPulse.addEventListener('click', () => switchSubTab('pulse'));
  el.tabBtnSundayLive.addEventListener('click', () => switchSubTab('live'));

  el.btnRefreshPulse.addEventListener('click', handleRefreshPulse);
  el.btnRevealDigest.addEventListener('click', () => {
    if (!state.pulse) return;
    const target = state.pulse.latestMdPath || state.pulse.rollingMdPath || state.pulse.latestJsonPath;
    if (target) window.studio.revealPath(target);
  });

  el.btnRunPreLive.addEventListener('click', handleRunPreLive);
  el.btnPickObsRecording.addEventListener('click', handlePickObsRecording);
  el.btnRunPostLive.addEventListener('click', handleRunPostLive);
  el.btnRevealLiveDir.addEventListener('click', () => {
    if (state.live && state.live.liveDir) {
      window.studio.revealPath(state.live.liveDir);
    }
  });
  el.btnRefreshLiveOverview.addEventListener('click', loadLiveOverview);

  el.btnCancelIdeasLive.addEventListener('click', async () => {
    await window.studio.cancelIdeasLiveTask();
  });

  el.btnToggleIdeasConsole.addEventListener('click', () => {
    state.consoleCollapsed = !state.consoleCollapsed;
    el.ideasLiveLogOutput.classList.toggle('hidden', state.consoleCollapsed);
    el.btnToggleIdeasConsole.textContent = state.consoleCollapsed ? 'Expand' : 'Collapse';
  });

  if (window.studio && window.studio.onIdeasLiveLog) {
    window.studio.onIdeasLiveLog((entry) => {
      appendConsoleLog(entry);
    });
  }

  window.addEventListener('studio:view-changed', (ev) => {
    if (ev && ev.detail && ev.detail.viewName === 'ideas') {
      loadOutlierPulse();
      loadLiveOverview();
    }
  });

  // Initial background load
  loadOutlierPulse();
  loadLiveOverview();
})();
