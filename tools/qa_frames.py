#!/usr/bin/env python3
"""Multimodal Frame QA & Auto-Fix Loop (Google Antigravity SDK + HyperFrames).

Renders sample PNG frames from a HyperFrames composition, sends the PNGs directly
to a multimodal Google Antigravity (AGY) SDK agent under strict token & turn
budgets (`BudgetConfig`), verifies layout rules from `brand/about_me/how_you_work.md`
and `brand/design.md`, and surgically patches layout CSS coordinates when needed
before re-rendering to confirm the fix.

Checks enforced on every rendered sample frame:
  1. Captions below chin (`y ≈ 1175px`, never overlapping mouth/chin/face).
  2. Lower-third study/warning cards (`y ≈ 1320–1395px`, clean clearance from
     captions and canvas edges).
  3. Readable contrast (WCAG AA legibility over talking-head footage & cards).
  4. Mandatory Video Disclaimer visible verbatim inside the safe zone.

Usage:
    python3 tools/qa_frames.py tendon-short
    python3 tools/qa_frames.py videos/tendon-short/project --at 1.5,8.5,24.0
    python3 tools/qa_frames.py tendon-short --inspect-only
    python3 tools/qa_frames.py tendon-short --max-rounds 2 --max-total-tokens 120000
    python3 tools/qa_frames.py tendon-short --dry-run
"""
from __future__ import annotations

import argparse
import asyncio
import json
import logging
import os
import re
import shutil
import subprocess
import sys
from datetime import datetime
from pathlib import Path
from typing import Literal

import pydantic
from dotenv import load_dotenv
from google.antigravity import Agent, LocalAgentConfig, types
from google.antigravity.types import (
    AntigravityExecutionError,
    BudgetConfig,
    BudgetScope,
    Image,
    StopReason,
)

ROOT = Path(__file__).resolve().parent.parent
VIDEOS_DIR = ROOT / "videos"
HOW_YOU_WORK_PATH = ROOT / "brand" / "about_me" / "how_you_work.md"
DESIGN_MD_PATH = ROOT / "brand" / "design.md"
HYPERFRAMES_CLI_MJS = ROOT / ".agents" / "skills" / "hyperframes" / "scripts" / "plugin-cli.mjs"

MANDATORY_DISCLAIMER = (
    "General education only, not medical, nutrition, or individual training "
    "advice. Talk to your doctor with health questions."
)

BUDGET_STOP_REASONS = {
    StopReason.MAX_MODEL_CALLS_EXCEEDED,
    StopReason.MAX_TOOL_CALLS_EXCEEDED,
    StopReason.MAX_INPUT_TOKENS_EXCEEDED,
    StopReason.MAX_OUTPUT_TOKENS_EXCEEDED,
    StopReason.MAX_TOTAL_TOKENS_EXCEEDED,
    StopReason.QUOTA_EXHAUSTED,
}

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
    datefmt="%H:%M:%S",
)
log = logging.getLogger("qa_frames")


# =============================================================================
# Strict Pydantic Schema for Structured Multimodal QA Output
# =============================================================================

class LayoutIssue(pydantic.BaseModel):
    rule: Literal[
        "captions_position",
        "study_card_position",
        "contrast",
        "disclaimer_visibility",
        "overlap_or_clipping",
        "other",
    ]
    severity: Literal["error", "warning"]
    file_path: str = pydantic.Field(
        default="",
        description="Relative path inside the HyperFrames project (e.g. 'compositions/captions.html').",
    )
    selector: str = pydantic.Field(
        default="",
        description="CSS selector of the offending element (e.g. '.cap-group', '#sp-card-wrap').",
    )
    observed: str = pydantic.Field(
        description="What is visually observed in the rendered PNG (approximate y-coordinate, overlap, contrast, etc.)."
    )
    expected: str = pydantic.Field(
        description="Target layout rule from how_you_work.md / design.md."
    )
    recommended_fix: str = pydantic.Field(
        description="Concrete CSS/layout adjustment needed (or applied)."
    )


class FrameInspection(pydantic.BaseModel):
    frame_file: str = pydantic.Field(description="Basename of the inspected PNG frame.")
    timestamp_sec: float = pydantic.Field(description="Timestamp in seconds of this sample frame.")
    captions_ok: bool = pydantic.Field(
        description="True if captions are absent or cleanly below the speaker's chin near y ≈ 1175px without obstructing the face."
    )
    study_card_ok: bool = pydantic.Field(
        description="True if no lower-third study/warning card is present, OR it sits cleanly in y ≈ 1320–1395px without colliding with captions or clipping."
    )
    contrast_ok: bool = pydantic.Field(
        description="True if all visible text and graphics have strong, readable contrast against their background."
    )
    disclaimer_ok: bool = pydantic.Field(
        description="True if the mandatory disclaimer is clearly visible and legible (or intentionally dipped during a short lower-third card window)."
    )
    passed: bool = pydantic.Field(
        description="True ONLY if all four checks pass and there are zero severity='error' issues on this frame."
    )
    issues: list[LayoutIssue] = pydantic.Field(default_factory=list)
    notes: str = pydantic.Field(default="", description="Brief visual summary of this frame.")


class AppliedPatch(pydantic.BaseModel):
    file_path: str
    reason: str
    summary: str


