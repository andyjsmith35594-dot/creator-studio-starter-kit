# How to Rebuild This Video Editor App from Scratch

A complete, step-by-step blueprint for recreating **Black Flag Studio** — a local, code-based desktop video editor and production hub powered by **Electron**, **HyperFrames (HTML/CSS/GSAP-to-MP4)**, **Python**, **FFmpeg**, **faster-whisper**, and a **local AI Agent SDK backend**.

---

## Architecture Overview

The app is built as five modular layers on top of a structured local workspace:

```mermaid
flowchart TD
    subgraph UI["Layer 4: Desktop Apps (Electron 35)"]
        Studio["tools/studio/\nBlack Flag Studio"]
        Prompter["tools/teleprompter/\nFloating Teleprompter + Mobile Remote"]
    end

    subgraph AI["Layer 5: Local AI Backend & Skills"]
        Backend["tools/agent_backend/\nStarlette + Antigravity SDK (HTTP/SSE)"]
        Skills[".agents/skills/\nModular Workflow Skills"]
        Index["tools/local_index.py\nSQLite FTS5 Claims & Conflicts DB"]
    end

    subgraph Pipeline["Layer 3: Python Media Pipeline (tools/)"]
        Scaffold["new_bfp_video.py\nFFmpeg + Whisper + Captions"]
        Scenes["add_scene.py & make_study_card.py\nModular Overlays + PubMed PNGs"]
        Audio["sync_audio.py & tighten.py\nFFT Mic Sync + Silence Trim"]
        Queue["watch_edit_queue.py\nDrop-Folder Automation"]
    end

    subgraph Render["Layer 2: Video Engine (HyperFrames)"]
        Templates["templates/black_flag_short/\n& black_flag_longform/"]
        HF["HyperFrames CLI\nLive Preview Server + MP4 Render"]
    end

    subgraph Brand["Layer 1: Brand & Rules"]
        Design["brand/design.json & design.md\nTokens, Safe Zones, Rules"]
        Rules["GEMINI.md\nDisclaimer & Claims Gate"]
    end

    Studio --> Pipeline
    Studio --> HF
    Studio --> Backend
    Prompter --> Backend
    Pipeline --> Templates
    Templates --> HF
    Backend --> Index
    Backend --> Pipeline
    Brand -.-> Pipeline
    Brand -.-> Studio
    Brand -.-> Backend
```

---

## Prerequisites

Install these core tools on your machine (macOS instructions shown):

1. **Homebrew** (macOS package manager)
2. **Node.js (v20+)** and **npm**
   ```bash
   brew install node
   ```
3. **Python 3.10+**
   ```bash
   brew install python
   ```
4. **FFmpeg** (video cropping, scaling, loudness normalization, audio muxing)
   ```bash
   brew install ffmpeg
   ```
5. **HyperFrames CLI** (HTML/CSS/GSAP → MP4 renderer)
   ```bash
   npx --yes hyperframes --version
   ```

---

## Step 1: Initialize the Workspace & Directory Structure

Create a new project folder and scaffold the directory layout that every script and app expects:

```bash
mkdir -p Video-editor && cd Video-editor

mkdir -p \
  01_raw_footage/live \
  01b_ready_to_edit/{shorts,longform,failed,processed/shorts,processed/longform,processed/live_clips} \
  02_audio/{music,sfx,voiceover} \
  03_graphics/{b_roll,banners,logos,overlays,podcast,thumbnails} \
  04_project_files \
  05_exports/{drafts,final,shorts} \
  brand/{about_me,black_flag_cannon} \
  live/{overlays,templates} \
  research/outlier_pulse \
  sfx \
  templates/black_flag_short/{assets/sfx,compositions,scene_library} \
  templates/black_flag_longform/{assets,compositions,scene_library} \
  tools/{agent_backend,edit_kit,studio/renderer,teleprompter/mobile} \
  videos \
  .agents/skills
```

### Install Python Dependencies

Create `requirements.txt` in the workspace root:

```txt
faster-whisper
numpy
Pillow
google-api-python-client
yt-dlp
google-antigravity
watchfiles
python-dotenv
mcp
requests
pydantic
```

