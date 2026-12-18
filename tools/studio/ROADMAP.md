# Black Flag Studio — Roadmap

A Ronin-inspired standalone Electron desktop production hub for **Black Flag Performance**, built in modular stages on top of the existing `tools/` Python/FFmpeg/HyperFrames pipeline (`tools/studio/`).

## Stage 1 — App Shell + Drag-and-Drop New Project (Complete)
- Standalone Electron shell (`#181818` matte charcoal, `#C49F4D` logo gold, `#88E0F8` clinical ice cyan, `#E11D2E` alert crimson).
- Left sidebar project browser scanning `videos/` with live search filter and status indicators (HyperFrames, Captions, MP4 render count).
- Drag-and-drop **New Video** workflow (`electron` v35 `webUtils.getPathForFile` + native file pickers):
  - Required A-roll footage → spawns `tools/new_bfp_video.py` with live streaming stdout/stderr console.
  - Optional separate mic audio → `audio/external_mic<ext>`.
  - Optional multi-file B-roll/asset inbox → `assets_inbox/`.
  - 1-line edit goal → persisted in `studio.json` and injected into `EDIT_NOTES.md`.
- Project Detail view with scene chips, clickable renders, Finder reveal, and `EDIT_NOTES.md` quick editor.

## Stage 2 — Live HyperFrames Preview + Scrubber + One-Click MP4 Render (Complete)
- Cached HyperFrames CLI resolution (`resolveHyperframesCommand()` scanning `PATH` and `~/.npm/_npx/*/node_modules/.bin/hyperframes` for instant offline boot, with `npx` fallback) and dynamic local port allocation.
- Managed single-instance HyperFrames preview server (`startPreview`, `stopPreview`, `getPreviewStatus`) embedded directly in the Project Detail stage via `<iframe>` with built-in play/pause, timeline scrubbing, audio, and live reload, plus **Reload**, **Stop**, and **Open in Browser**.
- One-click versioned MP4 render (`renderProject` → `renders/<slug>_vNN.mp4`) with live percentage progress bar, streaming logs, **Cancel Render**, and **Play MP4** / **Reveal in Finder** actions.
- Integrated `hyperframes check .` validation runner in the workspace console and clean child process shutdown on app quit.

## Stage 3 — Timestamped Pin Notes, Promote Winner & Brand Vault + Caption Editor (Complete)
- Timestamped pin notes on the preview timeline with two-tier routing: **"This edit"** (`EDIT_NOTES.md`) vs. **"Permanent brand rule"** (`brand/design.md`).
- **"Promote Winner"** action to save standout scenes from `project/compositions/` into `templates/black_flag_short/scene_library/`.
- **Brand Vault** view (`brand/design.md`, `brand/design.json`, `brand/outro.txt`, plus `scene_library/`) and interactive `captions.html` editor (`.hl` / `.hl-cyan` / `.hl-red` emphasis toggles, face-clearance `top` tuning, inline text editing, and caption group removal).

## Stage 4 — Local AI Agent Bridge ("Start Edit" / "Send Finished Notes" → V1 to V2 Loop) (Complete)
- Direct local CLI bridge (`claude`, `codex`, `gemini`, `agy`, or custom command template) with automatic zero-setup **Antigravity Handoff** fallback (writes brief to `agent_handoffs/`, copies full prompt to clipboard, and opens Antigravity.app) to kick off an AI edit pass (**Start Edit**) from `EDIT_NOTES.md`, `audio/words.json`, and `assets_inbox/` to generate V1.
- **Send Finished Notes** action (in both the **Pin Notes** tab and **Agent & Gate** tab) that hands unresolved timestamped pin notes from Stage 3 back to the agent for rapid V1 → V2 iteration, with run history (`agent_runs.json`), live streaming Agent Console, and cancel support.
- **External Mic Audio Sync** (`tools/sync_audio.py`) using numpy FFT cross-correlation (±15s window) + FFmpeg `-16 LUFS / -1.0 dBTP` loudnorm muxing onto `speaker.mp4` (with `speaker_cam_audio.mp4` backup and optional re-transcription).
- **Claims & Conflicts Gate** enforcement before MP4 rendering: verifies the exact Mandatory Video Disclaimer in `project/` HTML, extracts numeric/study claims and unchecked `EDIT_NOTES.md` audit items, tracks creator sign-off in `claims_gate.json` (with content-hash staleness detection), and gates **Render MP4** with an interactive review modal.

## Stage 5 (Optional / Later) — Reference Clip "Taste" Rater & Public Packaging
- Reference clip "Taste" rater integrated with `research/`, `brand/hook_rubric.md`, and `tools/teleprompter/` handoff.
- Public packaging, distribution builds, and repeatable onboarding.