class FrameQAReport(pydantic.BaseModel):
    overall_passed: bool = pydantic.Field(
        description="True ONLY if every inspected frame passed AND there are zero unresolved severity='error' issues."
    )
    frames: list[FrameInspection]
    patches_applied: list[AppliedPatch] = pydantic.Field(default_factory=list)
    summary: str = pydantic.Field(
        description="Concise summary of visual QA findings and any coordinate/contrast fixes applied."
    )


# =============================================================================
# Project Resolution & Smart Timestamp Extraction
# =============================================================================

def resolve_project(target: str) -> tuple[str, Path, Path]:
    """Resolve a slug, video dir, or project dir -> (slug, video_dir, project_dir)."""
    raw = Path(target).expanduser()
    candidates = [raw, VIDEOS_DIR / target]

    for cand in candidates:
        if not cand.exists():
            continue
        cand = cand.resolve()
        if cand.is_file() and cand.name == "index.html":
            proj = cand.parent
            vdir = proj.parent if proj.name == "project" else proj
            return vdir.name, vdir, proj
        if (cand / "index.html").exists():
            vdir = cand.parent if cand.name == "project" else cand
            return vdir.name, vdir, cand
        if (cand / "project" / "index.html").exists():
            return cand.name, cand, cand / "project"

    raise FileNotFoundError(
        f"Could not find a HyperFrames project (index.html) for '{target}'. "
        f"Pass a video slug in videos/ or a path to a project folder."
    )


def parse_index_timeline(project_dir: Path) -> dict:
    """Extract canvas size, root duration, and mounted scene windows from index.html."""
    index_html = (project_dir / "index.html").read_text(encoding="utf-8", errors="ignore")

    def _attr(tag: str, name: str, default: str = "") -> str:
        m = re.search(rf'{name}\s*=\s*"([^"]+)"', tag)
        return m.group(1) if m else default

    root_m = re.search(r'<div[^>]*id="root"[^>]*>', index_html)
    root_tag = root_m.group(0) if root_m else ""
    duration = float(_attr(root_tag, "data-duration", "30") or 30.0)
    width = int(float(_attr(root_tag, "data-width", "1080") or 1080))
    height = int(float(_attr(root_tag, "data-height", "1920") or 1920))

    scenes: list[dict] = []
    for m in re.finditer(r"<div[^>]*data-composition-src=\"[^\"]+\"[^>]*>", index_html):
        tag = m.group(0)
        comp_id = _attr(tag, "data-composition-id") or _attr(tag, "id")
        comp_src = _attr(tag, "data-composition-src")
        try:
            start = float(_attr(tag, "data-start", "0") or 0.0)
            dur = float(_attr(tag, "data-duration", "0") or 0.0)
        except ValueError:
            continue
        if dur <= 0:
            continue
        scenes.append({
            "id": comp_id,
            "src": comp_src,
            "start": start,
            "duration": dur,
            "end": round(start + dur, 3),
        })

    return {
        "duration": duration,
        "width": width,
        "height": height,
        "scenes": scenes,
    }


def pick_sample_timestamps(meta: dict, max_frames: int = 5) -> list[float]:
    """Choose high-signal timestamps covering talking-head captions, study cards, scenes, and outro."""
    duration = max(1.0, float(meta["duration"]))
    scenes = meta.get("scenes", [])
    full_span_ids = {"captions", "brand_frame"}

    chosen: list[float] = []

    def _add(t: float) -> None:
        t = round(max(0.2, min(duration - 0.25, t)), 2)
        if all(abs(t - x) >= 0.75 for x in chosen):
            chosen.append(t)

    # 1. Early talking-head + captions + disclaimer frame
    _add(min(1.5, duration * 0.08))

    # 2. Prioritize study cards / warning / quote / outro scenes (lower-third rules!)
    priority_keywords = ("study", "proof", "warning", "quote", "outro", "subscribe")
    non_global = [s for s in scenes if s["id"] not in full_span_ids]

    priority_scenes = [
        s for s in non_global
        if any(k in s["id"].lower() or k in s["src"].lower() for k in priority_keywords)
    ]
    other_scenes = [s for s in non_global if s not in priority_scenes]

    for s in priority_scenes:
        if len(chosen) >= max_frames:
            break
        # Sample ~45% into the scene so entrance animations have settled
        _add(s["start"] + min(s["duration"] * 0.45, max(0.6, s["duration"] - 0.5)))

    for s in other_scenes:
        if len(chosen) >= max_frames:
            break
        _add(s["start"] + s["duration"] * 0.5)

    # 3. Fill remaining slots evenly across the timeline
    if len(chosen) < max_frames:
        step = duration / (max_frames + 1)
        for i in range(1, max_frames + 1):
            if len(chosen) >= max_frames:
                break
            _add(step * i)

    return sorted(chosen)[:max_frames]


def describe_active_scenes(t: float, scenes: list[dict]) -> list[str]:
    active = []
    for s in scenes:
        if s["start"] <= t <= s["end"]:
            active.append(f"{s['id']} ({s['src']})")
    return active


# =============================================================================
# HyperFrames Snapshot Renderer
# =============================================================================

def _hyperframes_cmd_prefix() -> list[str]:
    if HYPERFRAMES_CLI_MJS.exists():
        node_bin = shutil.which("node") or "node"
        return [node_bin, str(HYPERFRAMES_CLI_MJS)]
    npx_bin = shutil.which("npx") or "npx"
    return [npx_bin, "hyperframes"]


