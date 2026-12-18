# Black Flag Studio — Progress Log

## Stage 4 — Completed (`2026-12-03`)

### Changes Implemented
- `tools/sync_audio.py`:
  - FFT cross-correlation external mic aligner (numpy) that backs up `project/assets/speaker.mp4` to `speaker_cam_audio.mp4` (once), detects sync offset within `±15s`, muxes aligned external mic audio normalized to `-16 LUFS / -1.0 dBTP`, writes `audio/sync_meta.json`, and supports `--mic <path>` and `--retranscribe`.
- `tools/studio/stage4.js`:
  - **Agent Environment & Config**: `detectAgentEnvironment()`, `getAgentConfig()`, `saveAgentConfig()` persisted to `tools/studio/studio_config.json`, supporting Auto / Local CLI (`claude`, `codex`, `gemini`, `agy`, or custom template with `{{PROMPT}}` / `{{PROMPT_FILE}}`) / Antigravity Handoff.
  - **Structured Prompt Builders & Run Manager**: `buildAgentPrompt(slug, mode)` (`start_edit` V1, `send_notes` V2+, `fix_claims`), `runAgentPass()`, `cancelAgentRun()`, and `listAgentRuns()` saving timestamped briefs to `videos/<slug>/agent_handoffs/` and run history to `videos/<slug>/agent_runs.json`.
  - **External Mic Audio Sync**: `getAudioSyncStatus(slug)` and `syncExternalAudio(slug, options, onLog)` spawning `tools/sync_audio.py` with live streaming logs.
  - **Claims & Conflicts Gate**: `auditClaimsGate(slug)` and `setClaimsGateApproval(slug, payload)` verifying the exact Mandatory Video Disclaimer in `project/` HTML, extracting numeric/scientific claims and unchecked `EDIT_NOTES.md` audit items, and persisting creator sign-off with content-hash staleness detection in `videos/<slug>/claims_gate.json`.
- `tools/studio/main.js` & `tools/studio/preload.js`:
  - Added and exposed Stage 4 IPC handlers (`studio:agent-env`, `studio:agent-config-get`, `studio:agent-config-save`, `studio:agent-prompt-preview`, `studio:agent-run`, `studio:agent-cancel`, `studio:agent-runs`, `studio:agent-open-app`, `studio:clipboard-copy`, `studio:audio-status`, `studio:audio-sync`, `studio:claims-audit`, `studio:claims-approve`), `studio:agent-log` streaming channel, clipboard handoff + Antigravity launch, and `before-quit` agent process cleanup.
- `tools/studio/renderer/index.html`, `styles.css`, `app.js`:
  - Updated sidebar stage pill to `Stage 4`, added header **Claims Gate** status pill, added **Send Finished Notes →** shortcut in the **Pin Notes** tab, and added the 4th workspace tab: **Agent & Gate** (Local AI Agent Bridge + collapsible CLI settings + live console + run history, Claims & Conflicts Gate panel, and External Mic Audio Sync card).
  - Enforced the **Claims & Conflicts Gate** on **Render MP4** via an interactive review modal (blocks render if the Mandatory Video Disclaimer is missing; prompts for creator sign-off or agent fix when unverified claims remain).

### Verification
- `node --check` passed on `main.js`, `preload.js`, `pipeline.js`, `stage3.js`, `stage4.js`, and `renderer/app.js`.
- `python3 -m py_compile tools/sync_audio.py` and `python3 tools/sync_audio.py --help` passed cleanly.
- Verified `stage4.detectAgentEnvironment()` detected `/Applications/Antigravity.app` and selected `recommendedMode: "handoff"`.
- Verified `stage4.buildAgentPrompt('tendon-short', 'start_edit')` (4,917 chars) and `send_notes` (4,414 chars), `stage4.auditClaimsGate('tendon-short')` (verified disclaimer in `brand_frame.html`, extracted 5 claims, status `needs_review`), and `stage4.getAudioSyncStatus('tendon-short')` ran cleanly without mutating any project files.

