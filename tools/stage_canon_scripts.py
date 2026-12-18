#!/usr/bin/env python3
"""Stage finalized scripts from edited/rendered videos into brand/black_flag_cannon/.

A video folder in videos/ is considered edited and ready for upload if it contains
at least one .mp4 file in its renders/ directory.

Outputs a JSON manifest to stdout listing every ready video, its staged .md path,
source file, latest render filename, and source modification timestamp (UTC ISO-8601),
plus any ready videos that had neither a script file nor a transcript.
"""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path

WORKSPACE = Path(__file__).resolve().parent.parent
VIDEOS_DIR = WORKSPACE / "videos"
STAGING_DIR = WORKSPACE / "brand" / "black_flag_cannon"

EXCLUDE_PREFIXES = ("fnm-",)


def iso_utc(ts: float) -> str:
    return datetime.fromtimestamp(ts, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def find_latest_render(video_dir: Path) -> Path | None:
    renders_dir = video_dir / "renders"
    if not renders_dir.is_dir():
        return None
    mp4s = sorted(
        (p for p in renders_dir.rglob("*.mp4") if p.is_file()),
        key=lambda p: p.stat().st_mtime,
        reverse=True,
    )
    return mp4s[0] if mp4s else None


def load_script_text(video_dir: Path) -> tuple[str | None, Path | None, str | None]:
    """Return (text, source_path, source_kind)."""
    for fname, kind in (("script.md", "script.md"), ("script.txt", "script.txt")):
        candidate = video_dir / fname
        if candidate.is_file():
            text = candidate.read_text(encoding="utf-8", errors="replace").strip()
            if text:
                return text, candidate, kind

    for rel in ("audio/words_tight.json", "audio/words.json"):
        candidate = video_dir / rel
        if candidate.is_file():
            try:
                data = json.loads(candidate.read_text(encoding="utf-8"))
            except Exception:
                continue
            lines: list[str] = []
            if isinstance(data, list):
                for seg in data:
                    if isinstance(seg, dict) and seg.get("text"):
                        lines.append(str(seg["text"]).strip())
            elif isinstance(data, dict) and isinstance(data.get("segments"), list):
                for seg in data["segments"]:
                    if isinstance(seg, dict) and seg.get("text"):
                        lines.append(str(seg["text"]).strip())
            if lines:
                return "\n\n".join(lines), candidate, f"transcript ({rel})"

    return None, None, None


def main() -> None:
    STAGING_DIR.mkdir(parents=True, exist_ok=True)
    staged = []
    missing_script = []

    for video_dir in sorted(p for p in VIDEOS_DIR.iterdir() if p.is_dir()):
        slug = video_dir.name
        if slug.startswith(".") or slug.lower().startswith(EXCLUDE_PREFIXES):
            continue

        latest_render = find_latest_render(video_dir)
        if not latest_render:
            continue

        text, src_path, src_kind = load_script_text(video_dir)
        if not text or not src_path:
            missing_script.append({
                "slug": slug,
                "latest_render": latest_render.name,
            })
            continue

        source_mtime = max(src_path.stat().st_mtime, latest_render.stat().st_mtime)
        render_date = iso_utc(latest_render.stat().st_mtime)
        title = slug.replace("-", " ").replace("_", " ").title()

        header_lines = [
            f"# {title}",
            "",
            f"- **Video Slug:** `{slug}`",
            f"- **Latest Render:** `{latest_render.name}` ({render_date})",
            f"- **Script Source:** `{src_kind}`",
            "",
            "---",
            "",
        ]
        content = "\n".join(header_lines) + text + "\n"

        out_path = STAGING_DIR / f"{slug}.md"
        if not out_path.exists() or out_path.read_text(encoding="utf-8") != content:
            out_path.write_text(content, encoding="utf-8")

        staged.append({
            "slug": slug,
            "filename": out_path.name,
            "path": str(out_path),
            "source_kind": src_kind,
            "latest_render": latest_render.name,
            "source_mtime_utc": iso_utc(source_mtime),
        })

    print(json.dumps({
        "staging_dir": str(STAGING_DIR),
        "staged": staged,
        "missing_script": missing_script,
    }, indent=2))


if __name__ == "__main__":
    main()