def render_sample_frames(
    project_dir: Path,
    output_dir: Path,
    timestamps: list[float],
    timeout_sec: int = 120,
) -> list[dict]:
    """Render PNG stills at the requested timestamps via HyperFrames CLI `snapshot`."""
    output_dir.mkdir(parents=True, exist_ok=True)
    at_arg = ",".join(f"{t:.2f}" for t in timestamps)
    cmd = [
        *_hyperframes_cmd_prefix(),
        "snapshot",
        str(project_dir),
        "--at",
        at_arg,
        "--no-end",
        "--output",
        str(output_dir),
        "--json",
    ]
    log.info("Rendering %d sample frame(s) at t=%s ...", len(timestamps), at_arg)
    proc = subprocess.run(
        cmd,
        cwd=str(ROOT),
        capture_output=True,
        text=True,
        timeout=timeout_sec,
    )
    if proc.returncode != 0:
        err_tail = (proc.stderr or proc.stdout or "").strip()[-800:]
        raise RuntimeError(f"HyperFrames snapshot failed (exit {proc.returncode}):\n{err_tail}")

    frames: list[dict] = []
    raw_out = proc.stdout.strip()
    # Parse JSON output from hyperframes snapshot --json
    json_blob = None
    for line in reversed(raw_out.splitlines()):
        line = line.strip()
        if line.startswith("{") and line.endswith("}"):
            try:
                json_blob = json.loads(line)
                break
            except json.JSONDecodeError:
                pass
    if json_blob is None and raw_out.startswith("{"):
        try:
            json_blob = json.loads(raw_out)
        except json.JSONDecodeError:
            json_blob = None

    if isinstance(json_blob, dict) and isinstance(json_blob.get("frames"), list):
        for idx, item in enumerate(json_blob["frames"]):
            p = Path(item.get("path", ""))
            if not p.is_absolute():
                p = (ROOT / p).resolve()
            if p.exists() and p.suffix.lower() == ".png":
                t_val = item.get("time")
                if t_val is None and idx < len(timestamps):
                    t_val = timestamps[idx]
                frames.append({"path": p, "time": float(t_val or 0.0)})

    # Fallback: scan output_dir for PNGs if JSON schema differed
    if not frames:
        pngs = sorted(output_dir.glob("*.png"))
        for idx, p in enumerate(pngs):
            t_val = timestamps[idx] if idx < len(timestamps) else 0.0
            m = re.search(r"(\d+(?:\.\d+)?)s", p.stem)
            if m:
                t_val = float(m.group(1))
            frames.append({"path": p, "time": float(t_val)})

    if not frames:
        raise RuntimeError(f"HyperFrames snapshot succeeded but produced no PNG files in {output_dir}")

    return frames


def load_existing_frames(snapshots_dir: Path, timestamps: list[float] | None = None) -> list[dict]:
    """Load pre-rendered PNG frames from a directory."""
    pngs = sorted(snapshots_dir.glob("*.png"))
    if not pngs:
        raise FileNotFoundError(f"No .png files found in {snapshots_dir}")
    frames: list[dict] = []
    for idx, p in enumerate(pngs):
        t_val = 0.0
        m = re.search(r"(\d+(?:\.\d+)?)s", p.stem)
        if m:
            t_val = float(m.group(1))
        elif timestamps and idx < len(timestamps):
            t_val = timestamps[idx]
        frames.append({"path": p.resolve(), "time": t_val})
    return frames


# =============================================================================
# Scoped Project File & Patch Tools for the SDK Agent
# =============================================================================

