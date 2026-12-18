#!/usr/bin/env python3
"""Drop-folder edit pipeline powered by the Google Antigravity (AGY) SDK.

Watches two drop folders inside `01b_ready_to_edit/` while leaving
`01_raw_footage/` completely untouched:

  - `01b_ready_to_edit/shorts/`    -> 9:16 Short (1080x1920, HyperFrames scaffold)
  - `01b_ready_to_edit/longform/`  -> 16:9 Long-Form (1920x1080, rough-cut + transcript + edit plan)

When you move a raw `.mp4` / `.mov` into either subfolder, the SDK agent:
  1. Waits until the file copy/move finishes cleanly.
  2. Runs the matching rough-cut (`--tighten --drop-retakes` by default),
     `-16 LUFS` audio normalization, Whisper transcription, and project scaffold
     into `videos/<slug>/`.
  3. Reads `audio/words.json` + `audio/cuts.json` and populates
     `videos/<slug>/EDIT_NOTES.md` with:
       - Claims & Conflicts Audit table (verbatim claims + timestamps, flagged
         for verification before rendering — never fabricated)
       - Timed Beat Plan (2.5–3.8s cadence for Shorts; full-runtime visual
         coverage with study cards, charts, B-roll, and 108–115% punch-ins for
         Long-Form)
       - Tightening & dropped-retakes summary
       - Mandatory Video Disclaimer & pre-render checklist
  4. Moves the source video to `01b_ready_to_edit/processed/<shorts|longform>/`
     (or `failed/` on error) and stops cleanly before rendering.

Usage:
    python3 tools/watch_edit_queue.py              # watch continuously
    python3 tools/watch_edit_queue.py --once       # process current queue and exit
    python3 tools/watch_edit_queue.py --dry-run    # verify setup & list queued files
"""
from __future__ import annotations

import argparse
import asyncio
import json
import logging
import math
import os
import re
import shutil
import subprocess
import sys
from datetime import date
from pathlib import Path
from typing import Literal, Sequence

from dotenv import load_dotenv
from google.antigravity import Agent, LocalAgentConfig, types
from google.antigravity.triggers import TriggerContext, on_file_change
from google.antigravity.triggers.triggers import FileChange

ROOT = Path(__file__).resolve().parent.parent
QUEUE_DIR = ROOT / "01b_ready_to_edit"
SHORTS_QUEUE_DIR = QUEUE_DIR / "shorts"
LONGFORM_QUEUE_DIR = QUEUE_DIR / "longform"
PROCESSED_DIR = QUEUE_DIR / "processed"
FAILED_DIR = QUEUE_DIR / "failed"
VIDEOS_DIR = ROOT / "videos"
SCENE_LIBRARY_DIR = ROOT / "templates" / "black_flag_short" / "scene_library"
LONGFORM_SCENE_LIBRARY_DIR = ROOT / "templates" / "black_flag_longform" / "scene_library"

VIDEO_EXTENSIONS = {".mp4", ".mov", ".m4v"}
MANDATORY_DISCLAIMER = (
    "General education only, not medical, nutrition, or individual training "
    "advice. Talk to your doctor with health questions."
)

FormatKind = Literal["shorts", "longform"]

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
    datefmt="%H:%M:%S",
)
log = logging.getLogger("watch_edit_queue")


def find_bin(name: str) -> str:
    found = shutil.which(name)
    if found:
        return found
    for p in (f"/opt/homebrew/bin/{name}", f"/usr/local/bin/{name}"):
        if Path(p).exists():
            return p
    raise RuntimeError(f"{name} not found. Install it with: brew install ffmpeg")


def probe_duration(path: Path) -> float:
    out = subprocess.check_output([
        find_bin("ffprobe"), "-v", "error", "-show_entries", "format=duration",
        "-of", "default=noprint_wrappers=1:nokey=1", str(path),
    ])
    return math.floor(float(out.decode().strip()) * 10) / 10


def slugify(filename: str) -> str:
    """Turn a filename like 'Protein After 40_Take2.mp4' into 'protein-after-40-take2'."""
    stem = Path(filename).stem.lower()
    slug = re.sub(r"[^a-z0-9]+", "-", stem).strip("-")
    return slug or f"video-{date.today().isoformat()}"


