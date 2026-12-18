#!/usr/bin/env python3
"""Creator Studio — Non-Coder Setup Wizard & Environment Verifier.

Usage:
    python3 setup.py                  # Interactive brand setup + install + launcher
    python3 setup.py --check          # Verify local prerequisites only
    python3 setup.py --apply-brand    # Sync brand/design.json into launcher & UI
    python3 setup.py --install        # Install Python & Node/Electron dependencies
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import stat
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
BRAND_JSON = ROOT / "brand" / "design.json"
BRAND_MD = ROOT / "brand" / "design.md"
STUDIO_DIR = ROOT / "tools" / "studio"
TELEPROMPTER_DIR = ROOT / "tools" / "teleprompter"


PALETTES = {
    "1": {
        "name": "Dark Editorial Gold",
        "background": "#181818",
        "surface": "#202020",
        "primary_accent": "#C49F4D",
        "secondary_accent": "#88E0F8",
        "alert_accent": "#E11D2E",
    },
    "2": {
        "name": "Modern Slate & Electric Cyan",
        "background": "#0F172A",
        "surface": "#1E293B",
        "primary_accent": "#38BDF8",
        "secondary_accent": "#A78BFA",
        "alert_accent": "#F43F5E",
    },
    "3": {
        "name": "High-Contrast Creator Amber",
        "background": "#121212",
        "surface": "#1E1E1E",
        "primary_accent": "#F59E0B",
        "secondary_accent": "#10B981",
        "alert_accent": "#EF4444",
    },
}


def check_command(cmd: str) -> tuple[bool, str]:
    found = shutil.which(cmd)
    if not found:
        return False, "not found"
    try:
        res = subprocess.run([cmd, "--version"], capture_output=True, text=True, timeout=8)
        out = (res.stdout or res.stderr or "").strip().splitlines()
        return True, out[0] if out else found
    except Exception:
        return True, found


def run_check() -> bool:
    print("\n=== Creator Studio Environment Check ===\n")
    checks = [
        ("python3", "brew install python"),
        ("node", "brew install node"),
        ("npm", "brew install node"),
        ("ffmpeg", "brew install ffmpeg"),
    ]
    all_ok = True
    for cmd, hint in checks:
        ok, info = check_command(cmd)
        status = "OK" if ok else "MISSING"
        print(f"  [{status:7}] {cmd:10} — {info}")
        if not ok:
            print(f"            Install with: {hint}")
            all_ok = False

    electron_bin = STUDIO_DIR / "node_modules" / ".bin" / "electron"
    if electron_bin.exists():
        print(f"  [OK     ] electron   — installed in tools/studio/")
    else:
        print(f"  [PENDING] electron   — run: python3 setup.py --install")

    if BRAND_JSON.exists():
        try:
            data = json.loads(BRAND_JSON.read_text(encoding="utf-8"))
            cfg = data.get("configured", False)
            name = data.get("studio_name", "Creator Studio")
            print(f"  [{'OK     ' if cfg else 'SETUP  '}] brand      — {name} (configured={cfg})")
        except Exception as e:
            print(f"  [ERROR  ] brand/design.json invalid JSON: {e}")
            all_ok = False

    print()
    return all_ok


def prompt(label: str, default: str = "") -> str:
    suffix = f" [{default}]" if default else ""
    val = input(f"{label}{suffix}: ").strip()
    return val or default


def ask_yes_no(label: str, default: bool = False) -> bool:
    hint = "Y/n" if default else "y/N"
    val = input(f"{label} ({hint}): ").strip().lower()
    if not val:
        return default
    return val in {"y", "yes", "1", "true"}


def run_interactive_brand_setup() -> dict:
    print("\n=== Creator Studio Brand Setup Wizard ===")
    print("Answer a few quick questions to personalize your video editor.\n")

    existing = json.loads(BRAND_JSON.read_text(encoding="utf-8")) if BRAND_JSON.exists() else {}

    brand_name = prompt("1. Brand or Channel Name", existing.get("brand_name", "My Brand"))
    studio_name = prompt("2. Desktop Studio App Name", f"{brand_name} Studio")
    tagline = prompt("3. One-line channel tagline", existing.get("tagline", "Practical video breakdowns"))

    print("\n4. Choose a starter color palette:")
    for k, p in PALETTES.items():
        print(f"   {k}) {p['name']} ({p['background']} / {p['primary_accent']} / {p['secondary_accent']})")
    print("   4) Enter custom hex colors")
    choice = prompt("Palette choice", "1")

    if choice in PALETTES:
        pal = PALETTES[choice]
        colors = {
            "background": pal["background"],
            "surface": pal["surface"],
            "text": "#FFFFFF",
            "muted": "#A1A1AA",
            "primary_accent": pal["primary_accent"],
            "secondary_accent": pal["secondary_accent"],
            "alert_accent": pal["alert_accent"],
        }
    else:
        colors = {
            "background": prompt("   Background hex", "#141416"),
            "surface": prompt("   Surface hex", "#1E1E22"),
            "text": "#FFFFFF",
            "muted": "#A1A1AA",
            "primary_accent": prompt("   Primary accent hex", "#F59E0B"),
            "secondary_accent": prompt("   Secondary accent hex", "#38BDF8"),
            "alert_accent": prompt("   Alert/warning hex", "#EF4444"),
        }

    fmt = prompt("5. Primary video format (9:16 or 16:9)", "9:16")
    width, height = (1920, 1080) if fmt == "16:9" else (1080, 1920)

    disclaimer_on = ask_yes_no("6. Require a mandatory on-screen disclaimer on every video?", False)
    disclaimer_text = ""
    if disclaimer_on:
        disclaimer_text = prompt(
            "   Exact disclaimer text",
            "General education only, not professional or medical advice.",
        )

    claims_gate = ask_yes_no("7. Enable the pre-render Claims & Fact-Check Gate?", False)
    teleprompter = ask_yes_no("8. Enable the companion Floating Teleprompter?", True)

    config = {
        "brand_name": brand_name,
        "studio_name": studio_name,
        "tagline": tagline,
        "configured": True,
        "colors": colors,
        "typography": {
            "display_font": "Montserrat",
            "body_font": "Inter",
            "caption_weight": 900,
        },
        "video_defaults": {
            "primary_format": fmt,
            "width": width,
            "height": height,
            "fps": 30,
            "caption_top_px": 1175 if fmt == "9:16" else 920,
            "card_top_px": 1340 if fmt == "9:16" else 760,
            "audio_lufs": -16,
            "audio_true_peak_db": -1.0,
        },
        "guardrails": {
            "mandatory_disclaimer_enabled": disclaimer_on,
            "mandatory_disclaimer_text": disclaimer_text,
            "claims_gate_enabled": claims_gate,
        },
        "modules": {
            "studio_app": True,
            "teleprompter": teleprompter,
            "queue_watcher": True,
            "study_cards": claims_gate,
            "outlier_pulse": False,
            "live_prep": False,
        },
    }

    BRAND_JSON.write_text(json.dumps(config, indent=2) + "\n", encoding="utf-8")
    BRAND_MD.write_text(
        f"""# {brand_name} — Brand Design System