class ProjectPatchToolbox:
    """Sandboxed read/patch tools scoped strictly to one HyperFrames project."""

    def __init__(self, project_dir: Path, backup_dir: Path, allow_patch: bool = True) -> None:
        self.project_dir = project_dir.resolve()
        self.backup_dir = backup_dir.resolve()
        self.allow_patch = allow_patch
        self.patch_log: list[dict] = []

    def _safe_path(self, rel_path: str) -> Path:
        clean = rel_path.strip().lstrip("/")
        candidate = (self.project_dir / clean).resolve()
        if not candidate.is_relative_to(self.project_dir):
            raise ValueError(f"Path '{rel_path}' escapes project directory.")
        if candidate.suffix.lower() not in {".html", ".css", ".json"}:
            raise ValueError(f"Only .html/.css/.json composition files may be accessed (got '{rel_path}').")
        return candidate

    def _backup_once(self, target: Path) -> None:
        rel = target.relative_to(self.project_dir)
        dest = self.backup_dir / rel
        if not dest.exists():
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(target, dest)

    def build_tools(self) -> list:
        toolbox = self

        def list_composition_files() -> str:
            """List index.html and compositions/*.html inside the HyperFrames project."""
            files: list[str] = []
            idx = toolbox.project_dir / "index.html"
            if idx.exists():
                files.append("index.html")
            comp_dir = toolbox.project_dir / "compositions"
            if comp_dir.exists():
                for p in sorted(comp_dir.glob("*.html")):
                    files.append(str(p.relative_to(toolbox.project_dir)))
            return json.dumps({"files": files}, indent=2)

        def read_composition_file(rel_path: str) -> str:
            """Read a HyperFrames composition HTML file (e.g. 'compositions/captions.html')."""
            try:
                path = toolbox._safe_path(rel_path)
            except ValueError as e:
                return json.dumps({"ok": False, "error": str(e)})
            if not path.exists():
                return json.dumps({"ok": False, "error": f"File not found: {rel_path}"})
            content = path.read_text(encoding="utf-8", errors="ignore")
            return content

        def patch_composition_css(
            rel_path: str,
            old_snippet: str,
            new_snippet: str,
            reason: str,
        ) -> str:
            """Apply an exact, single-occurrence patch to a composition HTML/CSS file.

            Use this ONLY to fix verified visual layout issues (e.g. caption `top:`,
            study card `top:`, text contrast/scrims, or disclaimer visibility/dip windows).
            Never alter the mandatory disclaimer wording or spoken caption text.
            """
            if not toolbox.allow_patch:
                return json.dumps({"ok": False, "error": "Inspect-only mode: patching is disabled."})
            try:
                path = toolbox._safe_path(rel_path)
            except ValueError as e:
                return json.dumps({"ok": False, "error": str(e)})
            if not path.exists():
                return json.dumps({"ok": False, "error": f"File not found: {rel_path}"})

            content = path.read_text(encoding="utf-8")
            count = content.count(old_snippet)
            if count == 0:
                return json.dumps({
                    "ok": False,
                    "error": "old_snippet not found verbatim in file. Read the file first and copy exact text.",
                })
            if count > 1:
                return json.dumps({
                    "ok": False,
                    "error": f"old_snippet matched {count} locations; include more surrounding lines to make it unique.",
                })

            updated = content.replace(old_snippet, new_snippet, 1)

            # Guardrail: never allow removing or altering the mandatory disclaimer text
            if MANDATORY_DISCLAIMER in content and MANDATORY_DISCLAIMER not in updated:
                return json.dumps({
                    "ok": False,
                    "error": "Refused: patch would modify or remove the Mandatory Video Disclaimer verbatim text.",
                })

            toolbox._backup_once(path)
            path.write_text(updated, encoding="utf-8")
            entry = {
                "file_path": str(path.relative_to(toolbox.project_dir)),
                "reason": reason,
                "old_snippet": old_snippet,
                "new_snippet": new_snippet,
            }
            toolbox.patch_log.append(entry)
            log.info("Patched %s — %s", entry["file_path"], reason)
            return json.dumps({"ok": True, "patched": entry["file_path"], "reason": reason})

        if self.allow_patch:
            return [list_composition_files, read_composition_file, patch_composition_css]
        return []


# =============================================================================
# System Prompt & Rules Loader
# =============================================================================

def load_layout_rules_excerpt() -> str:
    """Load visual & layout rules directly from brand/about_me/how_you_work.md and brand/design.md."""
    sections: list[str] = []
    if HOW_YOU_WORK_PATH.exists():
        txt = HOW_YOU_WORK_PATH.read_text(encoding="utf-8", errors="ignore").strip()
        sections.append(f"### From brand/about_me/how_you_work.md\n{txt}")
    if DESIGN_MD_PATH.exists():
        txt = DESIGN_MD_PATH.read_text(encoding="utf-8", errors="ignore").strip()
        sections.append(f"### From brand/design.md\n{txt}")
    return "\n\n".join(sections)


def extract_css_summary(project_dir: Path) -> str:
    """Extract compact `<style>` blocks from compositions/*.html so the agent sees exact coordinates."""
    comp_dir = project_dir / "compositions"
    if not comp_dir.exists():
        return "(no compositions/ folder found)"
    chunks: list[str] = []
    for html_path in sorted(comp_dir.glob("*.html")):
        text = html_path.read_text(encoding="utf-8", errors="ignore")
        style_m = re.search(r"<style[^>]*>(.*?)</style>", text, re.DOTALL | re.IGNORECASE)
        style_body = style_m.group(1).strip() if style_m else "(no <style> block)"
        # Keep summary concise to protect token budget
        if len(style_body) > 1600:
            style_body = style_body[:1600] + "\n/* ... truncated; use read_composition_file() for full file ... */"
        extra = ""
        dip_m = re.search(r"(const\s+DIP_WINDOWS\s*=\s*[^;]+;)", text)
        if dip_m:
            extra = f"\n/* brand_frame script: {dip_m.group(1)} */"
        chunks.append(f"#### compositions/{html_path.name}\n```css\n{style_body}{extra}\n```")
    return "\n\n".join(chunks)


