#!/usr/bin/env python3
"""Scaffold a new Black Flag Performance video (9:16 Short or 16:9 Long-Form) from template.

    python3 tools/new_bfp_video.py <name> --footage <path-to-raw-video> [--aspect 9:16|16:9] [--no-transcribe]

Creates videos/<name>/ with:
  project/            HyperFrames project (index.html, brand_frame, captions, assets)
  project/assets/     speaker.mp4 (1080x1920 or 1920x1080, -16 LUFS), logo, sfx
  audio/              voice.mp3 + words.json (word timings)
  renders/            empty; renders go here as <name>_v01.mp4, v02 ...
  EDIT_NOTES.md       claims audit + checklist for this video
"""
import argparse
import html
import json
import math
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ASPECT_CONFIG = {
    "9:16": {
        "template": ROOT / "templates" / "black_flag_short",
        "template_rel": "templates/black_flag_short",
        "format_label": "9:16 Short",
        "width": 1080,
        "height": 1920,
    },
    "16:9": {
        "template": ROOT / "templates" / "black_flag_longform",
        "template_rel": "templates/black_flag_longform",
        "format_label": "16:9 Long-Form",
        "width": 1920,
        "height": 1080,
    },
}


def tool(name: str) -> str:
    found = shutil.which(name)
    if found:
        return found
    for p in (f"/opt/homebrew/bin/{name}", f"/usr/local/bin/{name}"):
        if Path(p).exists():
            return p
    sys.exit(f"{name} not found. Install it with: brew install ffmpeg")


def probe_duration(path: Path) -> float:
    out = subprocess.check_output([
        tool("ffprobe"), "-v", "error", "-show_entries", "format=duration",
        "-of", "default=noprint_wrappers=1:nokey=1", str(path)])
    return float(out.decode().strip())


def prep_footage(src: Path, dst: Path, width: int = 1080, height: int = 1920) -> None:
    # Fill target dimensions (center-crops mismatched aspect footage), keyframe every 30 frames so seeking is clean,
    # normalize loudness to -16 LUFS / -1 dBTP.
    vf = f"scale={width}:{height}:force_original_aspect_ratio=increase:flags=lanczos,crop={width}:{height}"
    subprocess.run([
        tool("ffmpeg"), "-y", "-loglevel", "error", "-i", str(src), "-vf", vf, "-r", "30",
        "-c:v", "libx264", "-preset", "fast", "-crf", "18", "-g", "30", "-keyint_min", "30",
        "-sc_threshold", "0", "-pix_fmt", "yuv420p",
        "-af", "loudnorm=I=-16:TP=-1.0:LRA=7", "-c:a", "aac", "-b:a", "192k", str(dst)], check=True)


def load_words(words_json: Path) -> list[dict]:
    segs = json.loads(words_json.read_text(encoding="utf-8"))
    words = []
    for seg in segs:
        for w in seg.get("words", []):
            txt = w["w"].strip()
            if not txt:
                continue
            # Whisper splits "1.9" -> "1" + ".9" and "on-off" -> "on" + "-off": glue them back.
            if words and len(txt) > 1 and txt[0] in ".-" and abs(w["s"] - words[-1]["e"]) < 0.05:
                words[-1]["w"] += txt
                words[-1]["e"] = w["e"]
                continue
            words.append({"w": txt, "s": float(w["s"]), "e": float(w["e"])})
    return words


def group_words(words: list[dict], max_words: int = 4, max_chars: int = 22, gap: float = 0.15) -> list[list[dict]]:
    groups, cur = [], []
    for i, w in enumerate(words):
        cur.append(w)
        chars = sum(len(x["w"]) for x in cur) + len(cur) - 1
        nxt = words[i + 1] if i + 1 < len(words) else None
        if (len(cur) >= max_words or chars >= max_chars or w["w"][-1] in ".,?!:;"
                or nxt is None or nxt["s"] - w["e"] >= gap):
            groups.append(cur)
            cur = []
    return groups