Install them (preferably inside a virtual environment or user Python environment):

```bash
python3 -m pip install -r requirements.txt
```

### Configure Environment Variables

Create `.env.example` and `tools/.env` for API keys (never commit `.env`):

```ini
YOUTUBE_API_KEY=your_youtube_data_api_key
GEMINI_API_KEY=your_gemini_api_key
```

---

## Step 2: Build the Brand & Design System (`brand/` & `GEMINI.md`)

The entire editor reads colors, typography, safe zones, and editorial rules from `brand/` so nothing is hardcoded inconsistently.

1. **Create `brand/design.json`** — Machine-readable design tokens:
   - Colors: Matte charcoal (`#181818`), surface (`#202020`), primary accent gold (`#C49F4D`), clinical cyan (`#88E0F8`), alert crimson (`#E11D2E`), crisp white (`#FFFFFF`).
   - Typography: `Montserrat` (Black 900 for captions/headlines), `Inter` (UI/body).
   - Safe zones for 9:16 (`1080x1920`):
     - Captions below-chin baseline: `top: 1175px`
     - Lower-third cards: `top: 1320px–1392px`
     - Top-right logo watermark: `112px`
2. **Create `brand/design.md`** — Human- and AI-readable editing rules (pacing, transition durations `0.30–0.35s`, sound rules, and an `## Editing Rules` section where the Studio app appends permanent rules).
3. **Create `brand/about_me/`** — Creator identity files:
   - `who_i_am.md`
   - `voice.md`
   - `how_you_work.md`
   - `competitors.md`
4. **Create `brand/outro.txt`** and place your crest/logo at `brand/logo.png`.
5. **Create `GEMINI.md`** — Root instruction file encoding non-negotiable guardrails:
   - **Mandatory Video Disclaimer:** Exact on-screen text required on every video.
   - **Claims & Conflicts Gate:** Every factual/scientific claim and number must be verified against cited sources before rendering.
   - **Exact Creator Words:** Never paraphrase creator script lines on screen.
6. **Add Sound Effects (`sfx/`)**: Place `whoosh.wav`, `pop.wav`, and `click.wav` in `sfx/` (and copy into `templates/black_flag_short/assets/sfx/`).

---

## Step 3: Create the HyperFrames Video Templates (`templates/`)

Videos in this editor are **HTML/CSS/GSAP compositions** rendered frame-by-frame to MP4 by HyperFrames.

### 3.1 Core Short Template (`templates/black_flag_short/`)

1. **`index.html`** — The master 9:16 (`1080x1920`, `30fps`) HyperFrames composition:
   - Loads `<video id="speaker-video" src="assets/speaker.mp4">`.
   - Mounts persistent compositions (`brand_frame.html`, `captions.html`) via HyperFrames composition tags/layers.
   - Holds insertion markers where `tools/add_scene.py` injects modular graphic scenes and synchronized `<audio>` SFX cues.
   - Exposes `window.__timelines.main` (GSAP master timeline) so the desktop Studio app can poll the live playhead.
2. **`compositions/brand_frame.html`** — Always-on overlay:
   - Renders the top-right brand logo (`assets/logo.png`).
   - Renders the mandatory bottom legal disclaimer.
   - Defines a `DIP_WINDOWS` array of `[startSec, endSec]` pairs that automatically fade the disclaimer down whenever a lower-third card slides up.
3. **`compositions/captions.html`** — Kinetic captions layer:
   - Positions `.cap-group` blocks below the chin (`top: 1175px`) in `Montserrat Black`.
   - Supports `.hl` (gold), `.hl-cyan` (cyan), and `.hl-red` (red) highlight spans.
   - Stores timing in a structured `const cues = [...]` array so the Studio's **Captions Editor** can parse and rewrite it cleanly.

### 3.2 Modular Scene Library (`templates/black_flag_short/scene_library/`)