def build_system_instructions(rules_text: str, allow_patch: bool) -> str:
    mode_block = (
        "PATCHING MODE ENABLED:\n"
        "- You are given the `<style>` blocks of every composition inline in the prompt. Do NOT waste tool calls on "
        "`list_composition_files` or `read_composition_file` unless a `<style>` block is truncated or you need `<script>` lines.\n"
        "- If you detect any severity='error' layout violation (e.g. captions overlapping the chin/mouth or "
        "drifting far from y ≈ 1175px, lower-third study/warning card outside y ≈ 1320–1395px or colliding with "
        "captions/disclaimer, unreadable contrast, or disclaimer obstructed/clipped), call `patch_composition_css` "
        "directly to make the minimal surgical CSS fix.\n"
        "- Be economical with tool calls and tokens: inspect all provided PNGs in one pass, patch only genuine "
        "defects, and NEVER rewrite spoken caption text or the mandatory disclaimer wording.\n"
        "- If a frame passes all rules, do NOT make unnecessary cosmetic tweaks."
        if allow_patch
        else
        "INSPECT-ONLY MODE:\n"
        "- All `<style>` blocks are already provided inline. Inspect the PNGs directly in a single pass and return "
        "the structured `FrameQAReport` with all findings and recommended CSS fixes."
    )

    return f"""You are the Black Flag Performance Multimodal Frame QA & Auto-Fix Agent.

Your job is to inspect rendered PNG frames from a 9:16 (1080×1920) or 16:9 (1920×1080) HyperFrames video composition directly with vision, verify Black Flag Performance layout standards, and surgically patch CSS coordinates when defects exist.

## Mandatory Layout Checks (for every PNG frame)
1. **Captions below chin (`y ≈ 1175px` on 1080×1920):**
   - When talking-head footage is visible, captions must sit cleanly below the speaker's chin (around `top: 1175px`, roughly 61% down the 1920px frame) — never covering the speaker's mouth, chin, or face.
   - Check both visual placement against the speaker's actual face in the PNG AND CSS `top:` coordinates.
2. **Study / warning cards (`y ≈ 1320–1395px` on 1080×1920):**
   - Lower-third study cards, citation pills, or warning cards must sit in the `y ≈ 1320–1395px` band (pill ~1320px, card body ~1392px), cleanly below captions with zero text collision and zero clipping off the bottom/sides.
   - Full-screen dark editorial graphic scenes (`#181818` canvas) are exempt from the lower-third rule, but still must not collide with captions or clip off-canvas.
3. **Readable contrast:**
   - All visible text (captions, study cards, stat callouts, labels, disclaimer) must be crisp and easy to read against its background (WCAG AA: ≥ 4.5:1 normal text, ≥ 3:1 large text). Flag washed-out text over bright clothing/background lacking dark stroke, shadow, or scrim.
4. **Mandatory Video Disclaimer visible:**
   - The exact disclaimer text (`"{MANDATORY_DISCLAIMER}"`) must be visibly rendered and legible in the safe zone (`top ≈ 1680px` on 1080×1920) whenever not inside an intentional short lower-third dip window. Flag if clipped, obscured by another card, or unreadable.

## {mode_block}

## Brand & Workflow Reference Rules
{rules_text}
"""


# =============================================================================
# Report & Telemetry Helpers
# =============================================================================

def _ensure_loopback_no_proxy() -> None:
    """Ensure local SDK harness WebSocket (127.0.0.1) is never routed through an HTTP proxy."""
    for var in ("NO_PROXY", "no_proxy"):
        cur = os.environ.get(var, "")
        parts = [p.strip() for p in cur.split(",") if p.strip()]
        for host in ("127.0.0.1", "localhost"):
            if host not in parts:
                parts.append(host)
        os.environ[var] = ",".join(parts)


def usage_to_dict(usage) -> dict:
    if usage is None:
        return {
            "prompt_tokens": 0,
            "cached_tokens": 0,
            "candidates_tokens": 0,
            "thoughts_tokens": 0,
            "total_tokens": 0,
        }
    return {
        "prompt_tokens": int(getattr(usage, "prompt_token_count", 0) or 0),
        "cached_tokens": int(getattr(usage, "cached_content_token_count", 0) or 0),
        "candidates_tokens": int(getattr(usage, "candidates_token_count", 0) or 0),
        "thoughts_tokens": int(getattr(usage, "thoughts_token_count", 0) or 0),
        "total_tokens": int(getattr(usage, "total_token_count", 0) or 0),
    }


def render_markdown_report(payload: dict) -> str:
    slug = payload["slug"]
    status_badge = "PASS" if payload["final_passed"] else "NEEDS ATTENTION"
    if payload.get("halted_by_budget"):
        status_badge += f" (budget stop: {payload['final_stop_reason']})"

    lines = [
        f"# Multimodal Frame QA Report — `{slug}`",
        "",
        f"- **Date:** {payload['timestamp']}",
        f"- **Project:** `{payload['project_dir']}` (`{payload['canvas']['width']}×{payload['canvas']['height']}`, `{payload['canvas']['duration']}s`)",
        f"- **Status:** **{status_badge}**",
        f"- **Rounds Run:** {len(payload['rounds'])} / {payload['config']['max_rounds']}",
        f"- **Patches Applied:** {len(payload['patches_applied'])}",
        "",
        "## Budget & Token Usage",
        "| Metric | Used | Limit |",
        "|---|---|---|",
        f"| Prompt tokens | {payload['usage']['prompt_tokens']:,} | {payload['config']['max_input_tokens']:,} (net input) |",
        f"| Cached tokens | {payload['usage']['cached_tokens']:,} | — |",
        f"| Output (candidates) tokens | {payload['usage']['candidates_tokens']:,} | {payload['config']['max_output_tokens']:,} |",
        f"| Thinking tokens | {payload['usage']['thoughts_tokens']:,} | (counted in output/total) |",
        f"| **Total tokens** | **{payload['usage']['total_tokens']:,}** | **{payload['config']['max_total_tokens']:,}** |",
        f"| Stop reason | `{payload['final_stop_reason']}` | max {payload['config']['max_model_calls']} model / {payload['config']['max_tool_calls']} tool calls |",
        "",
    ]

    for rnd in payload["rounds"]:
        rnum = rnd["round"]
        rep = rnd.get("report") or {}
        lines.extend([
            f"## Round {rnum} — {'PASS' if rnd['passed'] else 'FAIL'} (`stop_reason={rnd['stop_reason']}`)",
            "",
        ])
        if rep.get("summary"):
            lines.append(f"**Summary:** {rep['summary']}\n")

        frames = rep.get("frames", [])
        if frames:
            lines.extend([
                "| Frame | Time | Captions (`y≈1175`) | Study Card (`y≈1320–1395`) | Contrast | Disclaimer | Result |",
                "|---|---:|:---:|:---:|:---:|:---:|:---:|",
            ])
            for fr in frames:
                yn = lambda v: "✅" if v else "❌"
                lines.append(
                    f"| `{fr['frame_file']}` | `{fr['timestamp_sec']:.2f}s` | "
                    f"{yn(fr['captions_ok'])} | {yn(fr['study_card_ok'])} | "
                    f"{yn(fr['contrast_ok'])} | {yn(fr['disclaimer_ok'])} | "
                    f"{'✅ PASS' if fr['passed'] else '❌ FAIL'} |"
                )
            lines.append("")

            all_issues = [(fr["frame_file"], iss) for fr in frames for iss in fr.get("issues", [])]
            if all_issues:
                lines.append("### Findings")
                for fname, iss in all_issues:
                    icon = "🔴" if iss["severity"] == "error" else "🟡"
                    loc = f"`{iss['file_path']}` `{iss['selector']}`".strip()
                    lines.append(f"- {icon} **{fname}** (`{iss['rule']}`, {loc}): {iss['observed']}")
                    lines.append(f"  - *Expected:* {iss['expected']}")
                    lines.append(f"  - *Fix:* {iss['recommended_fix']}")
                lines.append("")

    if payload["patches_applied"]:
        lines.extend(["## Patches Applied", ""])
        for i, p in enumerate(payload["patches_applied"], 1):
            lines.append(f"{i}. `{p['file_path']}` — {p['reason']}")
        lines.append("")
        if payload.get("backup_dir"):
            lines.append(f"_Originals backed up to `{payload['backup_dir']}` before first edit._\n")

    return "\n".join(lines)