def write_captions(words_json: Path, out_html: Path, duration: float, aspect: str = "9:16") -> int:
    is_longform = aspect == "16:9"
    words = load_words(words_json)
    groups = group_words(words, max_words=7, max_chars=42) if is_longform else group_words(words)
    cues, divs = [], []
    for i, g in enumerate(groups):
        start = max(0.12, g[0]["s"])
        end = g[-1]["e"] + 0.15
        if i + 1 < len(groups):
            end = min(end, max(0.12, groups[i + 1][0]["s"]))
        end = min(max(end, start + 0.3), duration - 0.05)
        toks = [html.escape(x["w"].upper().rstrip(".,;")) for x in g]
        if not is_longform and len(toks) > 2:
            k = math.ceil(len(toks) / 2)
            text = " ".join(toks[:k]) + "<br />" + " ".join(toks[k:])
        else:
            text = " ".join(toks)
        cid = f"c{i + 1}"
        cls = "cap-line" if is_longform else "cap-group"
        divs.append(f'    <div id="{cid}" class="{cls}">{text}</div>')
        cues.append(f'      ["#{cid}", {start:.2f}, {end:.2f}]')

    tmpl = CAPTIONS_TEMPLATE_16X9 if is_longform else CAPTIONS_TEMPLATE
    out_html.write_text(tmpl.replace("{{DIVS}}", "\n".join(divs)).replace("{{CUES}}", ",\n".join(cues)), encoding="utf-8")
    return len(groups)


CAPTIONS_TEMPLATE = """<template>
  <style>
    #root { position: absolute; inset: 0; background: transparent; overflow: visible; }
    /* Below-chin captions (brand/design.md 2026-11-25). Tune `top` per footage if the face sits low. */
    .cap-group {
      position: absolute; left: 84px; right: 120px; top: 1175px;
      font-family: "Montserrat", sans-serif; font-weight: 900; font-size: 54px; line-height: 1.12;
      text-transform: uppercase; letter-spacing: -0.015em; color: #F8F8F8; text-align: left;
      text-shadow: -3px -3px 0 #121214, 3px -3px 0 #121214, -3px 3px 0 #121214, 3px 3px 0 #121214, 0 8px 24px rgba(0, 0, 0, 0.92);
      opacity: 0; visibility: hidden;
    }
    .hl { color: #E0B060; }      /* gold: key numbers / claims */
    .hl-cyan { color: #88E0F8; } /* cyan: positive / body terms */
    .hl-red { color: #E11D2E; }  /* red: warnings / myths */
  </style>

  <div id="root" data-composition-id="captions" data-width="1080" data-height="1920">
    <!-- Auto-generated from audio/words.json. Wrap emphasis words in <span class="hl">…</span>.
         Delete groups that play under full-screen graphic scenes (the scene carries the words). -->
{{DIVS}}
  </div>

  <script>
    const tl = gsap.timeline({ paused: true });
    const cues = [
{{CUES}}
    ];
    for (const [sel, start, end] of cues) {
      if (!document.querySelector(sel)) continue;
      tl.set(sel, { visibility: "visible" }, start);
      tl.fromTo(sel, { opacity: 0, y: 14 }, { opacity: 1, y: 0, duration: 0.12, ease: "power2.out" }, start);
      tl.to(sel, { opacity: 0, duration: 0.10, ease: "power2.in" }, Math.max(start + 0.12, end - 0.10));
      tl.set(sel, { opacity: 0, visibility: "hidden" }, end);
    }
    window.__timelines["captions"] = tl;
  </script>
</template>
"""

CAPTIONS_TEMPLATE_16X9 = """<template>
  <style>
    #root { position: absolute; inset: 0; background: transparent; pointer-events: none; overflow: visible; }
    #cap-scrim {
      position: absolute; left: 0; right: 0; bottom: 0; height: 195px;
      background: linear-gradient(to top, rgba(14, 14, 16, 0.88) 0%, rgba(14, 14, 16, 0.44) 58%, rgba(14, 14, 16, 0) 100%);
    }
    .cap-line {
      position: absolute; left: 220px; right: 220px; bottom: 62px;
      font-family: "Montserrat", sans-serif; font-weight: 900; font-size: 38px; line-height: 1.22;
      text-transform: uppercase; letter-spacing: 0.01em; color: #F8F8F8; text-align: center;
      text-shadow: 0 3px 14px rgba(0, 0, 0, 0.94), 0 1px 4px rgba(0, 0, 0, 0.96);
      opacity: 0; visibility: hidden;
    }
    .hl { color: #E0B060; }      /* gold: key numbers / claims */
    .hl-cyan { color: #88E0F8; } /* cyan: positive / body terms */
    .hl-red { color: #E11D2E; }  /* red: warnings / myths */
  </style>

  <div id="root" data-composition-id="captions" data-width="1920" data-height="1080">
    <div id="cap-scrim"></div>
    <!-- Auto-generated from audio/words.json. Wrap emphasis words in <span class="hl">…</span>.
         Delete lines that play under full-screen graphic scenes (the scene carries the words). -->
{{DIVS}}
  </div>

  <script>
    const tl = gsap.timeline({ paused: true });
    const cues = [
{{CUES}}
    ];
    for (const [sel, start, end] of cues) {
      if (!document.querySelector(sel)) continue;
      tl.set(sel, { visibility: "visible" }, start);
      tl.fromTo(sel, { opacity: 0, y: 10 }, { opacity: 1, y: 0, duration: 0.12, ease: "power2.out" }, start);
      tl.to(sel, { opacity: 0, duration: 0.10, ease: "power2.in" }, Math.max(start + 0.12, end - 0.10));
      tl.set(sel, { opacity: 0, visibility: "hidden" }, end);
    }
    window.__timelines["captions"] = tl;
  </script>
</template>
"""

