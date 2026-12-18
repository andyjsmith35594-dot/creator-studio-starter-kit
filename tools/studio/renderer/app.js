(() => {
  const state = {
    info: null,
    projects: [],
    filterQuery: '',
    stageFilter: 'all', // 'all' | 'script' | 'edit'
    activeView: 'new', // 'new' | 'detail' | 'brand'
    activeTab: 'overview', // 'overview' | 'script' | 'pins' | 'captions' | 'agent' | 'gate'
    selectedSlug: null,
    selectedProject: null,
    isRunningPipeline: false,
    lastCreatedSlug: null,
    scriptDirty: false,
    attach: {
      footagePath: '',
      audioPath: '',
      aspect: '9:16',
      transcribe: true,
      includeOutro: true,
      tighten: false,
      running: false,
    },
    pinNotes: [],
    pinScope: 'edit', // 'edit' | 'brand_rule'
    playhead: {
      seconds: null,
      formatted: '',
      autoSync: true,
      rangeMode: false,
      endAutoSync: false,
    },
    captions: {
      loadedSlug: null,
      mode: '9:16',
      positionProp: 'top',
      positionPx: 1175,
      topPx: 1175,
      groups: [],
      error: '',
      editingIds: new Set(),
    },
    brandVault: {
      data: null,
      activeFile: 'design.md',
      drafts: {
        'design.md': '',
        'outro.txt': '',
        'design.json': '',
      },
      localIndex: {
        stats: null,
        lastQuery: '',
        lastPillar: '',
        matches: [],
        elapsedMs: null,
        busy: false,
      },
    },
    promoteModal: {
      open: false,
      sceneFilename: '',
    },
    stage4: {
      env: null,
      config: null,
      runs: [],
      claimsAudit: null,
      audioSync: null,
      running: false,
      settingsOpen: false,
      gateModalOpen: false,
      pendingHandoff: null,
      handoffsBySlug: {},
      handoffPollTimer: null,
      checkingFingerprint: false,
    },
    watcher: {
      running: false,
      pid: null,
      shortsDir: '',
      longformDir: '',
      lastEvent: '',
      busy: false,
    },
    preview: {
      status: 'idle', // 'idle' | 'starting' | 'running' | 'error'
      slug: null,
      port: null,
      url: null,
      error: '',
    },
    render: {
      active: false,
      mode: null, // 'render' | 'check'
      slug: null,
      progress: null,
      consoleOpen: false,
      consoleCollapsed: false,
      lastOutputPath: null,
      lastFilename: null,
    },
    form: {
      mode: 'footage', // 'footage' | 'script'
      aspect: '9:16',
      name: '',
      footagePath: '',
      audioPath: '',
      extraAssetPaths: [],
      editGoal: '',
      reference: null,
      transcribe: true,
      includeOutro: true,
    },
    detailSplitMode: true,
  };

  // DOM refs
  const el = {
    brandLogo: document.getElementById('brandLogo'),
    btnNewVideo: document.getElementById('btnNewVideo'),
    btnBrandVault: document.getElementById('btnBrandVault'),
    btnIdeasLive: document.getElementById('btnIdeasLive'),
    appShell: document.querySelector('.app-shell'),
    btnCollapseSidebar: document.getElementById('btnCollapseSidebar'),
    btnExpandSidebar: document.getElementById('btnExpandSidebar'),
    detailSplitLayout: document.getElementById('detailSplitLayout'),
    btnToggleSplitView: document.getElementById('btnToggleSplitView'),

    projectSearch: document.getElementById('projectSearch'),
    stageFilterBtns: document.querySelectorAll('.stage-filter-btn'),
    projectCount: document.getElementById('projectCount'),
    projectList: document.getElementById('projectList'),

    btnWatcherToggle: document.getElementById('btnWatcherToggle'),
    watcherStatusDot: document.getElementById('watcherStatusDot'),
    watcherToggleLabel: document.getElementById('watcherToggleLabel'),
    btnRevealShortsQueue: document.getElementById('btnRevealShortsQueue'),
    btnRevealLongformQueue: document.getElementById('btnRevealLongformQueue'),

    viewNewVideo: document.getElementById('viewNewVideo'),
    viewProjectDetail: document.getElementById('viewProjectDetail'),
    viewBrandVault: document.getElementById('viewBrandVault'),
    viewIdeasLive: document.getElementById('viewIdeasLive'),

    newVideoEyebrow: document.getElementById('newVideoEyebrow'),
    newVideoSubtitle: document.getElementById('newVideoSubtitle'),
    createModeHint: document.getElementById('createModeHint'),
    btnModeFootage: document.getElementById('btnModeFootage'),
    btnModeScript: document.getElementById('btnModeScript'),
    createReferenceCard: document.getElementById('createReferenceCard'),
    createRefScore: document.getElementById('createRefScore'),
    createRefChannel: document.getElementById('createRefChannel'),
    createRefArchetype: document.getElementById('createRefArchetype'),
    createRefHook: document.getElementById('createRefHook'),
    btnClearReference: document.getElementById('btnClearReference'),
    aspectFormatHint: document.getElementById('aspectFormatHint'),
    btnAspect916: document.getElementById('btnAspect916'),
    btnAspect169: document.getElementById('btnAspect169'),
    fieldGroupFootage: document.getElementById('fieldGroupFootage'),
    createMediaGrid: document.getElementById('createMediaGrid'),
    fieldGroupAudio: document.getElementById('fieldGroupAudio'),
    createOptionsRow: document.getElementById('createOptionsRow'),
    footageFormatHint: document.getElementById('footageFormatHint'),
    inputProjectName: document.getElementById('inputProjectName'),
    slugPreview: document.getElementById('slugPreview'),
    dropFootage: document.getElementById('dropFootage'),
    footageEmpty: document.getElementById('footageEmpty'),
    footageFilled: document.getElementById('footageFilled'),
    footageFileName: document.getElementById('footageFileName'),
    btnClearFootage: document.getElementById('btnClearFootage'),

    dropAudio: document.getElementById('dropAudio'),
    audioEmpty: document.getElementById('audioEmpty'),
    audioFilled: document.getElementById('audioFilled'),
    audioFileName: document.getElementById('audioFileName'),
    btnClearAudio: document.getElementById('btnClearAudio'),

    dropAssets: document.getElementById('dropAssets'),
    assetsEmpty: document.getElementById('assetsEmpty'),
    assetsFilled: document.getElementById('assetsFilled'),
    assetsCountBadge: document.getElementById('assetsCountBadge'),
    assetsList: document.getElementById('assetsList'),

    inputEditGoal: document.getElementById('inputEditGoal'),
    chkTranscribe: document.getElementById('chkTranscribe'),
    chkOutro: document.getElementById('chkOutro'),
    btnCreateProject: document.getElementById('btnCreateProject'),
    formErrorBanner: document.getElementById('formErrorBanner'),

    pipelineConsoleCard: document.getElementById('pipelineConsoleCard'),
    pipelineStatusDot: document.getElementById('pipelineStatusDot'),
    pipelineStatusText: document.getElementById('pipelineStatusText'),
    pipelineLogOutput: document.getElementById('pipelineLogOutput'),
    btnOpenCreatedProject: document.getElementById('btnOpenCreatedProject'),

    detailPathMono: document.getElementById('detailPathMono'),
    detailSlugTitle: document.getElementById('detailSlugTitle'),
    detailBadges: document.getElementById('detailBadges'),
    previewLiveGroup: document.getElementById('previewLiveGroup'),
    btnStartPreview: document.getElementById('btnStartPreview'),
    btnReloadPreview: document.getElementById('btnReloadPreview'),
    btnOpenBrowser: document.getElementById('btnOpenBrowser'),
    btnStopPreview: document.getElementById('btnStopPreview'),
    btnCheckProject: document.getElementById('btnCheckProject'),
    btnRenderProject: document.getElementById('btnRenderProject'),
    btnRevealProject: document.getElementById('btnRevealProject'),
    btnRefreshProject: document.getElementById('btnRefreshProject'),

    previewStageCard: document.getElementById('previewStageCard'),
    previewCardLabel: document.getElementById('previewCardLabel'),
    previewViewport: document.getElementById('previewViewport'),
    previewUrlTag: document.getElementById('previewUrlTag'),
    previewIframe: document.getElementById('previewIframe'),
    previewEmptyOverlay: document.getElementById('previewEmptyOverlay'),
    btnLaunchPreviewCenter: document.getElementById('btnLaunchPreviewCenter'),
    previewLoadingOverlay: document.getElementById('previewLoadingOverlay'),
    previewLoadingSub: document.getElementById('previewLoadingSub'),
    previewErrorOverlay: document.getElementById('previewErrorOverlay'),
    previewErrorMessage: document.getElementById('previewErrorMessage'),
    btnRetryPreview: document.getElementById('btnRetryPreview'),
    previewMissingOverlay: document.getElementById('previewMissingOverlay'),
    attachFootagePanel: document.getElementById('attachFootagePanel'),
    btnAttachAspect916: document.getElementById('btnAttachAspect916'),
    btnAttachAspect169: document.getElementById('btnAttachAspect169'),
    attachDropFootage: document.getElementById('attachDropFootage'),
    attachFootageEmpty: document.getElementById('attachFootageEmpty'),
    attachFootageFilled: document.getElementById('attachFootageFilled'),
    attachFootageFileName: document.getElementById('attachFootageFileName'),
    btnClearAttachFootage: document.getElementById('btnClearAttachFootage'),
    attachDropAudio: document.getElementById('attachDropAudio'),
    attachAudioEmpty: document.getElementById('attachAudioEmpty'),
    attachAudioFilled: document.getElementById('attachAudioFilled'),
    attachAudioFileName: document.getElementById('attachAudioFileName'),
    btnClearAttachAudio: document.getElementById('btnClearAttachAudio'),
    chkAttachTranscribe: document.getElementById('chkAttachTranscribe'),
    chkAttachOutro: document.getElementById('chkAttachOutro'),
    chkAttachTighten: document.getElementById('chkAttachTighten'),
    btnAttachBuildTimeline: document.getElementById('btnAttachBuildTimeline'),
    attachErrorBanner: document.getElementById('attachErrorBanner'),
    attachConsoleCard: document.getElementById('attachConsoleCard'),
    attachStatusDot: document.getElementById('attachStatusDot'),
    attachStatusText: document.getElementById('attachStatusText'),
    attachLogOutput: document.getElementById('attachLogOutput'),

    renderConsoleCard: document.getElementById('renderConsoleCard'),
    renderStatusDot: document.getElementById('renderStatusDot'),
    renderStatusText: document.getElementById('renderStatusText'),
    renderProgressPct: document.getElementById('renderProgressPct'),
    btnCancelRenderInline: document.getElementById('btnCancelRenderInline'),
    btnToggleRenderConsole: document.getElementById('btnToggleRenderConsole'),
    btnCloseRenderConsole: document.getElementById('btnCloseRenderConsole'),
    renderProgressTrack: document.getElementById('renderProgressTrack'),
    renderProgressBar: document.getElementById('renderProgressBar'),
    renderSuccessBanner: document.getElementById('renderSuccessBanner'),
    renderSuccessFilename: document.getElementById('renderSuccessFilename'),
    btnPlayRenderedMp4: document.getElementById('btnPlayRenderedMp4'),
    btnRevealRenderedMp4: document.getElementById('btnRevealRenderedMp4'),
    renderLogOutput: document.getElementById('renderLogOutput'),

    cardEditGoal: document.getElementById('cardEditGoal'),
    detailEditGoal: document.getElementById('detailEditGoal'),
    scenesCount: document.getElementById('scenesCount'),
    detailScenes: document.getElementById('detailScenes'),
    btnRevealRenders: document.getElementById('btnRevealRenders'),
    detailRenders: document.getElementById('detailRenders'),
    cardInboxAssets: document.getElementById('cardInboxAssets'),
    btnRevealInbox: document.getElementById('btnRevealInbox'),
    detailInboxAssets: document.getElementById('detailInboxAssets'),
    editNotesTextarea: document.getElementById('editNotesTextarea'),
    btnSaveNotes: document.getElementById('btnSaveNotes'),
    notesSavedFeedback: document.getElementById('notesSavedFeedback'),

    // Stage 3: Workspace Tabs
    tabOverview: document.getElementById('tabOverview'),
    tabScript: document.getElementById('tabScript'),
    tabPinNotes: document.getElementById('tabPinNotes'),
    tabCaptions: document.getElementById('tabCaptions'),
    pinTabBadge: document.getElementById('pinTabBadge'),
    panelOverview: document.getElementById('panelOverview'),
    panelScript: document.getElementById('panelScript'),
    panelPinNotes: document.getElementById('panelPinNotes'),
    panelCaptions: document.getElementById('panelCaptions'),
    scriptRefBanner: document.getElementById('scriptRefBanner'),
    scriptRefScore: document.getElementById('scriptRefScore'),
    scriptRefChannel: document.getElementById('scriptRefChannel'),
    scriptRefArchetype: document.getElementById('scriptRefArchetype'),
    scriptRefTitle: document.getElementById('scriptRefTitle'),
    scriptRefHook: document.getElementById('scriptRefHook'),
    btnScriptRefWatch: document.getElementById('btnScriptRefWatch'),
    btnDraftScriptSdk: document.getElementById('btnDraftScriptSdk'),
    btnHandoffScript: document.getElementById('btnHandoffScript'),
    btnOpenTeleprompter: document.getElementById('btnOpenTeleprompter'),
    scriptWordMeta: document.getElementById('scriptWordMeta'),
    scriptSavedFeedback: document.getElementById('scriptSavedFeedback'),
    btnReloadScript: document.getElementById('btnReloadScript'),
    btnSaveScript: document.getElementById('btnSaveScript'),
    scriptErrorBanner: document.getElementById('scriptErrorBanner'),
    scriptTextarea: document.getElementById('scriptTextarea'),

    // Stage 3: Pin Notes
    previewPlayheadPill: document.getElementById('previewPlayheadPill'),
    btnPinSyncToggle: document.getElementById('btnPinSyncToggle'),
    btnPinSetIn: document.getElementById('btnPinSetIn'),
    pinEndGroup: document.getElementById('pinEndGroup'),
    inputPinEndTimestamp: document.getElementById('inputPinEndTimestamp'),
    btnPinSetOut: document.getElementById('btnPinSetOut'),
    btnPinClearRange: document.getElementById('btnPinClearRange'),
    pinScopeHint: document.getElementById('pinScopeHint'),
    inputPinTimestamp: document.getElementById('inputPinTimestamp'),
    selectPinScene: document.getElementById('selectPinScene'),
    btnScopeEdit: document.getElementById('btnScopeEdit'),
    btnScopeBrand: document.getElementById('btnScopeBrand'),
    inputPinText: document.getElementById('inputPinText'),
    btnSavePinNote: document.getElementById('btnSavePinNote'),
    pinErrorBanner: document.getElementById('pinErrorBanner'),
    pinListSummary: document.getElementById('pinListSummary'),
    pinNotesList: document.getElementById('pinNotesList'),

    // Stage 3: Captions Editor
    captionsPositionLabel: document.getElementById('captionsPositionLabel'),
    captionsTopSlider: document.getElementById('captionsTopSlider'),
    captionsTopNumber: document.getElementById('captionsTopNumber'),
    captionsSavedFeedback: document.getElementById('captionsSavedFeedback'),
    btnSaveCaptions: document.getElementById('btnSaveCaptions'),
    captionsErrorBanner: document.getElementById('captionsErrorBanner'),
    captionsEmptyNotice: document.getElementById('captionsEmptyNotice'),
    captionsEmptyText: document.getElementById('captionsEmptyText'),
    captionsGroupList: document.getElementById('captionsGroupList'),

    // Stage 3: Brand Vault
    brandVaultLogo: document.getElementById('brandVaultLogo'),
    vaultBrandName: document.getElementById('vaultBrandName'),
    vaultPositioning: document.getElementById('vaultPositioning'),
    vaultPersonalityRow: document.getElementById('vaultPersonalityRow'),
    btnRevealBrandDir: document.getElementById('btnRevealBrandDir'),
    btnRefreshVault: document.getElementById('btnRefreshVault'),
    vaultColorSwatches: document.getElementById('vaultColorSwatches'),
    vaultFontRow: document.getElementById('vaultFontRow'),
    sceneLibCount: document.getElementById('sceneLibCount'),
    btnRevealSceneLib: document.getElementById('btnRevealSceneLib'),
    vaultSceneLibrary: document.getElementById('vaultSceneLibrary'),
    brandSavedFeedback: document.getElementById('brandSavedFeedback'),
    btnSaveBrandFile: document.getElementById('btnSaveBrandFile'),
    brandErrorBanner: document.getElementById('brandErrorBanner'),
    brandFileTextarea: document.getElementById('brandFileTextarea'),

    // Zero-Quota Local Index Search (Brand Vault)
    localIndexStatsText: document.getElementById('localIndexStatsText'),
    btnRebuildLocalIndex: document.getElementById('btnRebuildLocalIndex'),
    inputLocalIndexSearch: document.getElementById('inputLocalIndexSearch'),
    selectLocalIndexPillar: document.getElementById('selectLocalIndexPillar'),
    btnSearchLocalIndex: document.getElementById('btnSearchLocalIndex'),
    localIndexErrorBanner: document.getElementById('localIndexErrorBanner'),
    localIndexSearchMeta: document.getElementById('localIndexSearchMeta'),
    localIndexResults: document.getElementById('localIndexResults'),

    // Stage 3: Promote Modal
    promoteModalOverlay: document.getElementById('promoteModalOverlay'),
    btnClosePromoteModal: document.getElementById('btnClosePromoteModal'),
    promoteSourceLabel: document.getElementById('promoteSourceLabel'),
    promoteDestDirLabel: document.getElementById('promoteDestDirLabel'),
    promoteDestPreview: document.getElementById('promoteDestPreview'),
    inputPromoteTargetName: document.getElementById('inputPromoteTargetName'),
    promoteErrorBanner: document.getElementById('promoteErrorBanner'),
    promoteOverwriteRow: document.getElementById('promoteOverwriteRow'),
    btnConfirmOverwritePromote: document.getElementById('btnConfirmOverwritePromote'),
    btnCancelPromoteModal: document.getElementById('btnCancelPromoteModal'),
    btnSubmitPromote: document.getElementById('btnSubmitPromote'),

    // Stage 4: Agent Bridge, Claims Gate & Audio Sync
    handoffBanner: document.getElementById('handoffBanner'),
    handoffBannerDot: document.getElementById('handoffBannerDot'),
    handoffBannerTitle: document.getElementById('handoffBannerTitle'),
    handoffBannerVersion: document.getElementById('handoffBannerVersion'),
    handoffBannerSteps: document.getElementById('handoffBannerSteps'),
    handoffBannerSubtitle: document.getElementById('handoffBannerSubtitle'),
    btnHandoffOpenApp: document.getElementById('btnHandoffOpenApp'),
    btnHandoffCopyAgain: document.getElementById('btnHandoffCopyAgain'),
    btnHandoffCheckNow: document.getElementById('btnHandoffCheckNow'),
    btnHandoffRenderNext: document.getElementById('btnHandoffRenderNext'),
    btnHandoffDismiss: document.getElementById('btnHandoffDismiss'),

    btnGateStatusPill: document.getElementById('btnGateStatusPill'),
    tabAgentGate: document.getElementById('tabAgentGate'),
    tabClaimsGate: document.getElementById('tabClaimsGate'),
    gateTabBadge: document.getElementById('gateTabBadge'),
    panelAgentGate: document.getElementById('panelAgentGate'),
    panelClaimsGate: document.getElementById('panelClaimsGate'),
    btnGateRunSdkAudit: document.getElementById('btnGateRunSdkAudit'),
    btnSendNotesFromPins: document.getElementById('btnSendNotesFromPins'),

    agentTransportPill: document.getElementById('agentTransportPill'),
    btnToggleAgentSettings: document.getElementById('btnToggleAgentSettings'),
    agentSettingsPanel: document.getElementById('agentSettingsPanel'),
    selectAgentMode: document.getElementById('selectAgentMode'),
    selectAgentCli: document.getElementById('selectAgentCli'),
    customCliRow: document.getElementById('customCliRow'),
    inputCustomCliCmd: document.getElementById('inputCustomCliCmd'),
    chkAutoResolveNotes: document.getElementById('chkAutoResolveNotes'),
    chkOpenAntigravity: document.getElementById('chkOpenAntigravity'),
    agentSettingsSaved: document.getElementById('agentSettingsSaved'),
    btnSaveAgentSettings: document.getElementById('btnSaveAgentSettings'),

    btnStartEdit: document.getElementById('btnStartEdit'),
    btnSendNotes: document.getElementById('btnSendNotes'),
    btnCopyAgentPrompt: document.getElementById('btnCopyAgentPrompt'),
    btnOpenAntigravity: document.getElementById('btnOpenAntigravity'),
    btnCancelAgentRun: document.getElementById('btnCancelAgentRun'),
    agentFeedbackBanner: document.getElementById('agentFeedbackBanner'),
    agentConsoleCard: document.getElementById('agentConsoleCard'),
    agentStatusDot: document.getElementById('agentStatusDot'),
    agentStatusText: document.getElementById('agentStatusText'),
    btnClearAgentConsole: document.getElementById('btnClearAgentConsole'),
    agentLogOutput: document.getElementById('agentLogOutput'),
    agentRunsCount: document.getElementById('agentRunsCount'),
    agentRunsList: document.getElementById('agentRunsList'),

    claimsGateBadge: document.getElementById('claimsGateBadge'),
    btnReauditClaims: document.getElementById('btnReauditClaims'),
    disclaimerCheckRow: document.getElementById('disclaimerCheckRow'),
    disclaimerCheckIcon: document.getElementById('disclaimerCheckIcon'),
    disclaimerCheckTitle: document.getElementById('disclaimerCheckTitle'),
    disclaimerCheckSub: document.getElementById('disclaimerCheckSub'),
    sdkGateCheckRow: document.getElementById('sdkGateCheckRow'),
    sdkGateCheckIcon: document.getElementById('sdkGateCheckIcon'),
    sdkGateCheckTitle: document.getElementById('sdkGateCheckTitle'),
    sdkGateCountsRow: document.getElementById('sdkGateCountsRow'),
    sdkGateCheckSub: document.getElementById('sdkGateCheckSub'),
    sdkGateErrorsList: document.getElementById('sdkGateErrorsList'),
    uncheckedAuditBlock: document.getElementById('uncheckedAuditBlock'),
    uncheckedAuditList: document.getElementById('uncheckedAuditList'),
    claimsCountLabel: document.getElementById('claimsCountLabel'),
    extractedClaimsList: document.getElementById('extractedClaimsList'),
    inputGateNotes: document.getElementById('inputGateNotes'),
    btnSendClaimsToAgent: document.getElementById('btnSendClaimsToAgent'),
    btnApproveGate: document.getElementById('btnApproveGate'),
    gateErrorBanner: document.getElementById('gateErrorBanner'),

    audioSyncBadge: document.getElementById('audioSyncBadge'),
    audioSyncFileText: document.getElementById('audioSyncFileText'),
    audioSyncMetaText: document.getElementById('audioSyncMetaText'),
    chkSyncRetranscribe: document.getElementById('chkSyncRetranscribe'),
    btnAttachMicFile: document.getElementById('btnAttachMicFile'),
    btnSyncAudio: document.getElementById('btnSyncAudio'),
    audioSyncErrorBanner: document.getElementById('audioSyncErrorBanner'),

    claimsGateModalOverlay: document.getElementById('claimsGateModalOverlay'),
    btnCloseGateModal: document.getElementById('btnCloseGateModal'),
    claimsGateModalSummary: document.getElementById('claimsGateModalSummary'),
    claimsGateModalCounts: document.getElementById('claimsGateModalCounts'),
    claimsGateModalList: document.getElementById('claimsGateModalList'),
    btnGateModalReview: document.getElementById('btnGateModalReview'),
    btnGateModalSendAgent: document.getElementById('btnGateModalSendAgent'),
    btnGateModalApproveRender: document.getElementById('btnGateModalApproveRender'),
  };

  function slugify(name) {
    return String(name || '')
      .trim()
      .toLowerCase()
      .replace(/[\s_]+/g, '-')
      .replace(/[^a-z0-9-]+/g, '')
      .replace(/-+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  function basename(filePath) {
    if (!filePath) return '';
    const parts = filePath.split(/[\\/]/);
    return parts[parts.length - 1] || filePath;
  }

  function formatShortDate(mtimeMs) {
    if (!mtimeMs) return '';
    const diffSec = Math.max(0, Math.floor((Date.now() - mtimeMs) / 1000));
    if (diffSec < 60) return 'now';
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h`;
    if (diffSec < 86400 * 7) return `${Math.floor(diffSec / 86400)}d`;
    const d = new Date(mtimeMs);
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }

  function showError(msg) {
    if (!msg) {
      el.formErrorBanner.textContent = '';
      el.formErrorBanner.classList.add('hidden');
      return;
    }
    el.formErrorBanner.textContent = msg;
    el.formErrorBanner.classList.remove('hidden');
  }

  function updateCreateButtonState() {
    const slug = slugify(state.form.name);
    const isScriptMode = state.form.mode === 'script';
    const canCreate = isScriptMode
      ? Boolean(slug && !state.isRunningPipeline)
      : Boolean(slug && state.form.footagePath && !state.isRunningPipeline);
    el.btnCreateProject.disabled = !canCreate;
    if (isScriptMode) {
      el.btnCreateProject.textContent = state.isRunningPipeline ? 'Creating Script Project...' : 'Create Script Project';
    } else {
      el.btnCreateProject.textContent = state.isRunningPipeline ? 'Creating Project...' : 'Create Project';
    }
  }

  function applyDetailSplitMode(isSplit) {
    state.detailSplitMode = Boolean(isSplit);
    if (el.detailSplitLayout) {
      el.detailSplitLayout.classList.toggle('is-split', state.detailSplitMode);
    }
    if (el.btnToggleSplitView) {
      el.btnToggleSplitView.textContent = state.detailSplitMode ? 'Stacked' : 'Split';
      el.btnToggleSplitView.title = state.detailSplitMode
        ? 'Switch to Stacked View (best for 16:9 long-form)'
        : 'Switch to Split View (best for 9:16 Shorts)';
    }
    try {
      localStorage.setItem('bfp_studio_detail_layout', state.detailSplitMode ? 'split' : 'stacked');
    } catch {}
  }

  function renderFormState() {
    const isLongform = state.form.aspect === '16:9';
    const isScriptMode = state.form.mode === 'script';

    if (el.btnModeFootage) el.btnModeFootage.classList.toggle('active', !isScriptMode);
    if (el.btnModeScript) el.btnModeScript.classList.toggle('active', isScriptMode);
    if (el.createModeHint) {
      el.createModeHint.textContent = isScriptMode
        ? 'Draft script & citations before filming'
        : 'Footage-first timeline scaffold';
    }

    if (el.fieldGroupFootage) el.fieldGroupFootage.classList.toggle('hidden', isScriptMode);
    if (el.fieldGroupAudio) el.fieldGroupAudio.classList.toggle('hidden', isScriptMode);
    if (el.createOptionsRow) el.createOptionsRow.classList.toggle('hidden', isScriptMode);
    if (el.createMediaGrid) el.createMediaGrid.classList.toggle('is-single-col', isScriptMode);

    if (el.createReferenceCard) {
      const ref = state.form.reference;
      if (ref && typeof ref === 'object') {
        el.createReferenceCard.classList.remove('hidden');
        const scoreVal = Number(ref.outlierScore);
        if (el.createRefScore) {
          el.createRefScore.textContent = Number.isFinite(scoreVal) ? `${scoreVal.toFixed(1)}×` : '';
          el.createRefScore.classList.toggle('hidden', !Number.isFinite(scoreVal));
        }
        if (el.createRefChannel) {
          el.createRefChannel.textContent = [ref.channel, ref.title].filter(Boolean).join(' · ');
        }
        if (el.createRefArchetype) {
          if (ref.archetype) {
            el.createRefArchetype.textContent = ref.archetype;
            el.createRefArchetype.classList.remove('hidden');
          } else {
            el.createRefArchetype.classList.add('hidden');
          }
        }
        if (el.createRefHook) {
          if (ref.openingHook) {
            el.createRefHook.textContent = `“${ref.openingHook}”`;
            el.createRefHook.classList.remove('hidden');
          } else {
            el.createRefHook.classList.add('hidden');
          }
        }
      } else {
        el.createReferenceCard.classList.add('hidden');
      }
    }

    if (el.btnAspect916) el.btnAspect916.classList.toggle('active', !isLongform);
    if (el.btnAspect169) el.btnAspect169.classList.toggle('active', isLongform);
    if (el.newVideoEyebrow) {
      if (isScriptMode) {
        el.newVideoEyebrow.textContent = 'PRE-PRODUCTION SCRIPT';
      } else {
        el.newVideoEyebrow.textContent = isLongform ? 'NEW LONG-FORM PIPELINE' : 'NEW SHORT PIPELINE';
      }
    }
    if (el.newVideoSubtitle) {
      if (isScriptMode) {
        el.newVideoSubtitle.textContent =
          'Start with a researched script, verified citations, and teleprompter cues — then attach your filmed A-roll whenever you are ready to build the HyperFrames timeline.';
      } else {
        el.newVideoSubtitle.textContent = isLongform
          ? 'Drop your talking-head A-roll and supporting assets to scaffold a 16:9 HyperFrames project, normalize audio to -16 LUFS, and auto-generate captions.'
          : 'Drop your talking-head A-roll and supporting assets to scaffold a 9:16 HyperFrames project, normalize audio to -16 LUFS, and auto-generate captions.';
      }
    }
    if (el.aspectFormatHint) {
      el.aspectFormatHint.textContent = isLongform
        ? 'Horizontal YouTube Long-Form (16:9)'
        : 'Vertical Short (Shorts / Reels)';
    }
    if (el.footageFormatHint) {
      el.footageFormatHint.textContent = isLongform
        ? 'MP4, MOV, M4V — 1920×1080 @ 30fps'
        : 'MP4, MOV, M4V — center-cropped to 1080×1920 @ 30fps';
    }
    if (el.inputEditGoal) {
      el.inputEditGoal.placeholder = isLongform
        ? 'e.g. Deep-dive YouTube explainer with left-rail science cards & study citations'
        : 'e.g. Fast-paced myth-busting Short, punch in on the 3 key stats';
    }

    const slug = slugify(state.form.name);
    el.slugPreview.textContent = slug ? `videos/${slug}` : 'videos/<slug>';

    // Footage
    if (state.form.footagePath) {
      el.footageEmpty.classList.add('hidden');
      el.footageFilled.classList.remove('hidden');
      el.dropFootage.classList.add('has-file');
      el.footageFileName.textContent = basename(state.form.footagePath);
      el.footageFileName.title = state.form.footagePath;
    } else {
      el.footageEmpty.classList.remove('hidden');
      el.footageFilled.classList.add('hidden');
      el.dropFootage.classList.remove('has-file');
      el.footageFileName.textContent = '';
    }

    // Separate Audio
    if (state.form.audioPath) {
      el.audioEmpty.classList.add('hidden');
      el.audioFilled.classList.remove('hidden');
      el.dropAudio.classList.add('has-file');
      el.audioFileName.textContent = basename(state.form.audioPath);
      el.audioFileName.title = state.form.audioPath;
    } else {
      el.audioEmpty.classList.remove('hidden');
      el.audioFilled.classList.add('hidden');
      el.dropAudio.classList.remove('has-file');
      el.audioFileName.textContent = '';
    }

    // Extra Assets
    const assets = state.form.extraAssetPaths;
    el.assetsList.innerHTML = '';
    if (assets.length > 0) {
      el.assetsEmpty.classList.add('hidden');
      el.assetsFilled.classList.remove('hidden');
      el.dropAssets.classList.add('has-file');
      el.assetsCountBadge.textContent = `${assets.length} ${assets.length === 1 ? 'FILE' : 'FILES'}`;

      assets.forEach((assetPath, idx) => {
        const li = document.createElement('li');
        li.className = 'asset-chip';

        const nameSpan = document.createElement('span');
        nameSpan.className = 'asset-chip-name';
        nameSpan.textContent = basename(assetPath);
        nameSpan.title = assetPath;

        const rmBtn = document.createElement('button');
        rmBtn.type = 'button';
        rmBtn.className = 'btn-icon-clear';
        rmBtn.title = 'Remove asset';
        rmBtn.textContent = '✕';
        rmBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          state.form.extraAssetPaths.splice(idx, 1);
          renderFormState();
        });

        li.appendChild(nameSpan);
        li.appendChild(rmBtn);
        el.assetsList.appendChild(li);
      });
    } else {
      el.assetsEmpty.classList.remove('hidden');
      el.assetsFilled.classList.add('hidden');
      el.dropAssets.classList.remove('has-file');
    }

    updateCreateButtonState();
  }

  function setDirty(kind, isDirty) {
    if (kind === 'script') {
      state.scriptDirty = Boolean(isDirty);
    }
    const map = {
      notes: el.btnSaveNotes,
      script: el.btnSaveScript,
      captions: el.btnSaveCaptions,
      brand: el.btnSaveBrandFile,
    };
    const btn = map[kind];
    if (btn) {
      btn.classList.toggle('btn-dirty', Boolean(isDirty));
    }
  }

  function switchView(viewName) {
    state.activeView = viewName;
    el.viewNewVideo.classList.toggle('hidden', viewName !== 'new');
    el.viewProjectDetail.classList.toggle('hidden', viewName !== 'detail');
    el.viewBrandVault.classList.toggle('hidden', viewName !== 'brand');
    if (el.viewIdeasLive) {
      el.viewIdeasLive.classList.toggle('hidden', viewName !== 'ideas');
    }
    el.btnBrandVault.classList.toggle('active', viewName === 'brand');
    if (el.btnIdeasLive) {
      el.btnIdeasLive.classList.toggle('active', viewName === 'ideas');
    }

    if (viewName !== 'detail') {
      stopHandoffPolling();
      if (state.preview.status === 'running' || state.preview.status === 'starting') {
        stopActivePreview();
      }
      if (viewName === 'new' || viewName === 'brand' || viewName === 'ideas') {
        state.selectedSlug = null;
        state.stage4.pendingHandoff = null;
      }
      renderProjectList();
    }

    window.dispatchEvent(new CustomEvent('studio:view-changed', { detail: { viewName } }));
  }

  function switchWorkspaceTab(tabName) {
    state.activeTab = tabName;
    el.tabOverview.classList.toggle('active', tabName === 'overview');
    el.tabOverview.setAttribute('aria-selected', tabName === 'overview' ? 'true' : 'false');
    if (el.tabScript) {
      el.tabScript.classList.toggle('active', tabName === 'script');
      el.tabScript.setAttribute('aria-selected', tabName === 'script' ? 'true' : 'false');
    }
    el.tabPinNotes.classList.toggle('active', tabName === 'pins');
    el.tabPinNotes.setAttribute('aria-selected', tabName === 'pins' ? 'true' : 'false');
    el.tabCaptions.classList.toggle('active', tabName === 'captions');
    el.tabCaptions.setAttribute('aria-selected', tabName === 'captions' ? 'true' : 'false');
    el.tabAgentGate.classList.toggle('active', tabName === 'agent');
    el.tabAgentGate.setAttribute('aria-selected', tabName === 'agent' ? 'true' : 'false');
    if (el.tabClaimsGate) {
      el.tabClaimsGate.classList.toggle('active', tabName === 'gate');
      el.tabClaimsGate.setAttribute('aria-selected', tabName === 'gate' ? 'true' : 'false');
    }

    el.panelOverview.classList.toggle('hidden', tabName !== 'overview');
    if (el.panelScript) {
      el.panelScript.classList.toggle('hidden', tabName !== 'script');
    }
    el.panelPinNotes.classList.toggle('hidden', tabName !== 'pins');
    el.panelCaptions.classList.toggle('hidden', tabName !== 'captions');
    el.panelAgentGate.classList.toggle('hidden', tabName !== 'agent');
    if (el.panelClaimsGate) {
      el.panelClaimsGate.classList.toggle('hidden', tabName !== 'gate');
    }

    if (tabName === 'captions' && state.selectedSlug && state.captions.loadedSlug !== state.selectedSlug) {
      loadCaptionsForProject(state.selectedSlug);
    }
    if ((tabName === 'agent' || tabName === 'gate') && state.selectedSlug) {
      loadStage4ForProject(state.selectedSlug);
    }
  }

  function renderProjectList() {
    const query = state.filterQuery.trim().toLowerCase();
    const filtered = state.projects.filter((p) => {
      if (query && !p.slug.toLowerCase().includes(query)) return false;
      if (state.stageFilter === 'script') return p.stage === 'script' || !p.hasHyperframes;
      if (state.stageFilter === 'edit') return p.stage === 'edit' && p.hasHyperframes;
      return true;
    });

    el.projectCount.textContent = String(state.projects.length);
    el.projectList.innerHTML = '';

    if (filtered.length === 0) {
      const msg = document.createElement('div');
      msg.className = 'empty-list-msg';
      msg.textContent = state.projects.length === 0 ? 'No video projects yet.' : 'No matching projects.';
      el.projectList.appendChild(msg);
      return;
    }

    for (const proj of filtered) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `project-item${state.activeView === 'detail' && state.selectedSlug === proj.slug ? ' active' : ''}`;

      const top = document.createElement('div');
      top.className = 'project-item-top';

      const slugSpan = document.createElement('span');
      slugSpan.className = 'project-item-slug';
      slugSpan.textContent = proj.slug;

      const dateSpan = document.createElement('span');
      dateSpan.className = 'project-item-date';
      dateSpan.textContent = formatShortDate(proj.mtimeMs);

      top.appendChild(slugSpan);
      top.appendChild(dateSpan);

      const meta = document.createElement('div');
      meta.className = 'project-item-meta';

      if (proj.stage === 'script' || !proj.hasHyperframes) {
        const scriptPill = document.createElement('span');
        scriptPill.className = 'project-script-pill';
        scriptPill.textContent = 'SCRIPT';
        meta.appendChild(scriptPill);
      } else {
        const hfStat = document.createElement('span');
        hfStat.className = 'dot-stat';
        hfStat.innerHTML = `<span class="mini-dot ${proj.hasHyperframes ? 'on-cyan' : ''}"></span>HF`;

        const capStat = document.createElement('span');
        capStat.className = 'dot-stat';
        capStat.innerHTML = `<span class="mini-dot ${proj.hasTranscript ? 'on-gold' : ''}"></span>Cap`;

        const rndStat = document.createElement('span');
        rndStat.className = 'dot-stat';
        const rCount = proj.renders ? proj.renders.length : 0;
        rndStat.innerHTML = `<span class="mini-dot ${rCount > 0 ? 'on-green' : ''}"></span>${rCount} MP4`;

        meta.appendChild(hfStat);
        meta.appendChild(capStat);
        meta.appendChild(rndStat);
      }

      const projAspect = proj.aspect === '16:9' ? '16:9' : '9:16';
      const aspectPill = document.createElement('span');
      aspectPill.className = `project-aspect-pill${projAspect === '16:9' ? ' is-longform' : ''}`;
      aspectPill.textContent = projAspect;

      meta.appendChild(aspectPill);

      btn.appendChild(top);
      btn.appendChild(meta);

      btn.addEventListener('click', () => {
        selectProject(proj.slug);
      });

      el.projectList.appendChild(btn);
    }
  }

  function makeBadge(text, variantClass) {
    const span = document.createElement('span');
    span.className = `status-badge ${variantClass}`;
    span.textContent = text;
    return span;
  }

  function countSpokenScriptWords(text) {
    const cleaned = String(text || '')
      .replace(/^#+\s.*$/gm, '')
      .replace(/^>\s.*$/gm, '')
      .replace(/\[[^\]]+\]/g, ' ')
      .replace(/[*_`>-]/g, ' ')
      .trim();
    if (!cleaned) return 0;
    return cleaned.split(/\s+/).filter(Boolean).length;
  }

  function updateScriptWordMeta() {
    if (!el.scriptWordMeta || !el.scriptTextarea) return;
    const words = countSpokenScriptWords(el.scriptTextarea.value);
    const totalSec = words ? Math.round((words / 150) * 60) : 0;
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    el.scriptWordMeta.textContent = `${words} words · ~${mins}:${String(secs).padStart(2, '0')}`;
  }

  function showScriptError(msg) {
    if (!el.scriptErrorBanner) return;
    if (!msg) {
      el.scriptErrorBanner.textContent = '';
      el.scriptErrorBanner.classList.add('hidden');
      return;
    }
    el.scriptErrorBanner.textContent = msg;
    el.scriptErrorBanner.classList.remove('hidden');
  }

  function renderScriptTab(proj) {
    if (!el.scriptTextarea) return;
    showScriptError('');
    const ref = proj && proj.studioMeta && proj.studioMeta.reference ? proj.studioMeta.reference : null;
    if (el.scriptRefBanner) {
      if (ref && typeof ref === 'object') {
        el.scriptRefBanner.classList.remove('hidden');
        const scoreVal = Number(ref.outlierScore);
        if (el.scriptRefScore) {
          el.scriptRefScore.textContent = Number.isFinite(scoreVal) ? `${scoreVal.toFixed(1)}×` : '';
          el.scriptRefScore.classList.toggle('hidden', !Number.isFinite(scoreVal));
        }
        if (el.scriptRefChannel) {
          el.scriptRefChannel.textContent = ref.channel || '';
        }
        if (el.scriptRefArchetype) {
          el.scriptRefArchetype.textContent = ref.archetype || '';
          el.scriptRefArchetype.classList.toggle('hidden', !ref.archetype);
        }
        if (el.scriptRefTitle) {
          el.scriptRefTitle.textContent = ref.title || '';
          el.scriptRefTitle.classList.toggle('hidden', !ref.title);
        }
        if (el.scriptRefHook) {
          el.scriptRefHook.textContent = ref.openingHook ? `“${ref.openingHook}”` : '';
          el.scriptRefHook.classList.toggle('hidden', !ref.openingHook);
        }
        if (el.btnScriptRefWatch) {
          el.btnScriptRefWatch.disabled = !ref.url;
        }
      } else {
        el.scriptRefBanner.classList.add('hidden');
      }
    }

    el.scriptTextarea.value = (proj && proj.scriptContent) || '';
    setDirty('script', false);
    if (el.scriptSavedFeedback) el.scriptSavedFeedback.classList.add('hidden');
    updateScriptWordMeta();
  }

  function renderAttachFootageState() {
    if (!el.attachFootagePanel) return;
    const isLongform = state.attach.aspect === '16:9';
    if (el.btnAttachAspect916) el.btnAttachAspect916.classList.toggle('active', !isLongform);
    if (el.btnAttachAspect169) el.btnAttachAspect169.classList.toggle('active', isLongform);

    if (state.attach.footagePath) {
      el.attachFootageEmpty.classList.add('hidden');
      el.attachFootageFilled.classList.remove('hidden');
      el.attachDropFootage.classList.add('has-file');
      el.attachFootageFileName.textContent = basename(state.attach.footagePath);
      el.attachFootageFileName.title = state.attach.footagePath;
    } else {
      el.attachFootageEmpty.classList.remove('hidden');
      el.attachFootageFilled.classList.add('hidden');
      el.attachDropFootage.classList.remove('has-file');
      el.attachFootageFileName.textContent = '';
    }

    if (state.attach.audioPath) {
      el.attachAudioEmpty.classList.add('hidden');
      el.attachAudioFilled.classList.remove('hidden');
      el.attachDropAudio.classList.add('has-file');
      el.attachAudioFileName.textContent = basename(state.attach.audioPath);
      el.attachAudioFileName.title = state.attach.audioPath;
    } else {
      el.attachAudioEmpty.classList.remove('hidden');
      el.attachAudioFilled.classList.add('hidden');
      el.attachDropAudio.classList.remove('has-file');
      el.attachAudioFileName.textContent = '';
    }

    if (el.chkAttachTranscribe) el.chkAttachTranscribe.checked = Boolean(state.attach.transcribe);
    if (el.chkAttachOutro) el.chkAttachOutro.checked = Boolean(state.attach.includeOutro);
    if (el.chkAttachTighten) el.chkAttachTighten.checked = Boolean(state.attach.tighten);

    if (el.btnAttachBuildTimeline) {
      el.btnAttachBuildTimeline.disabled = !state.attach.footagePath || state.attach.running;
      el.btnAttachBuildTimeline.textContent = state.attach.running
        ? 'Building Video Timeline...'
        : 'Build Video Timeline';
    }
  }

  function renderProjectDetail(proj) {
    state.selectedProject = proj;
    el.detailSlugTitle.textContent = proj.slug;
    el.detailPathMono.textContent = `videos/${proj.slug}`;

    // Badges
    el.detailBadges.innerHTML = '';
    const isLongform = proj.aspect === '16:9';
    el.detailBadges.appendChild(
      makeBadge(isLongform ? '16:9 Long-Form' : '9:16 Short', isLongform ? 'badge-gold' : 'badge-muted')
    );
    el.detailBadges.appendChild(
      makeBadge(
        proj.hasHyperframes ? 'HyperFrames Ready' : 'Script Stage',
        proj.hasHyperframes ? 'badge-cyan' : 'badge-gold'
      )
    );
    el.detailBadges.appendChild(
      makeBadge(proj.hasTranscript ? 'Captions Ready' : 'No Transcript', proj.hasTranscript ? 'badge-gold' : 'badge-muted')
    );
    const renderCount = proj.renders ? proj.renders.length : 0;
    el.detailBadges.appendChild(
      makeBadge(`${renderCount} ${renderCount === 1 ? 'Render' : 'Renders'}`, renderCount > 0 ? 'badge-green' : 'badge-muted')
    );

    // Edit Goal
    const editGoal = proj.studioMeta && proj.studioMeta.editGoal ? proj.studioMeta.editGoal.trim() : '';
    if (editGoal) {
      el.cardEditGoal.classList.remove('hidden');
      el.detailEditGoal.textContent = editGoal;
    } else {
      el.cardEditGoal.classList.add('hidden');
      el.detailEditGoal.textContent = '';
    }

    // Scenes
    const scenes = proj.scenes || [];
    el.scenesCount.textContent = String(scenes.length);
    el.detailScenes.innerHTML = '';
    const nonPromotable = new Set(['captions.html', 'brand_frame.html']);
    if (scenes.length === 0) {
      const empty = document.createElement('span');
      empty.className = 'empty-card-msg';
      empty.textContent = 'No composition files found.';
      el.detailScenes.appendChild(empty);
    } else {
      for (const scene of scenes) {
        if (nonPromotable.has(scene)) {
          const chip = document.createElement('span');
          chip.className = 'scene-chip';
          chip.textContent = scene;
          el.detailScenes.appendChild(chip);
        } else {
          const row = document.createElement('span');
          row.className = 'scene-row-chip';

          const nameSpan = document.createElement('span');
          nameSpan.className = 'scene-chip-name';
          nameSpan.textContent = scene;

          const promoteBtn = document.createElement('button');
          promoteBtn.type = 'button';
          promoteBtn.className = 'btn-promote-chip';
          promoteBtn.title = `Promote ${scene} to scene_library`;
          promoteBtn.textContent = '★ Promote';
          promoteBtn.addEventListener('click', () => openPromoteModal(scene));

          row.appendChild(nameSpan);
          row.appendChild(promoteBtn);
          el.detailScenes.appendChild(row);
        }
      }
    }

    // Populate Pin Notes Scene Dropdown
    populatePinSceneDropdown(scenes);

    // Renders
    const renders = proj.renders || [];
    el.detailRenders.innerHTML = '';
    if (renders.length === 0) {
      const li = document.createElement('li');
      li.className = 'empty-card-msg';
      li.textContent = 'No rendered MP4s in renders/ yet.';
      el.detailRenders.appendChild(li);
    } else {
      for (const file of renders) {
        const li = document.createElement('li');
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'render-btn';
        btn.title = 'Open in default video player';

        const nameSpan = document.createElement('span');
        nameSpan.textContent = file;

        const openSpan = document.createElement('span');
        openSpan.className = 'render-open-label';
        openSpan.textContent = 'Open ↗';

        btn.appendChild(nameSpan);
        btn.appendChild(openSpan);
        btn.addEventListener('click', () => {
          window.studio.openPath(`${proj.rendersDir}/${file}`);
        });

        li.appendChild(btn);
        el.detailRenders.appendChild(li);
      }
    }

    // Inbox Assets
    const inbox = proj.inboxAssets || [];
    el.detailInboxAssets.innerHTML = '';
    if (inbox.length > 0) {
      el.cardInboxAssets.classList.remove('hidden');
      for (const file of inbox) {
        const li = document.createElement('li');
        li.className = 'scene-chip';
        li.textContent = file;
        el.detailInboxAssets.appendChild(li);
      }
    } else {
      el.cardInboxAssets.classList.add('hidden');
    }

    // EDIT_NOTES.md
    el.editNotesTextarea.value = proj.editNotes || '';
    setDirty('notes', false);
    el.notesSavedFeedback.classList.add('hidden');

    renderScriptTab(proj);
    renderAttachFootageState();
    renderPreviewState();
    updateActionButtons();
  }

  function extractShortVersionLabel(filename) {
    const match = String(filename || '').match(/_v(\d+)\.mp4$/i);
    if (!match) return 'MP4';
    return `v${match[1].padStart(2, '0')}`;
  }

  function updateActionButtons() {
    const proj = state.selectedProject;
    const hasHf = Boolean(proj && proj.hasHyperframes);
    const nextFile = (proj && proj.nextRenderFilename) || 'output.mp4';
    const vTag = extractShortVersionLabel(nextFile);

    if (state.render.active && state.render.mode === 'render') {
      el.btnRenderProject.className = 'btn btn-red';
      el.btnRenderProject.textContent = 'Cancel Render';
      el.btnRenderProject.title = 'Stop active HyperFrames render';
      el.btnRenderProject.disabled = false;
      el.btnCheckProject.textContent = 'Check';
      el.btnCheckProject.disabled = true;
      el.btnCancelRenderInline.classList.remove('hidden');
    } else if (state.render.active && state.render.mode === 'check') {
      el.btnRenderProject.className = 'btn btn-gold';
      el.btnRenderProject.textContent = `Render ${vTag}`;
      el.btnRenderProject.title = `Render ${nextFile}`;
      el.btnRenderProject.disabled = true;
      el.btnCheckProject.textContent = 'Checking…';
      el.btnCheckProject.disabled = true;
      el.btnCancelRenderInline.classList.add('hidden');
    } else {
      el.btnRenderProject.className = 'btn btn-gold';
      el.btnRenderProject.textContent = `Render ${vTag}`;
      el.btnRenderProject.title = hasHf ? `Render ${nextFile}` : 'Requires project/index.html';
      el.btnRenderProject.disabled = !hasHf;
      el.btnCheckProject.textContent = 'Check';
      el.btnCheckProject.disabled = !hasHf;
      el.btnCancelRenderInline.classList.add('hidden');
    }
  }

  function renderPreviewState() {
    const proj = state.selectedProject;
    const hasHf = Boolean(proj && proj.hasHyperframes);

    el.previewEmptyOverlay.classList.add('hidden');
    el.previewLoadingOverlay.classList.add('hidden');
    el.previewErrorOverlay.classList.add('hidden');
    el.previewMissingOverlay.classList.add('hidden');

    if (!hasHf) {
      el.btnStartPreview.classList.add('hidden');
      el.btnStartPreview.disabled = true;
      el.previewLiveGroup.classList.add('hidden');
      el.previewIframe.classList.add('hidden');
      if (el.previewIframe.getAttribute('src')) {
        el.previewIframe.setAttribute('src', 'about:blank');
      }
      if (el.previewViewport) el.previewViewport.classList.add('hidden');
      if (el.attachFootagePanel) el.attachFootagePanel.classList.remove('hidden');
      if (el.previewCardLabel) el.previewCardLabel.textContent = 'PRE-PRODUCTION';
      el.previewUrlTag.textContent = 'Script Stage';
      return;
    }

    if (el.previewViewport) el.previewViewport.classList.remove('hidden');
    if (el.attachFootagePanel) el.attachFootagePanel.classList.add('hidden');
    if (el.previewCardLabel) el.previewCardLabel.textContent = 'PREVIEW';

    const matchesProject = state.preview.slug === state.selectedSlug;
    const status = matchesProject ? state.preview.status : 'idle';

    if (status === 'running' && state.preview.url) {
      el.btnStartPreview.classList.add('hidden');
      el.previewLiveGroup.classList.remove('hidden');
      el.previewIframe.classList.remove('hidden');
      if (el.previewIframe.getAttribute('src') !== state.preview.url) {
        el.previewIframe.setAttribute('src', state.preview.url);
      }
      el.previewUrlTag.textContent = state.preview.url;
    } else if (status === 'starting') {
      el.btnStartPreview.classList.remove('hidden');
      el.btnStartPreview.textContent = 'Starting…';
      el.btnStartPreview.disabled = true;
      el.previewLiveGroup.classList.add('hidden');
      el.previewIframe.classList.add('hidden');
      el.previewLoadingOverlay.classList.remove('hidden');
      el.previewUrlTag.textContent = 'Booting…';
    } else if (status === 'error') {
      el.btnStartPreview.classList.remove('hidden');
      el.btnStartPreview.textContent = 'Start Preview';
      el.btnStartPreview.disabled = false;
      el.previewLiveGroup.classList.add('hidden');
      el.previewIframe.classList.add('hidden');
      if (el.previewIframe.getAttribute('src')) {
        el.previewIframe.setAttribute('src', 'about:blank');
      }
      el.previewErrorMessage.textContent = state.preview.error || 'Could not start HyperFrames preview.';
      el.previewErrorOverlay.classList.remove('hidden');
      el.previewUrlTag.textContent = 'Error';
    } else {
      el.btnStartPreview.classList.remove('hidden');
      el.btnStartPreview.textContent = 'Start Preview';
      el.btnStartPreview.disabled = false;
      el.previewLiveGroup.classList.add('hidden');
      el.previewIframe.classList.add('hidden');
      if (el.previewIframe.getAttribute('src') && el.previewIframe.getAttribute('src') !== 'about:blank') {
        el.previewIframe.setAttribute('src', 'about:blank');
      }
      el.previewEmptyOverlay.classList.remove('hidden');
      el.previewUrlTag.textContent = 'Stopped';
    }
  }

  async function launchPreviewForSelected() {
    if (!state.selectedSlug || !state.selectedProject || !state.selectedProject.hasHyperframes) return;
    const targetSlug = state.selectedSlug;

    state.preview = {
      status: 'starting',
      slug: targetSlug,
      port: null,
      url: null,
      error: '',
    };
    el.previewLoadingSub.textContent = 'Allocating local port and booting composition server';
    renderPreviewState();

    const res = await window.studio.startPreview(targetSlug);
    if (state.selectedSlug !== targetSlug) {
      return;
    }

    if (res && res.ok) {
      state.preview = {
        status: 'running',
        slug: targetSlug,
        port: res.port,
        url: res.url,
        error: '',
      };
    } else {
      state.preview = {
        status: 'error',
        slug: targetSlug,
        port: null,
        url: null,
        error: (res && res.error) || 'Failed to launch HyperFrames preview.',
      };
    }
    renderPreviewState();
  }

  function updatePlayheadUI() {
    const hasLive = state.preview.status === 'running' && Boolean(state.playhead.formatted);
    if (el.previewPlayheadPill) {
      el.previewPlayheadPill.classList.toggle('hidden', !hasLive);
      if (hasLive) {
        el.previewPlayheadPill.textContent = state.playhead.formatted;
      }
    }
    if (el.pinEndGroup) {
      el.pinEndGroup.classList.toggle('hidden', !state.playhead.rangeMode);
    }
    if (el.btnPinSetIn) {
      el.btnPinSetIn.classList.toggle('hidden', state.playhead.rangeMode);
      el.btnPinSetIn.textContent = hasLive ? 'Set In' : '+ Range';
    }
    if (el.btnPinSetOut) {
      if (state.playhead.endAutoSync && hasLive) {
        el.btnPinSetOut.textContent = 'Set Out';
        el.btnPinSetOut.classList.add('is-live-end');
      } else {
        el.btnPinSetOut.textContent = hasLive ? 'Set Out' : 'Out';
        el.btnPinSetOut.classList.remove('is-live-end');
      }
    }
    if (el.btnPinSyncToggle) {
      el.btnPinSyncToggle.classList.toggle('hidden', !hasLive);
      if (hasLive) {
        const synced = state.playhead.rangeMode ? state.playhead.endAutoSync : state.playhead.autoSync;
        if (synced) {
          el.btnPinSyncToggle.textContent = state.playhead.rangeMode ? '● END LIVE' : '● SYNCED';
          el.btnPinSyncToggle.classList.add('is-synced');
          el.btnPinSyncToggle.classList.remove('is-manual');
        } else {
          el.btnPinSyncToggle.textContent = 'Sync ↻';
          el.btnPinSyncToggle.classList.remove('is-synced');
          el.btnPinSyncToggle.classList.add('is-manual');
        }
      }
    }
  }

  function resetPlayheadState() {
    state.playhead = { seconds: null, formatted: '', autoSync: true, rangeMode: false, endAutoSync: false };
    if (el.inputPinEndTimestamp) el.inputPinEndTimestamp.value = '';
    updatePlayheadUI();
  }

  async function stopActivePreview() {
    state.preview = {
      status: 'idle',
      slug: null,
      port: null,
      url: null,
      error: '',
    };
    resetPlayheadState();
    if (el.previewIframe.getAttribute('src')) {
      el.previewIframe.setAttribute('src', 'about:blank');
    }
    renderPreviewState();
    try {
      await window.studio.stopPreview();
    } catch {
      // Ignore stop errors
    }
  }

  function appendRenderLog(text) {
    el.renderLogOutput.textContent += text;
    el.renderLogOutput.scrollTop = el.renderLogOutput.scrollHeight;
  }

  function setRenderConsoleVisibility(open, collapsed = false) {
    state.render.consoleOpen = open;
    state.render.consoleCollapsed = collapsed;
    el.renderConsoleCard.classList.toggle('hidden', !open);
    el.renderLogOutput.classList.toggle('hidden', collapsed);
    el.btnToggleRenderConsole.textContent = collapsed ? 'Show Logs' : 'Collapse';
  }

  function resetRenderProgressBar(indeterminate = true) {
    el.renderProgressTrack.classList.remove('hidden');
    if (indeterminate) {
      el.renderProgressBar.classList.add('progress-indeterminate');
      el.renderProgressBar.style.width = '';
      el.renderProgressPct.classList.add('hidden');
    } else {
      el.renderProgressBar.classList.remove('progress-indeterminate');
    }
  }

  async function handleRenderOrCancel(bypassGate = false) {
    if (!state.selectedSlug || !state.selectedProject || !state.selectedProject.hasHyperframes) return;

    if (state.render.active && state.render.mode === 'render') {
      el.btnRenderProject.disabled = true;
      el.btnCancelRenderInline.disabled = true;
      el.renderStatusText.textContent = 'Canceling render…';
      await window.studio.cancelRender();
      el.btnCancelRenderInline.disabled = false;
      return;
    }

    if (state.render.active) return;

    const targetSlug = state.selectedSlug;

    // Stage 4: Guard against rendering before an active Antigravity handoff is applied
    if (!bypassGate) {
      const pending = state.stage4.handoffsBySlug[targetSlug];
      if (pending && pending.status === 'waiting') {
        const fp = await window.studio.getProjectFingerprint(targetSlug).catch(() => null);
        if (fp && fp.ok && Number(fp.latestMtimeMs) > Number(pending.startedAtMtimeMs)) {
          await applyDetectedHandoffEdits(targetSlug, pending);
        } else {
          const proceed = window.confirm(
            "Your Antigravity handoff brief hasn't been applied to the project files yet.\n\nSwitch to Antigravity and paste (⌘V) first so your changes appear in this render.\n\nClick OK to render anyway, or Cancel to wait."
          );
          if (!proceed) {
            pending.dismissed = false;
            renderHandoffBanner();
            if (el.handoffBanner) {
              el.handoffBanner.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
              el.handoffBanner.focus();
            }
            return;
          }
        }
      }
    }

    // Stage 4: Enforce Claims & Conflicts Gate before rendering
    if (!bypassGate) {
      const audit = await window.studio.auditClaimsGate(targetSlug);
      state.stage4.claimsAudit = audit;
      renderClaimsGateUI();
      if (audit && audit.status !== 'cleared') {
        openClaimsGateModal(audit);
        return;
      }
    }

    const nextFilename = state.selectedProject.nextRenderFilename || `${targetSlug}.mp4`;

    state.render.active = true;
    state.render.mode = 'render';
    state.render.slug = targetSlug;
    state.render.progress = null;
    state.render.lastOutputPath = null;
    state.render.lastFilename = null;

    setRenderConsoleVisibility(true, false);
    el.renderLogOutput.textContent = '';
    el.renderSuccessBanner.classList.add('hidden');
    el.renderStatusDot.className = 'status-dot dot-running';
    el.renderStatusText.textContent = `Rendering ${nextFilename}…`;
    resetRenderProgressBar(true);
    updateActionButtons();

    const res = await window.studio.startRender(targetSlug);

    state.render.active = false;
    state.render.mode = null;

    if (res && res.ok) {
      el.renderStatusDot.className = 'status-dot dot-success';
      el.renderStatusText.textContent = `Render complete: ${res.filename}`;
      el.renderProgressBar.classList.remove('progress-indeterminate');
      el.renderProgressBar.style.width = '100%';
      el.renderProgressPct.textContent = '100%';
      el.renderProgressPct.classList.remove('hidden');

      state.render.lastOutputPath = res.outputPath;
      state.render.lastFilename = res.filename;
      el.renderSuccessFilename.textContent = res.filename;
      el.renderSuccessBanner.classList.remove('hidden');

      await refreshProjects();
      if (state.selectedSlug === targetSlug) {
        const updated = await window.studio.getProject(targetSlug);
        renderProjectDetail(updated);
      }
    } else if (res && res.canceled) {
      el.renderStatusDot.className = 'status-dot dot-error';
      el.renderStatusText.textContent = 'Render canceled';
      el.renderProgressTrack.classList.add('hidden');
      el.renderProgressPct.classList.add('hidden');
    } else {
      el.renderStatusDot.className = 'status-dot dot-error';
      el.renderStatusText.textContent = (res && res.error) || 'Render failed';
      el.renderProgressTrack.classList.add('hidden');
      el.renderProgressPct.classList.add('hidden');
    }

    updateActionButtons();
  }

  async function handleCheckProject() {
    if (!state.selectedSlug || !state.selectedProject || !state.selectedProject.hasHyperframes) return;
    if (state.render.active) return;

    const targetSlug = state.selectedSlug;
    state.render.active = true;
    state.render.mode = 'check';
    state.render.slug = targetSlug;
    state.render.progress = null;

    setRenderConsoleVisibility(true, false);
    el.renderLogOutput.textContent = '';
    el.renderSuccessBanner.classList.add('hidden');
    el.renderStatusDot.className = 'status-dot dot-running';
    el.renderStatusText.textContent = `Running HyperFrames check on ${targetSlug}…`;
    resetRenderProgressBar(true);
    updateActionButtons();

    const res = await window.studio.checkProject(targetSlug);

    state.render.active = false;
    state.render.mode = null;
    el.renderProgressTrack.classList.add('hidden');
    el.renderProgressPct.classList.add('hidden');

    if (res && res.ok) {
      el.renderStatusDot.className = 'status-dot dot-success';
      el.renderStatusText.textContent = 'HyperFrames check passed';
    } else {
      el.renderStatusDot.className = 'status-dot dot-error';
      el.renderStatusText.textContent =
        (res && res.error) || `HyperFrames check exited with code ${res ? res.exitCode : 1}`;
    }

    updateActionButtons();
  }

  async function refreshProjects() {
    state.projects = await window.studio.listProjects();
    renderProjectList();
  }

  async function selectProject(slug) {
    try {
      if (state.preview.slug && state.preview.slug !== slug) {
        await stopActivePreview();
      }
      if (state.render.slug && state.render.slug !== slug && !state.render.active) {
        setRenderConsoleVisibility(false, false);
      }
      const details = await window.studio.getProject(slug);
      state.selectedSlug = slug;
      window.dispatchEvent(new CustomEvent('studio:project-selected', { detail: { slug } }));
      state.captions.loadedSlug = null;
      state.captions.editingIds = new Set();
      state.attach = {
        footagePath: '',
        audioPath: '',
        aspect: details.aspect === '16:9' ? '16:9' : '9:16',
        transcribe: true,
        includeOutro: true,
        tighten: false,
        running: false,
      };
      if (el.attachErrorBanner) el.attachErrorBanner.classList.add('hidden');
      if (el.attachConsoleCard) el.attachConsoleCard.classList.add('hidden');
      if (el.attachLogOutput) el.attachLogOutput.textContent = '';

      state.stage4.pendingHandoff = state.stage4.handoffsBySlug[slug] || null;
      applyDetailSplitMode(details.aspect !== '16:9');
      switchView('detail');
      const isScriptStage = details.stage === 'script' || !details.hasHyperframes;
      switchWorkspaceTab(isScriptStage ? 'script' : 'overview');
      renderProjectList();
      renderProjectDetail(details);
      renderHandoffBanner();
      if (state.stage4.pendingHandoff && state.stage4.pendingHandoff.status === 'waiting') {
        startHandoffPolling(slug);
        checkHandoffProgress(slug, false);
      } else {
        stopHandoffPolling();
      }
      await loadPinNotesForProject(slug);
      await loadStage4ForProject(slug);
    } catch (err) {
      console.error(err);
    }
  }

  // ===== Stage 3: Pin Notes =====
  function populatePinSceneDropdown(scenes) {
    const prev = el.selectPinScene.value;
    el.selectPinScene.innerHTML = '';
    const genOpt = document.createElement('option');
    genOpt.value = 'general';
    genOpt.textContent = 'General';
    el.selectPinScene.appendChild(genOpt);

    for (const s of scenes) {
      const opt = document.createElement('option');
      opt.value = s;
      opt.textContent = s;
      el.selectPinScene.appendChild(opt);
    }

    if (prev && Array.from(el.selectPinScene.options).some((o) => o.value === prev)) {
      el.selectPinScene.value = prev;
    } else {
      el.selectPinScene.value = 'general';
    }
  }

  function setPinScope(scope) {
    state.pinScope = scope === 'brand_rule' ? 'brand_rule' : 'edit';
    el.btnScopeEdit.classList.toggle('active', state.pinScope === 'edit');
    el.btnScopeBrand.classList.toggle('active', state.pinScope === 'brand_rule');
    if (state.pinScope === 'brand_rule') {
      el.pinScopeHint.textContent = 'Appends to brand/design.md';
      el.pinScopeHint.className = 'pin-scope-hint scope-brand';
    } else {
      el.pinScopeHint.textContent = 'Appends to EDIT_NOTES.md';
      el.pinScopeHint.className = 'pin-scope-hint scope-edit';
    }
  }

  function showPinError(msg) {
    if (!msg) {
      el.pinErrorBanner.textContent = '';
      el.pinErrorBanner.classList.add('hidden');
      return;
    }
    el.pinErrorBanner.textContent = msg;
    el.pinErrorBanner.classList.remove('hidden');
  }

  async function loadPinNotesForProject(slug) {
    try {
      const notes = await window.studio.listPinNotes(slug);
      if (state.selectedSlug !== slug) return;
      state.pinNotes = Array.isArray(notes) ? notes : [];
      renderPinNotes();
    } catch (err) {
      console.error(err);
      state.pinNotes = [];
      renderPinNotes();
    }
  }

  function renderPinNotes() {
    const notes = state.pinNotes || [];
    const unresolvedCount = notes.filter((n) => !n.resolved).length;

    if (unresolvedCount > 0) {
      el.pinTabBadge.textContent = String(unresolvedCount);
      el.pinTabBadge.classList.remove('hidden');
    } else {
      el.pinTabBadge.classList.add('hidden');
    }

    el.pinListSummary.textContent = `${notes.length} ${notes.length === 1 ? 'note' : 'notes'} · ${unresolvedCount} open`;
    updateStage4Buttons();
    el.pinNotesList.innerHTML = '';

    if (notes.length === 0) {
      const li = document.createElement('li');
      li.className = 'empty-card-msg';
      li.textContent = 'No pin notes yet. Add a timestamped cut note or permanent brand rule above.';
      el.pinNotesList.appendChild(li);
      return;
    }

    for (const note of notes) {
      const li = document.createElement('li');
      li.className = `pin-note-item${note.resolved ? ' resolved' : ''}`;

      const left = document.createElement('div');
      left.className = 'pin-note-left';

      const chk = document.createElement('input');
      chk.type = 'checkbox';
      chk.className = 'pin-resolve-check';
      chk.checked = Boolean(note.resolved);
      chk.title = note.resolved ? 'Mark unresolved' : 'Mark resolved';
      chk.addEventListener('change', async () => {
        if (!state.selectedSlug) return;
        const res = await window.studio.togglePinNote(state.selectedSlug, note.id);
        if (res && res.ok) {
          state.pinNotes = res.notes;
          renderPinNotes();
        }
      });

      const body = document.createElement('div');
      body.className = 'pin-note-body';

      const meta = document.createElement('div');
      meta.className = 'pin-note-meta';

      const tsPill = document.createElement('span');
      tsPill.className = 'pin-ts-pill';
      tsPill.textContent = note.endTimestamp
        ? `${note.timestamp || '0:00'}–${note.endTimestamp}`
        : note.timestamp || '0:00';

      const scopeBadge = document.createElement('span');
      const isRule = note.scope === 'brand_rule';
      scopeBadge.className = `file-badge ${isRule ? 'badge-gold' : 'badge-cyan'}`;
      scopeBadge.textContent = isRule ? 'BRAND RULE' : 'THIS EDIT';

      const sceneTag = document.createElement('span');
      sceneTag.className = 'pin-scene-tag';
      sceneTag.textContent = note.scene || 'general';

      meta.appendChild(tsPill);
      meta.appendChild(scopeBadge);
      meta.appendChild(sceneTag);

      const textDiv = document.createElement('div');
      textDiv.className = 'pin-note-text';
      textDiv.textContent = note.text;

      body.appendChild(meta);
      body.appendChild(textDiv);

      left.appendChild(chk);
      left.appendChild(body);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn-icon-clear';
      delBtn.title = 'Delete pin note';
      delBtn.textContent = '✕';
      delBtn.addEventListener('click', async () => {
        if (!state.selectedSlug) return;
        const res = await window.studio.deletePinNote(state.selectedSlug, note.id);
        if (res && res.ok) {
          state.pinNotes = res.notes;
          renderPinNotes();
        }
      });

      li.appendChild(left);
      li.appendChild(delBtn);
      el.pinNotesList.appendChild(li);
    }
  }

  async function handleSavePinNote() {
    if (!state.selectedSlug) return;
    showPinError('');
    const text = el.inputPinText.value.trim();
    if (!text) {
      showPinError('Please enter a note before saving.');
      return;
    }

    el.btnSavePinNote.disabled = true;
    try {
      const res = await window.studio.addPinNote(state.selectedSlug, {
        timestamp: el.inputPinTimestamp.value.trim() || '0:00',
        endTimestamp: state.playhead.rangeMode ? el.inputPinEndTimestamp.value.trim() : '',
        scene: el.selectPinScene.value || 'general',
        text,
        scope: state.pinScope,
      });

      if (res && res.ok) {
        state.pinNotes = res.notes;
        el.inputPinText.value = '';
        state.playhead.rangeMode = false;
        state.playhead.endAutoSync = false;
        state.playhead.autoSync = true;
        if (el.inputPinEndTimestamp) el.inputPinEndTimestamp.value = '';
        if (state.playhead.formatted) {
          el.inputPinTimestamp.value = state.playhead.formatted;
        }
        updatePlayheadUI();
        renderPinNotes();
        if (state.pinScope === 'edit') {
          const updated = await window.studio.getProject(state.selectedSlug);
          if (state.selectedSlug === updated.slug) {
            state.selectedProject = updated;
            el.editNotesTextarea.value = updated.editNotes || '';
          }
        }
      } else {
        showPinError((res && res.error) || 'Could not save pin note.');
      }
    } finally {
      el.btnSavePinNote.disabled = false;
    }
  }

  // ===== Stage 3: Promote Winner Modal =====
  function sanitizeSceneNameClient(name) {
    return String(name || '')
      .trim()
      .replace(/\.html$/i, '')
      .toLowerCase()
      .replace(/[\s-]+/g, '_')
      .replace(/[^a-z0-9_]+/g, '')
      .replace(/_+/g, '_')
      .replace(/^_+|_+$/g, '');
  }

  function updatePromotePreview() {
    const sanitized = sanitizeSceneNameClient(el.inputPromoteTargetName.value);
    el.promoteDestPreview.textContent = sanitized ? `${sanitized}.html` : '<name>.html';
    el.btnSubmitPromote.disabled = !sanitized;
  }

  function openPromoteModal(sceneFilename) {
    state.promoteModal.open = true;
    state.promoteModal.sceneFilename = sceneFilename;
    el.promoteSourceLabel.textContent = sceneFilename;
    if (el.promoteDestDirLabel) {
      el.promoteDestDirLabel.textContent =
        state.selectedProject && state.selectedProject.aspect === '16:9'
          ? 'templates/black_flag_longform/scene_library/'
          : 'templates/black_flag_short/scene_library/';
    }
    el.inputPromoteTargetName.value = sanitizeSceneNameClient(sceneFilename);
    el.promoteErrorBanner.classList.add('hidden');
    el.promoteOverwriteRow.classList.add('hidden');
    updatePromotePreview();
    el.promoteModalOverlay.classList.remove('hidden');
    el.inputPromoteTargetName.focus();
  }

  function closePromoteModal() {
    state.promoteModal.open = false;
    state.promoteModal.sceneFilename = '';
    el.promoteModalOverlay.classList.add('hidden');
  }

  async function submitPromote(overwrite = false) {
    if (!state.selectedSlug || !state.promoteModal.sceneFilename) return;
    el.promoteErrorBanner.classList.add('hidden');
    el.btnSubmitPromote.disabled = true;
    el.btnConfirmOverwritePromote.disabled = true;

    try {
      const res = await window.studio.promoteScene(
        state.selectedSlug,
        state.promoteModal.sceneFilename,
        el.inputPromoteTargetName.value,
        overwrite
      );

      if (res && res.ok) {
        closePromoteModal();
        if (state.brandVault.data) {
          state.brandVault.data.sceneLibrary = res.library;
        }
      } else if (res && res.exists) {
        el.promoteOverwriteRow.classList.remove('hidden');
      } else {
        el.promoteErrorBanner.textContent = (res && res.error) || 'Failed to promote scene.';
        el.promoteErrorBanner.classList.remove('hidden');
      }
    } finally {
      el.btnSubmitPromote.disabled = false;
      el.btnConfirmOverwritePromote.disabled = false;
      updatePromotePreview();
    }
  }

  // ===== Stage 3: Interactive Captions Editor =====
  function tokenizeCaptionHtml(htmlStr) {
    const doc = new DOMParser().parseFromString(String(htmlStr || ''), 'text/html');
    const tokens = [];

    function pushTextWords(text, cls) {
      const words = String(text || '').split(/\s+/).filter(Boolean);
      for (const w of words) {
        tokens.push({ type: 'word', text: w, cls });
      }
    }

    function walk(node, inheritedCls = '') {
      if (node.nodeType === Node.TEXT_NODE) {
        pushTextWords(node.nodeValue, inheritedCls);
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;

      if (node.tagName === 'BR') {
        tokens.push({ type: 'br' });
        return;
      }

      let cls = inheritedCls;
      if (node.classList) {
        if (node.classList.contains('hl-red')) cls = 'hl-red';
        else if (node.classList.contains('hl-cyan')) cls = 'hl-cyan';
        else if (node.classList.contains('hl')) cls = 'hl';
      }
      for (const child of node.childNodes) {
        walk(child, cls);
      }
    }

    for (const child of doc.body.childNodes) {
      walk(child, '');
    }
    return tokens;
  }

  function escapeCaptionHtml(text) {
    return String(text || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#x27;');
  }

  function serializeCaptionTokens(tokens) {
    const lines = [[]];
    for (const tok of tokens) {
      if (tok.type === 'br') {
        lines.push([]);
      } else if (tok.type === 'word') {
        const esc = escapeCaptionHtml(tok.text);
        if (tok.cls) {
          lines[lines.length - 1].push(`<span class="${tok.cls}">${esc}</span>`);
        } else {
          lines[lines.length - 1].push(esc);
        }
      }
    }
    return lines.map((line) => line.join(' ')).join('<br />');
  }

  function tokensToEditableText(tokens) {
    const lines = [[]];
    for (const tok of tokens) {
      if (tok.type === 'br') {
        lines.push([]);
      } else if (tok.type === 'word') {
        lines[lines.length - 1].push(tok.text);
      }
    }
    return lines.map((line) => line.join(' ')).join('\n');
  }

  function applyEditedTextToTokens(rawText, prevTokens) {
    const normalized = String(rawText || '').replace(/<br\s*\/?>/gi, '\n');
    const prevWords = (prevTokens || []).filter((t) => t.type === 'word');
    const nextTokens = [];
    const lines = normalized.split(/\r?\n/);
    let wordIdx = 0;

    lines.forEach((line, lineIdx) => {
      if (lineIdx > 0) {
        nextTokens.push({ type: 'br' });
      }
      const words = line.trim().split(/\s+/).filter(Boolean);
      for (const w of words) {
        let cls = '';
        if (prevWords[wordIdx] && prevWords[wordIdx].text.toUpperCase() === w.toUpperCase()) {
          cls = prevWords[wordIdx].cls || '';
        }
        nextTokens.push({ type: 'word', text: w, cls });
        wordIdx += 1;
      }
    });
    return nextTokens;
  }

  function cycleHighlightClass(cls) {
    if (!cls) return 'hl';
    if (cls === 'hl') return 'hl-cyan';
    if (cls === 'hl-cyan') return 'hl-red';
    return '';
  }

  function getCaptionBounds(mode = state.captions.mode) {
    if (mode === '16:9') {
      return {
        minInput: 20,
        maxInput: 400,
        minSlider: 30,
        maxSlider: 260,
        defaultVal: 62,
        label: 'CAPTION BOTTOM OFFSET',
      };
    }
    return {
      minInput: 400,
      maxInput: 1700,
      minSlider: 900,
      maxSlider: 1450,
      defaultVal: 1175,
      label: 'FACE CLEARANCE TOP',
    };
  }

  function configureCaptionsPositionControls(mode) {
    const b = getCaptionBounds(mode);
    if (el.captionsPositionLabel) {
      el.captionsPositionLabel.textContent = b.label;
    }
    if (el.captionsTopSlider) {
      el.captionsTopSlider.min = String(b.minSlider);
      el.captionsTopSlider.max = String(b.maxSlider);
    }
    if (el.captionsTopNumber) {
      el.captionsTopNumber.min = String(b.minInput);
      el.captionsTopNumber.max = String(b.maxInput);
    }
  }

  function setCaptionsTopPx(val) {
    const b = getCaptionBounds(state.captions.mode);
    const parsed = Number(val);
    const num = Math.max(
      b.minInput,
      Math.min(b.maxInput, Math.round(Number.isFinite(parsed) ? parsed : b.defaultVal))
    );
    state.captions.positionPx = num;
    state.captions.topPx = num;
    el.captionsTopNumber.value = String(num);
    el.captionsTopSlider.value = String(Math.max(b.minSlider, Math.min(b.maxSlider, num)));
  }

  async function loadCaptionsForProject(slug) {
    el.captionsErrorBanner.classList.add('hidden');
    el.captionsEmptyNotice.classList.add('hidden');
    el.captionsGroupList.innerHTML = '';

    const res = await window.studio.loadCaptions(slug);
    if (state.selectedSlug !== slug) return;

    if (!res || !res.ok) {
      state.captions.loadedSlug = slug;
      state.captions.groups = [];
      state.captions.error = (res && res.error) || 'Could not load captions.html';
      el.captionsEmptyText.textContent = state.captions.error;
      el.captionsEmptyNotice.classList.remove('hidden');
      el.btnSaveCaptions.disabled = true;
      return;
    }

    const mode = res.mode === '16:9' ? '16:9' : '9:16';
    const b = getCaptionBounds(mode);
    state.captions.loadedSlug = slug;
    state.captions.mode = mode;
    state.captions.positionProp = res.positionProp || (mode === '16:9' ? 'bottom' : 'top');
    state.captions.error = '';
    state.captions.editingIds = new Set();
    configureCaptionsPositionControls(mode);
    const rawPos = res.positionPx ?? res.bottomPx ?? res.topPx;
    setCaptionsTopPx(rawPos !== undefined && rawPos !== null ? rawPos : b.defaultVal);
    state.captions.groups = (res.groups || []).map((g) => ({
      id: g.id,
      start: g.start,
      end: g.end,
      tokens: tokenizeCaptionHtml(g.html),
    }));
    el.btnSaveCaptions.disabled = false;
    setDirty('captions', false);
    renderCaptionsEditor();
  }

  function renderCaptionsEditor() {
    el.captionsGroupList.innerHTML = '';
    const groups = state.captions.groups || [];

    if (groups.length === 0 && !state.captions.error) {
      el.captionsEmptyText.textContent = 'No caption groups remaining in captions.html.';
      el.captionsEmptyNotice.classList.remove('hidden');
      return;
    }
    el.captionsEmptyNotice.classList.add('hidden');

    groups.forEach((group, groupIdx) => {
      const card = document.createElement('div');
      card.className = 'caption-group-card';

      const header = document.createElement('div');
      header.className = 'caption-group-header';

      const meta = document.createElement('div');
      meta.className = 'caption-group-meta';

      const idBadge = document.createElement('span');
      idBadge.className = 'caption-id-badge';
      idBadge.textContent = group.id;

      const timeRange = document.createElement('span');
      timeRange.className = 'caption-time-range';
      timeRange.textContent = `${Number(group.start).toFixed(2)}s – ${Number(group.end).toFixed(2)}s`;

      meta.appendChild(idBadge);
      meta.appendChild(timeRange);

      const actions = document.createElement('div');
      actions.className = 'caption-group-actions';

      const isEditing = state.captions.editingIds.has(group.id);
      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'btn btn-ghost btn-xs';
      editBtn.textContent = isEditing ? 'Close edit' : 'Edit text';
      editBtn.addEventListener('click', () => {
        if (state.captions.editingIds.has(group.id)) {
          state.captions.editingIds.delete(group.id);
        } else {
          state.captions.editingIds.add(group.id);
        }
        renderCaptionsEditor();
      });

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'btn btn-red btn-xs';
      removeBtn.title = 'Remove caption group (e.g. under a full-screen graphic scene)';
      removeBtn.textContent = 'Remove';
      removeBtn.addEventListener('click', () => {
        state.captions.groups.splice(groupIdx, 1);
        state.captions.editingIds.delete(group.id);
        renderCaptionsEditor();
      });

      actions.appendChild(editBtn);
      actions.appendChild(removeBtn);

      header.appendChild(meta);
      header.appendChild(actions);
      card.appendChild(header);

      if (isEditing) {
        const editBox = document.createElement('div');
        editBox.className = 'caption-edit-box';

        const ta = document.createElement('textarea');
        ta.className = 'caption-edit-textarea';
        ta.spellcheck = false;
        ta.value = tokensToEditableText(group.tokens);

        const footer = document.createElement('div');
        footer.className = 'caption-edit-footer';

        const hint = document.createElement('span');
        hint.className = 'mono-dim';
        hint.textContent = 'Press Enter or use <br /> for a line break';

        const applyBtn = document.createElement('button');
        applyBtn.type = 'button';
        applyBtn.className = 'btn btn-cyan btn-xs';
        applyBtn.textContent = 'Apply Text';
        applyBtn.addEventListener('click', () => {
          group.tokens = applyEditedTextToTokens(ta.value, group.tokens);
          state.captions.editingIds.delete(group.id);
          renderCaptionsEditor();
        });

        footer.appendChild(hint);
        footer.appendChild(applyBtn);
        editBox.appendChild(ta);
        editBox.appendChild(footer);
        card.appendChild(editBox);
      } else {
        const linesWrap = document.createElement('div');
        linesWrap.className = 'caption-lines-wrap';

        const lines = [[]];
        group.tokens.forEach((tok, tokIdx) => {
          if (tok.type === 'br') {
            lines.push([]);
          } else {
            lines[lines.length - 1].push({ tok, tokIdx });
          }
        });

        for (const line of lines) {
          const row = document.createElement('div');
          row.className = 'caption-line-row';

          for (const { tok, tokIdx } of line) {
            const pill = document.createElement('button');
            pill.type = 'button';
            pill.className = `word-pill${tok.cls ? ` ${tok.cls}` : ''}`;
            pill.textContent = tok.text;
            pill.title = 'Click to cycle highlight: White → Gold → Cyan → Red';
            pill.addEventListener('click', () => {
              group.tokens[tokIdx].cls = cycleHighlightClass(group.tokens[tokIdx].cls);
              renderCaptionsEditor();
            });
            row.appendChild(pill);
          }
          linesWrap.appendChild(row);
        }

        card.appendChild(linesWrap);
      }

      el.captionsGroupList.appendChild(card);
    });
  }

  async function handleSaveCaptions() {
    if (!state.selectedSlug || state.captions.error) return;
    el.captionsErrorBanner.classList.add('hidden');
    el.btnSaveCaptions.disabled = true;

    try {
      const payload = {
        positionPx: state.captions.positionPx,
        topPx: state.captions.positionPx,
        groups: state.captions.groups.map((g) => ({
          id: g.id,
          start: g.start,
          end: g.end,
          html: serializeCaptionTokens(g.tokens),
        })),
      };
      const res = await window.studio.saveCaptions(state.selectedSlug, payload);
      if (res && res.ok) {
        setDirty('captions', false);
        el.captionsSavedFeedback.classList.remove('hidden');
        setTimeout(() => {
          el.captionsSavedFeedback.classList.add('hidden');
        }, 2200);
      } else {
        el.captionsErrorBanner.textContent = (res && res.error) || 'Failed to save captions.';
        el.captionsErrorBanner.classList.remove('hidden');
      }
    } finally {
      el.btnSaveCaptions.disabled = false;
    }
  }

  // ===== Stage 3: Brand Vault =====
  async function loadBrandVault() {
    el.brandErrorBanner.classList.add('hidden');
    const [data] = await Promise.all([
      window.studio.getBrandVault(),
      loadLocalIndexStats(),
    ]);
    if (!data || !data.ok) return;

    state.brandVault.data = data;
    state.brandVault.drafts = {
      'design.md': data.designMd || '',
      'outro.txt': data.outroTxt || '',
      'design.json': data.designJsonRaw || '',
    };

    renderBrandVault();
  }

  // ===== Zero-Quota Local Index Search (Brand Vault) =====
  function formatSourcePill(sourceType) {
    switch (sourceType) {
      case 'canon':
        return { label: 'CANON', cls: 'source-canon' };
      case 'video_script':
        return { label: 'SCRIPT', cls: 'source-script' };
      case 'video_transcript':
        return { label: 'TRANSCRIPT', cls: 'source-transcript' };
      case 'video_notes':
        return { label: 'NOTES', cls: 'source-notes' };
      case 'video_audit':
        return { label: 'AUDIT', cls: 'source-audit' };
      case 'live':
        return { label: 'LIVE', cls: 'source-live' };
      case 'research':
        return { label: 'RESEARCH', cls: 'source-research' };
      default:
        return { label: String(sourceType || 'DOC').toUpperCase(), cls: '' };
    }
  }

  function renderLocalIndexStats() {
    if (!el.localIndexStatsText) return;
    const stats = state.brandVault.localIndex.stats;
    if (!stats || !stats.ok) {
      el.localIndexStatsText.textContent = 'Index unavailable';
      return;
    }
    const docs = Number(stats.total_docs || 0);
    const claims = Number(stats.total_claims || 0);
    const sizeKb = stats.db_size_kb != null ? ` · ${stats.db_size_kb} KB` : '';
    el.localIndexStatsText.textContent = `${docs} docs · ${claims} numeric claims${sizeKb}`;
  }

  async function loadLocalIndexStats() {
    if (!window.studio || !window.studio.getLocalIndexStats) return;
    try {
      const res = await window.studio.getLocalIndexStats();
      state.brandVault.localIndex.stats = res;
      renderLocalIndexStats();
      if (!state.brandVault.localIndex.lastQuery) {
        renderLocalIndexResults();
      }
    } catch {
      if (el.localIndexStatsText) {
        el.localIndexStatsText.textContent = 'Index unavailable';
      }
    }
  }

  function appendHighlightedSnippet(container, snippetText) {
    const raw = String(snippetText || '');
    const parts = raw.split(/(\[\[.*?\]\])/g);
    for (const part of parts) {
      if (part.startsWith('[[') && part.endsWith(']]')) {
        const mark = document.createElement('mark');
        mark.textContent = part.slice(2, -2);
        container.appendChild(mark);
      } else if (part) {
        container.appendChild(document.createTextNode(part));
      }
    }
  }

  function renderLocalIndexResults() {
    if (!el.localIndexResults) return;
    const lx = state.brandVault.localIndex;
    el.localIndexResults.innerHTML = '';

    if (!lx.lastQuery) {
      if (el.localIndexSearchMeta) {
        el.localIndexSearchMeta.classList.add('hidden');
      }
      const hint = document.createElement('div');
      hint.className = 'local-index-empty';
      hint.textContent =
        'Search across all video scripts, transcripts, canon docs, live episodes & research locally with zero API calls.';
      el.localIndexResults.appendChild(hint);
      return;
    }

    if (el.localIndexSearchMeta) {
      const ms = lx.elapsedMs != null ? ` in ${lx.elapsedMs} ms` : '';
      const pillarTag = lx.lastPillar ? ` · Pillar: ${lx.lastPillar}` : '';
      el.localIndexSearchMeta.textContent = `${lx.matches.length} match(es) for "${lx.lastQuery}"${pillarTag}${ms}`;
      el.localIndexSearchMeta.classList.remove('hidden');
    }

    if (!lx.matches.length) {
      const empty = document.createElement('div');
      empty.className = 'local-index-empty';
      empty.textContent = `No matches found for "${lx.lastQuery}". Try broader keywords or clear the pillar filter.`;
      el.localIndexResults.appendChild(empty);
      return;
    }

    for (const m of lx.matches) {
      const card = document.createElement('article');
      card.className = 'local-index-item';

      const top = document.createElement('div');
      top.className = 'local-index-item-top';

      const badges = document.createElement('div');
      badges.className = 'local-index-item-badges';

      const srcInfo = formatSourcePill(m.source_type);
      const srcPill = document.createElement('span');
      srcPill.className = `local-index-source-pill ${srcInfo.cls}`;
      srcPill.textContent = srcInfo.label;
      badges.appendChild(srcPill);

      if (m.pillar) {
        badges.appendChild(makeBadge(m.pillar, m.pillar === 'General' ? 'badge-neutral' : 'badge-gold'));
      }

      const titleSpan = document.createElement('span');
      titleSpan.className = 'local-index-item-title';
      titleSpan.textContent = m.title || m.slug || m.rel_path;
      badges.appendChild(titleSpan);

      const revealBtn = document.createElement('button');
      revealBtn.className = 'btn btn-xs btn-ghost';
      revealBtn.type = 'button';
      revealBtn.textContent = 'Reveal';
      revealBtn.title = m.rel_path || '';
      revealBtn.addEventListener('click', () => {
        const target = m.absPath || m.rel_path;
        if (target) window.studio.revealPath(target);
      });

      top.appendChild(badges);
      top.appendChild(revealBtn);
      card.appendChild(top);

      if (m.rel_path) {
        const pathEl = document.createElement('div');
        pathEl.className = 'local-index-item-path';
        pathEl.textContent = m.rel_path;
        card.appendChild(pathEl);
      }

      if (m.snippet) {
        const snipEl = document.createElement('div');
        snipEl.className = 'local-index-snippet';
        appendHighlightedSnippet(snipEl, m.snippet);
        card.appendChild(snipEl);
      }

      const nums = Array.isArray(m.numbers) ? m.numbers : [];
      const idents = Array.isArray(m.identifiers) ? m.identifiers : [];
      if (nums.length || idents.length) {
        const chipsRow = document.createElement('div');
        chipsRow.className = 'local-index-chips-row';
        for (const n of nums) {
          const chip = document.createElement('span');
          chip.className = 'local-index-num-chip';
          chip.textContent = n;
          chipsRow.appendChild(chip);
        }
        for (const id of idents) {
          const chip = document.createElement('span');
          chip.className = 'local-index-id-chip';
          chip.textContent = id;
          chipsRow.appendChild(chip);
        }
        card.appendChild(chipsRow);
      }

      el.localIndexResults.appendChild(card);
    }
  }

  async function handleSearchLocalIndex() {
    if (!el.inputLocalIndexSearch || !window.studio || !window.studio.searchLocalIndex) return;
    const query = el.inputLocalIndexSearch.value.trim();
    const pillar = el.selectLocalIndexPillar ? el.selectLocalIndexPillar.value : '';
    el.localIndexErrorBanner.classList.add('hidden');

    if (!query) {
      state.brandVault.localIndex.lastQuery = '';
      state.brandVault.localIndex.matches = [];
      state.brandVault.localIndex.elapsedMs = null;
      renderLocalIndexResults();
      return;
    }

    el.btnSearchLocalIndex.disabled = true;
    try {
      const res = await window.studio.searchLocalIndex({ query, pillar, limit: 12 });
      if (!res || !res.ok) {
        el.localIndexErrorBanner.textContent = (res && res.error) || 'Local index search failed.';
        el.localIndexErrorBanner.classList.remove('hidden');
        return;
      }
      state.brandVault.localIndex.lastQuery = query;
      state.brandVault.localIndex.lastPillar = pillar;
      state.brandVault.localIndex.matches = res.matches || [];
      state.brandVault.localIndex.elapsedMs = res.elapsed_ms;
      renderLocalIndexResults();
    } catch (err) {
      el.localIndexErrorBanner.textContent = err && err.message ? err.message : 'Local index search failed.';
      el.localIndexErrorBanner.classList.remove('hidden');
    } finally {
      el.btnSearchLocalIndex.disabled = false;
    }
  }

  async function handleRebuildLocalIndex() {
    if (!window.studio || !window.studio.rebuildLocalIndex) return;
    el.localIndexErrorBanner.classList.add('hidden');
    el.btnRebuildLocalIndex.disabled = true;
    const origText = el.btnRebuildLocalIndex.textContent;
    el.btnRebuildLocalIndex.textContent = '↻ Indexing…';

    try {
      const res = await window.studio.rebuildLocalIndex(true);
      if (!res || !res.ok) {
        el.localIndexErrorBanner.textContent = (res && res.error) || 'Re-index failed.';
        el.localIndexErrorBanner.classList.remove('hidden');
        return;
      }
      if (res.stats) {
        state.brandVault.localIndex.stats = res.stats;
      } else {
        await loadLocalIndexStats();
      }
      renderLocalIndexStats();
      if (state.brandVault.localIndex.lastQuery) {
        await handleSearchLocalIndex();
      }
    } catch (err) {
      el.localIndexErrorBanner.textContent = err && err.message ? err.message : 'Re-index failed.';
      el.localIndexErrorBanner.classList.remove('hidden');
    } finally {
      el.btnRebuildLocalIndex.disabled = false;
      el.btnRebuildLocalIndex.textContent = origText;
    }
  }

  function renderBrandVault() {
    const data = state.brandVault.data;
    if (!data) return;

    if (state.info && state.info.brandLogoPath) {
      el.brandVaultLogo.src = state.info.brandLogoPath;
    }

    const design = data.design || {};
    el.vaultBrandName.textContent = design.brand_name || 'Black Flag Performance';
    el.vaultPositioning.textContent =
      design.positioning || 'Evidence-based performance & longevity science.';

    // Personality pills
    el.vaultPersonalityRow.innerHTML = '';
    const traits = Array.isArray(design.personality) ? design.personality : [];
    for (const trait of traits) {
      el.vaultPersonalityRow.appendChild(makeBadge(trait, 'badge-gold'));
    }
    const pillars = Array.isArray(design.content_pillars) ? design.content_pillars : [];
    for (const pillar of pillars) {
      el.vaultPersonalityRow.appendChild(makeBadge(pillar, 'badge-cyan'));
    }

    // Color swatches
    el.vaultColorSwatches.innerHTML = '';
    const swatchEntries = [
      ['Canvas', design.background],
      ['Text', design.text],
      ['Gold', design.accent],
      ['Amber', design.accent_highlight],
      ['Cyan', design.accent_2],
      ['Alert', design.alert],
    ].filter(([, hex]) => Boolean(hex));

    for (const [label, hex] of swatchEntries) {
      const chip = document.createElement('div');
      chip.className = 'swatch-chip';

      const dot = document.createElement('span');
      dot.className = 'swatch-dot';
      dot.style.backgroundColor = hex;

      const info = document.createElement('div');
      info.className = 'swatch-info';
      const lblSpan = document.createElement('span');
      lblSpan.className = 'swatch-label';
      lblSpan.textContent = label;
      const hexSpan = document.createElement('span');
      hexSpan.className = 'swatch-hex';
      hexSpan.textContent = hex;
      info.appendChild(lblSpan);
      info.appendChild(hexSpan);

      chip.appendChild(dot);
      chip.appendChild(info);
      el.vaultColorSwatches.appendChild(chip);
    }

    // Typography
    el.vaultFontRow.innerHTML = '';
    const fontEntries = [
      ['Title', design.font_title],
      ['Body / Captions', design.font_body],
      ['Mono', design.font_mono],
    ].filter(([, name]) => Boolean(name));

    for (const [role, name] of fontEntries) {
      const chip = document.createElement('div');
      chip.className = 'font-chip';
      const roleSpan = document.createElement('span');
      roleSpan.className = 'font-chip-role';
      roleSpan.textContent = role;
      const nameSpan = document.createElement('span');
      nameSpan.className = 'font-chip-name';
      nameSpan.textContent = name;
      chip.appendChild(roleSpan);
      chip.appendChild(nameSpan);
      el.vaultFontRow.appendChild(chip);
    }

    // Scene Library
    const lib = data.sceneLibrary || [];
    el.sceneLibCount.textContent = String(lib.length);
    el.vaultSceneLibrary.innerHTML = '';
    if (lib.length === 0) {
      const msg = document.createElement('span');
      msg.className = 'empty-card-msg';
      msg.textContent = 'No .html templates found in scene_library/.';
      el.vaultSceneLibrary.appendChild(msg);
    } else {
      for (const item of lib) {
        const div = document.createElement('div');
        div.className = 'scene-lib-item';

        const name = document.createElement('span');
        name.className = 'scene-lib-name';
        name.textContent = item.filename;
        name.title = item.path;

        const metaWrap = document.createElement('span');
        metaWrap.className = 'scene-lib-meta';

        if (item.aspect) {
          const aspectBadge = document.createElement('span');
          aspectBadge.className = `scene-lib-aspect${item.aspect === '16:9' ? ' is-longform' : ''}`;
          aspectBadge.textContent = item.aspect;
          metaWrap.appendChild(aspectBadge);
        }

        const size = document.createElement('span');
        size.className = 'scene-lib-size';
        size.textContent = `${(item.sizeBytes / 1024).toFixed(1)} KB`;
        metaWrap.appendChild(size);

        div.appendChild(name);
        div.appendChild(metaWrap);
        el.vaultSceneLibrary.appendChild(div);
      }
    }

    renderBrandFileTab();
  }

  function renderBrandFileTab() {
    const active = state.brandVault.activeFile;
    document.querySelectorAll('.vault-file-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.brandFile === active);
    });
    el.brandFileTextarea.value = state.brandVault.drafts[active] ?? '';
    setDirty('brand', false);
  }

  async function handleSaveBrandFile() {
    const active = state.brandVault.activeFile;
    const content = el.brandFileTextarea.value;
    state.brandVault.drafts[active] = content;
    el.brandErrorBanner.classList.add('hidden');
    el.btnSaveBrandFile.disabled = true;

    try {
      const res = await window.studio.saveBrandFile(active, content);
      if (res && res.ok) {
        setDirty('brand', false);
        el.brandSavedFeedback.classList.remove('hidden');
        setTimeout(() => {
          el.brandSavedFeedback.classList.add('hidden');
        }, 2000);
        if (active === 'design.json') {
          await loadBrandVault();
        }
      } else {
        el.brandErrorBanner.textContent = (res && res.error) || 'Failed to save brand file.';
        el.brandErrorBanner.classList.remove('hidden');
      }
    } finally {
      el.btnSaveBrandFile.disabled = false;
    }
  }

  function setupDropzone(element, { multiple = false, onFiles, onClickPick }) {
    const enter = (e) => {
      e.preventDefault();
      e.stopPropagation();
      element.classList.add('drag-over');
    };
    const leave = (e) => {
      e.preventDefault();
      e.stopPropagation();
      element.classList.remove('drag-over');
    };

    element.addEventListener('dragenter', enter);
    element.addEventListener('dragover', enter);
    element.addEventListener('dragleave', leave);
    element.addEventListener('drop', (e) => {
      e.preventDefault();
      e.stopPropagation();
      element.classList.remove('drag-over');

      const files = Array.from(e.dataTransfer?.files || []);
      if (files.length === 0) return;

      const paths = files
        .map((file) => window.studio.getPathForFile(file))
        .filter((p) => typeof p === 'string' && p.length > 0);

      if (paths.length === 0) return;
      onFiles(multiple ? paths : [paths[0]]);
    });

    element.addEventListener('click', () => {
      onClickPick();
    });

    element.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onClickPick();
      }
    });
  }

  function appendConsoleLog(text) {
    el.pipelineLogOutput.textContent += text;
    el.pipelineLogOutput.scrollTop = el.pipelineLogOutput.scrollHeight;
  }

  async function handleCreateProject() {
    showError('');
    const slug = slugify(state.form.name);
    if (!slug) {
      showError('Please enter a valid project name.');
      return;
    }

    if (state.form.mode === 'script') {
      state.isRunningPipeline = true;
      state.lastCreatedSlug = null;
      updateCreateButtonState();

      try {
        const result = await window.studio.createScriptProject({
          name: state.form.name,
          aspect: state.form.aspect,
          editGoal: state.form.editGoal,
          extraAssetPaths: state.form.extraAssetPaths,
          reference: state.form.reference,
        });

        state.isRunningPipeline = false;
        updateCreateButtonState();

        if (result && result.ok) {
          state.form.reference = null;
          state.form.extraAssetPaths = [];
          await refreshProjects();
          await selectProject(result.slug);
          switchWorkspaceTab('script');
        } else {
          showError((result && result.error) || 'Failed to create script project.');
        }
      } catch (err) {
        state.isRunningPipeline = false;
        updateCreateButtonState();
        showError(err.message || String(err));
      }
      return;
    }

    if (!state.form.footagePath) {
      showError('Please select or drop A-roll footage.');
      return;
    }

    state.isRunningPipeline = true;
    state.lastCreatedSlug = null;
    updateCreateButtonState();

    el.pipelineConsoleCard.classList.remove('hidden');
    el.pipelineLogOutput.textContent = '';
    el.pipelineStatusDot.className = 'status-dot dot-running';
    el.pipelineStatusText.textContent = `Running pipeline for videos/${slug}...`;
    el.btnOpenCreatedProject.classList.add('hidden');

    const result = await window.studio.createProject({
      aspect: state.form.aspect,
      name: state.form.name,
      footagePath: state.form.footagePath,
      audioPath: state.form.audioPath,
      extraAssetPaths: state.form.extraAssetPaths,
      editGoal: state.form.editGoal,
      transcribe: state.form.transcribe,
      includeOutro: state.form.includeOutro,
    });

    state.isRunningPipeline = false;
    updateCreateButtonState();

    if (result && result.ok) {
      el.pipelineStatusDot.className = 'status-dot dot-success';
      el.pipelineStatusText.textContent = `Ready: videos/${result.slug}`;
      state.lastCreatedSlug = result.slug;
      el.btnOpenCreatedProject.classList.remove('hidden');
      await refreshProjects();
    } else {
      const errMsg = (result && result.error) || 'Pipeline failed.';
      el.pipelineStatusDot.className = 'status-dot dot-error';
      el.pipelineStatusText.textContent = 'Pipeline failed';
      showError(errMsg);
    }
  }

  // ===== Stage 4: Local AI Agent Bridge, Claims Gate & Audio Sync =====

  function appendAgentLog(text) {
    if (!text) return;
    el.agentLogOutput.textContent += text;
    el.agentLogOutput.scrollTop = el.agentLogOutput.scrollHeight;
  }

  function showAgentFeedback(msg, kind = 'info') {
    if (!msg) {
      el.agentFeedbackBanner.textContent = '';
      el.agentFeedbackBanner.className = 'agent-feedback-banner hidden';
      return;
    }
    el.agentFeedbackBanner.textContent = msg;
    el.agentFeedbackBanner.className = `agent-feedback-banner${kind === 'success' ? ' is-success' : kind === 'error' ? ' is-error' : ''}`;
  }

  function isHandoffTransportActive() {
    const env = state.stage4.env;
    const cfg = state.stage4.config;
    if (!cfg) return true;
    if (cfg.mode === 'handoff') return true;
    const hasCli = Boolean(env && env.clis && env.clis.length > 0);
    const customConfigured = cfg.selectedCliId === 'custom' && Boolean(cfg.customCommand);
    return !(hasCli || customConfigured);
  }

  function renderHandoffBanner() {
    if (!el.handoffBanner) return;
    const slug = state.selectedSlug;
    const handoff = slug ? state.stage4.handoffsBySlug[slug] || null : null;
    state.stage4.pendingHandoff = handoff;

    if (!handoff || handoff.dismissed) {
      el.handoffBanner.classList.add('hidden');
      el.handoffBanner.classList.remove('is-waiting', 'is-applied');
      return;
    }

    el.handoffBanner.classList.remove('hidden');
    el.handoffBannerVersion.textContent = handoff.versionLabel || 'V2';

    if (handoff.status === 'applied') {
      el.handoffBanner.classList.remove('is-waiting');
      el.handoffBanner.classList.add('is-applied');
      el.handoffBannerDot.className = 'status-dot dot-success';
      el.handoffBannerTitle.textContent = '✓ Edits detected from Antigravity — Preview refreshed!';
      el.handoffBannerSteps.classList.add('hidden');
      el.handoffBannerSubtitle.classList.remove('hidden');

      el.btnHandoffOpenApp.classList.add('hidden');
      el.btnHandoffCopyAgain.classList.add('hidden');
      el.btnHandoffCheckNow.classList.add('hidden');
      el.btnHandoffRenderNext.classList.remove('hidden');
    } else {
      el.handoffBanner.classList.remove('is-applied');
      el.handoffBanner.classList.add('is-waiting');
      el.handoffBannerDot.className = 'status-dot dot-warn';
      el.handoffBannerTitle.textContent = 'Antigravity Handoff Ready — Paste (⌘V) in Antigravity';
      el.handoffBannerSteps.classList.remove('hidden');
      el.handoffBannerSubtitle.classList.add('hidden');

      el.btnHandoffOpenApp.classList.remove('hidden');
      el.btnHandoffCopyAgain.classList.remove('hidden');
      el.btnHandoffCheckNow.classList.remove('hidden');
      el.btnHandoffRenderNext.classList.add('hidden');
    }
  }

  function stopHandoffPolling() {
    if (state.stage4.handoffPollTimer) {
      clearInterval(state.stage4.handoffPollTimer);
      state.stage4.handoffPollTimer = null;
    }
  }

  function startHandoffPolling(slug) {
    stopHandoffPolling();
    if (!slug) return;
    const handoff = state.stage4.handoffsBySlug[slug];
    if (!handoff || handoff.status !== 'waiting') return;
    state.stage4.handoffPollTimer = setInterval(() => {
      if (state.selectedSlug === slug && state.activeView === 'detail') {
        checkHandoffProgress(slug, false);
      }
    }, 2500);
  }

  async function applyDetectedHandoffEdits(slug, handoff) {
    handoff.status = 'applied';
    handoff.dismissed = false;
    stopHandoffPolling();

    if (state.selectedSlug === slug) {
      renderHandoffBanner();
      el.agentStatusDot.className = 'status-dot dot-success';
      el.agentStatusText.textContent = `${handoff.versionLabel} edits detected from Antigravity`;
      showAgentFeedback(
        `Detected updated project files for ${handoff.versionLabel}. Preview & project data refreshed.`,
        'success'
      );
    }

    await refreshProjects();
    if (state.selectedSlug !== slug) return;

    const details = await window.studio.getProject(slug);
    renderProjectDetail(details);
    await loadPinNotesForProject(slug);
    await loadStage4ForProject(slug);
    if (state.activeTab === 'captions') {
      await loadCaptionsForProject(slug);
    } else {
      state.captions.loadedSlug = null;
    }

    if (state.preview.status === 'running' && state.preview.url) {
      el.previewIframe.setAttribute('src', state.preview.url);
    }
  }

  async function checkHandoffProgress(slug, manual = false) {
    if (!slug || slug !== state.selectedSlug) return false;
    const handoff = state.stage4.handoffsBySlug[slug];
    if (!handoff || handoff.status !== 'waiting') return false;
    if (state.stage4.checkingFingerprint) return false;

    state.stage4.checkingFingerprint = true;
    if (manual && el.btnHandoffCheckNow) {
      el.btnHandoffCheckNow.disabled = true;
      el.btnHandoffCheckNow.textContent = 'Checking…';
    }
    try {
      const fp = await window.studio.getProjectFingerprint(slug);
      if (state.selectedSlug !== slug || handoff.status !== 'waiting') return false;
      if (fp && fp.ok && Number(fp.latestMtimeMs) > Number(handoff.startedAtMtimeMs)) {
        await applyDetectedHandoffEdits(slug, handoff);
        return true;
      }
      if (manual && el.btnHandoffCheckNow) {
        el.btnHandoffCheckNow.textContent = 'No changes yet';
        setTimeout(() => {
          if (el.btnHandoffCheckNow && handoff.status === 'waiting') {
            el.btnHandoffCheckNow.textContent = 'Check Now';
          }
        }, 1500);
      }
      return false;
    } catch (err) {
      console.error('Fingerprint check failed:', err);
      return false;
    } finally {
      state.stage4.checkingFingerprint = false;
      if (manual && el.btnHandoffCheckNow) {
        el.btnHandoffCheckNow.disabled = false;
        if (el.btnHandoffCheckNow.textContent === 'Checking…') {
          el.btnHandoffCheckNow.textContent = 'Check Now';
        }
      }
    }
  }

  function renderAgentConfigUI() {
    const env = state.stage4.env;
    const cfg = state.stage4.config;
    if (!env || !cfg) return;

    el.selectAgentMode.value = cfg.mode || 'auto';
    el.selectAgentCli.value = cfg.selectedCliId || 'auto';
    el.inputCustomCliCmd.value = cfg.customCommand || '';
    el.customCliRow.classList.toggle('hidden', cfg.selectedCliId !== 'custom');
    el.chkAutoResolveNotes.checked = Boolean(cfg.autoResolveSentNotes);
    el.chkOpenAntigravity.checked = Boolean(cfg.openAntigravityOnHandoff);

    const customConfigured = cfg.selectedCliId === 'custom' && Boolean(cfg.customCommand);
    const usesCli = !isHandoffTransportActive();

    if (usesCli) {
      const label = customConfigured
        ? 'Custom CLI'
        : (env.clis.find((c) => c.id === cfg.selectedCliId) || env.clis[0]).name;
      el.agentTransportPill.textContent = `CLI: ${label}`;
      el.agentTransportPill.classList.remove('is-handoff');
    } else {
      el.agentTransportPill.textContent = env.hasAntigravityApp
        ? 'Antigravity Handoff'
        : 'Prompt Handoff';
      el.agentTransportPill.classList.add('is-handoff');
    }

    el.btnOpenAntigravity.classList.toggle('hidden', !env.hasAntigravityApp);
  }

  function renderAgentRunsUI() {
    const runs = state.stage4.runs || [];
    el.agentRunsCount.textContent = `${runs.length} ${runs.length === 1 ? 'run' : 'runs'}`;
    el.agentRunsList.innerHTML = '';

    if (runs.length === 0) {
      const li = document.createElement('li');
      li.className = 'empty-list-msg';
      li.textContent = 'No agent edit passes logged yet. Click "Start Edit (V1)" to begin.';
      el.agentRunsList.appendChild(li);
      return;
    }

    for (const run of runs.slice(0, 8)) {
      const li = document.createElement('li');
      li.className = 'agent-run-item';

      const left = document.createElement('div');
      left.className = 'agent-run-left';

      const ver = document.createElement('span');
      ver.className = 'agent-run-version';
      ver.textContent = run.versionLabel || run.mode || 'PASS';

      const meta = document.createElement('span');
      meta.className = 'agent-run-meta';
      const when = run.createdAt ? formatShortDate(new Date(run.createdAt).getTime()) : '';
      meta.textContent = `${run.runnerLabel || run.transport} · ${run.status}${when ? ` · ${when}` : ''}`;

      left.appendChild(ver);
      left.appendChild(meta);

      const right = document.createElement('div');
      right.className = 'agent-run-right';

      if (run.promptPath) {
        const btnReveal = document.createElement('button');
        btnReveal.type = 'button';
        btnReveal.className = 'btn btn-ghost btn-xs';
        btnReveal.textContent = 'Brief';
        btnReveal.title = `Reveal ${run.promptFile || 'brief'}`;
        btnReveal.addEventListener('click', () => window.studio.revealPath(run.promptPath));
        right.appendChild(btnReveal);
      }

      li.appendChild(left);
      li.appendChild(right);
      el.agentRunsList.appendChild(li);
    }
  }

  function updateStage4Buttons() {
    const busy = state.stage4.running;
    const unresolvedEdit = (state.pinNotes || []).filter((n) => !n.resolved && n.scope === 'edit').length;
    const handoffMode = isHandoffTransportActive();

    el.btnStartEdit.disabled = busy || !state.selectedSlug;
    el.btnStartEdit.textContent = handoffMode
      ? 'Copy V1 Brief & Open Antigravity'
      : '▶ Start Edit (V1)';

    el.btnSendNotes.disabled = busy || !state.selectedSlug;
    if (handoffMode) {
      el.btnSendNotes.textContent =
        unresolvedEdit > 0
          ? `Copy ${unresolvedEdit} Note${unresolvedEdit === 1 ? '' : 's'} & Open Antigravity`
          : 'Copy Notes & Open Antigravity';
    } else {
      el.btnSendNotes.textContent =
        unresolvedEdit > 0 ? `Send Finished Notes (${unresolvedEdit})` : 'Send Finished Notes (V2)';
    }

    if (el.btnSendNotesFromPins) {
      el.btnSendNotesFromPins.disabled = busy || !state.selectedSlug;
      if (handoffMode) {
        el.btnSendNotesFromPins.textContent =
          unresolvedEdit > 0
            ? `Copy ${unresolvedEdit} Note${unresolvedEdit === 1 ? '' : 's'} for Antigravity →`
            : 'Copy Notes for Antigravity →';
      } else {
        el.btnSendNotesFromPins.textContent =
          unresolvedEdit > 0 ? `Send ${unresolvedEdit} Finished Note${unresolvedEdit === 1 ? '' : 's'} →` : 'Send Finished Notes →';
      }
    }
    el.btnCancelAgentRun.classList.toggle('hidden', !busy);
  }

  function renderClaimsGateUI() {
    const audit = state.stage4.claimsAudit;
    if (!audit) {
      el.btnGateStatusPill.classList.add('hidden');
      el.gateTabBadge.classList.add('hidden');
      return;
    }

    const status = audit.status; // 'cleared' | 'needs_review' | 'blocked'
    const labelMap = {
      cleared: 'CLEARED',
      needs_review: 'NEEDS REVIEW',
      blocked: 'BLOCKED',
    };
    const classMap = {
      cleared: 'gate-cleared',
      needs_review: 'gate-review',
      blocked: 'gate-blocked',
    };

    // Header pill
    el.btnGateStatusPill.classList.remove('hidden', 'gate-cleared', 'gate-review', 'gate-blocked');
    el.btnGateStatusPill.classList.add(classMap[status] || 'gate-review');
    el.btnGateStatusPill.textContent =
      status === 'cleared' ? 'Gate ✓' : status === 'blocked' ? 'Gate ✕' : 'Gate !';

    // Tab badge
    if (status === 'cleared') {
      el.gateTabBadge.classList.add('hidden');
    } else {
      el.gateTabBadge.textContent = status === 'blocked' ? '✕' : '!';
      el.gateTabBadge.classList.remove('hidden');
    }

    // Card badge
    el.claimsGateBadge.className = `gate-badge ${classMap[status] || 'gate-review'}`;
    el.claimsGateBadge.textContent = labelMap[status] || 'NEEDS REVIEW';

    // Disclaimer row
    el.disclaimerCheckRow.classList.remove('is-ok', 'is-missing');
    if (audit.disclaimerPresent) {
      el.disclaimerCheckRow.classList.add('is-ok');
      el.disclaimerCheckIcon.textContent = '✓';
      el.disclaimerCheckTitle.textContent = 'Mandatory Video Disclaimer Verified';
      el.disclaimerCheckSub.textContent = `Found in: ${(audit.disclaimerLocations || []).join(', ')}`;
    } else {
      el.disclaimerCheckRow.classList.add('is-missing');
      el.disclaimerCheckIcon.textContent = '✕';
      el.disclaimerCheckTitle.textContent = 'Missing Mandatory Video Disclaimer (Render Blocked)';
      el.disclaimerCheckSub.textContent = `Required on screen: "${audit.mandatoryDisclaimer}"`;
    }

    // SDK Deterministic Pre-Render Gate (claims_audit.json + audit_script.py --check-render)
    renderSdkGateUI(audit);

    // Unchecked audit items
    const unchecked = audit.uncheckedAuditItems || [];
    el.uncheckedAuditList.innerHTML = '';
    if (unchecked.length > 0) {
      el.uncheckedAuditBlock.classList.remove('hidden');
      for (const item of unchecked) {
        const li = document.createElement('li');
        li.className = 'claim-item is-warn';
        li.innerHTML = `<span class="claim-item-source">UNCHECKED</span>`;
        li.appendChild(document.createTextNode(item));
        el.uncheckedAuditList.appendChild(li);
      }
    } else {
      el.uncheckedAuditBlock.classList.add('hidden');
    }

    // Extracted claims
    const claims = audit.extractedClaims || [];
    el.claimsCountLabel.textContent = `${claims.length} found`;
    el.extractedClaimsList.innerHTML = '';
    if (claims.length === 0) {
      const li = document.createElement('li');
      li.className = 'empty-list-msg';
      li.textContent = 'No numeric or study claims detected in transcript or notes.';
      el.extractedClaimsList.appendChild(li);
    } else {
      for (const c of claims) {
        const li = document.createElement('li');
        li.className = 'claim-item';
        const src = document.createElement('span');
        src.className = 'claim-item-source';
        src.textContent = c.source;
        li.appendChild(src);
        li.appendChild(document.createTextNode(c.text));
        el.extractedClaimsList.appendChild(li);
      }
    }

    // Approval button state
    if (audit.approval && audit.approval.notes && !el.inputGateNotes.value) {
      el.inputGateNotes.value = audit.approval.notes;
    }
    el.btnApproveGate.disabled = !audit.disclaimerPresent;
    if (audit.approval && audit.approval.approved) {
      el.btnApproveGate.textContent = 'Reset Gate Approval';
      el.btnApproveGate.classList.remove('btn-gold');
      el.btnApproveGate.classList.add('btn-ghost');
    } else {
      el.btnApproveGate.textContent = 'Approve & Clear Gate';
      el.btnApproveGate.classList.remove('btn-ghost');
      el.btnApproveGate.classList.add('btn-gold');
    }
  }

  function renderAudioSyncUI() {
    const sync = state.stage4.audioSync;
    if (!sync) return;

    el.audioSyncBadge.className = 'gate-badge';
    if (sync.syncMeta) {
      el.audioSyncBadge.classList.add('gate-cleared');
      el.audioSyncBadge.textContent = 'SYNCED';
      el.audioSyncFileText.textContent = sync.externalMic ? sync.externalMic.relPath : sync.syncMeta.micFile;
      const offsetStr = `${sync.syncMeta.offsetMs >= 0 ? '+' : ''}${sync.syncMeta.offsetMs} ms`;
      el.audioSyncMetaText.textContent = `Offset: ${offsetStr} · Confidence: ${sync.syncMeta.confidence} · -16 LUFS`;
    } else if (sync.hasExternalMic) {
      el.audioSyncBadge.classList.add('gate-review');
      el.audioSyncBadge.textContent = 'READY TO SYNC';
      el.audioSyncFileText.textContent = sync.externalMic.relPath;
      el.audioSyncMetaText.textContent = 'External mic found — click Sync External Mic to align with camera audio.';
    } else {
      el.audioSyncBadge.classList.add('gate-neutral');
      el.audioSyncBadge.textContent = 'NOT ATTACHED';
      el.audioSyncFileText.textContent = 'No external_mic.* file in audio/';
      el.audioSyncMetaText.textContent = 'Attach a separate WAV/MP3/M4A mic recording to auto-align and normalize to -16 LUFS.';
    }

    const isScriptStage = Boolean(state.selectedProject && (state.selectedProject.stage === 'script' || !state.selectedProject.hasHyperframes));
    if (el.btnAttachMicFile) {
      el.btnAttachMicFile.disabled = state.stage4.running || isScriptStage || !sync.hasSpeaker;
    }
    el.btnSyncAudio.disabled = state.stage4.running || isScriptStage || !sync.hasSpeaker || !sync.hasExternalMic;
  }

  async function loadStage4ForProject(slug) {
    if (!slug) return;
    try {
      if (!state.stage4.env) {
        state.stage4.env = await window.studio.getAgentEnv();
      }
      if (!state.stage4.config) {
        state.stage4.config = await window.studio.getAgentConfig();
      }
      const [runs, audit, audioSync] = await Promise.all([
        window.studio.listAgentRuns(slug),
        window.studio.auditClaimsGate(slug),
        window.studio.getAudioSyncStatus(slug),
      ]);
      if (state.selectedSlug !== slug) return;
      state.stage4.runs = Array.isArray(runs) ? runs : [];
      state.stage4.claimsAudit = audit;
      state.stage4.audioSync = audioSync;

      renderAgentConfigUI();
      renderAgentRunsUI();
      renderClaimsGateUI();
      renderAudioSyncUI();
      updateStage4Buttons();
    } catch (err) {
      console.error('Stage 4 load error:', err);
    }
  }

  async function handleRunAgentPass(mode) {
    if (!state.selectedSlug || state.stage4.running) return;
    const targetSlug = state.selectedSlug;

    switchWorkspaceTab('agent');
    showAgentFeedback('');
    state.stage4.running = true;
    updateStage4Buttons();

    el.agentConsoleCard.classList.remove('hidden');
    el.agentLogOutput.textContent = '';
    el.agentStatusDot.className = 'status-dot dot-running';
    el.agentStatusText.textContent =
      mode === 'send_notes'
        ? 'Preparing V2 finished notes pass…'
        : mode === 'fix_claims'
          ? 'Preparing Claims & Conflicts fix pass…'
          : mode === 'draft_script'
            ? 'Preparing Script Draft brief…'
            : 'Starting V1 AI edit pass…';

    try {
      const beforeFp = await window.studio.getProjectFingerprint(targetSlug).catch(() => null);
      const res = await window.studio.runAgentPass(targetSlug, { mode });
      state.stage4.running = false;
      updateStage4Buttons();

      if (res && res.ok && res.transport === 'handoff') {
        const fp =
          beforeFp && beforeFp.ok
            ? beforeFp
            : await window.studio.getProjectFingerprint(targetSlug).catch(() => null);
        const handoffRecord = {
          slug: targetSlug,
          versionLabel: (res.run && res.run.versionLabel) || 'V2',
          prompt: res.prompt || '',
          startedAtMtimeMs: fp && fp.ok ? Number(fp.latestMtimeMs) || 0 : 0,
          createdAt: Date.now(),
          status: 'waiting',
          dismissed: false,
        };
        state.stage4.handoffsBySlug[targetSlug] = handoffRecord;

        el.agentStatusDot.className = 'status-dot dot-warn';
        el.agentStatusText.textContent = `${handoffRecord.versionLabel} brief copied — waiting for Antigravity paste (⌘V)`;
        showAgentFeedback(
          `${handoffRecord.versionLabel} prompt copied to clipboard and saved to videos/${targetSlug}/${res.run.promptFile}. Paste (⌘V) into Antigravity to run the edit pass.`
        );

        if (state.selectedSlug === targetSlug) {
          state.stage4.pendingHandoff = handoffRecord;
          renderHandoffBanner();
          startHandoffPolling(targetSlug);
        }
      } else if (res && res.ok && res.transport === 'cli') {
        el.agentStatusDot.className = 'status-dot dot-success';
        el.agentStatusText.textContent = `${res.run.versionLabel} CLI pass completed`;
        showAgentFeedback(`${res.run.versionLabel} agent edit pass finished successfully.`, 'success');
        if (state.preview.status === 'running' && state.preview.url) {
          el.previewIframe.setAttribute('src', state.preview.url);
        }
      } else if (res && res.canceled) {
        el.agentStatusDot.className = 'status-dot dot-error';
        el.agentStatusText.textContent = 'Agent pass canceled';
        showAgentFeedback('Agent pass was canceled.', 'error');
      } else {
        el.agentStatusDot.className = 'status-dot dot-error';
        el.agentStatusText.textContent = (res && res.error) || 'Agent pass failed';
        showAgentFeedback((res && res.error) || 'Agent pass failed.', 'error');
      }

      if (state.selectedSlug === targetSlug) {
        const details = await window.studio.getProject(targetSlug);
        renderProjectDetail(details);
        await loadPinNotesForProject(targetSlug);
        await loadStage4ForProject(targetSlug);
      }
    } catch (err) {
      state.stage4.running = false;
      updateStage4Buttons();
      el.agentStatusDot.className = 'status-dot dot-error';
      el.agentStatusText.textContent = 'Agent pass error';
      showAgentFeedback(err.message || String(err), 'error');
    }
  }

  async function handleCopyAgentPrompt() {
    if (!state.selectedSlug) return;
    const built = await window.studio.previewAgentPrompt(state.selectedSlug, 'start_edit');
    if (built && built.ok && built.prompt) {
      await window.studio.copyToClipboard(built.prompt);
      showAgentFeedback(`Copied ${built.versionLabel} edit prompt (${built.prompt.length} chars) to clipboard.`, 'success');
    }
  }

  async function handleSaveAgentSettings() {
    const payload = {
      mode: el.selectAgentMode.value,
      selectedCliId: el.selectAgentCli.value,
      customCommand: el.inputCustomCliCmd.value.trim(),
      autoResolveSentNotes: el.chkAutoResolveNotes.checked,
      openAntigravityOnHandoff: el.chkOpenAntigravity.checked,
    };
    const res = await window.studio.saveAgentConfig(payload);
    if (res && res.ok) {
      state.stage4.config = res.config;
      renderAgentConfigUI();
      updateStage4Buttons();
      el.agentSettingsSaved.classList.remove('hidden');
      setTimeout(() => el.agentSettingsSaved.classList.add('hidden'), 1800);
    }
  }

  async function handleApproveClaimsGate() {
    if (!state.selectedSlug || !state.stage4.claimsAudit) return;
    el.gateErrorBanner.classList.add('hidden');
    const currentlyApproved = Boolean(state.stage4.claimsAudit.approval && state.stage4.claimsAudit.approval.approved);
    const res = await window.studio.approveClaimsGate(state.selectedSlug, {
      approved: !currentlyApproved,
      notes: el.inputGateNotes.value.trim(),
    });
    if (res && res.ok) {
      state.stage4.claimsAudit = res.audit;
      renderClaimsGateUI();
    } else {
      el.gateErrorBanner.textContent = (res && res.error) || 'Could not update Claims Gate.';
      el.gateErrorBanner.classList.remove('hidden');
    }
  }

  async function handleSyncAudio(micPath = '') {
    if (!state.selectedSlug || state.stage4.running) return;
    const targetSlug = state.selectedSlug;
    el.audioSyncErrorBanner.classList.add('hidden');
    state.stage4.running = true;
    updateStage4Buttons();
    renderAudioSyncUI();

    el.agentConsoleCard.classList.remove('hidden');
    el.agentLogOutput.textContent = '';
    el.agentStatusDot.className = 'status-dot dot-running';
    el.agentStatusText.textContent = 'Syncing external mic audio (-16 LUFS)…';

    try {
      const res = await window.studio.syncExternalAudio(targetSlug, {
        micPath,
        retranscribe: el.chkSyncRetranscribe.checked,
      });
      state.stage4.running = false;
      if (res && res.ok) {
        state.stage4.audioSync = res.status;
        el.agentStatusDot.className = 'status-dot dot-success';
        el.agentStatusText.textContent = 'External mic audio synced';
        showAgentFeedback('External mic audio synced and normalized to -16 LUFS.', 'success');
        if (state.preview.status === 'running' && state.preview.url) {
          el.previewIframe.setAttribute('src', state.preview.url);
        }
      } else {
        el.agentStatusDot.className = 'status-dot dot-error';
        el.agentStatusText.textContent = 'Audio sync failed';
        el.audioSyncErrorBanner.textContent = (res && res.error) || 'Audio sync failed.';
        el.audioSyncErrorBanner.classList.remove('hidden');
      }
      if (state.selectedSlug === targetSlug) {
        await loadStage4ForProject(targetSlug);
      }
    } finally {
      state.stage4.running = false;
      updateStage4Buttons();
      renderAudioSyncUI();
    }
  }

  function createSdkCountPill(text, cls) {
    const span = document.createElement('span');
    span.className = `sdk-gate-pill${cls ? ` ${cls}` : ''}`;
    span.textContent = text;
    return span;
  }

  function renderSdkGatePills(container, sdkGate) {
    if (!container) return;
    container.innerHTML = '';
    if (!sdkGate || !sdkGate.present) {
      container.classList.add('hidden');
      return;
    }
    const s = sdkGate.summary || {};
    container.classList.remove('hidden');
    container.appendChild(createSdkCountPill(`Verified: ${s.verified ?? 0}`, 'is-verified'));
    container.appendChild(createSdkCountPill(`Flagged: ${s.flagged ?? 0}`, (s.flagged ?? 0) > 0 ? 'is-flagged' : ''));
    container.appendChild(
      createSdkCountPill(`Conflicts: ${s.conflicts ?? 0}`, (s.conflicts ?? 0) > 0 ? 'is-conflicts' : '')
    );
    if ((s.studyCards ?? 0) > 0) {
      container.appendChild(createSdkCountPill(`Study Cards: ${s.studyCards}`, 'is-cards'));
    }
  }

  function renderSdkGateUI(audit) {
    if (!el.sdkGateCheckRow) return;
    const sdkGate = audit && audit.sdkGate;
    el.sdkGateCheckRow.classList.remove('is-ok', 'is-missing', 'is-warn');
    el.sdkGateErrorsList.innerHTML = '';
    el.sdkGateErrorsList.classList.add('hidden');

    if (!sdkGate || !sdkGate.present) {
      el.sdkGateCheckRow.classList.add('is-warn');
      el.sdkGateCheckIcon.textContent = '!';
      el.sdkGateCheckTitle.textContent = 'SDK Claims Audit Not Run Yet';
      el.sdkGateCheckSub.textContent =
        'claims_audit.json not found. Click "✓ Audit Claims" in the Antigravity SDK Agent panel above (or run python3 tools/audit_script.py <slug>) to verify claims against PubMed.';
      renderSdkGatePills(el.sdkGateCountsRow, null);
      return;
    }

    renderSdkGatePills(el.sdkGateCountsRow, sdkGate);
    const s = sdkGate.summary || {};
    if (sdkGate.passed) {
      el.sdkGateCheckRow.classList.add('is-ok');
      el.sdkGateCheckIcon.textContent = '✓';
      el.sdkGateCheckTitle.textContent = 'SDK Pre-Render Gate Passed';
      el.sdkGateCheckSub.textContent =
        `audit_script.py --check-render passed (${s.verified ?? 0} verified, 0 flagged, 0 conflicts).`;
    } else {
      const hasConflicts = (s.conflicts ?? 0) > 0;
      el.sdkGateCheckRow.classList.add(hasConflicts || !audit.disclaimerPresent ? 'is-missing' : 'is-warn');
      el.sdkGateCheckIcon.textContent = hasConflicts ? '✕' : '!';
      el.sdkGateCheckTitle.textContent = hasConflicts
        ? 'SDK Pre-Render Gate Blocked (Conflicts Detected)'
        : 'SDK Pre-Render Gate Flagged (Review Required)';
      el.sdkGateCheckSub.textContent =
        'Deterministic check (audit_script.py --check-render) reported issues in claims_audit.json:';

      const errs = Array.isArray(sdkGate.errors) ? sdkGate.errors : [];
      if (errs.length > 0) {
        el.sdkGateErrorsList.classList.remove('hidden');
        for (const errLine of errs) {
          const li = document.createElement('li');
          li.className = 'claim-item is-warn';
          const badge = document.createElement('span');
          badge.className = 'claim-item-source';
          badge.textContent = 'CHECK-RENDER';
          li.appendChild(badge);
          li.appendChild(document.createTextNode(errLine));
          el.sdkGateErrorsList.appendChild(li);
        }
      }
    }
  }

  function renderWatcherUI() {
    if (!el.btnWatcherToggle) return;
    const on = Boolean(state.watcher.running);
    el.btnWatcherToggle.classList.toggle('is-on', on);
    el.btnWatcherToggle.disabled = Boolean(state.watcher.busy);
    if (el.watcherStatusDot) {
      el.watcherStatusDot.classList.toggle('is-on', on);
    }
    if (el.watcherToggleLabel) {
      el.watcherToggleLabel.textContent = on ? 'Queue Watcher: ON' : 'Queue Watcher: OFF';
    }
    if (state.watcher.lastEvent) {
      el.btnWatcherToggle.title = `${on ? 'Active' : 'Stopped'} — ${state.watcher.lastEvent}`;
    }
  }

  async function refreshWatcherStatus() {
    if (!window.studio.getWatcherStatus) return;
    try {
      const status = await window.studio.getWatcherStatus();
      if (status) {
        state.watcher.running = Boolean(status.running);
        state.watcher.pid = status.pid || null;
        state.watcher.shortsDir = status.shortsDir || '';
        state.watcher.longformDir = status.longformDir || '';
        state.watcher.lastEvent = status.lastEvent || '';
        renderWatcherUI();
      }
    } catch {
      // Ignore status errors
    }
  }

  async function toggleQueueWatcher() {
    if (state.watcher.busy) return;
    state.watcher.busy = true;
    renderWatcherUI();
    try {
      const res = state.watcher.running
        ? await window.studio.stopWatcher()
        : await window.studio.startWatcher();
      if (res && res.status) {
        state.watcher.running = Boolean(res.status.running);
        state.watcher.pid = res.status.pid || null;
        state.watcher.shortsDir = res.status.shortsDir || state.watcher.shortsDir;
        state.watcher.longformDir = res.status.longformDir || state.watcher.longformDir;
        state.watcher.lastEvent = res.status.lastEvent || '';
      }
    } catch (err) {
      console.error('Queue Watcher toggle error:', err);
    } finally {
      state.watcher.busy = false;
      renderWatcherUI();
    }
  }

  function openClaimsGateModal(audit) {
    state.stage4.gateModalOpen = true;
    el.claimsGateModalList.innerHTML = '';

    const sdkGate = audit && audit.sdkGate;
    renderSdkGatePills(el.claimsGateModalCounts, sdkGate);

    if (!audit.disclaimerPresent) {
      el.claimsGateModalSummary.textContent =
        'Rendering is blocked because the Mandatory Video Disclaimer was not found in project HTML. Add it before rendering.';
      const li = document.createElement('li');
      li.className = 'claim-item is-warn';
      li.innerHTML = `<span class="claim-item-source">BLOCKED</span>`;
      li.appendChild(document.createTextNode(`Missing Mandatory Disclaimer: "${audit.mandatoryDisclaimer}"`));
      el.claimsGateModalList.appendChild(li);
    } else if (sdkGate && sdkGate.present && !sdkGate.passed && (sdkGate.summary?.conflicts ?? 0) > 0) {
      el.claimsGateModalSummary.textContent =
        'Rendering is blocked due to unresolved prior-script conflicts in claims_audit.json. Resolve flagged items before rendering.';
    } else {
      el.claimsGateModalSummary.textContent =
        'Review the flagged claims or audit items below before rendering MP4. Approving records your sign-off in claims_gate.json.';
    }

    if (sdkGate && sdkGate.present && !sdkGate.passed) {
      for (const errLine of sdkGate.errors || []) {
        const li = document.createElement('li');
        li.className = 'claim-item is-warn';
        const src = document.createElement('span');
        src.className = 'claim-item-source';
        src.textContent = 'SDK GATE';
        li.appendChild(src);
        li.appendChild(document.createTextNode(errLine));
        el.claimsGateModalList.appendChild(li);
      }
    } else if (!sdkGate || !sdkGate.present) {
      const li = document.createElement('li');
      li.className = 'claim-item';
      const src = document.createElement('span');
      src.className = 'claim-item-source';
      src.textContent = 'SDK AUDIT';
      li.appendChild(src);
      li.appendChild(
        document.createTextNode(
          'claims_audit.json has not been generated yet. Run "Audit Claims" in Agent & Gate to verify claims via PubMed.'
        )
      );
      el.claimsGateModalList.appendChild(li);
    }

    for (const item of audit.uncheckedAuditItems || []) {
      const li = document.createElement('li');
      li.className = 'claim-item is-warn';
      li.innerHTML = `<span class="claim-item-source">UNCHECKED</span>`;
      li.appendChild(document.createTextNode(item));
      el.claimsGateModalList.appendChild(li);
    }

    for (const c of (audit.extractedClaims || []).slice(0, 8)) {
      const li = document.createElement('li');
      li.className = 'claim-item';
      const src = document.createElement('span');
      src.className = 'claim-item-source';
      src.textContent = c.source;
      li.appendChild(src);
      li.appendChild(document.createTextNode(c.text));
      el.claimsGateModalList.appendChild(li);
    }

    el.btnGateModalApproveRender.disabled = !audit.disclaimerPresent;
    el.claimsGateModalOverlay.classList.remove('hidden');
  }

  function closeClaimsGateModal() {
    state.stage4.gateModalOpen = false;
    el.claimsGateModalOverlay.classList.add('hidden');
  }

  async function init() {
    // Prevent Electron from navigating when dropping files outside dropzones
    document.addEventListener('dragover', (e) => e.preventDefault());
    document.addEventListener('drop', (e) => e.preventDefault());

    state.info = await window.studio.getInfo();
    if (state.info && state.info.brandLogoPath) {
      el.brandLogo.src = state.info.brandLogoPath;
    }

    window.studio.onPipelineLog((entry) => {
      if (!entry || !entry.text) return;
      if (entry.type === 'status') {
        appendConsoleLog(`[studio] ${entry.text}\n`);
      } else {
        appendConsoleLog(entry.text);
      }
    });

    window.studio.onPreviewLog((entry) => {
      if (!entry || !entry.text) return;
      if (state.preview.status === 'starting') {
        const lines = entry.text
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        if (lines.length > 0) {
          el.previewLoadingSub.textContent = lines[lines.length - 1];
        }
      }
    });

    window.studio.onRenderLog((entry) => {
      if (!entry) return;
      if (entry.text) {
        if (entry.type === 'status') {
          appendRenderLog(`[studio] ${entry.text}\n`);
        } else {
          appendRenderLog(entry.text);
        }
      }
      if (typeof entry.progress === 'number' && state.render.active && state.render.mode === 'render') {
        el.renderProgressBar.classList.remove('progress-indeterminate');
        el.renderProgressBar.style.width = `${entry.progress}%`;
        el.renderProgressPct.textContent = `${entry.progress}%`;
        el.renderProgressPct.classList.remove('hidden');
      }
    });

    // Sidebar controls
    el.btnNewVideo.addEventListener('click', () => {
      state.form.mode = 'footage';
      state.form.reference = null;
      showError('');
      renderFormState();
      switchView('new');
    });

    if (el.stageFilterBtns && el.stageFilterBtns.length > 0) {
      el.stageFilterBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          state.stageFilter = btn.dataset.stageFilter || 'all';
          el.stageFilterBtns.forEach((b) => b.classList.toggle('active', b === btn));
          renderProjectList();
        });
      });
    }

    el.btnBrandVault.addEventListener('click', async () => {
      switchView('brand');
      await loadBrandVault();
    });

    if (el.btnIdeasLive) {
      el.btnIdeasLive.addEventListener('click', () => {
        switchView('ideas');
      });
    }

    el.projectSearch.addEventListener('input', (e) => {
      state.filterQuery = e.target.value || '';
      renderProjectList();
    });

    // Queue Watcher controls
    if (el.btnWatcherToggle) {
      el.btnWatcherToggle.addEventListener('click', toggleQueueWatcher);
    }
    if (el.btnRevealShortsQueue) {
      el.btnRevealShortsQueue.addEventListener('click', async () => {
        if (!state.watcher.shortsDir) await refreshWatcherStatus();
        if (state.watcher.shortsDir) window.studio.revealPath(state.watcher.shortsDir);
      });
    }
    if (el.btnRevealLongformQueue) {
      el.btnRevealLongformQueue.addEventListener('click', async () => {
        if (!state.watcher.longformDir) await refreshWatcherStatus();
        if (state.watcher.longformDir) window.studio.revealPath(state.watcher.longformDir);
      });
    }
    if (window.studio.onWatcherLog) {
      window.studio.onWatcherLog((entry) => {
        if (entry && entry.lastEvent) {
          state.watcher.lastEvent = entry.lastEvent;
          renderWatcherUI();
        }
        if (entry && entry.type === 'status' && /stopped|error/i.test(entry.text || '')) {
          refreshWatcherStatus();
        }
      });
    }
    if (window.studio.onProjectsChanged) {
      window.studio.onProjectsChanged(async () => {
        await refreshProjects();
      });
    }

    // Form inputs
    if (el.btnModeFootage) {
      el.btnModeFootage.addEventListener('click', () => {
        state.form.mode = 'footage';
        showError('');
        renderFormState();
      });
    }
    if (el.btnModeScript) {
      el.btnModeScript.addEventListener('click', () => {
        state.form.mode = 'script';
        showError('');
        renderFormState();
      });
    }
    if (el.btnClearReference) {
      el.btnClearReference.addEventListener('click', () => {
        state.form.reference = null;
        renderFormState();
      });
    }

    if (el.btnAspect916) {
      el.btnAspect916.addEventListener('click', () => {
        state.form.aspect = '9:16';
        renderFormState();
      });
    }
    if (el.btnAspect169) {
      el.btnAspect169.addEventListener('click', () => {
        state.form.aspect = '16:9';
        renderFormState();
      });
    }

    el.inputProjectName.addEventListener('input', (e) => {
      state.form.name = e.target.value;
      showError('');
      renderFormState();
    });

    el.inputEditGoal.addEventListener('input', (e) => {
      state.form.editGoal = e.target.value;
    });

    el.chkTranscribe.addEventListener('change', (e) => {
      state.form.transcribe = e.target.checked;
    });

    el.chkOutro.addEventListener('change', (e) => {
      state.form.includeOutro = e.target.checked;
    });

    // Dropzones
    setupDropzone(el.dropFootage, {
      multiple: false,
      onFiles: ([filePath]) => {
        state.form.footagePath = filePath;
        showError('');
        renderFormState();
      },
      onClickPick: async () => {
        const res = await window.studio.pickFile('footage');
        if (!res.canceled && res.filePaths[0]) {
          state.form.footagePath = res.filePaths[0];
          showError('');
          renderFormState();
        }
      },
    });

    el.btnClearFootage.addEventListener('click', (e) => {
      e.stopPropagation();
      state.form.footagePath = '';
      renderFormState();
    });

    setupDropzone(el.dropAudio, {
      multiple: false,
      onFiles: ([filePath]) => {
        state.form.audioPath = filePath;
        renderFormState();
      },
      onClickPick: async () => {
        const res = await window.studio.pickFile('audio');
        if (!res.canceled && res.filePaths[0]) {
          state.form.audioPath = res.filePaths[0];
          renderFormState();
        }
      },
    });

    el.btnClearAudio.addEventListener('click', (e) => {
      e.stopPropagation();
      state.form.audioPath = '';
      renderFormState();
    });

    setupDropzone(el.dropAssets, {
      multiple: true,
      onFiles: (paths) => {
        const existing = new Set(state.form.extraAssetPaths);
        for (const p of paths) {
          if (!existing.has(p)) {
            state.form.extraAssetPaths.push(p);
            existing.add(p);
          }
        }
        renderFormState();
      },
      onClickPick: async () => {
        const res = await window.studio.pickFile('assets');
        if (!res.canceled && res.filePaths.length > 0) {
          const existing = new Set(state.form.extraAssetPaths);
          for (const p of res.filePaths) {
            if (!existing.has(p)) {
              state.form.extraAssetPaths.push(p);
              existing.add(p);
            }
          }
          renderFormState();
        }
      },
    });

    el.btnCreateProject.addEventListener('click', handleCreateProject);

    el.btnOpenCreatedProject.addEventListener('click', () => {
      if (state.lastCreatedSlug) {
        selectProject(state.lastCreatedSlug);
      }
    });

    // Detail actions
    el.btnStartPreview.addEventListener('click', launchPreviewForSelected);
    el.btnLaunchPreviewCenter.addEventListener('click', launchPreviewForSelected);
    el.btnRetryPreview.addEventListener('click', launchPreviewForSelected);

    el.btnReloadPreview.addEventListener('click', () => {
      if (state.preview.status === 'running' && state.preview.url) {
        el.previewIframe.setAttribute('src', state.preview.url);
      }
    });

    el.btnOpenBrowser.addEventListener('click', () => {
      if (state.preview.status === 'running' && state.preview.url) {
        window.studio.openExternal(state.preview.url);
      }
    });

    el.btnStopPreview.addEventListener('click', stopActivePreview);
    el.btnCheckProject.addEventListener('click', handleCheckProject);
    el.btnRenderProject.addEventListener('click', () => handleRenderOrCancel(false));
    el.btnCancelRenderInline.addEventListener('click', () => handleRenderOrCancel(false));

    el.btnToggleRenderConsole.addEventListener('click', () => {
      setRenderConsoleVisibility(true, !state.render.consoleCollapsed);
    });

    el.btnCloseRenderConsole.addEventListener('click', () => {
      if (!state.render.active) {
        setRenderConsoleVisibility(false, false);
      }
    });

    el.btnPlayRenderedMp4.addEventListener('click', () => {
      if (state.render.lastOutputPath) {
        window.studio.openPath(state.render.lastOutputPath);
      }
    });

    el.btnRevealRenderedMp4.addEventListener('click', () => {
      if (state.render.lastOutputPath) {
        window.studio.revealPath(state.render.lastOutputPath);
      }
    });

    el.btnRevealProject.addEventListener('click', () => {
      if (state.selectedProject) {
        window.studio.revealPath(state.selectedProject.dir);
      }
    });

    el.btnRefreshProject.addEventListener('click', async () => {
      if (state.selectedSlug) {
        await refreshProjects();
        const details = await window.studio.getProject(state.selectedSlug);
        renderProjectDetail(details);
        await loadPinNotesForProject(state.selectedSlug);
        await loadStage4ForProject(state.selectedSlug);
        if (state.activeTab === 'captions') {
          await loadCaptionsForProject(state.selectedSlug);
        } else {
          state.captions.loadedSlug = null;
        }
      }
    });

    el.btnRevealRenders.addEventListener('click', () => {
      if (state.selectedProject) {
        window.studio.revealPath(state.selectedProject.rendersDir);
      }
    });

    el.btnRevealInbox.addEventListener('click', () => {
      if (state.selectedProject) {
        window.studio.revealPath(state.selectedProject.inboxDir);
      }
    });

    async function saveNotesNow() {
      if (!state.selectedSlug || el.btnSaveNotes.disabled) return;
      el.btnSaveNotes.disabled = true;
      try {
        await window.studio.saveEditNotes(state.selectedSlug, el.editNotesTextarea.value);
        setDirty('notes', false);
        state.stage4.claimsAudit = await window.studio.auditClaimsGate(state.selectedSlug);
        renderClaimsGateUI();
        el.notesSavedFeedback.classList.remove('hidden');
        setTimeout(() => {
          el.notesSavedFeedback.classList.add('hidden');
        }, 2000);
      } finally {
        el.btnSaveNotes.disabled = false;
      }
    }

    el.btnSaveNotes.addEventListener('click', saveNotesNow);
    el.editNotesTextarea.addEventListener('input', () => setDirty('notes', true));

    async function saveScriptNow() {
      if (!state.selectedSlug || !el.scriptTextarea || !el.btnSaveScript || el.btnSaveScript.disabled) return false;
      showScriptError('');
      el.btnSaveScript.disabled = true;
      try {
        const content = el.scriptTextarea.value;
        const res = await window.studio.saveScript(state.selectedSlug, content);
        if (res && res.ok) {
          setDirty('script', false);
          if (state.selectedProject) {
            state.selectedProject.scriptContent = content;
            state.selectedProject.hasScript = true;
          }
          if (el.scriptSavedFeedback) {
            el.scriptSavedFeedback.classList.remove('hidden');
            setTimeout(() => el.scriptSavedFeedback.classList.add('hidden'), 2000);
          }
          state.stage4.claimsAudit = await window.studio.auditClaimsGate(state.selectedSlug).catch(() => state.stage4.claimsAudit);
          renderClaimsGateUI();
          return true;
        }
        showScriptError((res && res.error) || 'Failed to save SCRIPT.md.');
        return false;
      } catch (err) {
        showScriptError(err.message || String(err));
        return false;
      } finally {
        el.btnSaveScript.disabled = false;
      }
    }

    async function reloadScriptFromDisk() {
      if (!state.selectedSlug) return;
      const details = await window.studio.getProject(state.selectedSlug);
      if (state.selectedSlug === details.slug) {
        state.selectedProject = details;
        renderScriptTab(details);
      }
    }

    if (el.scriptTextarea) {
      el.scriptTextarea.addEventListener('input', () => {
        setDirty('script', true);
        updateScriptWordMeta();
      });
    }
    if (el.btnSaveScript) {
      el.btnSaveScript.addEventListener('click', saveScriptNow);
    }
    if (el.btnReloadScript) {
      el.btnReloadScript.addEventListener('click', reloadScriptFromDisk);
    }
    if (el.btnScriptRefWatch) {
      el.btnScriptRefWatch.addEventListener('click', () => {
        const url = state.selectedProject?.studioMeta?.reference?.url;
        if (url) window.studio.openExternal(url);
      });
    }
    if (el.btnOpenTeleprompter) {
      el.btnOpenTeleprompter.addEventListener('click', async () => {
        if (!state.selectedSlug) return;
        showScriptError('');
        if (state.scriptDirty || !state.selectedProject?.hasScript) {
          await saveScriptNow();
        }
        const res = await window.studio.openTeleprompter({ slug: state.selectedSlug });
        if (!res || !res.ok) {
          showScriptError((res && res.error) || 'Could not launch Teleprompter.');
        }
      });
    }
    if (el.btnHandoffScript) {
      el.btnHandoffScript.addEventListener('click', async () => {
        if (!state.selectedSlug) return;
        if (state.scriptDirty) await saveScriptNow();
        await handleRunAgentPass('draft_script');
      });
    }
    if (el.btnDraftScriptSdk) {
      el.btnDraftScriptSdk.addEventListener('click', async () => {
        if (!state.selectedSlug) return;
        if (state.scriptDirty) await saveScriptNow();
        switchWorkspaceTab('agent');
        if (window.__studioSdk && typeof window.__studioSdk.runAction === 'function') {
          window.__studioSdk.runAction('draft_script', {
            project_slug: state.selectedSlug,
            script_text: el.scriptTextarea ? el.scriptTextarea.value : '',
          });
        }
      });
    }

    window.addEventListener('studio:sdk-run-completed', async (e) => {
      const detail = (e && e.detail) || {};
      if (detail.action === 'draft_script' && detail.projectSlug && detail.projectSlug === state.selectedSlug) {
        await refreshProjects();
        await reloadScriptFromDisk();
      }
    });

    // Pre-Production: Attach A-Roll Footage Card
    if (window.studio.onAttachLog) {
      window.studio.onAttachLog((entry) => {
        if (!entry || !entry.text || !el.attachLogOutput) return;
        if (entry.type === 'status') {
          if (el.attachStatusText) el.attachStatusText.textContent = entry.text;
          el.attachLogOutput.textContent += `[studio] ${entry.text}\n`;
        } else {
          el.attachLogOutput.textContent += entry.text;
        }
        el.attachLogOutput.scrollTop = el.attachLogOutput.scrollHeight;
      });
    }

    if (el.btnAttachAspect916) {
      el.btnAttachAspect916.addEventListener('click', () => {
        state.attach.aspect = '9:16';
        renderAttachFootageState();
      });
    }
    if (el.btnAttachAspect169) {
      el.btnAttachAspect169.addEventListener('click', () => {
        state.attach.aspect = '16:9';
        renderAttachFootageState();
      });
    }
    if (el.chkAttachTranscribe) {
      el.chkAttachTranscribe.addEventListener('change', (e) => {
        state.attach.transcribe = e.target.checked;
      });
    }
    if (el.chkAttachOutro) {
      el.chkAttachOutro.addEventListener('change', (e) => {
        state.attach.includeOutro = e.target.checked;
      });
    }
    if (el.chkAttachTighten) {
      el.chkAttachTighten.addEventListener('change', (e) => {
        state.attach.tighten = e.target.checked;
      });
    }
    if (el.attachDropFootage) {
      setupDropzone(el.attachDropFootage, {
        multiple: false,
        onFiles: ([filePath]) => {
          state.attach.footagePath = filePath;
          if (el.attachErrorBanner) el.attachErrorBanner.classList.add('hidden');
          renderAttachFootageState();
        },
        onClickPick: async () => {
          const res = await window.studio.pickFile('footage');
          if (!res.canceled && res.filePaths[0]) {
            state.attach.footagePath = res.filePaths[0];
            if (el.attachErrorBanner) el.attachErrorBanner.classList.add('hidden');
            renderAttachFootageState();
          }
        },
      });
    }
    if (el.btnClearAttachFootage) {
      el.btnClearAttachFootage.addEventListener('click', (e) => {
        e.stopPropagation();
        state.attach.footagePath = '';
        renderAttachFootageState();
      });
    }
    if (el.attachDropAudio) {
      setupDropzone(el.attachDropAudio, {
        multiple: false,
        onFiles: ([filePath]) => {
          state.attach.audioPath = filePath;
          renderAttachFootageState();
        },
        onClickPick: async () => {
          const res = await window.studio.pickFile('audio');
          if (!res.canceled && res.filePaths[0]) {
            state.attach.audioPath = res.filePaths[0];
            renderAttachFootageState();
          }
        },
      });
    }
    if (el.btnClearAttachAudio) {
      el.btnClearAttachAudio.addEventListener('click', (e) => {
        e.stopPropagation();
        state.attach.audioPath = '';
        renderAttachFootageState();
      });
    }
    if (el.btnAttachBuildTimeline) {
      el.btnAttachBuildTimeline.addEventListener('click', async () => {
        if (!state.selectedSlug || !state.attach.footagePath || state.attach.running) return;
        const targetSlug = state.selectedSlug;
        if (el.attachErrorBanner) {
          el.attachErrorBanner.textContent = '';
          el.attachErrorBanner.classList.add('hidden');
        }
        state.attach.running = true;
        renderAttachFootageState();

        if (el.attachConsoleCard) el.attachConsoleCard.classList.remove('hidden');
        if (el.attachLogOutput) el.attachLogOutput.textContent = '';
        if (el.attachStatusDot) el.attachStatusDot.className = 'status-dot dot-running';
        if (el.attachStatusText) el.attachStatusText.textContent = `Building timeline for ${targetSlug}…`;

        try {
          const res = await window.studio.attachFootage({
            slug: targetSlug,
            footagePath: state.attach.footagePath,
            audioPath: state.attach.audioPath,
            aspect: state.attach.aspect,
            transcribe: state.attach.transcribe,
            includeOutro: state.attach.includeOutro,
            tighten: state.attach.tighten,
          });
          state.attach.running = false;
          renderAttachFootageState();

          if (res && res.ok) {
            if (el.attachStatusDot) el.attachStatusDot.className = 'status-dot dot-success';
            if (el.attachStatusText) el.attachStatusText.textContent = 'Timeline ready!';
            await refreshProjects();
            if (state.selectedSlug === targetSlug) {
              await selectProject(targetSlug);
            }
          } else {
            const errMsg = (res && res.error) || 'Failed to attach footage.';
            if (el.attachStatusDot) el.attachStatusDot.className = 'status-dot dot-error';
            if (el.attachStatusText) el.attachStatusText.textContent = 'Build failed';
            if (el.attachErrorBanner) {
              el.attachErrorBanner.textContent = errMsg;
              el.attachErrorBanner.classList.remove('hidden');
            }
          }
        } catch (err) {
          state.attach.running = false;
          renderAttachFootageState();
          if (el.attachStatusDot) el.attachStatusDot.className = 'status-dot dot-error';
          if (el.attachStatusText) el.attachStatusText.textContent = 'Build failed';
          if (el.attachErrorBanner) {
            el.attachErrorBanner.textContent = err.message || String(err);
            el.attachErrorBanner.classList.remove('hidden');
          }
        }
      });
    }

    // Stage 3: Workspace Tabs
    el.tabOverview.addEventListener('click', () => switchWorkspaceTab('overview'));
    if (el.tabScript) {
      el.tabScript.addEventListener('click', () => switchWorkspaceTab('script'));
    }
    el.tabPinNotes.addEventListener('click', () => switchWorkspaceTab('pins'));
    el.tabCaptions.addEventListener('click', () => switchWorkspaceTab('captions'));
    el.tabAgentGate.addEventListener('click', () => switchWorkspaceTab('agent'));
    if (el.tabClaimsGate) {
      el.tabClaimsGate.addEventListener('click', () => switchWorkspaceTab('gate'));
    }
    el.btnGateStatusPill.addEventListener('click', () => switchWorkspaceTab('gate'));
    if (el.btnGateRunSdkAudit) {
      el.btnGateRunSdkAudit.addEventListener('click', () => {
        switchWorkspaceTab('agent');
        const sdkAuditBtn = document.getElementById('btnSdkAuditClaims');
        if (sdkAuditBtn && !sdkAuditBtn.disabled) {
          sdkAuditBtn.click();
        }
      });
    }

    // Stage 4: Agent Bridge, Claims Gate & Audio Sync
    if (window.studio.onAgentLog) {
      window.studio.onAgentLog((entry) => {
        if (!entry || !entry.text) return;
        if (entry.type === 'status') {
          appendAgentLog(`[studio] ${entry.text}\n`);
        } else {
          appendAgentLog(entry.text);
        }
      });
    }

    el.btnToggleAgentSettings.addEventListener('click', () => {
      state.stage4.settingsOpen = !state.stage4.settingsOpen;
      el.agentSettingsPanel.classList.toggle('hidden', !state.stage4.settingsOpen);
    });
    el.selectAgentCli.addEventListener('change', () => {
      el.customCliRow.classList.toggle('hidden', el.selectAgentCli.value !== 'custom');
    });
    el.btnSaveAgentSettings.addEventListener('click', handleSaveAgentSettings);
    el.btnStartEdit.addEventListener('click', () => handleRunAgentPass('start_edit'));
    el.btnSendNotes.addEventListener('click', () => handleRunAgentPass('send_notes'));
    if (el.btnSendNotesFromPins) {
      el.btnSendNotesFromPins.addEventListener('click', () => handleRunAgentPass('send_notes'));
    }
    el.btnCopyAgentPrompt.addEventListener('click', handleCopyAgentPrompt);
    el.btnOpenAntigravity.addEventListener('click', () => window.studio.openAntigravityApp());
    el.btnCancelAgentRun.addEventListener('click', () => window.studio.cancelAgentRun());

    // Persistent Antigravity Handoff Banner actions
    if (el.btnHandoffOpenApp) {
      el.btnHandoffOpenApp.addEventListener('click', async () => {
        const res = await window.studio.openAntigravityApp();
        if (res && !res.ok && res.error) {
          showAgentFeedback(res.error, 'error');
        }
      });
    }
    if (el.btnHandoffCopyAgain) {
      el.btnHandoffCopyAgain.addEventListener('click', async () => {
        const slug = state.selectedSlug;
        const handoff = slug ? state.stage4.handoffsBySlug[slug] : null;
        if (!handoff || !handoff.prompt) return;
        await window.studio.copyToClipboard(handoff.prompt);
        el.btnHandoffCopyAgain.textContent = 'Copied ✓';
        setTimeout(() => {
          if (el.btnHandoffCopyAgain) {
            el.btnHandoffCopyAgain.textContent = 'Copy Brief Again';
          }
        }, 1500);
      });
    }
    if (el.btnHandoffCheckNow) {
      el.btnHandoffCheckNow.addEventListener('click', () => {
        if (state.selectedSlug) {
          checkHandoffProgress(state.selectedSlug, true);
        }
      });
    }
    if (el.btnHandoffRenderNext) {
      el.btnHandoffRenderNext.addEventListener('click', () => handleRenderOrCancel(false));
    }
    if (el.btnHandoffDismiss) {
      el.btnHandoffDismiss.addEventListener('click', () => {
        const slug = state.selectedSlug;
        const handoff = slug ? state.stage4.handoffsBySlug[slug] : null;
        if (handoff) {
          handoff.dismissed = true;
          renderHandoffBanner();
        }
      });
    }
    window.addEventListener('focus', () => {
      if (state.activeView === 'detail' && state.selectedSlug) {
        checkHandoffProgress(state.selectedSlug, false);
      }
    });
    el.btnClearAgentConsole.addEventListener('click', () => {
      el.agentLogOutput.textContent = '';
      el.agentConsoleCard.classList.add('hidden');
    });

    el.btnReauditClaims.addEventListener('click', async () => {
      if (!state.selectedSlug) return;
      state.stage4.claimsAudit = await window.studio.auditClaimsGate(state.selectedSlug);
      renderClaimsGateUI();
    });
    el.btnApproveGate.addEventListener('click', handleApproveClaimsGate);
    el.btnSendClaimsToAgent.addEventListener('click', () => handleRunAgentPass('fix_claims'));

    el.btnAttachMicFile.addEventListener('click', async () => {
      if (!state.selectedSlug) return;
      const res = await window.studio.pickFile('audio');
      if (res && !res.canceled && res.filePaths && res.filePaths.length > 0) {
        await handleSyncAudio(res.filePaths[0]);
      }
    });
    el.btnSyncAudio.addEventListener('click', () => handleSyncAudio(''));

    // Claims Gate Render Modal
    el.btnCloseGateModal.addEventListener('click', closeClaimsGateModal);
    el.claimsGateModalOverlay.addEventListener('click', (e) => {
      if (e.target === el.claimsGateModalOverlay) closeClaimsGateModal();
    });
    el.btnGateModalReview.addEventListener('click', () => {
      closeClaimsGateModal();
      switchWorkspaceTab('gate');
    });
    el.btnGateModalSendAgent.addEventListener('click', () => {
      closeClaimsGateModal();
      handleRunAgentPass('fix_claims');
    });
    el.btnGateModalApproveRender.addEventListener('click', async () => {
      if (!state.selectedSlug) return;
      const res = await window.studio.approveClaimsGate(state.selectedSlug, {
        approved: true,
        notes: 'Approved via Render Gate modal',
      });
      if (res && res.ok) {
        state.stage4.claimsAudit = res.audit;
        renderClaimsGateUI();
        closeClaimsGateModal();
        await handleRenderOrCancel(true);
      }
    });

    // Stage 3: Pin Notes
    el.btnScopeEdit.addEventListener('click', () => setPinScope('edit'));
    el.btnScopeBrand.addEventListener('click', () => setPinScope('brand_rule'));
    el.btnSavePinNote.addEventListener('click', handleSavePinNote);
    el.inputPinTimestamp.addEventListener('input', () => {
      if (state.playhead.autoSync) {
        state.playhead.autoSync = false;
        updatePlayheadUI();
      }
    });
    if (el.inputPinEndTimestamp) {
      el.inputPinEndTimestamp.addEventListener('input', () => {
        if (state.playhead.endAutoSync) {
          state.playhead.endAutoSync = false;
          updatePlayheadUI();
        }
      });
    }
    if (el.btnPinSetIn) {
      el.btnPinSetIn.addEventListener('click', () => {
        if (state.playhead.formatted && !el.inputPinTimestamp.value.trim()) {
          el.inputPinTimestamp.value = state.playhead.formatted;
        }
        state.playhead.autoSync = false;
        state.playhead.rangeMode = true;
        state.playhead.endAutoSync = true;
        if (state.playhead.formatted && el.inputPinEndTimestamp) {
          el.inputPinEndTimestamp.value = state.playhead.formatted;
        }
        updatePlayheadUI();
      });
    }
    if (el.btnPinSetOut) {
      el.btnPinSetOut.addEventListener('click', () => {
        if (state.playhead.formatted && el.inputPinEndTimestamp) {
          el.inputPinEndTimestamp.value = state.playhead.formatted;
        }
        state.playhead.endAutoSync = false;
        updatePlayheadUI();
      });
    }
    if (el.btnPinClearRange) {
      el.btnPinClearRange.addEventListener('click', () => {
        state.playhead.rangeMode = false;
        state.playhead.endAutoSync = false;
        state.playhead.autoSync = true;
        if (el.inputPinEndTimestamp) el.inputPinEndTimestamp.value = '';
        if (state.playhead.formatted) {
          el.inputPinTimestamp.value = state.playhead.formatted;
        }
        updatePlayheadUI();
      });
    }
    if (el.btnPinSyncToggle) {
      el.btnPinSyncToggle.addEventListener('click', () => {
        if (state.playhead.rangeMode) {
          state.playhead.endAutoSync = true;
          if (state.playhead.formatted && el.inputPinEndTimestamp) {
            el.inputPinEndTimestamp.value = state.playhead.formatted;
          }
        } else {
          state.playhead.autoSync = true;
          if (state.playhead.formatted) {
            el.inputPinTimestamp.value = state.playhead.formatted;
          }
        }
        updatePlayheadUI();
      });
    }
    if (window.studio.onPlayheadUpdate) {
      window.studio.onPlayheadUpdate((payload) => {
        if (!payload || !payload.formatted) return;
        state.playhead.seconds = payload.seconds;
        state.playhead.formatted = payload.formatted;
        if (state.playhead.rangeMode) {
          if (state.playhead.endAutoSync && el.inputPinEndTimestamp) {
            el.inputPinEndTimestamp.value = payload.formatted;
          }
        } else if (state.playhead.autoSync) {
          el.inputPinTimestamp.value = payload.formatted;
        }
        updatePlayheadUI();
      });
    }
    el.inputPinText.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        handleSavePinNote();
      }
    });

    // Stage 3: Captions Editor
    el.captionsTopSlider.addEventListener('input', (e) => {
      setCaptionsTopPx(e.target.value);
    });
    el.captionsTopNumber.addEventListener('input', (e) => {
      const b = getCaptionBounds(state.captions.mode);
      const val = Number(e.target.value);
      if (Number.isFinite(val) && val >= b.minInput && val <= b.maxInput) {
        const rounded = Math.round(val);
        state.captions.positionPx = rounded;
        state.captions.topPx = rounded;
        el.captionsTopSlider.value = String(Math.max(b.minSlider, Math.min(b.maxSlider, rounded)));
      }
    });
    el.captionsTopNumber.addEventListener('blur', (e) => {
      setCaptionsTopPx(e.target.value);
    });
    el.btnSaveCaptions.addEventListener('click', handleSaveCaptions);

    // Stage 3: Brand Vault
    el.btnRevealBrandDir.addEventListener('click', () => {
      if (state.brandVault.data && state.brandVault.data.brandDir) {
        window.studio.revealPath(state.brandVault.data.brandDir);
      }
    });
    el.btnRevealSceneLib.addEventListener('click', () => {
      if (state.brandVault.data && state.brandVault.data.sceneLibraryDir) {
        window.studio.revealPath(state.brandVault.data.sceneLibraryDir);
      }
    });
    el.btnRefreshVault.addEventListener('click', loadBrandVault);

    document.querySelectorAll('.vault-file-tab').forEach((tabBtn) => {
      tabBtn.addEventListener('click', () => {
        // Save current textarea into draft before switching
        const currentFile = state.brandVault.activeFile;
        state.brandVault.drafts[currentFile] = el.brandFileTextarea.value;
        state.brandVault.activeFile = tabBtn.dataset.brandFile;
        el.brandErrorBanner.classList.add('hidden');
        renderBrandFileTab();
      });
    });

    el.brandFileTextarea.addEventListener('input', () => {
      state.brandVault.drafts[state.brandVault.activeFile] = el.brandFileTextarea.value;
      setDirty('brand', true);
    });

    el.btnSaveBrandFile.addEventListener('click', handleSaveBrandFile);

    // Zero-Quota Local Index Search (Brand Vault)
    if (el.btnSearchLocalIndex) {
      el.btnSearchLocalIndex.addEventListener('click', handleSearchLocalIndex);
    }
    if (el.btnRebuildLocalIndex) {
      el.btnRebuildLocalIndex.addEventListener('click', handleRebuildLocalIndex);
    }
    if (el.inputLocalIndexSearch) {
      el.inputLocalIndexSearch.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          handleSearchLocalIndex();
        }
      });
    }
    if (el.selectLocalIndexPillar) {
      el.selectLocalIndexPillar.addEventListener('change', () => {
        if (el.inputLocalIndexSearch && el.inputLocalIndexSearch.value.trim()) {
          handleSearchLocalIndex();
        }
      });
    }

    // Stage 3: Promote Modal
    el.inputPromoteTargetName.addEventListener('input', () => {
      el.promoteOverwriteRow.classList.add('hidden');
      el.promoteErrorBanner.classList.add('hidden');
      updatePromotePreview();
    });
    el.inputPromoteTargetName.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submitPromote(false);
      } else if (e.key === 'Escape') {
        closePromoteModal();
      }
    });
    el.btnClosePromoteModal.addEventListener('click', closePromoteModal);
    el.btnCancelPromoteModal.addEventListener('click', closePromoteModal);
    el.btnSubmitPromote.addEventListener('click', () => submitPromote(false));
    el.btnConfirmOverwritePromote.addEventListener('click', () => submitPromote(true));
    el.promoteModalOverlay.addEventListener('click', (e) => {
      if (e.target === el.promoteModalOverlay) {
        closePromoteModal();
      }
    });

    window.__studioBridge = {
      switchView,
      refreshProjects,
      openProject: async (slug) => {
        if (!slug) return;
        await refreshProjects();
        await selectProject(slug);
      },
      prefillNewVideo: ({ mode = 'footage', name = '', editGoal = '', aspect = '9:16', reference = null } = {}) => {
        state.form.mode = mode === 'script' ? 'script' : 'footage';
        state.form.aspect = aspect === '16:9' ? '16:9' : '9:16';
        state.form.name = String(name || '');
        state.form.editGoal = String(editGoal || '');
        state.form.reference = reference && typeof reference === 'object' ? reference : null;
        el.inputProjectName.value = state.form.name;
        el.inputEditGoal.value = state.form.editGoal;
        showError('');
        renderFormState();
        switchView('new');
        el.inputProjectName.focus();
      },
    };

    // Quick Wins: Sidebar Collapse, Split View Toggle, Dirty State & Global Shortcuts
    let sidebarCollapsed = false;
    try {
      sidebarCollapsed = localStorage.getItem('bfp_studio_sidebar_collapsed') === '1';
    } catch {}

    function applySidebarCollapsed(collapsed) {
      sidebarCollapsed = Boolean(collapsed);
      if (el.appShell) {
        el.appShell.classList.toggle('sidebar-collapsed', sidebarCollapsed);
      }
      if (el.btnExpandSidebar) {
        el.btnExpandSidebar.classList.toggle('hidden', !sidebarCollapsed);
      }
      try {
        localStorage.setItem('bfp_studio_sidebar_collapsed', sidebarCollapsed ? '1' : '0');
      } catch {}
    }

    let initialDetailSplitMode = true;
    try {
      const savedLayout = localStorage.getItem('bfp_studio_detail_layout');
      if (savedLayout === 'stacked') initialDetailSplitMode = false;
    } catch {}

    if (el.btnCollapseSidebar) {
      el.btnCollapseSidebar.addEventListener('click', () => applySidebarCollapsed(true));
    }
    if (el.btnExpandSidebar) {
      el.btnExpandSidebar.addEventListener('click', () => applySidebarCollapsed(false));
    }
    if (el.btnToggleSplitView) {
      el.btnToggleSplitView.addEventListener('click', () => applyDetailSplitMode(!state.detailSplitMode));
    }

    if (el.captionsTopSlider) {
      el.captionsTopSlider.addEventListener('input', () => setDirty('captions', true));
    }
    if (el.captionsTopNumber) {
      el.captionsTopNumber.addEventListener('input', () => setDirty('captions', true));
    }
    if (el.captionsGroupList) {
      el.captionsGroupList.addEventListener('click', (e) => {
        if (e.target.closest('button')) setDirty('captions', true);
      });
      el.captionsGroupList.addEventListener('input', () => setDirty('captions', true));
    }

    document.addEventListener('keydown', (e) => {
      const mod = e.metaKey || e.ctrlKey;
      const key = (e.key || '').toLowerCase();

      if (e.key === 'Escape') {
        if (el.promoteModalOverlay && !el.promoteModalOverlay.classList.contains('hidden')) {
          e.preventDefault();
          closePromoteModal();
          return;
        }
        if (el.claimsGateModalOverlay && !el.claimsGateModalOverlay.classList.contains('hidden')) {
          e.preventDefault();
          closeClaimsGateModal();
          return;
        }
      }

      if (!mod) return;

      if (key === 's') {
        e.preventDefault();
        if (state.activeView === 'brand') {
          handleSaveBrandFile();
        } else if (state.activeView === 'detail') {
          if (state.activeTab === 'script') {
            saveScriptNow();
          } else if (state.activeTab === 'captions') {
            handleSaveCaptions();
          } else if (state.activeTab === 'overview') {
            saveNotesNow();
          }
        }
      } else if (key === 'k') {
        e.preventDefault();
        if (sidebarCollapsed) applySidebarCollapsed(false);
        if (el.projectSearch) {
          el.projectSearch.focus();
          el.projectSearch.select();
        }
      } else if (key === 'n') {
        e.preventDefault();
        state.form.mode = 'footage';
        state.form.reference = null;
        showError('');
        renderFormState();
        switchView('new');
        if (el.inputProjectName) el.inputProjectName.focus();
      } else if (e.key === '\\') {
        e.preventDefault();
        applySidebarCollapsed(!sidebarCollapsed);
      } else if (state.activeView === 'detail' && ['1', '2', '3', '4', '5', '6'].includes(e.key)) {
        const tabMap = { '1': 'overview', '2': 'script', '3': 'pins', '4': 'captions', '5': 'agent', '6': 'gate' };
        e.preventDefault();
        switchWorkspaceTab(tabMap[e.key]);
      }
    });

    applySidebarCollapsed(sidebarCollapsed);
    applyDetailSplitMode(initialDetailSplitMode);

    setPinScope('edit');
    renderFormState();
    await refreshWatcherStatus();
    await refreshProjects();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