Build reusable HTML/GSAP scenes that can be dropped onto any timestamp:
- **Lower-third cards** (trigger `DIP_WINDOWS`): `study_proof.html`, `warning_card.html`, `quote_proof.html`, `vs_card.html`, `stat_badge.html`
- **Full-screen motion graphics** (`0.30–0.35s` cross-dissolve): `linear_chart.html`, `tier_one.html`, `tier_two.html`, `dimmer_switch.html`

Repeat the same structure in `templates/black_flag_longform/` for `16:9` (`1920x1080`) YouTube videos.

---

## Step 4: Build the Python Media & Automation Pipeline (`tools/`)

Build the CLI scripts in `tools/` in this order so each builds on the previous one:

### 4.1 Transcription & Audio Processing
1. **`tools/transcribe.py`**
   - Extracts audio from raw footage via FFmpeg (`audio/voice.mp3`).
   - Runs `faster-whisper` with `word_timestamps=True`.
   - Writes word-level JSON (`audio/words.json`) containing `{word, start, end}` entries.
2. **`tools/tighten.py`**
   - Detects dead air / long silences from `words.json` or FFmpeg `silencedetect`.
   - Trims pauses to tighten pacing for short-form retention.
3. **`tools/sync_audio.py`**
   - Takes a separate external microphone recording (`--mic <path>`).
   - Uses `numpy` FFT cross-correlation (±15s search window) against the camera's scratch audio to compute exact sub-millisecond offset.
   - Backs up `project/assets/speaker.mp4` to `speaker_cam_audio.mp4` once.
   - Muxes the aligned external mic audio normalized with FFmpeg `loudnorm` (`I=-16:TP=-1.0:LRA=11`) and writes `audio/sync_meta.json`.

### 4.2 Captions & Project Scaffolding
4. **`tools/captions.py`**
   - Reads `audio/words.json`, groups words into short punchy 2–4 word bursts (`c1`, `c2`, ...), and generates `project/compositions/captions.html`.
5. **`tools/new_bfp_video.py`**
   - CLI: `python3 tools/new_bfp_video.py <slug> --footage <path>`
   - Creates `videos/<slug>/{project,audio,renders,assets_inbox}/`.
   - Copies `templates/black_flag_short/` into `videos/<slug>/project/`.
   - Runs FFmpeg to center-crop/scale footage to `1080x1920` @ `30fps` and normalize audio to `-16 LUFS / -1 dBTP` → `project/assets/speaker.mp4`.
   - Calls `transcribe.py` and `captions.py`.
   - Generates `videos/<slug>/EDIT_NOTES.md` with a Claims & Conflicts Audit table, beat plan, and pre-render checklist.

### 4.3 Graphics, Citations & Automation
6. **`tools/make_study_card.py`**
   - Accepts a PubMed URL, PMID, DOI, or arXiv link.
   - Fetches paper metadata (title, authors, journal, year) via NCBI E-utilities / Crossref API.
   - Renders a crisp, transparent cropped PubMed-style citation PNG with optional keyword highlighting using **Pillow** (`PIL`), saving to `videos/<slug>/project/assets/study_card.png`.
7. **`tools/add_scene.py`**
   - CLI: `python3 tools/add_scene.py <slug> <scene_name> --start <sec> [--duration <sec>]`
   - Copies `<scene_name>.html` from `scene_library/` into `videos/<slug>/project/compositions/`.
   - Syncs `data-composition-id` and `window.__timelines[...]`.
   - Mounts the scene in `index.html`, appends a `whoosh.wav` SFX cue, and (for lower-thirds) registers `[start, start+duration]` in `brand_frame.html`'s `DIP_WINDOWS`.
8. **`tools/local_index.py`**
   - Zero-dependency SQLite **FTS5** indexer (`tools/agent_backend/local_index.db`).
   - Indexes all scripts, transcripts, `EDIT_NOTES.md`, `brand/black_flag_cannon/`, `live/`, and `research/` files.
   - Supports `rebuild`, `search`, `conflicts`, and `stats` commands so you can check new scripts against everything you've ever published without API calls.
9. **`tools/watch_edit_queue.py`**
   - Uses `watchfiles` to monitor `01b_ready_to_edit/shorts/` and `01b_ready_to_edit/longform/`.
   - When a raw video file finishes copying in, automatically triggers `new_bfp_video.py` and moves the source file to `01b_ready_to_edit/processed/` (or `failed/` on error).
