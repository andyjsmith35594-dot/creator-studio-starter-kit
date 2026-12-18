#!/usr/bin/env python3
"""Creator Studio — Interactive CLI Setup Wizard & Brand Configurator.

Zero external dependencies (pure Python stdlib). Designed for non-coders:
  1. Checks local prerequisites (Python, Node, npm, FFmpeg, Electron, HyperFrames)
  2. Interviews you about your Brand Constitution (name, niche, voice, pillars)
  3. Configures Visual Design Tokens (curated palettes or custom hex, fonts, logo, format)
  4. Configures Editorial Guardrails (optional disclaimer, Claims Gate) & Feature Modules
  5. Shows a plain-English spec summary for approval before touching any files
  6. Rebrands the Studio UI, video templates, GEMINI.md, optional API keys, installs
     dependencies, and creates double-clickable macOS `.command` launchers.

Usage:
    python3 setup.py                  # Full interactive 6-step wizard
    python3 setup.py --check          # Verify local prerequisites only
    python3 setup.py --apply-brand    # Re-apply brand/design.json to UI, templates & launchers
    python3 setup.py --install        # Install Python & Node/Electron dependencies
"""
from __future__ import annotations

import argparse
import getpass
import json
import os
import re
import shutil
import stat
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
BRAND_DIR = ROOT / "brand"
ABOUT_ME_DIR = BRAND_DIR / "about_me"
BRAND_JSON = BRAND_DIR / "design.json"
BRAND_MD = BRAND_DIR / "design.md"
OUTRO_TXT = BRAND_DIR / "outro.txt"
GEMINI_MD = ROOT / "GEMINI.md"
STUDIO_DIR = ROOT / "tools" / "studio"
TELEPROMPTER_DIR = ROOT / "tools" / "teleprompter"
SHORT_TEMPLATE_DIR = ROOT / "templates" / "black_flag_short"
TOOLS_ENV = ROOT / "tools" / ".env"

# ANSI helpers (gracefully degrade if stdout isn't a TTY)
IS_TTY = sys.stdout.isatty()
BOLD = "\033[1m" if IS_TTY else ""
DIM = "\033[2m" if IS_TTY else ""
GREEN = "\033[92m" if IS_TTY else ""
YELLOW = "\033[93m" if IS_TTY else ""
CYAN = "\033[96m" if IS_TTY else ""
RED = "\033[91m" if IS_TTY else ""
RESET = "\033[0m" if IS_TTY else ""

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
    "4": {
        "name": "Clean Obsidian & Emerald",
        "background": "#0B0F14",
        "surface": "#161B22",
        "primary_accent": "#34D399",
        "secondary_accent": "#60A5FA",
        "alert_accent": "#F87171",
    },
}

FONT_PAIRINGS = {
    "1": ("Montserrat", "Inter", "Bold editorial captions + crisp UI"),
    "2": ("Outfit", "DM Sans", "Modern geometric creator style"),
    "3": ("Bebas Neue", "Inter", "Tall punchy documentary headlines"),
    "4": ("Plus Jakarta Sans", "Inter", "Clean tech & SaaS aesthetic"),
}

VOICE_STYLES = {
    "1": ("Direct, practical, evidence-based", "Clear, grounded, no fluff, backed by real proof."),
    "2": ("Warm, conversational, storytelling", "Friendly mentor tone with relatable stories and hooks."),
    "3": ("High-energy, punchy, entertaining", "Fast pacing, bold contrasts, pattern interrupts."),
    "4": ("Calm, authoritative, tutorial-style", "Step-by-step clarity for deep walkthroughs."),
}

HEX_RE = re.compile(r"^#[0-9A-Fa-f]{6}$")


def banner(title: str, subtitle: str = "") -> None:
    print(f"\n{BOLD}{CYAN}{'=' * 62}{RESET}")
    print(f"{BOLD}{CYAN}  {title}{RESET}")
    if subtitle:
        print(f"{DIM}  {subtitle}{RESET}")
    print(f"{BOLD}{CYAN}{'=' * 62}{RESET}\n")


def step_header(num: int, total: int, title: str) -> None:
    print(f"\n{BOLD}{YELLOW}[Step {num} of {total}] {title}{RESET}")
    print(f"{DIM}{'-' * 56}{RESET}")