def unique_slug(base_slug: str) -> str:
    """Ensure `videos/<slug>` does not collide with an existing video folder."""
    if not (VIDEOS_DIR / base_slug).exists():
        return base_slug
    idx = 2
    while (VIDEOS_DIR / f"{base_slug}-{idx}").exists():
        idx += 1
    return f"{base_slug}-{idx}"


def unique_dest(dest_dir: Path, filename: str) -> Path:
    """Return a non-colliding destination path inside `dest_dir`."""
    dest_dir.mkdir(parents=True, exist_ok=True)
    candidate = dest_dir / filename
    if not candidate.exists():
        return candidate
    stem = Path(filename).stem
    suffix = Path(filename).suffix
    idx = 2
    while (dest_dir / f"{stem}_{idx}{suffix}").exists():
        idx += 1
    return dest_dir / f"{stem}_{idx}{suffix}"


def detect_queue_format(path: Path) -> FormatKind | None:
    """Return 'shorts' or 'longform' if `path` is a video in the matching drop folder."""
    try:
        resolved = path.resolve()
    except OSError:
        return None
    if resolved.name.startswith(".") or resolved.suffix.lower() not in VIDEO_EXTENSIONS:
        return None
    if not resolved.is_file():
        return None
    if resolved.parent == SHORTS_QUEUE_DIR.resolve():
        return "shorts"
    if resolved.parent == LONGFORM_QUEUE_DIR.resolve():
        return "longform"
    return None


def scan_queued_videos() -> list[tuple[Path, FormatKind]]:
    items: list[tuple[Path, FormatKind]] = []
    for folder, fmt in ((SHORTS_QUEUE_DIR, "shorts"), (LONGFORM_QUEUE_DIR, "longform")):
        if not folder.exists():
            continue
        for p in sorted(folder.iterdir()):
            if detect_queue_format(p) == fmt:
                items.append((p.resolve(), fmt))
    return items


async def wait_until_stable(path: Path, checks: int = 3, interval: float = 0.6) -> bool:
    """Wait until a dropped file's size stops changing (Finder copy/move complete)."""
    last_size = -1
    stable_count = 0
    for _ in range(100):  # up to ~60s for very large copies
        if not path.exists():
            return False
        size = path.stat().st_size
        if size > 0 and size == last_size:
            stable_count += 1
            if stable_count >= checks:
                return True
        else:
            stable_count = 0
            last_size = size
        await asyncio.sleep(interval)
    return path.exists() and path.stat().st_size > 0


# =============================================================================
# Custom Tools Exposed to the Google Antigravity SDK Agent
# =============================================================================

