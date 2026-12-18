#!/usr/bin/env python3
"""Add a modular scene from the scene library into an existing Black Flag Short project.

Usage:
    python3 tools/add_scene.py --list
    python3 tools/add_scene.py <video_slug> <scene_name> --start <seconds> [--duration <seconds>] [--id <custom_id>] [--no-sfx]

Example:
    python3 tools/add_scene.py creatine-timing study_proof --start 4.8 --duration 7.5
"""
import argparse
import json
import math
import re
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SHORT_SCENE_LIB = ROOT / "templates" / "black_flag_short" / "scene_library"
LONGFORM_SCENE_LIB = ROOT / "templates" / "black_flag_longform" / "scene_library"

SCENE_METADATA = {
    "study_proof": {
        "type": "lower_third",
        "default_duration": 8.0,
        "dips_disclaimer": True,
        "description": "PubMed-style study card + stat pill sliding up over speaker",
    },
    "warning_card": {
        "type": "lower_third",
        "default_duration": 5.0,
        "dips_disclaimer": True,
        "description": "Caveat / trade-off card with red warning eyebrow + macro split",
    },
    "quote_proof": {
        "type": "lower_third",
        "default_duration": 5.0,
        "dips_disclaimer": True,
        "description": "Editorial quote card with gold quotation mark and paper citation",
    },
    "vs_card": {
        "type": "lower_third",
        "default_duration": 5.0,
        "dips_disclaimer": True,
        "description": "Head-to-head comparison card (Conventional Myth vs Evidence)",
    },
    "stat_badge": {
        "type": "lower_third",
        "default_duration": 3.5,
        "dips_disclaimer": False,
        "description": "Compact floating stat pill/badge for fast retention proof",
    },
    "linear_chart": {
        "type": "full_screen",
        "default_duration": 5.0,
        "dips_disclaimer": False,
        "description": "Meta-regression dose-response curve drawn on cue",
    },
    "tier_one": {
        "type": "full_screen",
        "default_duration": 4.5,
        "dips_disclaimer": False,
        "description": "One big number / target card with animated fill bar",
    },
    "tier_two": {
        "type": "full_screen",
        "default_duration": 6.5,
        "dips_disclaimer": False,
        "description": "Stacked dual-tier cards (baseline target -> higher target)",
    },
    "dimmer_switch": {
        "type": "full_screen",
        "default_duration": 5.5,
        "dips_disclaimer": False,
        "description": "Spectrum / slider model animating from value A to value B",
    },
    "like_subscribe_outro": {
        "type": "lower_third",
        "default_duration": 5.5,
        "dips_disclaimer": False,
        "description": "Animated Black Flag Performance Like, Subscribe & Bell outro card (fits above disclaimer)",
    },
}


def list_scenes():
    print("Available Black Flag Short scenes in scene_library:\n")
    print(f"{'Scene Name':<16} {'Type':<14} {'Default (s)':<12} {'Description'}")
    print("-" * 80)
    for name, meta in SCENE_METADATA.items():
        print(f"{name:<16} {meta['type']:<14} {meta['default_duration']:<12.1f} {meta['description']}")
    print("\nTo add a scene:")
    print("    python3 tools/add_scene.py <video_slug> <scene_name> --start <seconds>\n")


def adjust_scene_content(content: str, cid: str, duration: float) -> str:
    # Update data-composition-id
    content = re.sub(r'data-composition-id="[^"]+"', f'data-composition-id="{cid}"', content, count=1)
    # Update window.__timelines["..."]
    content = re.sub(r'window\.__timelines\["[^"]+"\]', f'window.__timelines["{cid}"]', content, count=1)

    # Adjust exit transition timing if duration changed
    exit_start = max(0.2, duration - 0.28)
    # Match common exit pattern: tl.to(..., duration: ..., Math.max(... or float)
    pattern = r'(tl\.to\([^;]+\{[^}]*opacity:\s*0[^}]*\}\s*,\s*)([0-9]+(?:\.[0-9]+)?)(\s*\);)'
    m = re.search(pattern, content)
    if m:
        content = content[:m.start(2)] + f"{exit_start:.2f}" + content[m.end(2):]
    return content