def hex_to_rgba(hex_color: str, alpha: float) -> str:
    h = hex_color.lstrip("#")
    r, g, b = int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)
    return f"rgba({r}, {g}, {b}, {alpha})"


def prompt(label: str, default: str = "") -> str:
    suffix = f" {DIM}[{default}]{RESET}" if default else ""
    val = input(f"  {label}{suffix}: ").strip()
    return val or default


def prompt_hex(label: str, default: str) -> str:
    while True:
        val = prompt(label, default)
        if not val.startswith("#"):
            val = "#" + val
        if HEX_RE.match(val):
            return val.upper()
        print(f"  {RED}Please enter a valid 6-digit hex color like #F59E0B.{RESET}")


def ask_yes_no(label: str, default: bool = False) -> bool:
    hint = "Y/n" if default else "y/N"
    val = input(f"  {label} ({hint}): ").strip().lower()
    if not val:
        return default
    return val in {"y", "yes", "1", "true"}


def clean_dragged_path(raw: str) -> Path | None:
    if not raw:
        return None
    cleaned = raw.strip().strip('"').strip("'").replace("\\ ", " ")
    p = Path(cleaned).expanduser()
    return p if p.exists() and p.is_file() else None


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


def run_check(offer_brew: bool = False) -> bool:
    banner("Creator Studio — Environment Check", f"Workspace: {ROOT}")
    checks = [
        ("python3", "python"),
        ("node", "node"),
        ("npm", "node"),
        ("ffmpeg", "ffmpeg"),
    ]
    missing_pkgs: list[str] = []
    all_ok = True
    for cmd, brew_pkg in checks:
        ok, info = check_command(cmd)
        tag = f"{GREEN}OK     {RESET}" if ok else f"{RED}MISSING{RESET}"
        print(f"  [{tag}] {cmd:10} — {info}")
        if not ok:
            all_ok = False
            if brew_pkg not in missing_pkgs:
                missing_pkgs.append(brew_pkg)

    electron_bin = STUDIO_DIR / "node_modules" / ".bin" / "electron"
    if electron_bin.exists():
        print(f"  [{GREEN}OK     {RESET}] {'electron':10} — installed in tools/studio/")
    else:
        print(f"  [{YELLOW}PENDING{RESET}] {'electron':10} — will install via setup.py --install")

    if BRAND_JSON.exists():
        try:
            data = json.loads(BRAND_JSON.read_text(encoding="utf-8"))
            cfg = bool(data.get("configured", False))
            name = data.get("studio_name", "Creator Studio")
            tag = f"{GREEN}OK     {RESET}" if cfg else f"{YELLOW}SETUP  {RESET}"
            print(f"  [{tag}] {'brand':10} — {name} (configured={cfg})")
        except Exception as e:
            print(f"  [{RED}ERROR  {RESET}] brand/design.json invalid JSON: {e}")
            all_ok = False

    if missing_pkgs:
        brew_cmd = f"brew install {' '.join(missing_pkgs)}"
        print(f"\n  {YELLOW}Missing tools detected.{RESET} Install command:")
        print(f"    {BOLD}{brew_cmd}{RESET}")
        if offer_brew and shutil.which("brew"):
            if ask_yes_no("Run Homebrew install for missing tools now?", True):
                subprocess.run(["brew", "install", *missing_pkgs], check=False)

    print()
    return all_ok