## Visual Identity
- **Brand Name:** {brand_name}
- **Studio Name:** {studio_name}
- **Tagline:** {tagline}
- **Background:** `{colors['background']}`
- **Surface:** `{colors['surface']}`
- **Primary Accent:** `{colors['primary_accent']}`
- **Secondary Accent:** `{colors['secondary_accent']}`
- **Alert Accent:** `{colors['alert_accent']}`
- **Display / Caption Font:** Montserrat (Black 900)
- **Body / UI Font:** Inter

## Video Defaults ({fmt} — {width}×{height})
- **Captions:** `top: {config['video_defaults']['caption_top_px']}px`
- **Audio Target:** `-16 LUFS / -1.0 dBTP`

## Guardrails
- **Mandatory Disclaimer:** {"Enabled — " + disclaimer_text if disclaimer_on else "Disabled"}
- **Claims Gate:** {"Enabled" if claims_gate else "Disabled"}

## Editing Rules
- Keep cuts tight and remove dead air.
- Use the creator's exact spoken words on screen — never paraphrase.
- Render versioned exports (`_v01.mp4`, `_v02.mp4`) and never overwrite prior renders.

## Thumbnails
- High contrast, 3–4 words max, readable at mobile size.
""",
        encoding="utf-8",
    )
    print(f"\nSaved brand config to {BRAND_JSON} and {BRAND_MD}.")
    return config


def apply_brand_to_launcher_and_ui() -> None:
    if not BRAND_JSON.exists():
        print("brand/design.json not found; skipping brand application.")
        return
    cfg = json.loads(BRAND_JSON.read_text(encoding="utf-8"))
    studio_name = cfg.get("studio_name") or "Creator Studio"
    safe_launcher_name = re.sub(r'[\\/:*?"<>|]+', "", studio_name).strip() or "Creator Studio"

    # Generate clickable macOS .command launcher
    launcher = ROOT / f"{safe_launcher_name}.command"
    launcher.write_text(
        """#!/bin/bash
