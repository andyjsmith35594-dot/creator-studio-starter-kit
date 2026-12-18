# Creator Studio — Video Editor Starter Kit

A local, code-based desktop video editor and production hub powered by **Electron**, **HyperFrames (HTML/CSS/GSAP → MP4)**, **Python**, **FFmpeg**, and **Whisper** — pre-packaged with a **non-coder-friendly Brand Setup Wizard**.

---

## 🎥 Instructional Walkthrough Video

> **[Watch the Step-by-Step Setup & Walkthrough Video →](PASTE_YOUR_YOUTUBE_OR_LOOM_LINK_HERE)**
> *(Replace this link with your recorded walkthrough video once uploaded.)*

---

## ⚡ Quick Start (No Coding Required)

### 1. Download This Repository
- Click the green **`<> Code`** button above → **Download ZIP** → unzip it anywhere on your Mac (or clone it with `git clone`).

### 2. Run the Brand & Studio Setup Wizard
Choose whichever path you prefer:

- **Option A — Guided AI Setup *(Recommended)*:**
  1. Open this folder in **Google Antigravity** (or your AI coding assistant).
  2. Paste this into the chat:
     > *"Read `SETUP_WIZARD.md` and walk me through setting up my brand and studio step by step."*
  3. Answer the short multiple-choice questions to plug in your existing brand—or build a brand from scratch.

- **Option B — One-Click CLI Setup Wizard *(No AI Required)*:**
  Double-click **`Run Setup Wizard.command`** in Finder (or run `python3 setup.py` in Terminal) to walk through the 6-step interactive setup, rebrand the UI & templates, install dependencies, and generate your custom launcher.

### 3. Open Your Custom Studio
Double-click your newly generated **`<Your Studio Name>.command`** launcher in Finder, drag in a raw video clip, and start editing.

---

## ✨ What's Included

| Feature | What It Does |
|---|---|
| **Desktop Studio App** (`tools/studio/`) | Drag-and-drop raw footage → auto-crop, loudness normalize (`-16 LUFS`), Whisper auto-captions, embedded HyperFrames live preview, Pin Notes, interactive Captions Editor, and one-click versioned MP4 renders. |
| **Brand Setup Wizard** (`SETUP_WIZARD.md` & `setup.py`) | Structured 4-phase onboarding (Brand Constitution → Spec Sign-Off → Auto-Rebrand → Verify) so you never have to vibe-code or guess settings. |
| **HyperFrames Templates** (`templates/`) | 9:16 vertical Shorts and 16:9 long-form HTML/GSAP templates with a reusable `scene_library/` (stat badges, comparison cards, charts, quote overlays, lower-third cards). |
| **Floating Teleprompter** (`tools/teleprompter/`) | Compact webcam-notch teleprompter with voice-following scroll and a QR-code phone remote. |
| **Drop-Folder Queue Watcher** (`tools/watch_edit_queue.py`) | Drop raw clips into `01b_ready_to_edit/` to scaffold projects automatically. |
| **Optional Fact-Check / Claims Gate** | Toggleable pre-render audit for health, finance, science, or educational channels. |

---

## 📋 Prerequisites (macOS)

The setup wizard (`python3 setup.py --check`) checks these automatically and gives you copy-paste install commands if anything is missing:
- **Python 3.10+** (`brew install python`)
- **Node.js 20+** (`brew install node`)
- **FFmpeg** (`brew install ffmpeg`)

---

## 📚 Key Guides in This Repo
- [`START_HERE.md`](./START_HERE.md) — 3-minute non-coder quickstart
- [`SETUP_WIZARD.md`](./SETUP_WIZARD.md) — Interactive AI onboarding protocol
- [`REBUILD_FROM_SCRATCH.md`](./REBUILD_FROM_SCRATCH.md) — Full architectural blueprint of every layer