def make_pipeline_tools(tighten: bool = True, drop_retakes: bool = True):
    """Build custom Python tools bound to the workspace and rough-cut settings."""

    def _run_scaffold(video_path: str, slug: str, aspect: str, format_kind: str) -> str:
        src = Path(video_path).expanduser().resolve()
        if not src.exists():
            return json.dumps({"ok": False, "error": f"File not found: {src}"})

        final_slug = unique_slug(slugify(slug) if slug else slugify(src.name))
        cmd = [
            sys.executable,
            str(ROOT / "tools" / "new_bfp_video.py"),
            final_slug,
            "--footage",
            str(src),
            "--aspect",
            aspect,
        ]
        if tighten:
            cmd.append("--tighten")
            if drop_retakes:
                cmd.append("--drop-retakes")

        log.info("Running %s %s scaffold: %s", aspect, format_kind, " ".join(cmd))
        res = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True)
        if res.returncode != 0:
            return json.dumps({
                "ok": False,
                "format": format_kind,
                "aspect": aspect,
                "slug": final_slug,
                "returncode": res.returncode,
                "stdout": res.stdout[-2000:],
                "stderr": res.stderr[-2000:],
            })

        vdir = VIDEOS_DIR / final_slug
        cuts_json = vdir / "audio" / "cuts.json"
        speaker = vdir / "project" / "assets" / "speaker.mp4"
        return json.dumps({
            "ok": True,
            "format": format_kind,
            "aspect": aspect,
            "slug": final_slug,
            "duration_sec": probe_duration(speaker) if speaker.exists() else None,
            "video_dir": str(vdir),
            "project_dir": str(vdir / "project"),
            "speaker_video": str(speaker),
            "words_json": str(vdir / "audio" / "words.json"),
            "cuts_json": str(cuts_json) if cuts_json.exists() else None,
            "edit_notes": str(vdir / "EDIT_NOTES.md"),
            "stdout": res.stdout.strip(),
        }, indent=2)

    def scaffold_bfp_short(video_path: str, slug: str = "") -> str:
        """Run `tools/new_bfp_video.py` to rough-cut, transcribe, and scaffold a 9:16 Short.

        Args:
            video_path: Absolute path to the queued video inside `01b_ready_to_edit/shorts/`.
            slug: Optional short slug for `videos/<slug>/`. Derived from filename if omitted.
        """
        return _run_scaffold(video_path, slug, aspect="9:16", format_kind="shorts")

    def scaffold_bfp_longform(video_path: str, slug: str = "") -> str:
        """Run `tools/new_bfp_video.py --aspect 16:9` to rough-cut, transcribe, and scaffold a 16:9 Long-Form HyperFrames project.

        Args:
            video_path: Absolute path to the queued video inside `01b_ready_to_edit/longform/`.
            slug: Optional slug for `videos/<slug>/`. Derived from filename if omitted.
        """
        return _run_scaffold(video_path, slug, aspect="16:9", format_kind="longform")

    def read_transcript_and_cuts(slug: str) -> str:
        """Read timestamped transcript segments and rough-cut EDL for `videos/<slug>/`.

        Args:
            slug: The folder name inside `videos/`.
        """
        vdir = VIDEOS_DIR / slug
        words_path = vdir / "audio" / "words.json"
        cuts_path = vdir / "audio" / "cuts.json"

        payload: dict = {"slug": slug, "segments": [], "cuts_summary": None}
        if words_path.exists():
            raw_segs = json.loads(words_path.read_text(encoding="utf-8"))
            for seg in raw_segs:
                payload["segments"].append({
                    "start": round(float(seg.get("s", seg.get("start", 0.0))), 2),
                    "end": round(float(seg.get("e", seg.get("end", 0.0))), 2),
                    "text": (seg.get("text") or " ".join(w.get("w", "") for w in seg.get("words", []))).strip(),
                })
        else:
            payload["transcript_warning"] = "words.json not found"

        if cuts_path.exists():
            try:
                cuts_data = json.loads(cuts_path.read_text(encoding="utf-8"))
                payload["cuts_summary"] = cuts_data
            except json.JSONDecodeError:
                payload["cuts_summary"] = "cuts.json unreadable"

        return json.dumps(payload, indent=2)

    def list_available_scenes() -> str:
        """List reusable scene templates in `templates/black_flag_short/scene_library/` and `templates/black_flag_longform/scene_library/`."""
        short_scenes = (
            sorted(p.stem for p in SCENE_LIBRARY_DIR.glob("*.html") if not p.name.startswith("."))
            if SCENE_LIBRARY_DIR.exists() else []
        )
        longform_scenes = (
            sorted(p.stem for p in LONGFORM_SCENE_LIBRARY_DIR.glob("*.html") if not p.name.startswith("."))
            if LONGFORM_SCENE_LIBRARY_DIR.exists() else []
        )
        return json.dumps({"scenes": short_scenes, "longform_scenes": longform_scenes}, indent=2)

    def write_edit_notes(slug: str, markdown_content: str) -> str:
        """Write the completed `EDIT_NOTES.md` for `videos/<slug>/`.

        Args:
            slug: The folder name inside `videos/`.
            markdown_content: Full markdown content for `EDIT_NOTES.md`.
        """
        vdir = VIDEOS_DIR / slug
        if not vdir.exists():
            return json.dumps({"ok": False, "error": f"Video directory not found: {vdir}"})
        notes_path = vdir / "EDIT_NOTES.md"
        notes_path.write_text(markdown_content, encoding="utf-8")
        log.info("Wrote %s", notes_path.relative_to(ROOT))
        return json.dumps({"ok": True, "path": str(notes_path)})

    def finalize_queue_file(
        video_path: str,
        status: str,
        format_kind: str = "shorts",
        error_message: str = "",
    ) -> str:
        """Move the queued video out of `01b_ready_to_edit/<format>/` into `processed/` or `failed/`.

        Args:
            video_path: Absolute path to the video currently in `01b_ready_to_edit/shorts/` or `longform/`.
            status: Either "processed" or "failed".
            format_kind: Either "shorts" or "longform".
            error_message: Optional error details saved alongside a failed file.
        """
        src = Path(video_path).expanduser().resolve()
        if not src.exists():
            return json.dumps({"ok": False, "error": f"File already moved or missing: {src}"})
        allowed_parents = {SHORTS_QUEUE_DIR.resolve(), LONGFORM_QUEUE_DIR.resolve()}
        if src.parent not in allowed_parents:
            return json.dumps({"ok": False, "error": f"Refusing to move file outside queue folders: {src}"})

        if status == "processed":
            sub = "longform" if format_kind == "longform" else "shorts"
            target_dir = PROCESSED_DIR / sub
        else:
            target_dir = FAILED_DIR

        dest = unique_dest(target_dir, src.name)
        shutil.move(str(src), str(dest))
        if status != "processed" and error_message:
            dest.with_suffix(dest.suffix + ".error.txt").write_text(error_message, encoding="utf-8")
        log.info("Moved %s -> %s", src.name, dest.relative_to(ROOT))
        return json.dumps({"ok": True, "moved_to": str(dest)})

    return [
        scaffold_bfp_short,
        scaffold_bfp_longform,
        read_transcript_and_cuts,
        list_available_scenes,
        write_edit_notes,
        finalize_queue_file,
    ]


