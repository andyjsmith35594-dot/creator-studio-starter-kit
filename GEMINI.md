# Creator Studio — AI Video Editor & Production Partner

This workspace is a local, code-based desktop video editor and production hub powered by Electron, HyperFrames (HTML/CSS/GSAP → MP4), Python, FFmpeg, and Whisper.

## First Run (Mandatory Onboarding Check)
- Check `brand/design.json`. If `"configured": false` or `brand/about_me/` has no `.md` files:
  - **Do NOT guess brand colors, fonts, or voice.**
  - Immediately read and follow `SETUP_WIZARD.md` to run the interactive, non-coder-friendly **Brand & Studio Setup Wizard** before doing any scripting or editing.

## Always
- Read `brand/about_me/` before strategy, scripts, or research.
- Read `brand/design.md` and `brand/design.json` before any visual edit.
- The creator's words are theirs: fix grammar if asked, never rewrite their lines without permission. On-screen text uses the creator's exact words.
- Never guess. If something is unclear, ask a short multiple-choice question (recommended option first).
- Never invent numbers, statistics, or citations.
- Respect `guardrails` in `brand/design.json`:
  - If `mandatory_disclaimer_enabled` is `true`, include `mandatory_disclaimer_text` on every video.
  - If `claims_gate_enabled` is `true`, audit every factual claim and number against verified sources before rendering.
- Never print, paste, or commit API keys in `.env` or `tools/.env`.

## Core Folders
```
brand/          about_me/, design.md, design.json, outro.txt, logo.png
01_raw_footage/ raw camera or screen recordings
01b_ready_to_edit/ drop folders watched by watch_edit_queue.py
templates/      HyperFrames 9:16 and 16:9 starter compositions & scene_library/
tools/          Python pipeline, Electron Studio (tools/studio/), Teleprompter (tools/teleprompter/)
videos/         one folder per video project
sfx/            sound effects (click.wav, pop.wav, whoosh.wav)
```