def collect_brand_spec() -> dict:
    existing = json.loads(BRAND_JSON.read_text(encoding="utf-8")) if BRAND_JSON.exists() else {}

    # Step 2: Identity
    step_header(2, 6, "Creator & Brand Identity")
    default_brand = existing.get("brand_name", "")
    if default_brand == "YOUR_BRAND_NAME":
        default_brand = ""
    brand_name = prompt("Brand or Channel Name", default_brand or "My Brand")
    studio_name = prompt("Desktop Studio App Name", f"{brand_name} Studio")
    tagline = prompt("One-line channel positioning / tagline", existing.get("tagline", "Practical video breakdowns"))
    audience = prompt("Who is your target viewer?", "Curious viewers looking for clear, actionable takeaways")
    pillars_raw = prompt(
        "3-4 core content pillars (comma-separated)",
        "Core Fundamentals, Myth Busting, Step-by-Step Guides, Tools & Reviews",
    )
    pillars = [p.strip() for p in pillars_raw.split(",") if p.strip()]

    print("\n  Choose your default script voice:")
    for k, (vname, vdesc) in VOICE_STYLES.items():
        print(f"    {BOLD}{k}){RESET} {vname} {DIM}— {vdesc}{RESET}")
    v_choice = prompt("Voice style (1-4)", "1")
    voice_name, voice_desc = VOICE_STYLES.get(v_choice, VOICE_STYLES["1"])
    outro_line = prompt("Default video outro / call-to-action", "Follow for more practical breakdowns.")

    # Step 3: Visual Design System
    step_header(3, 6, "Visual Design System")
    print("  Pick a starter color palette (or enter custom hex codes):")
    for k, p in PALETTES.items():
        print(
            f"    {BOLD}{k}){RESET} {p['name']} "
            f"{DIM}({p['background']} / {p['primary_accent']} / {p['secondary_accent']}){RESET}"
        )
    print(f"    {BOLD}5){RESET} Enter my own custom hex colors")
    p_choice = prompt("Palette choice (1-5)", "1")

    if p_choice in PALETTES:
        pal = PALETTES[p_choice]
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
            "background": prompt_hex("Background hex", "#141416"),
            "surface": prompt_hex("Surface / card hex", "#1E1E22"),
            "text": "#FFFFFF",
            "muted": "#A1A1AA",
            "primary_accent": prompt_hex("Primary accent hex", "#F59E0B"),
            "secondary_accent": prompt_hex("Secondary accent hex", "#38BDF8"),
            "alert_accent": prompt_hex("Alert / warning hex", "#EF4444"),
        }

    print("\n  Choose a font pairing:")
    for k, (disp, body, desc) in FONT_PAIRINGS.items():
        print(f"    {BOLD}{k}){RESET} {disp} + {body} {DIM}— {desc}{RESET}")
    f_choice = prompt("Font pairing (1-4)", "1")
    display_font, body_font, _ = FONT_PAIRINGS.get(f_choice, FONT_PAIRINGS["1"])

    print(f"\n  {DIM}Tip: You can drag a PNG logo file from Finder straight into this terminal window.{RESET}")
    logo_raw = prompt("Path to your logo PNG (leave blank to skip for now)", "")
    logo_path = clean_dragged_path(logo_raw)
    if logo_raw and not logo_path:
        print(f"  {YELLOW}Could not find file at '{logo_raw}' — skipping logo copy for now.{RESET}")

    fmt = prompt("Primary video format (9:16, 16:9, or both)", "9:16").lower()
    if fmt not in {"9:16", "16:9", "both"}:
        fmt = "9:16"
    width, height = (1920, 1080) if fmt == "16:9" else (1080, 1920)

    # Step 4: Guardrails & Feature Modules
    step_header(4, 6, "Editorial Guardrails & Feature Modules")
    disclaimer_on = ask_yes_no("Require a mandatory on-screen disclaimer on every video?", False)
    disclaimer_text = ""
    if disclaimer_on:
        disclaimer_text = prompt(
            "Exact on-screen disclaimer text",
            "General education only, not medical, financial, or professional advice.",
        )

    claims_gate = ask_yes_no("Enable pre-render Fact-Check / Claims Gate before MP4 export?", False)
    teleprompter = ask_yes_no("Enable companion Floating Webcam Teleprompter?", True)
    queue_watcher = ask_yes_no("Enable Drop-Folder Auto-Queue Watcher?", True)
    study_cards = ask_yes_no("Enable PubMed / Research Study Card generator?", claims_gate)
    outlier_pulse = ask_yes_no("Enable Competitor Outlier Pulse tracker (requires YouTube API key)?", False)
    live_prep = ask_yes_no("Enable Weekly Livestream Prep tools?", False)

    return {
        "brand_name": brand_name,
        "studio_name": studio_name,
        "tagline": tagline,
        "audience": audience,
        "pillars": pillars,
        "voice_name": voice_name,
        "voice_desc": voice_desc,
        "outro_line": outro_line,
        "logo_source": str(logo_path) if logo_path else "",
        "configured": True,
        "colors": colors,
        "typography": {
            "display_font": display_font,
            "body_font": body_font,
            "caption_weight": 900,
        },
        "video_defaults": {
            "primary_format": fmt,
            "width": width,
            "height": height,
            "fps": 30,
            "caption_top_px": 1175 if fmt != "16:9" else 920,
            "card_top_px": 1340 if fmt != "16:9" else 760,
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
            "queue_watcher": queue_watcher,
            "study_cards": study_cards,
            "outlier_pulse": outlier_pulse,
            "live_prep": live_prep,
        },
    }