SYSTEM_INSTRUCTIONS = f"""You are the Black Flag Performance automated ingest & rough-cut agent.

Whenever you receive a message about a new video file in `01b_ready_to_edit/shorts/` (9:16) or `01b_ready_to_edit/longform/` (16:9), execute this exact pipeline in order without rendering the final video:

1. Run the matching scaffold tool:
   - If `format` is `shorts`: call `scaffold_bfp_short(video_path)`.
   - If `format` is `longform`: call `scaffold_bfp_longform(video_path)`.
   - If the scaffold fails (`ok: false`), call `finalize_queue_file(video_path, status="failed", format_kind=format, error_message=...)` and report the failure clearly. Stop there.
2. Call `read_transcript_and_cuts(slug)` (and `list_available_scenes()` for Shorts).
3. Draft a complete `EDIT_NOTES.md` and save it via `write_edit_notes(slug, markdown_content)`. Follow these strict rules:
   - **Never invent numbers, citations, DOIs, or PMIDs.**
   - **Creator's exact words:** Quote the speaker's exact transcript lines; never paraphrase on-screen text.
   - **Section 1 — Claims & Conflicts Audit (Required Before Rendering):** Extract every factual/scientific claim, statistic, or numeric recommendation from the transcript with its timestamp and mark it `⚠️ needs verification` so the creator can run the Claims & Conflicts Gate before rendering.
   - **Section 2 — Beat Plan:**
     - **For `shorts` (9:16, 1080×1920):** Break the entire runtime into beats every 2.5–3.8s (never leaving a static hold > 4.0s). Map each beat to `speaker` or a specific template from `list_available_scenes()`, plus subtle `sfx/` cues (`click`, `whoosh`, `pop`) and `[STUDY CARD]` slots. Keep captions (`y ≈ 1175px`) and lower-third study cards (`y ≈ 1320–1395px`) below the chin.
     - **For `longform` (16:9, 1920×1080):** Break the full runtime into chapters and visual beats, spreading graphics across the **entire** runtime (never front-load graphics and leave 2+ minutes of uncovered jump cuts). Plan dark editorial science-explainer graphics, progressive data builds, `[STUDY CARD]` overlays, B-roll slots, and `108–115%` punch-ins to hide edit points.
   - **Section 3 — Rough-Cut & Retakes Summary:** Summarize what `cuts.json` trimmed and flag any dropped false-start retakes so the creator can double-check them.
   - **Section 4 — Pre-Render Checklist:** Include the mandatory video disclaimer verbatim:
     `"{MANDATORY_DISCLAIMER}"`
     plus next-step preview/edit instructions.
4. Call `finalize_queue_file(video_path, status="processed", format_kind=format)` so the source file moves to `01b_ready_to_edit/processed/<format>/` and does not re-trigger.
5. Output a concise terminal summary with the `videos/<slug>/` path, format (`9:16 Short` or `16:9 Long-Form`), duration, number of flagged claims, and next step.

Never touch `01_raw_footage/`. Never render the final MP4 automatically — always stop at the review checkpoint.
"""