10. **Optional Production Utilities**
    - `tools/qa_frames.py` — Extracts keyframe PNGs from rendered MP4s for visual QA.
    - `tools/audit_script.py` & `tools/script_check.py` — Automated claim/disclaimer checks.
    - `tools/outlier_pulse.py` — Uses `yt-dlp` / YouTube API (`tools/yt.py`) to track high-performing competitor videos (`research/outlier_pulse/latest.json`).
    - `tools/sunday_live.py` & `tools/live_to_podcast.py` — Weekly livestream prep and podcast audio extraction.

---

## Step 5: Build the Desktop Studio App (`tools/studio/`)

Initialize the Electron 35 desktop application:

```bash
cd tools/studio
npm init -y
npm install --save-dev electron@^35.0.0
```

Set `"main": "main.js"` and `"scripts": { "start": "electron ." }` in `tools/studio/package.json`.

Build the app in **4 clean stages**:

### Stage 1: App Shell & Drag-and-Drop Project Creation
- **`tools/studio/pipeline.js`** (Node backend module):
  - `listProjects()` — Scans `videos/` and reports HyperFrames status, captions status, script presence, and render count.
  - `getProjectDetails(slug)` — Loads `EDIT_NOTES.md`, `script.md`, mounted scenes, and `renders/*.mp4`.
  - `createProject(payload, onLog)` — Spawns `python3 tools/new_bfp_video.py` with streaming stdout/stderr logs, copies optional external mic audio to `audio/external_mic<ext>`, copies B-roll files to `assets_inbox/`, and saves edit goal to `studio.json`.
- **`tools/studio/main.js`**:
  - Creates a `1280x820` `BrowserWindow` (`titleBarStyle: 'hiddenInset'`, dark background `#181818`, `contextIsolation: true`, `nodeIntegration: false`).
  - Registers `ipcMain.handle(...)` routes for project CRUD, native file pickers (`dialog.showOpenDialog`), Finder reveal (`shell.showItemInFolder`), and streaming logs (`webContents.send`).
- **`tools/studio/preload.js`**:
  - Exposes a typed `window.studio` API via `contextBridge.exposeInMainWorld`.
  - Wraps `webUtils.getPathForFile(file)` (required in Electron 35 for drag-and-drop file paths).
- **`tools/studio/renderer/`** (`index.html`, `styles.css`, `app.js`):
  - Left sidebar with project search (`⌘K`), stage filters (`All`, `Scripts`, `In Edit`), and navigation buttons (`+ New Video`, `Brand Vault`, `Ideas & Live`).
  - Drag-and-drop **New Video** form + live streaming pipeline console.
  - **Project Detail** view with `EDIT_NOTES.md` editor, scene chips, and render list.

### Stage 2: Live HyperFrames Preview & One-Click MP4 Render
- Extend **`pipeline.js`**:
  - `resolveHyperframesCommand()` — Finds `hyperframes` on `PATH` or `~/.npm/_npx/*/node_modules/.bin/hyperframes`, falling back to `npx --yes hyperframes`.
  - `findFreePort()` — Allocates an ephemeral `127.0.0.1` port via Node's `net` module.
  - `startPreview(slug)` / `stopPreview()` — Spawns `hyperframes preview --foreground --no-open --port=<port> .`, polls HTTP until `200 OK`, and terminates cleanly on switch or app quit (`before-quit`).
  - `getNextRenderFilename(slug)` / `renderProject(slug)` / `cancelRender()` — Runs `hyperframes render . -o ../renders/<slug>_vNN.mp4` (never overwriting prior versions) and parses render percentage for a live progress bar.
  - `checkProject(slug)` — Runs `hyperframes check .`.
- Extend **`main.js`**:
  - Add a 150ms playhead poller (`readPreviewPlayhead()`) that executes a probe script inside the preview subframe (`window.__timelines.main.time()` or `video.currentTime`) and emits `studio:playhead-update` to the renderer.