def print_spec_summary(cfg: dict) -> None:
    step_header(5, 6, "Review & Lock Your Brand Constitution")
    c = cfg["colors"]
    t = cfg["typography"]
    g = cfg["guardrails"]
    m = cfg["modules"]
    enabled_mods = [k.replace("_", " ").title() for k, v in m.items() if v]
    print(f"  {BOLD}Brand / Studio:{RESET}   {cfg['brand_name']}  ({cfg['studio_name']})")
    print(f"  {BOLD}Tagline:{RESET}          {cfg['tagline']}")
    print(f"  {BOLD}Pillars:{RESET}          {', '.join(cfg.get('pillars', []))}")
    print(f"  {BOLD}Voice:{RESET}            {cfg.get('voice_name', '')}")
    print(f"  {BOLD}Colors:{RESET}           BG {c['background']} | Primary {c['primary_accent']} | Secondary {c['secondary_accent']} | Alert {c['alert_accent']}")
    print(f"  {BOLD}Fonts:{RESET}            {t['display_font']} + {t['body_font']}")
    print(f"  {BOLD}Logo:{RESET}             {cfg.get('logo_source') or 'Skipped (add brand/logo.png later)'}")
    print(f"  {BOLD}Video Format:{RESET}     {cfg['video_defaults']['primary_format']} ({cfg['video_defaults']['width']}x{cfg['video_defaults']['height']})")
    print(f"  {BOLD}Disclaimer:{RESET}       {'ON — ' + g['mandatory_disclaimer_text'] if g['mandatory_disclaimer_enabled'] else 'OFF'}")
    print(f"  {BOLD}Claims Gate:{RESET}      {'ON' if g['claims_gate_enabled'] else 'OFF'}")
    print(f"  {BOLD}Modules:{RESET}          {', '.join(enabled_mods)}")
    print()


