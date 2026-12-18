# Welcome to Creator Studio (Starter Kit)

You don't need to be a software engineer or coder to set this up. This folder already contains the full working video editor app, templates, and automation pipeline—you just need to personalize it for **your brand** and install the local tools.

---

## Option A: Guided AI Setup *(Recommended — Easiest for Non-Coders)*

1. Open this folder in **Google Antigravity** (or your AI coding assistant).
2. Copy and paste this single sentence into the chat:
   > **"Read `SETUP_WIZARD.md` and walk me through setting up my brand and studio step by step."**
3. Answer the short multiple-choice questions (you can bring an existing brand *or* have the wizard help you design one from scratch).
4. The wizard will:
   - Lock in your **Brand Constitution** (colors, fonts, voice, rules, optional disclaimer)
   - Rebrand the desktop Studio app and video templates to your name and palette
   - Check your computer for FFmpeg, Python, Node.js, and HyperFrames
   - Create a one-click desktop launcher (`<Your Studio>.command`) so you can double-click to open it anytime.

---

## Option B: One-Click CLI Setup Wizard *(No AI Required)*

Double-click **`Run Setup Wizard.command`** in Finder (or run `python3 setup.py` in Terminal).

This 6-step interactive wizard checks your machine, interviews you about your brand (or lets you pick a curated color/font palette), previews your Brand Constitution before making changes, rebrands the Studio app & video templates, installs dependencies, and creates your clickable `.command` launchers.

---

## After Setup: Your 3-Step Video Workflow

1. **Double-click your `<Studio Name>.command` launcher** in Finder.
2. **Drag and drop** a raw video clip into **New Video** (the app automatically crops, normalizes audio, transcribes with Whisper, and adds branded captions).
3. **Preview, drop Pin Notes, tweak Captions, and click Render MP4.**

*(Want to understand how everything works under the hood? See `REBUILD_FROM_SCRATCH.md`.)*