- Update **`renderer/index.html`** CSP `frame-src` to allow `http://127.0.0.1:* http://localhost:*` and embed `<iframe id="previewIframe">`.

### Stage 3: Pin Notes, Promote Winner, Brand Vault & Captions Editor
- Create **`tools/studio/stage3.js`**:
  - **Pin Notes**: CRUD persisted to `videos/<slug>/pin_notes.json` using the live playhead timestamp. Routes `"This edit"` notes into `videos/<slug>/EDIT_NOTES.md` and `"Permanent brand rule"` notes into `brand/design.md`.
  - **Promote Winner**: Copies a standout scene from `videos/<slug>/project/compositions/` into `templates/black_flag_short/scene_library/<snake_case>.html` and updates its composition IDs.
  - **Brand Vault**: Whitelisted read/write for `brand/design.md`, `brand/design.json` (with JSON validation), and `brand/outro.txt`, plus listing `scene_library/`.
  - **Captions Editor**: Parses `project/compositions/captions.html` (`top` clearance px, `<div id="cN">`, and `const cues = [...]`) and saves edits back without disturbing CSS or GSAP code.
- Add tabs in **Project Detail** (`Overview`, `Pin Notes`, `Captions`) and **View C: Brand Vault** in the renderer.

### Stage 4: Local AI Agent Bridge, Claims Gate, Mic Sync & Watchers
- Create **`tools/studio/stage4.js`**:
  - **Agent Bridge**: Detects installed CLIs (`claude`, `codex`, `gemini`, `agy`) or falls back to **Antigravity Handoff** (saves prompt brief to `videos/<slug>/agent_handoffs/`, copies to clipboard, opens `/Applications/Antigravity.app`).
  - **Prompt Builders**: Structured prompts for `start_edit` (V1), `send_notes` (V1 → V2 from unresolved Pin Notes), and `fix_claims`. Logs runs to `agent_runs.json`.
  - **Claims & Conflicts Gate**: Scans `project/` HTML for the exact Mandatory Disclaimer, extracts numeric/scientific claims and unchecked `EDIT_NOTES.md` items, and persists creator approval with a content hash in `videos/<slug>/claims_gate.json`.
  - **External Mic Sync**: Wraps `tools/sync_audio.py` with live log streaming.
- Create **`tools/studio/queue_watcher.js`** — Docked sidebar toggle to start/stop `tools/watch_edit_queue.py` and auto-refresh the project list when new folders appear in `videos/`.
- Create **`tools/studio/ideas_live.js`** — Powers the **Ideas & Live** view (Outlier Pulse runner + Sunday Live prep + clip promotion to Studio).
- Gate the **Render MP4** button behind the Claims & Conflicts modal (hard-block if disclaimer is missing; require approval if unverified claims remain).

---

## Step 6: Build the Local AI Agent Backend (`tools/agent_backend/`)

This local HTTP + Server-Sent Events (SSE) microservice powers in-app AI buttons and persistent multi-turn agent sessions for both **Studio** and **Teleprompter**:

1. **`tools/agent_backend/session_store.py`** — SQLite-backed session history (`sessions.db`) + SDK session file directory (`sdk_sessions/`).
2. **`tools/agent_backend/custom_tools.py`** — Python tool wrappers exposed to the agent (listing raw footage, querying `local_index.py`, generating study cards, running claim audits).
3. **`tools/agent_backend/server.py`** — Starlette + Uvicorn server (default port `8765`) using `google.antigravity` (`Agent`, `LocalAgentConfig`):
   - Endpoints for health/status, session CRUD, SSE streaming chat/actions (`Audit Claims`, `Generate Study Cards`, `Tighten & Scaffold Short`, `Script Pacing & Cues`), and local index queries.
   - CORS middleware restricted to localhost/Electron.
4. **`tools/agent_backend/client_launcher.js`** — Node helper imported by both `tools/studio/main.js` and `tools/teleprompter/main.js` that checks if port `8765` is running and spawns `python3 tools/agent_backend/server.py` on demand.

---

## Step 7: Build the Companion Floating Teleprompter (`tools/teleprompter/`)