## Stage 3 — Completed (`2026-12-03`)

### Changes Implemented
- `tools/studio/stage3.js`:
  - **Pin Notes**: `listPinNotes(slug)`, `addPinNote(slug, { timestamp, scene, text, scope })`, `togglePinNoteResolved(slug, noteId)`, `deletePinNote(slug, noteId)` persisting to `videos/<slug>/pin_notes.json` and routing `'edit'` notes to `videos/<slug>/EDIT_NOTES.md` (`## Pin Notes`) and `'brand_rule'` notes to `brand/design.md` (`## Editing Rules`, before `## Thumbnails`).
  - **Promote Winner**: `listSceneLibrary()` and `promoteScene(slug, sceneFilename, targetName, overwrite)` sanitizing target names to `snake_case`, checking collision unless `overwrite=true`, and updating `data-composition-id` and `window.__timelines[...]` in `templates/black_flag_short/scene_library/<name>.html`.
  - **Brand Vault**: `getBrandVault()` and `saveBrandFile(filename, content)` with strict whitelist (`design.md`, `outro.txt`, `design.json`) and JSON validation for `design.json`.
  - **Interactive Captions Editor**: `loadCaptions(slug)` and `saveCaptions(slug, { topPx, groups })` parsing and updating `.cap-group` `top` clearance (`400–1700px`), `<div id="cN" class="cap-group">` elements, and `const cues = [...]` while preserving `<style>` and GSAP timeline scripts (with a guard for 16:9 `.cap-line` compositions).
- `tools/studio/main.js` & `tools/studio/preload.js`:
  - Added and exposed IPC handlers: `studio:pin-list`, `studio:pin-add`, `studio:pin-toggle`, `studio:pin-delete`, `studio:scene-library`, `studio:scene-promote`, `studio:brand-get`, `studio:brand-save`, `studio:captions-load`, and `studio:captions-save`.
- `tools/studio/renderer/index.html`, `styles.css`, `app.js`:
  - Updated sidebar stage pill to `Stage 3` and added **Brand Vault** sidebar navigation button (**View C**).
  - Added a 3-tab workspace bar in **View B (Project Detail)**: **Overview** (with **★ Promote** modal on custom scenes), **Pin Notes** (unresolved badge, timestamp + scene + segmented scope toggle, resolve & delete), and **Captions** (face-clearance `top` slider/number input, clickable word highlight pills cycling White → Gold → Cyan → Red, inline text/line-break editor, and group removal).
  - Built **View C: Brand Vault** displaying the Black Flag crest, positioning/personality badges, visual color swatches & font tokens from `brand/design.json`, `scene_library/` template list, and tabbed editor for `design.md`, `outro.txt`, and `design.json`.

### Verification
- `node --check` passed on `main.js`, `preload.js`, `pipeline.js`, `stage3.js`, and `renderer/app.js`.
- Verified `stage3.loadCaptions('tendon-short')` returned `topPx: 1175` and parsed all `40` caption groups (`c1`–`c40`).
- Verified `stage3.getBrandVault()` loaded `design.json`, `design.md`, `outro.txt`, and all `10` `scene_library/` templates.
- Verified `stage3.listPinNotes('tendon-short')` ran cleanly without modifying any project files.

## Stage 2 — Completed (`2026-12-03`)

### Changes Implemented
- `tools/studio/pipeline.js`:
  - Added `resolveHyperframesCommand()` (checks `PATH` including `/opt/homebrew/bin` and `/usr/local/bin`, scans `~/.npm/_npx/*/node_modules/.bin/hyperframes` picking the most recently modified executable, falls back to `npx --yes hyperframes`).
  - Added `findFreePort()` via `net.createServer()` on `127.0.0.1:0`.
  - Added single-instance Preview Server Manager (`startPreview`, `stopPreview`, `getPreviewStatus`) spawning `hyperframes preview --foreground --no-open --port=<port> .` with 15s HTTP readiness polling and clean `SIGTERM`/`SIGKILL` shutdown.
  - Added versioned render & check runners (`getNextRenderFilename`, `renderProject`, `cancelRender`, `checkProject`) outputting to `videos/<slug>/renders/<slug>_vNN.mp4` with live percentage progress parsing.
  - Included `nextRenderFilename` in `getProjectDetails()`.