def update_brand_frame_dip(brand_frame_file: Path, start: float, end: float) -> None:
    if not brand_frame_file.exists():
        return
    text = brand_frame_file.read_text(encoding="utf-8")
    m = re.search(r"const\s+DIP_WINDOWS\s*=\s*\[([^\]]*)\];", text)
    if not m:
        return
    existing = m.group(1).strip()
    windows = []
    if existing:
        for pair in re.findall(r"\[\s*([0-9.]+)\s*,\s*([0-9.]+)\s*\]", existing):
            windows.append([float(pair[0]), float(pair[1])])
    windows.append([round(start, 2), round(end, 2)])
    windows.sort(key=lambda x: x[0])

    new_str = ", ".join(f"[{a:.2f}, {b:.2f}]" for a, b in windows)
    replacement = f"const DIP_WINDOWS = [{new_str}];"
    new_text = text[:m.start()] + replacement + text[m.end():]
    brand_frame_file.write_text(new_text, encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description="Add a scene from the scene library to a video project.")
    parser.add_argument("video", nargs="?", help="Video slug (folder name inside videos/)")
    parser.add_argument("scene", nargs="?", help="Scene name from scene_library (without .html)")
    parser.add_argument("--list", action="store_true", help="List available scenes")
    parser.add_argument("--start", type=float, help="Start time in seconds")
    parser.add_argument("--duration", type=float, help="Duration in seconds (defaults to scene default)")
    parser.add_argument("--id", help="Custom composition ID (defaults to scene name or auto-incremented)")
    parser.add_argument("--no-sfx", action="store_true", help="Skip adding whoosh SFX cue")
    args = parser.parse_args()

    if args.list or not args.video:
        list_scenes()
        sys.exit(0)

    if not args.scene:
        print("Error: Scene name is required.")
        list_scenes()
        sys.exit(1)

    video_dir = ROOT / "videos" / args.video
    project_dir = video_dir / "project"
    index_html = project_dir / "index.html"
    compositions_dir = project_dir / "compositions"

    if not index_html.exists():
        sys.exit(f"Error: Project index.html not found at {index_html}. Scaffold video first with new_bfp_video.py.")

    index_text = index_html.read_text(encoding="utf-8")
    is_longform = 'data-width="1920"' in index_text
    width, height = ("1920", "1080") if is_longform else ("1080", "1920")

    if is_longform:
        longform_src = LONGFORM_SCENE_LIB / f"{args.scene}.html"
        if longform_src.exists():
            scene_src = longform_src
        else:
            scene_src = SHORT_SCENE_LIB / f"{args.scene}.html"
            if scene_src.exists():
                print(f"⚠️ No 16:9 version of '{args.scene}' in {LONGFORM_SCENE_LIB}; falling back to {SHORT_SCENE_LIB}.")
    else:
        scene_src = SHORT_SCENE_LIB / f"{args.scene}.html"

    if not scene_src.exists():
        sys.exit(f"Error: Scene '{args.scene}' not found in scene_library.")

    meta = SCENE_METADATA.get(args.scene, {
        "type": "lower_third",
        "default_duration": 5.0,
        "dips_disclaimer": True,
        "description": "Custom scene",
    })

    start_time = args.start if args.start is not None else 0.0
    duration = args.duration if args.duration is not None else meta["default_duration"]
    end_time = start_time + duration

    # Pick unique cid
    base_cid = args.id or args.scene
    cid = base_cid
    counter = 2
    while (compositions_dir / f"{cid}.html").exists() and not args.id:
        cid = f"{base_cid}_{counter}"
        counter += 1

    dest_html = compositions_dir / f"{cid}.html"
    content = scene_src.read_text(encoding="utf-8")
    content = adjust_scene_content(content, cid, duration)
    dest_html.write_text(content, encoding="utf-8")
    print(f"✓ Created composition: compositions/{cid}.html")

    # Update index.html
    z_index = 15 if meta["type"] == "lower_third" else 10
    host_tag = (
        f'    <!-- Scene: {cid} ({meta["type"]}) -->\n'
        f'    <div id="{cid}" class="scene-host" style="z-index: {z_index};"\n'
        f'      data-composition-id="{cid}" data-composition-src="compositions/{cid}.html"\n'
        f'      data-start="{start_time:.2f}" data-duration="{duration:.2f}" data-track-index="1" data-track-kind="graphics"\n'
        f'      data-width="{width}" data-height="{height}"></div>\n'
    )

    # Insert host before captions
    captions_marker = '    <!-- Captions'
    if captions_marker in index_text:
        index_text = index_text.replace(captions_marker, host_tag + "\n" + captions_marker, 1)
    else:
        index_text = index_text.replace("</div>\n\n  <script>", host_tag + "  </div>\n\n  <script>", 1)

    # Add SFX if requested
    if not args.no_sfx:
        sfx_id = f"sfx-whoosh-{cid}"
        sfx_elem = (
            f'    <audio id="{sfx_id}" class="clip" src="assets/sfx/whoosh.wav" '
            f'data-start="{max(0.0, start_time - 0.05):.2f}" data-duration="0.26" data-volume="0.28" data-track-index="3"></audio>\n'
        )
        if "<!-- ================= SFX" in index_text:
            index_text = index_text.replace("<!-- ================= SFX (one lane, ≥0.35 s apart) =================",
                                            sfx_elem + "    <!-- ================= SFX (one lane, ≥0.35 s apart) =================")

    index_html.write_text(index_text, encoding="utf-8")
    print(f"✓ Mounted {cid} in index.html at {start_time:.2f}s - {end_time:.2f}s")

    # Dip disclaimer if lower-third
    if meta.get("dips_disclaimer"):
        update_brand_frame_dip(compositions_dir / "brand_frame.html", start_time, end_time)
        print(f"✓ Added disclaimer dip window [{start_time:.2f}s, {end_time:.2f}s] in brand_frame.html")

    # Run check
    hyperframes_bin = shutil.which("hyperframes")
    if hyperframes_bin:
        res = subprocess.run([hyperframes_bin, "check", "--json"], cwd=project_dir, capture_output=True, text=True)
        if res.returncode == 0:
            print("✓ HyperFrames check passed (0 errors)")
        else:
            print("⚠️ HyperFrames check reported warnings/errors. Run `npx hyperframes check` in project directory.")

    print(f"\nDone! Edit content and numbers in:")
    print(f"    {dest_html.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
