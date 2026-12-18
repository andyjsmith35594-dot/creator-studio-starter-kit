# Black Flag Performance — Short Template

Starter for every new 9:16 vertical Short. Don't edit this folder directly for a single video; use the automated CLI tools in `tools/`.

## 1. Start a new video
```bash
python3 tools/new_bfp_video.py <name> --footage 01_raw_footage/<file>.mov
```
This automatically sets up `videos/<name>/` with:
- `project/`: HyperFrames project formatted with the Black Flag brand system:
  - Speaker footage center-cropped to 9:16 (1080x1920, 30fps)
  - Loudness normalized to -16 LUFS / -1 dBTP
  - Black Flag crest watermark (top right, 112px, drop shadow)
  - Mandatory legal disclaimer (bottom, exact text, dips for lower thirds)
  - Auto-generated captions positioned below the chin (1175px, Montserrat Black)
- `audio/`: `voice.mp3` and `words.json` with Whisper timestamps
- `renders/`: destination for versioned renders (`<name>_v01.mp4`, `_v02.mp4`...)
- `EDIT_NOTES.md`: Claims & conflicts audit table, beat plan, and pre-render checklist

---

## 2. Generate a PubMed study card
```bash
python3 tools/make_study_card.py <DOI_or_PMID_or_URL> --video <name> [--highlight "Phrase"]
```
Saves `study_card.png` directly into `videos/<name>/project/assets/`.

---

## 3. Add modular scenes (`tools/add_scene.py`)
To inspect all available scenes:
```bash
python3 tools/add_scene.py --list
```

To add and mount a scene automatically:
```bash
python3 tools/add_scene.py <name> <scene_name> --start <seconds> [--duration <seconds>]
```
This automatically:
1. Copies the scene template to `videos/<name>/project/compositions/<scene_name>.html`
2. Syncs composition ID and timeline keys
3. Mounts the scene in `index.html` at the exact start and duration with proper z-indexing
4. If it's a lower-third card, registers a `DIP_WINDOWS` timestamp in `brand_frame.html` so the disclaimer dips cleanly
5. Adds a whoosh SFX cue synchronized with the scene entrance

---

## Scene Library Reference

| Scene | Type | Default (s) | Best Used For |
|---|---|---|---|
| `study_proof.html` | Lower-third | 8.0s | Study card sliding up with stat pill (`29 STUDIES · TRAINED ADULTS`) |
| `warning_card.html` | Lower-third | 5.0s | Red warning eyebrow, calorie/macro tradeoff bar, disclaimer dips |
| `quote_proof.html` | Lower-third | 5.0s | Gold quotation mark, italic paper quote, author & journal attribution |
| `vs_card.html` | Lower-third | 5.0s | Head-to-head comparison (Myth 1.6 g/kg vs Evidence 3.2 g/kg) |
| `stat_badge.html` | Lower-third | 3.5s | Quick floating stat badge (`+28% RETENTION`, `p < 0.001`) |
| `linear_chart.html` | Full-screen | 5.0s | Dose-response meta-regression curve drawn with gold glowing point |
| `tier_one.html` | Full-screen | 4.5s | Single target card with animated fill bar and daily intake stats |
| `tier_two.html` | Full-screen | 6.5s | Stacked dual-tier cards (Baseline 1.9 g/kg -> Highest Studied 3.2 g/kg) |
| `dimmer_switch.html` | Full-screen | 5.5s | Spectrum / slider model animating from value A to value B |

---

## What's Always On
| File | Behavior |
|---|---|
| `compositions/brand_frame.html` | Top-right crest watermark + mandatory disclaimer. `DIP_WINDOWS` hides the disclaimer while lower-third cards are on screen. |
| `compositions/captions.html` | Kinetic below-chin captions. Use `.hl` (gold), `.hl-cyan` (cyan), or `.hl-red` (red) for emphasis words. |
| `assets/sfx/` | Embedded audio assets (`whoosh.wav`, `pop.wav`, `click.wav`). |

---

## Baked-In Rules (`GEMINI.md`, `brand/design.md`)
1. **Claims & Conflicts Gate**: Before rendering, verify every scientific claim and number in `EDIT_NOTES.md`. Resolve flagged items before finalizing.
2. **Mandatory Disclaimer**: Every video must display:
   > *"General education only, not medical, nutrition, or individual training advice. Talk to your doctor with health questions."*
3. **Below-Chin Safe Zone**: All captions and cards sit below the chin (`top: 1175px` for captions, `1320px–1392px` for cards) so the face is never obstructed.
4. **Soft Dissolves**: Full-screen graphic scenes cross-fade smoothly over 0.30–0.35s (`#*-stage` opacity).
5. **Non-Destructive Renders**: Render versioned files into `renders/<name>_v01.mp4`, `_v02.mp4` — never overwrite.