- `tools/studio/main.js` & `tools/studio/preload.js`:
  - Added IPC handlers: `studio:preview-start`, `studio:preview-stop`, `studio:preview-status`, `studio:render-start`, `studio:render-cancel`, `studio:check-project`, and `studio:open-external`.
  - Added `before-quit` cleanup in `main.js` to call `pipeline.stopPreview()` and `pipeline.cancelRender()`.
  - Exposed all Stage 2 methods and log listeners (`onPreviewLog`, `onRenderLog`) via `window.studio`.
- `tools/studio/renderer/index.html`, `styles.css`, `app.js`:
  - Updated CSP `frame-src` to permit `http://127.0.0.1:*` and `http://localhost:*` for the embedded HyperFrames preview iframe.
  - Replaced Stage 2 placeholder with the Live Studio Workspace: top action bar (**Start/Reload/Stop/Open in Browser**, **Check**, **Render vNN / Cancel Render**, **Reveal in Finder**), embedded `#previewIframe` viewport with empty/loading/error states, and collapsible Render & Check console with live progress bar and **Play MP4** / **Reveal in Finder** completion actions.
  - Automatically stops the previous project's preview when switching projects or returning to New Video.
- `tools/studio/ROADMAP.md` — Updated Stages 1–5 to match the Ronin-inspired production roadmap.

### Verification
- `node --check` passed on `main.js`, `preload.js`, `pipeline.js`, and `renderer/app.js`.
- Verified `pipeline.resolveHyperframesCommand()` resolved the cached local binary (`/Users/andysmith/.npm/_npx/702923228c2ce1e6/node_modules/.bin/hyperframes`).
- Verified `pipeline.getNextRenderFilename('tendon-short')` returned `tendon-short_v02.mp4`.
- Verified `pipeline.startPreview('tendon-short')` booted HyperFrames Studio, returned HTTP `200` on `http://127.0.0.1:<port>/`, reported `running: true`, and `pipeline.stopPreview()` cleanly terminated it (`running: false`).

## Stage 1 — Completed (`2026-12-03`)

### Files Created
- `tools/studio/package.json` — Electron `^35.0.0` app manifest (`black-flag-studio`).
- `tools/studio/pipeline.js` — Pure Node.js backend module (`ROOT`, `listProjects()`, `getProjectDetails()`, `saveEditNotes()`, `createProject()`).
- `tools/studio/main.js` — Electron main process (`1280x820`, `hiddenInset` macOS title bar, IPC handlers for project listing, file pickers, streaming pipeline creation, Finder reveal, and file open).
- `tools/studio/preload.js` — Context-isolated `window.studio` bridge including `webUtils.getPathForFile` for Electron 35 drag-and-drop.
- `tools/studio/renderer/index.html` — Two-view shell (Sidebar + New Video + Project Detail).
- `tools/studio/renderer/styles.css` — Black Flag Performance design tokens (`#181818`, `#202020`, `#C49F4D`, `#88E0F8`, `#E11D2E`).
- `tools/studio/renderer/app.js` — Drag-and-drop handling, live slug preview, streaming pipeline console, project switcher, and `EDIT_NOTES.md` editor.
- `Black Flag Studio.command` — Executable macOS launcher using `tools/studio/node_modules/.bin/electron` with automatic fallback to `tools/teleprompter/node_modules/.bin/electron`.
- `tools/studio/ROADMAP.md` — 5-stage product roadmap.
- `tools/studio/PROGRESS.md` — Stage completion log.

### How to Run
Double-click `Black Flag Studio.command` in Finder, or run from the repo root:
```bash
./"Black Flag Studio.command"
```
(Optionally install dedicated dependencies in `tools/studio/` with `cd tools/studio && npm install`.)