def write_brand_files(cfg: dict) -> None:
    ABOUT_ME_DIR.mkdir(parents=True, exist_ok=True)
    # Persist clean design.json (without transient logo_source path)
    json_payload = {k: v for k, v in cfg.items() if k != "logo_source"}
    BRAND_JSON.write_text(json.dumps(json_payload, indent=2) + "\n", encoding="utf-8")

    c = cfg["colors"]
    t = cfg["typography"]
    v = cfg["video_defaults"]
    g = cfg["guardrails"]

    BRAND_MD.write_text(
        f"""# {cfg['brand_name']} — Brand Design System

## Visual Identity
- **Brand Name:** {cfg['brand_name']}
- **Studio Name:** {cfg['studio_name']}
- **Tagline:** {cfg['tagline']}
- **Background:** `{c['background']}`
- **Surface:** `{c['surface']}`
- **Primary Accent:** `{c['primary_accent']}`
- **Secondary Accent:** `{c['secondary_accent']}`
- **Alert Accent:** `{c['alert_accent']}`
- **Display / Caption Font:** {t['display_font']} (Black {t['caption_weight']})
- **Body / UI Font:** {t['body_font']}

## Video Defaults ({v['primary_format']} — {v['width']}×{v['height']})
- **Captions:** `top: {v['caption_top_px']}px`
- **Lower-Third Cards:** `top: {v['card_top_px']}px`
- **Audio Target:** `{v['audio_lufs']} LUFS / {v['audio_true_peak_db']} dBTP`

## Guardrails
- **Mandatory Disclaimer:** {"Enabled — " + g['mandatory_disclaimer_text'] if g['mandatory_disclaimer_enabled'] else "Disabled"}
- **Claims Gate:** {"Enabled" if g['claims_gate_enabled'] else "Disabled"}

## Editing Rules
- Keep cuts tight and remove dead air.
- Use the creator's exact spoken words on screen — never paraphrase.
- Render versioned exports (`_v01.mp4`, `_v02.mp4`) and never overwrite prior renders.

## Thumbnails
- High contrast, 3–4 words max, readable at mobile size.
""",
        encoding="utf-8",
    )

    OUTRO_TXT.write_text(cfg.get("outro_line", "Follow for more.") + "\n", encoding="utf-8")

    pillars_md = "\n".join(f"- {p}" for p in cfg.get("pillars", []))
    (ABOUT_ME_DIR / "who_i_am.md").write_text(
        f"""# Who I Am — {cfg['brand_name']}

- **Brand / Channel:** {cfg['brand_name']}
- **Positioning:** {cfg['tagline']}
- **Target Audience:** {cfg.get('audience', '')}

## Content Pillars
{pillars_md}
""",
        encoding="utf-8",
    )

    (ABOUT_ME_DIR / "voice.md").write_text(
        f"""# Brand Voice — {cfg['brand_name']}

- **Style:** {cfg.get('voice_name', '')}
- **Guidance:** {cfg.get('voice_desc', '')}
- **Default Outro:** {cfg.get('outro_line', '')}
""",
        encoding="utf-8",
    )

    (ABOUT_ME_DIR / "how_you_work.md").write_text(
        f"""# How We Work — {cfg['studio_name']}

- **Primary Format:** {v['primary_format']} ({v['width']}×{v['height']} @ {v['fps']}fps)
- **Claims & Conflicts Gate:** {"Required before every render" if g['claims_gate_enabled'] else "Optional"}
- **Mandatory Disclaimer:** {"Required on every video" if g['mandatory_disclaimer_enabled'] else "Not required"}
""",
        encoding="utf-8",
    )

    # Copy logo if provided
    logo_src = cfg.get("logo_source")
    if logo_src and Path(logo_src).is_file():
        shutil.copy2(logo_src, BRAND_DIR / "logo.png")
        tpl_logo = SHORT_TEMPLATE_DIR / "assets" / "black_flag_logo.png"
        if tpl_logo.parent.exists():
            shutil.copy2(logo_src, tpl_logo)
        print(f"  {GREEN}✓{RESET} Copied logo to brand/logo.png and template assets")

    # Update GEMINI.md with active guardrails
    disclaimer_rule = (
        f'- **Mandatory Video Disclaimer:** Every video must display: `"{g["mandatory_disclaimer_text"]}"`'
        if g["mandatory_disclaimer_enabled"]
        else "- **Mandatory Video Disclaimer:** Disabled (none required)."
    )
    claims_rule = (
        "- **Claims & Conflicts Gate:** Enabled — audit every factual claim and number against verified sources before rendering."
        if g["claims_gate_enabled"]
        else "- **Claims & Conflicts Gate:** Optional."
    )
    GEMINI_MD.write_text(
        f"""# {cfg['studio_name']} — AI Video Editor & Production Partner

Configured for **{cfg['brand_name']}** ({cfg['tagline']}).

## Always
- Read `brand/about_me/` before strategy, scripts, or research.
- Read `brand/design.md` and `brand/design.json` before any visual edit.
- The creator's words are theirs: fix grammar if asked, never rewrite their lines without asking.
- Never guess. If anything is unclear, ask a short multiple-choice question.
{disclaimer_rule}
{claims_rule}
- Never print, paste, or commit API keys in `.env` or `tools/.env`.
""",
        encoding="utf-8",
    )
    print(f"  {GREEN}✓{RESET} Wrote brand/design.json, brand/design.md, brand/about_me/*, and GEMINI.md")


def make_executable_command(path: Path, body: str) -> None:
    path.write_text(body, encoding="utf-8")
    path.chmod(path.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)