DIR="$(cd "$(dirname "$0")" && pwd)"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

STUDIO_DIR="$DIR/tools/studio"
LOCAL_ELECTRON="$STUDIO_DIR/node_modules/.bin/electron"
FALLBACK_ELECTRON="$DIR/tools/teleprompter/node_modules/.bin/electron"

if [ -x "$LOCAL_ELECTRON" ]; then
  ELECTRON_BIN="$LOCAL_ELECTRON"
elif [ -x "$FALLBACK_ELECTRON" ]; then
  ELECTRON_BIN="$FALLBACK_ELECTRON"
else
  echo "Electron not installed yet. Run: python3 setup.py --install"
  exit 1
fi

cd "$STUDIO_DIR" || exit 1
exec "$ELECTRON_BIN" .
""",
        encoding="utf-8",
    )
    launcher.chmod(launcher.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
    print(f"Created clickable launcher: {launcher.name}")

    # Update Studio renderer title & brand header if present
    idx = STUDIO_DIR / "renderer" / "index.html"
    if idx.exists():
        html = idx.read_text(encoding="utf-8")
        html = re.sub(r"<title>.*?</title>", f"<title>{studio_name}</title>", html, count=1)
        html = re.sub(
            r'(<span class="brand-name">)(.*?)(</span>)',
            rf"\g<1>{studio_name.upper()}\g<3>",
            html,
            count=1,
        )
        idx.write_text(html, encoding="utf-8")
        print(f"Updated Studio UI header to: {studio_name.upper()}")


def install_dependencies() -> None:
    print("\n=== Installing Dependencies ===")
    req = ROOT / "requirements.txt"
    if req.exists():
        print("-> Installing Python packages from requirements.txt...")
        subprocess.run([sys.executable, "-m", "pip", "install", "-r", str(req)], check=False)

    if (STUDIO_DIR / "package.json").exists():
        print("-> Installing Electron for tools/studio/...")
        subprocess.run(["npm", "install"], cwd=str(STUDIO_DIR), check=False)

    cfg = json.loads(BRAND_JSON.read_text(encoding="utf-8")) if BRAND_JSON.exists() else {}
    if cfg.get("modules", {}).get("teleprompter") and (TELEPROMPTER_DIR / "package.json").exists():
        print("-> Installing dependencies for tools/teleprompter/...")
        subprocess.run(["npm", "install"], cwd=str(TELEPROMPTER_DIR), check=False)


def main() -> int:
    parser = argparse.ArgumentParser(description="Creator Studio Setup Wizard")
    parser.add_argument("--check", action="store_true", help="Check system prerequisites only")
    parser.add_argument("--apply-brand", action="store_true", help="Apply brand/design.json to UI and launcher")
    parser.add_argument("--install", action="store_true", help="Install Python and Node dependencies")
    args = parser.parse_args()

    if args.check:
        ok = run_check()
        return 0 if ok else 1

    if args.apply_brand or args.install:
        if args.apply_brand:
            apply_brand_to_launcher_and_ui()
        if args.install:
            install_dependencies()
        return 0

    # Full interactive wizard
    run_check()
    run_interactive_brand_setup()
    apply_brand_to_launcher_and_ui()
    if ask_yes_no("\nInstall Python & Electron dependencies now?", True):
        install_dependencies()
    print("\nAll set! Double-click your new .command launcher in Finder to open your Studio.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