# =============================================================================
# Main Multimodal QA & Auto-Fix Loop
# =============================================================================

async def run_qa(args: argparse.Namespace) -> int:
    _ensure_loopback_no_proxy()
    load_dotenv(ROOT / ".env")
    load_dotenv(ROOT / "tools" / ".env")

    model = (args.model or "").strip() or os.environ.get("BFP_DEFAULT_MODEL", "").strip() or None

    slug, video_dir, project_dir = resolve_project(args.target)
    meta = parse_index_timeline(project_dir)

    if args.at:
        timestamps = [float(x.strip()) for x in args.at.split(",") if x.strip()]
    else:
        timestamps = pick_sample_timestamps(meta, max_frames=args.frames)

    qa_root = video_dir / "qa_frames"
    backup_dir = qa_root / ".qa_backups"
    allow_patch = not args.inspect_only

    if args.dry_run:
        api_status = "SET" if os.environ.get("GEMINI_API_KEY") else "MISSING"
        print("Black Flag Multimodal Frame QA & Auto-Fix — Dry Run")
        print(f"  Target slug:      {slug}")
        print(f"  Project dir:      {project_dir}")
        print(f"  Canvas:           {meta['width']}x{meta['height']} ({meta['duration']}s)")
        print(f"  Mounted scenes:   {len(meta['scenes'])}")
        print(f"  Sample times:     {timestamps}")
        print(f"  Mode:             {'INSPECT-ONLY' if args.inspect_only else 'QA + AUTO-FIX'}")
        print(f"  Max rounds:       {args.max_rounds}")
        print(f"  Budget limits:    {args.max_model_calls} model calls | {args.max_tool_calls} tool calls | "
              f"{args.max_input_tokens:,} in / {args.max_output_tokens:,} out / {args.max_total_tokens:,} total tokens")
        print(f"  HyperFrames CLI:  {' '.join(_hyperframes_cmd_prefix())}")
        print(f"  Model:            {model or 'sdk-default'}")
        print(f"  GEMINI_API_KEY:   {api_status}")
        return 0

    if not os.environ.get("GEMINI_API_KEY"):
        log.error(
            "GEMINI_API_KEY is not set. Add GEMINI_API_KEY=your-key to %s "
            "(create a key at https://aistudio.google.com/app/api-keys).",
            ROOT / ".env",
        )
        return 1

    rules_text = load_layout_rules_excerpt()
    toolbox = ProjectPatchToolbox(project_dir=project_dir, backup_dir=backup_dir, allow_patch=allow_patch)

    config_kwargs = dict(
        system_instructions=build_system_instructions(rules_text, allow_patch=allow_patch),
        tools=toolbox.build_tools(),
        response_schema=FrameQAReport,
        capabilities=types.CapabilitiesConfig(
            agent_behavior=types.AgentBehavior.AUTONOMOUS,
            enabled_tools=[types.BuiltinTools.FINISH],
        ),
        budget_config=BudgetConfig(
            max_model_calls=args.max_model_calls,
            max_tool_calls=args.max_tool_calls,
            max_input_tokens=args.max_input_tokens,
            max_output_tokens=args.max_output_tokens,
            max_total_tokens=args.max_total_tokens,
            scope=BudgetScope.LIFETIME,
        ),
    )
    if model:
        config_kwargs["model"] = model
    config = LocalAgentConfig(**config_kwargs)

    rounds_log: list[dict] = []
    final_passed = False
    final_stop_reason = StopReason.UNSPECIFIED.name
    halted_by_budget = False
    usage_dict = usage_to_dict(None)

    async with Agent(config) as agent:
        for round_idx in range(1, args.max_rounds + 1):
            round_dir = qa_root / f"round_{round_idx}"
            patches_before = len(toolbox.patch_log)

            # 1. Render (or load) sample PNG frames for this round
            if round_idx == 1 and args.snapshots_dir:
                frames = load_existing_frames(Path(args.snapshots_dir).expanduser().resolve(), timestamps)
            else:
                frames = render_sample_frames(project_dir, round_dir, timestamps, timeout_sec=args.timeout)

            # 2. Build multimodal message with direct PNG images + frame context + current CSS
            frame_lines = []
            multimodal_parts: list = []
            for f in frames:
                t = f["time"]
                active = describe_active_scenes(t, meta["scenes"])
                active_str = ", ".join(active) if active else "speaker only"
                frame_lines.append(f"- `{f['path'].name}` at `t={t:.2f}s` — active layers: {active_str}")

            css_summary = extract_css_summary(project_dir)

            if round_idx == 1:
                header = (
                    f"## Round {round_idx} Visual QA — `{slug}` ({meta['width']}×{meta['height']}, {meta['duration']}s)\n"
                    f"Inspect each rendered PNG frame below directly.\n"
                    f"Verify: (1) captions below chin at y ≈ 1175px, (2) lower-third study/warning cards at "
                    f"y ≈ 1320–1395px, (3) readable contrast, (4) mandatory disclaimer visible.\n"
                    + (
                        "If any frame has a severity='error' defect, patch the minimal CSS coordinate/contrast "
                        "values via `patch_composition_css` right now before returning your structured report.\n"
                        if allow_patch
                        else "Inspect-only mode: report all issues without patching.\n"
                    )
                )
            else:
                header = (
                    f"## Round {round_idx} Verification Re-Render — `{slug}`\n"
                    f"These are freshly re-rendered PNG frames AFTER your Round {round_idx - 1} CSS patches.\n"
                    f"Verify whether every previous issue is resolved and no new overlap/clipping was introduced.\n"
                    f"Only patch again if a severity='error' defect remains.\n"
                )

            prompt_text = (
                f"{header}\n"
                f"### Sample Frames\n" + "\n".join(frame_lines) + "\n\n"
                f"### Current Composition CSS (`compositions/*.html`)\n{css_summary}"
            )
            multimodal_parts.append(prompt_text)

            for f in frames:
                desc = f"Rendered HyperFrames PNG {f['path'].name} at t={f['time']:.2f}s ({meta['width']}x{meta['height']})"
                multimodal_parts.append(Image.from_file(f["path"], description=desc))

            log.info(
                "Round %d/%d: Sending %d PNG frame(s) to multimodal SDK agent...",
                round_idx,
                args.max_rounds,
                len(frames),
            )
            round_error = ""
            report_data = None
            stop_reason = StopReason.UNSPECIFIED
            try:
                response = await agent.chat(multimodal_parts)
                report_data = await response.structured_output()
                stop_reason = response.stop_reason or StopReason.UNSPECIFIED
            except AntigravityExecutionError as exc:
                round_error = str(exc)
                if "429" in round_error or "RESOURCE_EXHAUSTED" in round_error or "quota" in round_error.lower():
                    stop_reason = StopReason.QUOTA_EXHAUSTED
                    halted_by_budget = True
                log.error("Round %d SDK execution error: %s", round_idx, round_error[:400])

            final_stop_reason = stop_reason.name
            usage_dict = usage_to_dict(agent.conversation.total_usage)
            patches_this_round = toolbox.patch_log[patches_before:]

            if report_data is None:
                if not round_error:
                    log.warning(
                        "Round %d did not return structured output (stop_reason=%s).",
                        round_idx,
                        final_stop_reason,
                    )
                round_passed = False
            else:
                # Deterministically enforce overall_passed invariant
                frame_items = report_data.get("frames", [])
                any_frame_failed = any(not fr.get("passed", False) for fr in frame_items)
                any_error_issue = any(
                    iss.get("severity") == "error"
                    for fr in frame_items
                    for iss in fr.get("issues", [])
                )
                round_passed = bool(frame_items) and (not any_frame_failed) and (not any_error_issue)
                report_data["overall_passed"] = round_passed

            rounds_log.append({
                "round": round_idx,
                "frames": [{"path": str(f["path"]), "time": f["time"]} for f in frames],
                "passed": round_passed,
                "stop_reason": final_stop_reason,
                "error": round_error,
                "patches_applied_this_round": patches_this_round,
                "report": report_data,
            })

            log.info(
                "Round %d finished: passed=%s | patches=%d | stop_reason=%s | total_tokens=%d",
                round_idx,
                round_passed,
                len(patches_this_round),
                final_stop_reason,
                usage_dict["total_tokens"],
            )

            if stop_reason in BUDGET_STOP_REASONS:
                halted_by_budget = True
                log.warning("Halting loop: budget limit reached (%s).", final_stop_reason)
                final_passed = round_passed
                break

            if round_passed and not patches_this_round:
                final_passed = True
                break

            if not allow_patch or args.no_rerender or not patches_this_round:
                final_passed = round_passed
                break

            # Otherwise, patches were applied -> continue to next round to re-render & visually verify!
            final_passed = round_passed

    # Save JSON + Markdown reports
    payload = {
        "slug": slug,
        "timestamp": datetime.now().isoformat(timespec="seconds"),
        "project_dir": str(project_dir.relative_to(ROOT) if project_dir.is_relative_to(ROOT) else project_dir),
        "canvas": {
            "width": meta["width"],
            "height": meta["height"],
            "duration": meta["duration"],
        },
        "final_passed": final_passed,
        "halted_by_budget": halted_by_budget,
        "final_stop_reason": final_stop_reason,
        "usage": usage_dict,
        "config": {
            "inspect_only": args.inspect_only,
            "max_rounds": args.max_rounds,
            "max_model_calls": args.max_model_calls,
            "max_tool_calls": args.max_tool_calls,
            "max_input_tokens": args.max_input_tokens,
            "max_output_tokens": args.max_output_tokens,
            "max_total_tokens": args.max_total_tokens,
        },
        "patches_applied": toolbox.patch_log,
        "backup_dir": (
            str(backup_dir.relative_to(ROOT) if backup_dir.is_relative_to(ROOT) else backup_dir)
            if backup_dir.exists()
            else ""
        ),
        "rounds": rounds_log,
    }

    json_path = video_dir / "frame_qa_report.json"
    md_path = video_dir / "FRAME_QA.md"
    json_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    md_path.write_text(render_markdown_report(payload), encoding="utf-8")

    status = "PASS" if final_passed else "FAIL"
    print(f"\n{'✓' if final_passed else '✗'} Frame QA {status} for `{slug}`")
    print(f"  Rounds:       {len(rounds_log)}/{args.max_rounds}")
    print(f"  Patches:      {len(toolbox.patch_log)}")
    print(f"  Stop reason:  {final_stop_reason}")
    print(
        f"  Tokens:       {usage_dict['total_tokens']:,} total "
        f"(prompt={usage_dict['prompt_tokens']:,}, cached={usage_dict['cached_tokens']:,}, "
        f"out={usage_dict['candidates_tokens']:,}, thoughts={usage_dict['thoughts_tokens']:,})"
    )
    print(f"  JSON report:  {json_path.relative_to(ROOT) if json_path.is_relative_to(ROOT) else json_path}")
    print(f"  MD report:    {md_path.relative_to(ROOT) if md_path.is_relative_to(ROOT) else md_path}")

    return 0 if final_passed else 1