def apply_brand_to_app() -> None:
    if not BRAND_JSON.exists():
        print(f"  {RED}brand/design.json not found.{RESET}")
        return
    cfg = json.loads(BRAND_JSON.read_text(encoding="utf-8"))
    studio_name = cfg.get("studio_name") or "Creator Studio"
    brand_name = cfg.get("brand_name") or studio_name
    colors = cfg.get("colors", {})
    typo = cfg.get("typography", {})
    guard = cfg.get("guardrails", {})
    mods = cfg.get("modules", {})

    # 1. Patch tools/studio/main.js window title & bg
    main_js = STUDIO_DIR / "main.js"
    if main_js.exists():
        txt = main_js.read_text(encoding="utf-8")
        txt = re.sub(r"title:\s*'[^']*'", f"title: '{studio_name}'", txt, count=1)
        if colors.get("background"):
            txt = re.sub(r"backgroundColor:\s*'[^']*'", f"backgroundColor: '{colors['background']}'", txt, count=1)
        main_js.write_text(txt, encoding="utf-8")

    # 2. Patch tools/studio/renderer/index.html title & brand header
    idx_html = STUDIO_DIR / "renderer" / "index.html"
    if idx_html.exists():
        html = idx_html.read_text(encoding="utf-8")
        html = re.sub(r"<title>.*?</title>", f"<title>{studio_name}</title>", html, count=1)
        html = re.sub(
            r'(<span class="brand-name">)(.*?)(</span>)',
            rf"\g<1>{studio_name.upper()}\g<3>",
            html,
            count=1,
        )
        idx_html.write_text(html, encoding="utf-8")

    # 3. Patch tools/studio/renderer/styles.css tokens
    styles_css = STUDIO_DIR / "renderer" / "styles.css"
    if styles_css.exists() and colors:
        css = styles_css.read_text(encoding="utf-8")
        replacements = [
            ("--bg-base", colors.get("background")),
            ("--bg-card", colors.get("surface")),
            ("--gold", colors.get("primary_accent")),
            ("--gold-soft", hex_to_rgba(colors["primary_accent"], 0.14) if colors.get("primary_accent") else None),
            ("--cyan", colors.get("secondary_accent")),
            ("--cyan-soft", hex_to_rgba(colors["secondary_accent"], 0.12) if colors.get("secondary_accent") else None),
            ("--red", colors.get("alert_accent")),
            ("--red-soft", hex_to_rgba(colors["alert_accent"], 0.14) if colors.get("alert_accent") else None),
        ]
        for var, val in replacements:
            if val:
                css = re.sub(rf"({re.escape(var)}:\s*)([^;]+)(;)", rf"\g<1>{val}\g<3>", css, count=1)
        if typo.get("display_font") and typo.get("body_font"):
            font_stack = f'"{typo["display_font"]}", "{typo["body_font"]}", -apple-system, BlinkMacSystemFont, sans-serif'
            css = re.sub(r"(--font-sans:\s*)([^;]+)(;)", rf"\g<1>{font_stack}\g<3>", css, count=1)
        styles_css.write_text(css, encoding="utf-8")

    # 4. Patch templates/black_flag_short/compositions/brand_frame.html
    brand_frame = SHORT_TEMPLATE_DIR / "compositions" / "brand_frame.html"
    if brand_frame.exists():
        bf = brand_frame.read_text(encoding="utf-8")
        if colors.get("primary_accent"):
            bf = re.sub(
                r"(border-left:\s*4px solid\s*)#[0-9A-Fa-f]{6}",
                rf"\g<1>{colors['primary_accent']}",
                bf,
            )
        bf = re.sub(r'alt="[^"]*"', f'alt="{brand_name}"', bf, count=1)
        if guard.get("mandatory_disclaimer_enabled"):
            disc_text = guard.get("mandatory_disclaimer_text", "")
            bf = re.sub(
                r'(<div id="bf-disclaimer"[^>]*>)(.*?)(</div>)',
                rf"\g<1>\n      {disc_text}\n    \g<3>",
                bf,
                flags=re.DOTALL,
            )
        else:
            bf = re.sub(
                r'(<div id="bf-disclaimer"[^>]*)(>)',
                lambda m: m.group(0) if "display:none" in m.group(1) else m.group(1) + ' style="display:none"' + m.group(2),
                bf,
                count=1,
            )
        brand_frame.write_text(bf, encoding="utf-8")

    print(f"  {GREEN}✓{RESET} Rebranded Studio UI and HyperFrames template to {studio_name}")

    # 5. Generate clickable macOS launchers
    safe_name = re.sub(r'[\\/:*?"<>|]+', "", studio_name).strip() or "Creator Studio"
    studio_launcher = ROOT / f"{safe_name}.command"
    make_executable_command(
        studio_launcher,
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
    )
    print(f"  {GREEN}✓{RESET} Created launcher: {studio_launcher.name}")

    if mods.get("teleprompter"):
        tp_launcher = ROOT / "Teleprompter.command"
        make_executable_command(
            tp_launcher,
            """#!/bin/bash
DIR="$(cd "$(dirname "$0")" && pwd)"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
cd "$DIR/tools/teleprompter" || exit 1
exec "./node_modules/.bin/electron" .
""",
        )
        print(f"  {GREEN}✓{RESET} Created launcher: {tp_launcher.name}")

    if mods.get("queue_watcher"):
        qw_launcher = ROOT / "Watch Edit Queue.command"
        make_executable_command(
            qw_launcher,
            """#!/bin/bash
DIR="$(cd "$(dirname "$0")" && pwd)"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
cd "$DIR" || exit 1
exec python3 "$DIR/tools/watch_edit_queue.py"
""",
        )
        print(f"  {GREEN}✓{RESET} Created launcher: {qw_launcher.name}")