An optional but tightly integrated Electron app that floats right below your webcam so you can record raw footage directly into `01_raw_footage/` or an existing project:

```bash
cd tools/teleprompter
npm init -y
npm install --save-dev electron@^35.0.0
npm install qrcode ws
```

Key files to build:
- **`main.js` & `preload.js`** — Two window modes: compact `notch` mode (`760x290`, always-on-top, centered under the webcam) and `studio` mode (`960x740`), plus global shortcuts and IPC to load scripts from `videos/<slug>/script.md`.
- **`voice_worker.py` & `voice_matcher.js`** — Streams microphone audio through `faster-whisper` and advances the teleprompter scroll position automatically as you speak each line.
- **`mobile_server.js` & `mobile/`** — Local HTTPS/WebSocket server (`ws`) with a QR code (`qrcode`) so your phone acts as a remote start/pause/speed controller.
- **`sdk_agent.js`** — Connects to `tools/agent_backend/server.py` for on-the-fly script pacing and cue adjustments.

---

## Step 8: Create One-Click Launchers & AI Skills

### 8.1 macOS `.command` Launchers (Workspace Root)

Create executable `.command` scripts so you can double-click them in Finder:

- **`Black Flag Studio.command`**:
  ```bash
  #!/bin/bash
  DIR="$(cd "$(dirname "$0")" && pwd)"
  export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
  cd "$DIR/tools/studio" || exit 1
  exec "./node_modules/.bin/electron" .
  ```
- **`Teleprompter.command`** — Launches `tools/teleprompter/node_modules/.bin/electron .`.
- **`Watch Edit Queue.command`** — Runs `python3 "$DIR/tools/watch_edit_queue.py"`.

Make them executable:
```bash
chmod +x "Black Flag Studio.command" "Teleprompter.command" "Watch Edit Queue.command"
```

### 8.2 Modular AI Skills (`.agents/skills/`)

Create `SKILL.md` files for repeatable AI workflows that read `brand/` and run `tools/`:
- `edit/SKILL.md` — End-to-end HyperFrames editing workflow.
- `science-script/SKILL.md` — Paper/PDF → teleprompter script + Claims & Conflicts audit.
- `study-card/SKILL.md` — PubMed/DOI → transparent PNG study card.
- `hyperframes/SKILL.md` & `hyperframes-cli/SKILL.md` — Render contract and frame verification loop.
- `design-system/SKILL.md` & `about-me/SKILL.md` — Brand onboarding interviews.

---

## Step 9: Verification & End-to-End Smoke Test

Run these checks to verify every layer works together before recording your first video:

```bash
# 1. Verify Python pipeline syntax
python3 -m py_compile tools/new_bfp_video.py tools/transcribe.py tools/captions.py \
  tools/add_scene.py tools/make_study_card.py tools/sync_audio.py \
  tools/local_index.py tools/watch_edit_queue.py tools/agent_backend/server.py

# 2. Verify Electron Studio JS syntax
node --check tools/studio/main.js tools/studio/preload.js tools/studio/pipeline.js \
  tools/studio/stage3.js tools/studio/stage4.js tools/studio/queue_watcher.js \
  tools/studio/ideas_live.js tools/studio/renderer/app.js

# 3. Verify FFmpeg & HyperFrames CLI
ffmpeg -version | head -n 1
npx --yes hyperframes --version

# 4. Build the local claims & conflicts index
python3 tools/local_index.py rebuild --force

# 5. End-to-end CLI smoke test (with any short test clip)
python3 tools/new_bfp_video.py test-short --footage 01_raw_footage/sample.mov
python3 tools/add_scene.py test-short stat_badge --start 2.0 --duration 3.0
cd videos/test-short/project
npx hyperframes check .
npx hyperframes render . -o ../renders/test-short_v01.mp4

# 6. Launch the Desktop Studio App
cd ../../..
./"Black Flag Studio.command"
```

If `test-short_v01.mp4` renders cleanly and **Black Flag Studio** opens with `test-short` in the sidebar, live HyperFrames preview scrubbing, Pin Notes, Captions Editor, and Claims Gate working — your recreation is complete.