def build_prompt_for_file(video_path: Path, format_kind: FormatKind) -> str:
    aspect = "9:16 (1080x1920)" if format_kind == "shorts" else "16:9 (1920x1080)"
    return (
        f"New video ready for edit in queue:\n"
        f"- Format: `{format_kind}` ({aspect})\n"
        f"- Path: `{video_path.resolve()}`\n"
        f"- Suggested slug: `{slugify(video_path.name)}`\n"
        f"- Date: `{date.today().isoformat()}`\n\n"
        f"Run the full ingest, rough-cut, beat-plan, and claims-extraction pipeline for `{format_kind}`, "
        f"then move the file to processed/{format_kind}/ (or failed/ on error)."
    )


def _ensure_loopback_no_proxy() -> None:
    """Ensure local SDK harness WebSocket (127.0.0.1) is never routed through an HTTP proxy."""
    for var in ("NO_PROXY", "no_proxy"):
        cur = os.environ.get(var, "")
        parts = [p.strip() for p in cur.split(",") if p.strip()]
        for host in ("127.0.0.1", "localhost"):
            if host not in parts:
                parts.append(host)
        os.environ[var] = ",".join(parts)


async def run_watcher(args: argparse.Namespace) -> int:
    _ensure_loopback_no_proxy()
    for d in (
        SHORTS_QUEUE_DIR,
        LONGFORM_QUEUE_DIR,
        PROCESSED_DIR / "shorts",
        PROCESSED_DIR / "longform",
        FAILED_DIR,
    ):
        d.mkdir(parents=True, exist_ok=True)

    load_dotenv(ROOT / ".env")
    load_dotenv(ROOT / "tools" / ".env")

    model = (args.model or "").strip() or os.environ.get("BFP_DEFAULT_MODEL", "").strip() or None

    existing = scan_queued_videos()
    root_strays = [
        p.name for p in sorted(QUEUE_DIR.iterdir())
        if p.is_file() and not p.name.startswith(".") and p.suffix.lower() in VIDEO_EXTENSIONS
    ]

    if args.dry_run:
        api_status = "SET" if os.environ.get("GEMINI_API_KEY") else "MISSING"
        print("Black Flag Edit Queue — Dry Run")
        print(f"  Raw folder (untouched):  {ROOT / '01_raw_footage'}")
        print(f"  9:16 Shorts drop folder: {SHORTS_QUEUE_DIR}")
        print(f"  16:9 Long-Form folder:   {LONGFORM_QUEUE_DIR}")
        print(f"  Processed folder:        {PROCESSED_DIR}")
        print(f"  Failed folder:           {FAILED_DIR}")
        print(f"  Rough-cut flags:         tighten={not args.no_tighten}, drop_retakes={not args.no_drop_retakes}")
        print(f"  Model:                   {model or 'sdk-default'}")
        print(f"  GEMINI_API_KEY:          {api_status}")
        print(f"  Queued videos ({len(existing)}):")
        for p, fmt in existing:
            print(f"    - [{fmt}] {p.name} -> videos/{unique_slug(slugify(p.name))}/")
        if root_strays:
            print(f"  Note: {len(root_strays)} video(s) sitting directly in 01b_ready_to_edit/ (move into shorts/ or longform/):")
            for name in root_strays:
                print(f"    - {name}")
        if api_status == "MISSING":
            print("\nSet GEMINI_API_KEY in .env (get one at https://aistudio.google.com/app/api-keys).")
        return 0

    if not os.environ.get("GEMINI_API_KEY"):
        log.error(
            "GEMINI_API_KEY is not set. Add GEMINI_API_KEY=your-key to %s "
            "(create a key at https://aistudio.google.com/app/api-keys).",
            ROOT / ".env",
        )
        return 1

    in_flight: set[Path] = set()
    lock = asyncio.Lock()

    async def handle_file_changes(ctx: TriggerContext, changes: Sequence[FileChange]) -> None:
        candidates: list[tuple[Path, FormatKind]] = []
        for change in changes:
            p = Path(change.path)
            fmt = detect_queue_format(p)
            if fmt is not None:
                candidates.append((p.resolve(), fmt))
            elif (
                p.exists()
                and p.is_file()
                and p.resolve().parent == QUEUE_DIR.resolve()
                and p.suffix.lower() in VIDEO_EXTENSIONS
            ):
                log.warning(
                    "Ignored %s in root of 01b_ready_to_edit/ — move it into shorts/ (9:16) or longform/ (16:9).",
                    p.name,
                )

        seen: set[Path] = set()
        for video_path, fmt in candidates:
            if video_path in seen:
                continue
            seen.add(video_path)
            async with lock:
                if video_path in in_flight or not video_path.exists():
                    continue
                in_flight.add(video_path)

            log.info("Detected new [%s] video: %s (waiting for copy to finish...)", fmt, video_path.name)
            stable = await wait_until_stable(video_path)
            if not stable:
                log.warning("Skipping %s (disappeared or empty before stabilizing).", video_path.name)
                in_flight.discard(video_path)
                continue

            try:
                await ctx.send(build_prompt_for_file(video_path, fmt))
            finally:
                in_flight.discard(video_path)

    triggers = [] if args.once else [on_file_change(QUEUE_DIR, handle_file_changes)]

    config_kwargs: dict = dict(
        system_instructions=SYSTEM_INSTRUCTIONS,
        tools=make_pipeline_tools(
            tighten=not args.no_tighten,
            drop_retakes=not args.no_drop_retakes,
        ),
        triggers=triggers,
        capabilities=types.CapabilitiesConfig(
            agent_behavior=types.AgentBehavior.AUTONOMOUS,
            enabled_tools=[types.BuiltinTools.FINISH],
        ),
        budget_config=types.BudgetConfig(
            max_model_calls=25,
            max_tool_calls=40,
        ),
    )
    if model:
        config_kwargs["model"] = model
    config = LocalAgentConfig(**config_kwargs)

    log.info(
        "Starting Black Flag Edit Queue Agent (shorts=%s, longform=%s, mode=%s)",
        SHORTS_QUEUE_DIR.relative_to(ROOT),
        LONGFORM_QUEUE_DIR.relative_to(ROOT),
        "once" if args.once else "watch",
    )
    async with Agent(config) as agent:
        for video_path, fmt in existing:
            in_flight.add(video_path)
            try:
                log.info("Processing queued [%s] video: %s", fmt, video_path.name)
                if await wait_until_stable(video_path):
                    response = await agent.chat(build_prompt_for_file(video_path, fmt))
                    async for chunk in response:
                        print(chunk, end="", flush=True)
                    print("\n")
            finally:
                in_flight.discard(video_path)

        if args.once:
            log.info("Queue drained (--once). Exiting.")
            return 0

        log.info(
            "Watching %s (9:16) and %s (16:9). Press Ctrl+C to stop.",
            SHORTS_QUEUE_DIR.relative_to(ROOT),
            LONGFORM_QUEUE_DIR.relative_to(ROOT),
        )
        stop_event = asyncio.Event()
        try:
            await stop_event.wait()
        except (KeyboardInterrupt, asyncio.CancelledError):
            log.info("Shutting down watcher.")

    return 0


def parse_args() -> argparse.Namespace:
    ap = argparse.ArgumentParser(
        description="Watch 01b_ready_to_edit/{shorts,longform}/ and auto-scaffold Black Flag videos."
    )
    ap.add_argument("--once", action="store_true", help="Process files currently queued and exit.")
    ap.add_argument("--dry-run", action="store_true", help="Check folders, API key, and queued files without running.")
    ap.add_argument("--no-tighten", action="store_true", help="Skip rough_cut.py pause tightening.")
    ap.add_argument("--no-drop-retakes", action="store_true", help="Keep suspected false-start retakes instead of auto-dropping.")
    ap.add_argument("--model", default=None, help="Optional Gemini model ID override (defaults to BFP_DEFAULT_MODEL or SDK default).")
    return ap.parse_args()


def main() -> None:
    args = parse_args()
    try:
        code = asyncio.run(run_watcher(args))
    except KeyboardInterrupt:
        code = 0
    sys.exit(code)


if __name__ == "__main__":
    main()
