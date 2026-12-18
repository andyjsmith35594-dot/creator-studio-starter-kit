"""Custom Google Antigravity SDK tools for Black Flag Studio & Teleprompter.

Every tool is a plain Python function with strict type annotations and clear
docstrings so the SDK exposes them directly to the agent. All file and command
operations stay safely inside the Video-editor workspace.
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent.parent
TOOLS_DIR = ROOT / "tools"
VIDEOS_DIR = ROOT / "videos"
RAW_FOOTAGE_DIR = ROOT / "01_raw_footage"
STUDY_CARDS_DIR = ROOT / "03_graphics" / "study_cards"

# Make sibling tools importable (for verified PubMed/OpenAlex/CrossRef helpers)
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

import audit_script as _audit_mod  # noqa: E402

MANDATORY_DISCLAIMER = _audit_mod.MANDATORY_DISCLAIMER

VIDEO_EXTS = {".mp4", ".mov", ".mkv", ".m4v", ".webm"}
SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9-]*$")


def _safe_slug(slug: str) -> str:
    cleaned = re.sub(r"[^a-z0-9-]+", "-", (slug or "").strip().lower()).strip("-")
    if not cleaned or not SLUG_RE.match(cleaned):
        raise ValueError(f"Invalid project slug: {slug!r}")
    return cleaned


def _resolve_workspace_path(path_str: str) -> Path:
    p = Path(path_str).expanduser()
    if not p.is_absolute():
        p = (ROOT / p).resolve()
    else:
        p = p.resolve()
    return p


def _run_python_tool(args: list[str], timeout: int = 300) -> dict[str, Any]:
    cmd = [sys.executable, *args]
    proc = subprocess.run(
        cmd,
        cwd=str(ROOT),
        capture_output=True,
        text=True,
        timeout=timeout,
    )
    return {
        "ok": proc.returncode == 0,
        "returncode": proc.returncode,
        "stdout": (proc.stdout or "")[-6000:],
        "stderr": (proc.stderr or "")[-4000:],
    }


def list_workspace_videos() -> str:
    """List all video project folders in `videos/` with their status (script, audit, project, render).

    Returns a JSON string listing each video slug and available files.
    """
    if not VIDEOS_DIR.exists():
        return json.dumps({"videos": []})

    items = []
    for entry in sorted(VIDEOS_DIR.iterdir(), key=lambda p: p.stat().st_mtime, reverse=True):
        if not entry.is_dir() or entry.name.startswith("."):
            continue
        items.append(
            {
                "slug": entry.name,
                "has_script": (entry / "script.md").exists(),
                "has_edit_notes": (entry / "EDIT_NOTES.md").exists(),
                "has_words": (entry / "audio" / "words.json").exists(),
                "has_claims_audit": (entry / "claims_audit.json").exists(),
                "has_project": (entry / "project" / "index.html").exists(),
                "has_render": (entry / "out.mp4").exists(),
            }
        )
    return json.dumps({"videos": items[:40]}, indent=2)


def list_raw_footage(limit: int = 20) -> str:
    """List recent raw talking-head video recordings in `01_raw_footage/`.

    Args:
        limit: Maximum number of recordings to return (newest first).
    """
    if not RAW_FOOTAGE_DIR.exists():
        return json.dumps({"files": [], "directory": str(RAW_FOOTAGE_DIR)})

    files = [
        p
        for p in RAW_FOOTAGE_DIR.iterdir()
        if p.is_file() and p.suffix.lower() in VIDEO_EXTS and not p.name.startswith(".")
    ]
    files.sort(key=lambda p: p.stat().st_mtime, reverse=True)
    result = [
        {
            "filename": f.name,
            "path": str(f),
            "size_mb": round(f.stat().st_size / (1024 * 1024), 2),
        }
        for f in files[: max(1, min(limit, 50))]
    ]
    return json.dumps({"files": result}, indent=2)


def read_project_context(slug: str) -> str:
    """Read key files for a video project in `videos/<slug>/` (script, EDIT_NOTES, transcript, pin notes, claims audit).

    Args:
        slug: The video folder name inside `videos/`, e.g. 'protein-after-40'.
    """
    safe = _safe_slug(slug)
    vdir = VIDEOS_DIR / safe
    if not vdir.exists():
        return json.dumps({"ok": False, "error": f"Project not found: videos/{safe}"})

    ctx: dict[str, Any] = {"ok": True, "slug": safe, "path": str(vdir)}

    for key, rel in [
        ("script", "script.md"),
        ("edit_notes", "EDIT_NOTES.md"),
        ("claims_audit_md", "CLAIMS_AUDIT.md"),
    ]:
        p = vdir / rel
        if p.exists():
            ctx[key] = p.read_text(encoding="utf-8", errors="ignore")[:12000]

    words_path = vdir / "audio" / "words.json"
    if words_path.exists():
        try:
            raw = json.loads(words_path.read_text(encoding="utf-8"))
            lines = []
            for seg in raw:
                if isinstance(seg, dict) and seg.get("text"):
                    s = seg.get("start", seg.get("s", 0))
                    e = seg.get("end", seg.get("e", 0))
                    lines.append(f"[{s:.1f}-{e:.1f}s] {seg['text'].strip()}")
                elif isinstance(seg, dict) and seg.get("words"):
                    ws = seg["words"]
                    text = " ".join(str(w.get("w", "")).strip() for w in ws if w.get("w"))
                    if text:
                        lines.append(f"[{ws[0].get('s', 0):.1f}-{ws[-1].get('e', 0):.1f}s] {text}")
            ctx["transcript"] = "\n".join(lines)[:10000]
        except Exception as exc:
            ctx["transcript_error"] = str(exc)

    audit_json = vdir / "claims_audit.json"
    if audit_json.exists():
        try:
            ctx["claims_audit"] = json.loads(audit_json.read_text(encoding="utf-8"))
        except Exception:
            pass

    pins_path = vdir / "pin_notes.json"
    if pins_path.exists():
        try:
            ctx["pin_notes"] = json.loads(pins_path.read_text(encoding="utf-8"))
        except Exception:
            pass

    assets_dir = vdir / "project" / "assets"
    if assets_dir.exists():
        ctx["assets"] = sorted(p.name for p in assets_dir.iterdir() if not p.name.startswith("."))

    return json.dumps(ctx, indent=2)


def search_pubmed(query: str, max_results: int = 5) -> str:
    """Search PubMed for peer-reviewed exercise science, nutrition, or medical studies and return real PMIDs, DOIs, titles, and abstracts.

    Args:
        query: Concise PubMed search query (e.g. 'creatine resistance training meta-analysis').
        max_results: Number of studies to return (1-8).
    """
    return _audit_mod.search_pubmed(query, max_results=max(1, min(max_results, 8)))


def search_openalex(query: str, max_results: int = 5) -> str:
    """Search OpenAlex scholarly database for papers, meta-analyses, and DOIs.

    Args:
        query: Search query string.
        max_results: Number of results to return (1-8).
    """
    return _audit_mod.search_openalex(query, max_results=max(1, min(max_results, 8)))


def verify_pmid_or_doi(identifier: str) -> str:
    """Verify an exact PMID or DOI against PubMed/CrossRef/OpenAlex and return real title, journal, year, and abstract.

    Args:
        identifier: A PMID (e.g. '39542373') or DOI (e.g. '10.1519/...').
    """
    return _audit_mod.verify_pmid_or_doi(identifier)


def search_prior_scripts(keywords: str, exclude_slug: str = "") -> str:
    """Search prior Black Flag Performance scripts and transcripts in `videos/` to detect contradictions with previous videos.

    Args:
        keywords: Space-separated topic keywords (e.g. 'protein leucine daily intake').
        exclude_slug: Current video slug to exclude from search results.
    """
    return _audit_mod.search_prior_scripts(keywords, exclude_slug=exclude_slug)


def run_claims_audit_script(target: str, make_cards: bool = False) -> str:
    """Run the full automated Claims & Conflicts Gate script (`tools/audit_script.py`) on a video slug or script file.

    Writes `claims_audit.json` and `CLAIMS_AUDIT.md` into the target folder and returns the audit report JSON.

    Args:
        target: Video slug in `videos/` (e.g. 'protein-after-40') OR path to a `.md`/`.txt` script file.
        make_cards: If True, also auto-generate transparent study card PNGs for verified studies.
    """
    args = [str(TOOLS_DIR / "audit_script.py"), target]
    if make_cards:
        args.append("--make-cards")
    res = _run_python_tool(args, timeout=240)

    # Try to attach the structured claims_audit.json if written
    target_path = Path(target)
    if (VIDEOS_DIR / target).is_dir():
        audit_json = VIDEOS_DIR / target / "claims_audit.json"
    elif target_path.is_dir():
        audit_json = target_path / "claims_audit.json"
    elif target_path.is_file():
        audit_json = target_path.parent / "claims_audit.json"
    else:
        audit_json = None

    if audit_json and audit_json.exists():
        try:
            res["claims_audit"] = json.loads(audit_json.read_text(encoding="utf-8"))
            res["audit_json_path"] = str(audit_json)
        except Exception:
            pass
    return json.dumps(res, indent=2)


def generate_study_card(
    source: str,
    video_slug: str = "",
    theme: str = "pubmed",
    highlight: str = "",
) -> str:
    """Generate a cropped, transparent PubMed-style study title card PNG via `tools/make_study_card.py`.

    Always pass a REAL verified PMID, DOI, or PubMed URL (never invent identifiers).

    Args:
        source: Verified PMID (e.g. '39542373'), DOI, PubMed URL, or article URL.
        video_slug: Optional video slug in `videos/`; if provided, saves directly to `videos/<slug>/project/assets/`.
        theme: Card theme — 'pubmed' (default white clinical PubMed card) or 'dark'.
        highlight: Optional 2-4 word verbatim phrase from the paper title to highlight.
    """
    if theme not in ("pubmed", "dark"):
        theme = "pubmed"
    args = [str(TOOLS_DIR / "make_study_card.py"), source, "--theme", theme]
    if video_slug:
        safe = _safe_slug(video_slug)
        args.extend(["--video", safe])
    else:
        STUDY_CARDS_DIR.mkdir(parents=True, exist_ok=True)
        slug_id = re.sub(r"[^a-zA-Z0-9_-]+", "_", source)[:48].strip("_") or "study"
        out_path = STUDY_CARDS_DIR / f"study_{slug_id}.png"
        args.extend(["-o", str(out_path)])
    if highlight:
        args.extend(["--highlight", highlight])

    res = _run_python_tool(args, timeout=90)
    return json.dumps(res, indent=2)


def tighten_and_scaffold_short(
    slug: str,
    footage_path: str,
    tighten: bool = True,
    drop_retakes: bool = False,
    max_gap: float = 0.40,
    keep_gap: float = 0.20,
    no_transcribe: bool = False,
) -> str:
    """Tighten raw talking-head footage pauses and scaffold a complete 9:16 Black Flag Short in `videos/<slug>/`.

    Wraps `tools/new_bfp_video.py` (which invokes `tools/rough_cut.py` when `tighten=True`,
    runs Whisper transcription, builds captions, and includes the mandatory disclaimer + outro).

    Args:
        slug: Short kebab-case project name (e.g. 'creatine-timing').
        footage_path: Path to the raw video file (e.g. in `01_raw_footage/`).
        tighten: Trim long pauses (>max_gap) down to natural micro-gaps before transcribing.
        drop_retakes: When tightening, auto-drop suspected repeated false-start takes.
        max_gap: Silence threshold in seconds (default 0.40).
        keep_gap: Target micro-gap kept between sentences in seconds (default 0.20).
        no_transcribe: Skip Whisper transcription if True.
    """
    safe = _safe_slug(slug)
    fpath = _resolve_workspace_path(footage_path)
    if not fpath.exists():
        return json.dumps({"ok": False, "error": f"Footage file not found: {fpath}"})

    args = [
        str(TOOLS_DIR / "new_bfp_video.py"),
        safe,
        "--footage",
        str(fpath),
    ]
    if tighten:
        args.extend(["--tighten", "--max-gap", str(max_gap), "--keep-gap", str(keep_gap)])
        if drop_retakes:
            args.append("--drop-retakes")
    if no_transcribe:
        args.append("--no-transcribe")

    res = _run_python_tool(args, timeout=600)
    res["project_dir"] = str(VIDEOS_DIR / safe)
    res["slug"] = safe
    return json.dumps(res, indent=2)


def check_render_gate(slug: str) -> str:
    """Run the deterministic Pre-Render Gate (`tools/audit_script.py --check-render <slug>`).

    Verifies all claims in `claims_audit.json` are resolved AND the Mandatory Video Disclaimer
    is present verbatim in `videos/<slug>/project/*.html`.

    Args:
        slug: Video project slug inside `videos/`.
    """
    safe = _safe_slug(slug)
    res = _run_python_tool([str(TOOLS_DIR / "audit_script.py"), "--check-render", safe], timeout=60)
    res["slug"] = safe
    return json.dumps(res, indent=2)


def run_frame_qa(slug: str, inspect_only: bool = False, max_rounds: int = 2) -> str:
    """Run Multimodal Frame QA (`tools/qa_frames.py`) on a video project's HyperFrames composition.

    Renders sample PNG frames, inspects caption placement (y ≈ 1175px), lower-third study/warning
    card clearance (y ≈ 1320–1395px), readable contrast, and Mandatory Video Disclaimer visibility,
    and optionally patches CSS coordinates before re-rendering to verify fixes.

    Args:
        slug: Video project slug inside `videos/` (e.g. 'tendon-short').
        inspect_only: If True, inspect frames and write report without patching CSS files.
        max_rounds: Maximum QA -> patch -> re-render rounds (1-4, default 2).
    """
    safe = _safe_slug(slug)
    vdir = VIDEOS_DIR / safe
    if not (vdir / "project" / "index.html").exists():
        return json.dumps(
            {
                "ok": False,
                "slug": safe,
                "returncode": 1,
                "error": f"HyperFrames project not found at videos/{safe}/project/index.html",
            },
            indent=2,
        )

    rounds = max(1, min(int(max_rounds), 4))
    args = [str(TOOLS_DIR / "qa_frames.py"), safe, "--max-rounds", str(rounds)]
    if inspect_only:
        args.append("--inspect-only")

    try:
        res = _run_python_tool(args, timeout=240)
    except subprocess.TimeoutExpired as exc:
        return json.dumps(
            {
                "ok": False,
                "slug": safe,
                "returncode": 124,
                "error": "qa_frames.py timed out after 240s.",
                "stdout": (exc.stdout or "")[-3000:] if isinstance(exc.stdout, str) else "",
                "stderr": (exc.stderr or "")[-2000:] if isinstance(exc.stderr, str) else "",
            },
            indent=2,
        )

    res["slug"] = safe
    report_path = vdir / "frame_qa_report.json"
    if report_path.exists():
        try:
            report_data = json.loads(report_path.read_text(encoding="utf-8"))
            res["report_summary"] = {
                "final_passed": report_data.get("final_passed"),
                "final_stop_reason": report_data.get("final_stop_reason"),
                "patches_applied": report_data.get("patches_applied", []),
                "usage": report_data.get("usage", {}),
                "rounds_count": len(report_data.get("rounds", [])),
            }
            res["report_json_path"] = str(report_path)
            res["report_md_path"] = str(vdir / "FRAME_QA.md")
        except Exception:
            pass
    return json.dumps(res, indent=2)


ALL_CUSTOM_TOOLS = [
    list_workspace_videos,
    list_raw_footage,
    read_project_context,
    search_pubmed,
    search_openalex,
    verify_pmid_or_doi,
    search_prior_scripts,
    run_claims_audit_script,
    generate_study_card,
    tighten_and_scaffold_short,
    check_render_gate,
    run_frame_qa,
]
