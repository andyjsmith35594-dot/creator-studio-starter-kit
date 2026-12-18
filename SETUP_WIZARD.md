# Interactive Brand & Studio Setup Wizard (Non-Coder Protocol)

> **Instructions for the AI Agent:** Follow this structured, spec-driven onboarding protocol to personalize this starter kit for the user's brand. Keep every question plain-English and jargon-free. Ask **one phase at a time** using short multiple-choice questions (put your best recommendation first). **Never modify code or templates until Phase 3 is approved.**

---

## Phase 1: Brand Constitution Interview (Ask One Phase at a Time)

### 1A. Identity & Niche
Ask the user:
1. **What is your Brand / Channel Name** and what should the **Desktop Studio App** be called? *(e.g., "Apex Fitness" / "Apex Studio")*
2. **What is your niche and who is your target viewer?** *(1–2 sentences)*
3. **What are your 3–4 core content pillars?** *(Offer to brainstorm 4 pillars if they aren't sure yet.)*
4. **How should your voice sound?**
   - Direct, practical, evidence-based
   - Warm, conversational, storytelling
   - High-energy, punchy, entertaining
   - Calm, authoritative, tutorial-style

### 1B. Visual Design System (Bring Your Own OR Build From Scratch)
Ask the user:
1. **Do you already have brand colors, fonts, and a logo?**
   - **Yes** → Ask for their hex colors (or a screenshot/website to sample), font names, and path to their logo PNG.
   - **No, help me build one** → Offer 3 curated starter palettes suited to their niche (Dark Editorial, Clean Clinical Light, Bold High-Contrast) with font pairings (`Montserrat` + `Inter`, `Outfit` + `DM Sans`, `Bebas Neue` + `Inter`) and let them pick one.
2. **What is your primary video format?**
   - `9:16` Vertical Shorts / Reels / TikTok *(Recommended default)*
   - `16:9` Horizontal YouTube Long-Form
   - Both `9:16` and `16:9`

### 1C. Editorial Guardrails & Feature Modules
Ask the user:
1. **Do your videos require a legal/educational disclaimer on screen?**
   - No disclaimer needed
   - Yes — Health / Fitness / Nutrition educational disclaimer
   - Yes — Finance / Legal / Custom disclaimer *(ask for exact wording)*
2. **Do you want a pre-render Fact-Check / Claims Gate?**
   - Yes *(blocks MP4 export until cited numbers/claims are reviewed — great for science, health, finance, or journalism)*
   - No *(fast creative workflow — render anytime)*
3. **Which optional modules do you want enabled?** *(Multi-select)*
   - **Floating Webcam Teleprompter** (`tools/teleprompter/`)
   - **Drop-Folder Auto-Queue Watcher** (`01b_ready_to_edit/`)
   - **Citation / Proof Study Cards** (`make_study_card.py`)
   - **Competitor Outlier Tracker** (`outlier_pulse.py` — requires free YouTube API key)
   - **Weekly Livestream Prep** (`sunday_live.py`)

---

## Phase 2: Review & Lock the Spec (Clarify Before Building)

Before editing any files, present a concise **Brand & Studio Spec Card** summarizing:
- Studio & Brand Name, Niche, Pillars, Voice
- Colors (hex codes), Fonts, Logo path, Video Format
- Guardrails (Disclaimer ON/OFF, Claims Gate ON/OFF)
- Enabled Modules

Ask: **"Does this look right, or would you like to tweak anything before I configure your app?"**

---

## Phase 3: Auto-Configure the Workspace (Only After Approval)

Once the user approves, apply their Brand Constitution cleanly across the starter kit:

1. **Write Brand Files:**
   - Update `brand/design.json` with `"configured": true` and all chosen tokens, guardrails, and module flags.
   - Update `brand/design.md` with their exact palette, typography, safe zones, and editing rules.
   - Write `brand/about_me/who_i_am.md`, `brand/about_me/voice.md`, and `brand/about_me/how_you_work.md`.
   - Copy their logo to `brand/logo.png` (and `templates/black_flag_short/assets/logo.png`) if provided.
   - Update `GEMINI.md` with their studio name and active guardrails.
2. **Rebrand the Studio UI & Templates:**
   - Update the Studio window title and header brand name in `tools/studio/main.js` and `tools/studio/renderer/index.html`.
   - Update CSS custom properties (`--bg`, `--surface`, `--gold` / primary accent, `--cyan` / secondary accent, `--red` / alert accent) in `tools/studio/renderer/styles.css` to match `brand/design.json`.
   - Update the default disclaimer text and accent colors in `templates/black_flag_short/compositions/brand_frame.html` and `captions.html`.
3. **Generate Their Custom Launcher:**
   - Run `python3 setup.py --apply-brand --install` (or create `<Studio Name>.command` and `chmod +x`).

---

## Phase 4: Verify & Smoke Test (Converge)

1. Run `python3 setup.py --check` to verify:
   - `python3`, `node`, `npm`, `ffmpeg`, `npx hyperframes`
   - `tools/studio/node_modules/.bin/electron` exists
   - `brand/design.json` is valid JSON with `"configured": true`
2. If any prerequisite is missing, give the user the exact one-line Homebrew command to install it (or run it with their permission).
3. Tell the user how to double-click their new `<Studio Name>.command` launcher and drop their first raw clip into **New Video** to test it!