def parse_args() -> argparse.Namespace:
    ap = argparse.ArgumentParser(
        description="Multimodal Frame QA & Auto-Fix Loop (Google Antigravity SDK + HyperFrames)."
    )
    ap.add_argument(
        "target",
        help="Video slug in videos/ (e.g. 'tendon-short') or path to a HyperFrames project folder.",
    )
    ap.add_argument(
        "--at",
        default="",
        help="Comma-separated timestamps in seconds to snapshot (e.g. '1.5,8.5,24.0'). Default: auto-picked from scenes.",
    )
    ap.add_argument(
        "--frames",
        type=int,
        default=5,
        help="Number of sample frames to auto-pick when --at is omitted (default: 5).",
    )
    ap.add_argument(
        "--max-rounds",
        type=int,
        default=2,
        help="Maximum QA -> Patch -> Re-render verification rounds (default: 2).",
    )
    ap.add_argument(
        "--max-model-calls",
        type=int,
        default=8,
        help="Hard SDK BudgetConfig max_model_calls across the session (default: 8).",
    )
    ap.add_argument(
        "--max-tool-calls",
        type=int,
        default=12,
        help="Hard SDK BudgetConfig max_tool_calls across the session (default: 12).",
    )
    ap.add_argument(
        "--max-input-tokens",
        type=int,
        default=120_000,
        help="Hard SDK BudgetConfig max_input_tokens (net uncached input, default: 120000).",
    )
    ap.add_argument(
        "--max-output-tokens",
        type=int,
        default=16_000,
        help="Hard SDK BudgetConfig max_output_tokens (default: 16000).",
    )
    ap.add_argument(
        "--max-total-tokens",
        type=int,
        default=140_000,
        help="Hard SDK BudgetConfig max_total_tokens (default: 140000).",
    )
    ap.add_argument(
        "--inspect-only",
        action="store_true",
        help="Inspect rendered PNG frames and write reports without patching any composition files.",
    )
    ap.add_argument(
        "--no-rerender",
        action="store_true",
        help="Patch issues on Round 1 without re-rendering a Round 2 verification pass.",
    )
    ap.add_argument(
        "--snapshots-dir",
        default="",
        help="Use existing PNG frames from this directory for Round 1 instead of running hyperframes snapshot.",
    )
    ap.add_argument(
        "--timeout",
        type=int,
        default=120,
        help="Timeout in seconds for each HyperFrames snapshot render (default: 120).",
    )
    ap.add_argument(
        "--model",
        default=None,
        help="Optional Gemini model ID override (defaults to BFP_DEFAULT_MODEL or SDK default).",
    )
    ap.add_argument(
        "--dry-run",
        action="store_true",
        help="Print resolved project, timestamps, budget limits, and API key status without calling HyperFrames or Gemini.",
    )
    return ap.parse_args()


def main() -> None:
    args = parse_args()
    try:
        code = asyncio.run(run_qa(args))
    except KeyboardInterrupt:
        code = 130
    sys.exit(code)


if __name__ == "__main__":
    main()