NOTES_TEMPLATE = """# {name} — Edit Notes

Created {date} ({format_label}) from `{template_rel}`. Source footage: `{footage}`

## 1. Claims & Conflicts Audit (required before rendering)
| # | Claim / number (exact words) | Time | Source (DOI / PMID / link) | Status |
|---|---|---|---|---|
| 1 |  |  |  | ⬜ verified · ⚠️ flagged |

Flagged items must be resolved with the creator before the render.

## 2. Beat plan
| Time | Line | Visual (speaker / scene) | SFX |
|---|---|---|---|
|  |  |  |  |

## 3. Checklist
- [ ] Claims audit done, every ⚠️ answered by the creator
- [ ] Study card(s) made with `study-card` skill → `project/assets/`
- [ ] Scenes copied from `{template_rel}/scene_library/`, text replaced
- [ ] Captions cleaned (emphasis spans, groups under full-screen scenes removed)
- [ ] `DIP_WINDOWS` set in `compositions/brand_frame.html` for any lower-third card
- [ ] Disclaimer visible, crest visible, nothing over the face
- [ ] `hyperframes check` passes → render `renders/{name}_v01.mp4` → contact sheet reviewed
"""


def main() -> None:
    ap = argparse.ArgumentParser(description="Scaffold a new Black Flag Performance video (9:16 Short or 16:9 Long-Form).")
    ap.add_argument("name", help="video slug, e.g. creatine-timing")
    ap.add_argument("--footage", required=True, help="path to the raw talking-head video")
    ap.add_argument("--aspect", choices=["9:16", "16:9"], default="9:16", help="target aspect ratio (default: 9:16)")
    ap.add_argument("--no-transcribe", action="store_true", help="skip Whisper transcription + captions")
    ap.add_argument("--no-outro", action="store_true", help="omit the automatic 5.5s Like & Subscribe outro overlay")
    ap.add_argument("--tighten", action="store_true", help="auto-trim long pauses (>max-gap) before transcribing")
    ap.add_argument("--max-gap", type=float, default=0.40, help="pause threshold in seconds when --tighten is set")
    ap.add_argument("--keep-gap", type=float, default=0.20, help="micro-gap kept between sentences when --tighten is set")
    ap.add_argument("--drop-retakes", action="store_true", help="with --tighten, auto-drop suspected repeated false-start takes")
    ap.add_argument("--existing", action="store_true", help="attach footage to an existing script-first project folder")
    args = ap.parse_args()

    cfg = ASPECT_CONFIG[args.aspect]
    template_dir = cfg["template"]
    width, height = cfg["width"], cfg["height"]

    footage = Path(args.footage).expanduser().resolve()
    if not footage.exists():
        sys.exit(f"Footage not found: {footage}")
    vdir = ROOT / "videos" / args.name
    proj = vdir / "project"
    if args.existing:
        if (proj / "index.html").exists():
            sys.exit(f"{proj / 'index.html'} already exists. Cannot overwrite existing HyperFrames project.")
        vdir.mkdir(parents=True, exist_ok=True)
    elif vdir.exists():
        sys.exit(f"{vdir} already exists. Pick another name or delete it first.")

    shutil.copytree(template_dir, proj, ignore=shutil.ignore_patterns("scene_library", "README.md"), dirs_exist_ok=bool(args.existing))
    (vdir / "audio").mkdir(parents=True, exist_ok=True)
    (vdir / "renders").mkdir(parents=True, exist_ok=True)

    speaker = proj / "assets" / "speaker.mp4"
    if args.tighten:
        print(f"• Tightening pauses & preparing {args.aspect} footage (max-gap={args.max_gap}s, keep-gap={args.keep_gap}s)…")
        cmd = [
            sys.executable, str(ROOT / "tools" / "rough_cut.py"),
            str(footage), "-o", str(speaker),
            "--aspect", args.aspect,
            "--max-gap", str(args.max_gap),
            "--keep-gap", str(args.keep_gap),
            "--cuts-out", str(vdir / "audio" / "cuts.json"),
        ]
        if args.drop_retakes:
            cmd.extend(["--transcribe", "--drop-retakes"])
        subprocess.run(cmd, check=True)
    else:
        print(f"• Preparing {args.aspect} footage ({width}x{height}, crop, 30 fps, -16 LUFS)…")
        prep_footage(footage, speaker, width=width, height=height)
    duration = math.floor(probe_duration(speaker) * 10) / 10

    outro_dur = min(5.5, duration)
    outro_start = max(0.0, round(duration - outro_dur, 2))
    if args.no_outro:
        (proj / "compositions" / "like_subscribe_outro.html").unlink(missing_ok=True)
        outro_block = "<!-- Outro skipped (--no-outro) -->"
        outro_sfx = ""
    else:
        outro_block = (
            f'<div id="like_subscribe_outro" class="scene-host" style="z-index: 22;"\n'
            f'      data-composition-id="like_subscribe_outro" data-composition-src="compositions/like_subscribe_outro.html"\n'
            f'      data-start="{outro_start:.2f}" data-duration="{outro_dur:.2f}" data-track-index="5" data-track-kind="graphics"\n'
            f'      data-width="{width}" data-height="{height}"></div>'
        )
        outro_sfx = (
            f'<audio id="sfx-outro-whoosh" class="clip" src="assets/sfx/whoosh.wav" data-start="{outro_start + 0.04:.2f}" data-duration="0.26" data-volume="0.18" data-track-index="3"></audio>\n'
            f'    <audio id="sfx-outro-like" class="clip" src="assets/sfx/click.wav" data-start="{outro_start + 1.17:.2f}" data-duration="0.06" data-volume="0.22" data-track-index="3"></audio>\n'
            f'    <audio id="sfx-outro-sub" class="clip" src="assets/sfx/click.wav" data-start="{outro_start + 2.01:.2f}" data-duration="0.06" data-volume="0.22" data-track-index="3"></audio>\n'
            f'    <audio id="sfx-outro-bell" class="clip" src="assets/sfx/pop.wav" data-start="{outro_start + 2.73:.2f}" data-duration="0.11" data-volume="0.22" data-track-index="3"></audio>'
        )

    idx = proj / "index.html"
    idx.write_text(
        idx.read_text(encoding="utf-8")
        .replace("{{DURATION}}", f"{duration}")
        .replace("{{TITLE}}", args.name)
        .replace("{{OUTRO_BLOCK}}", outro_block)
        .replace("{{OUTRO_SFX}}", outro_sfx),
        encoding="utf-8",
    )

    caps = proj / "compositions" / "captions.html"
    n_groups = 0
    if not args.no_transcribe:
        print("• Transcribing voice (Whisper)…")
        audio = vdir / "audio"
        subprocess.run([tool("ffmpeg"), "-y", "-loglevel", "error", "-i", str(speaker), "-vn",
                        "-acodec", "libmp3lame", "-q:a", "2", str(audio / "voice.mp3")], check=True)
        subprocess.run([sys.executable, str(ROOT / "tools" / "transcribe.py"), "voice.mp3"], cwd=audio, check=True)
        n_groups = write_captions(audio / "words.json", caps, duration, aspect=args.aspect)
    else:
        empty_tmpl = CAPTIONS_TEMPLATE_16X9 if args.aspect == "16:9" else CAPTIONS_TEMPLATE
        caps.write_text(empty_tmpl.replace("{{DIVS}}", "").replace("{{CUES}}", ""), encoding="utf-8")

    from datetime import date
    notes_content = NOTES_TEMPLATE.format(
        name=args.name,
        date=date.today().isoformat(),
        format_label=cfg["format_label"],
        template_rel=cfg["template_rel"],
        footage=footage.relative_to(ROOT) if footage.is_relative_to(ROOT) else footage,
    )
    notes_path = vdir / "EDIT_NOTES.md"
    if args.existing and notes_path.exists():
        existing_notes = notes_path.read_text(encoding="utf-8")
        sep = "\n---\n\n" if existing_notes.endswith("\n") else "\n\n---\n\n"
        notes_path.write_text(existing_notes + sep + notes_content, encoding="utf-8")
    else:
        notes_path.write_text(notes_content, encoding="utf-8")

    print(f"\n✓ {vdir.relative_to(ROOT)} ready ({cfg['format_label']} · {width}x{height}) · {duration}s · {n_groups} caption groups")
    print(f"  Preview:  cd {proj.relative_to(ROOT)} && npx hyperframes preview")
    print(f"  Render:   cd {proj.relative_to(ROOT)} && npx hyperframes render . -o ../renders/{args.name}_v01.mp4")


if __name__ == "__main__":
    main()