def configure_optional_api_keys(cfg: dict) -> None:
    if not ask_yes_no("Configure optional API keys now (Gemini / YouTube)?", False):
        return
    gemini_key = getpass.getpass("  GEMINI_API_KEY (hidden, Enter to skip): ").strip()
    yt_key = ""
    if cfg.get("modules", {}).get("outlier_pulse") or ask_yes_no("Add a YouTube Data API key too?", False):
        yt_key = getpass.getpass("  YOUTUBE_API_KEY (hidden, Enter to skip): ").strip()

    lines = []
    if gemini_key:
        lines.append(f"GEMINI_API_KEY={gemini_key}")
    if yt_key:
        lines.append(f"YOUTUBE_API_KEY={yt_key}")
    if lines:
        TOOLS_ENV.write_text("\n".join(lines) + "\n", encoding="utf-8")
        print(f"  {GREEN}✓{RESET} Saved API keys to tools/.env (gitignored)")


def install_dependencies() -> None:
    print(f"\n{BOLD}Installing Python & Electron dependencies...{RESET}")
    req = ROOT / "requirements.txt"
    if req.exists():
        print("  -> pip install -r requirements.txt")
        subprocess.run([sys.executable, "-m", "pip", "install", "-r", str(req)], check=False)

    if (STUDIO_DIR / "package.json").exists():
        print("  -> npm install (tools/studio)")
        subprocess.run(["npm", "install"], cwd=str(STUDIO_DIR), check=False)

    cfg = json.loads(BRAND_JSON.read_text(encoding="utf-8")) if BRAND_JSON.exists() else {}
    if cfg.get("modules", {}).get("teleprompter") and (TELEPROMPTER_DIR / "package.json").exists():
        print("  -> npm install (tools/teleprompter)")
        subprocess.run(["npm", "install"], cwd=str(TELEPROMPTER_DIR), check=False)


def main() -> int:
    parser = argparse.ArgumentParser(description="Creator Studio CLI Setup Wizard")
    parser.add_argument("--check", action="store_true", help="Check local prerequisites only")
    parser.add_argument("--apply-brand", action="store_true", help="Apply brand/design.json to UI, templates & launchers")
    parser.add_argument("--install", action="store_true", help="Install Python and Node/Electron dependencies")
    args = parser.parse_args()

    if args.check:
        return 0 if run_check(offer_brew=False) else 1

    if args.apply_brand or args.install:
        if args.apply_brand:
            apply_brand_to_app()
        if args.install:
            install_dependencies()
        return 0

    # Full 6-Step Interactive Wizard
    banner("Welcome to Creator Studio — CLI Setup Wizard", "No coding required. Personalize & install in ~3 minutes.")
    step_header(1, 6, "Machine & Prerequisites Check")
    run_check(offer_brew=True)

    cfg = collect_brand_spec()
    print_spec_summary(cfg)
    if not ask_yes_no("Apply this Brand Constitution to your workspace?", True):
        print(f"\n  {YELLOW}Canceled — no files were modified. Run python3 setup.py anytime to try again.{RESET}\n")
        return 0

    step_header(6, 6, "Applying Brand, Installing Tools & Creating Launchers")
    write_brand_files(cfg)
    apply_brand_to_app()
    configure_optional_api_keys(cfg)

    if ask_yes_no("Install Python & Electron dependencies now?", True):
        install_dependencies()

    safe_name = re.sub(r'[\\/:*?"<>|]+', "", cfg["studio_name"]).strip() or "Creator Studio"
    banner("Setup Complete!", f"Double-click '{safe_name}.command' in Finder to launch your Studio.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
