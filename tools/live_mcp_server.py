#!/usr/bin/env python3
"""Black Flag Performance — FastMCP Stdio Server for Sunday Live & Post-Live Pipelines.

Exposes deterministic tools over MCP (stdio) for the Google Antigravity SDK
orchestrator (`tools/sunday_live.py`) and its subagents:

Pre-live tools:
  - parse_season_calendar: Read upcoming or specific episode details from `live/season_1_calendar.md`.
  - search_open_access_papers: Query OpenAlex + Europe PMC for verified OA papers & PDF URLs.
  - download_oa_pdf: Download and validate a real PDF into `live/epXX_<topic>/notebooklm_prep/`.
  - stage_notebooklm_bundle: Write `run_of_show.md`, `00_EpXX_Run_of_Show.md`, and
    `NOTEBOOKLM_AUDIO_OVERVIEW_PROMPT.md` with mandatory disclaimer enforcement.
  - upload_prep_to_gdrive: Upload `notebooklm_prep/` to Google Drive via `gdrive` CLI.

Post-live tools:
  - export_live_to_podcast: Run `tools/live_to_podcast.py` to create the -16 LUFS podcast MP3.
  - transcribe_media: Run faster-whisper (ffmpeg decode + small.en int8) -> `words.json` + `transcript.txt`.
  - read_transcript_window: Read a line range from `transcript.txt` so agents can scan 40-min streams cleanly.
  - save_clip_candidates: Write `clip_candidates.json`, `CLIP_CANDIDATES.md`, and optionally update `live/qa_and_shorts_log.md`.
"""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import urllib.parse
from datetime import date, datetime
from pathlib import Path
from typing import Any

import requests
try:
    from mcp.server.mcpserver import MCPServer as _MCPServer
except ImportError:  # mcp 1.x fallback
    from mcp.server.fastmcp import FastMCP as _MCPServer

ROOT = Path(__file__).resolve().parent.parent
LIVE_DIR = ROOT / "live"
CALENDAR_PATH = LIVE_DIR / "season_1_calendar.md"
QA_LOG_PATH = LIVE_DIR / "qa_and_shorts_log.md"
TOOLS_DIR = ROOT / "tools"

MANDATORY_DISCLAIMER = (
    "General education only, not medical, nutrition, or individual training "
    "advice. Talk to your doctor with health questions."
)

HTTP_HEADERS = {
    "User-Agent": "BlackFlagPerformance-LivePrep/1.0 (mailto:research@blackflagperformance.local)"
}

mcp = _MCPServer("BfpLiveMediaServer")


# =============================================================================
# Helpers
# =============================================================================

def _slugify(text: str, sep: str = "_") -> str:
    slug = re.sub(r"[^a-z0-9]+", sep, text.lower()).strip(sep)
    return slug or "episode"


def _find_bin(name: str) -> str | None:
    found = shutil.which(name)
    if found:
        return found
    for prefix in ("/opt/homebrew/bin", "/usr/local/bin"):
        cand = Path(prefix) / name
        if cand.exists():
            return str(cand)
    return None


def _resolve_path(p: str) -> Path:
    path = Path(p).expanduser()
    if not path.is_absolute():
        path = ROOT / path
    return path.resolve()


def _fmt_ts(seconds: float) -> str:
    sec = max(0, int(round(seconds)))
    m, s = divmod(sec, 60)
    h, m = divmod(m, 60)
    if h:
        return f"{h:02d}:{m:02d}:{s:02d}"
    return f"{m:02d}:{s:02d}"


def _parse_ts_to_seconds(ts: str) -> float:
    parts = [p.strip() for p in ts.strip().split(":")]
    if len(parts) == 2:
        return int(parts[0]) * 60 + float(parts[1])
    if len(parts) == 3:
        return int(parts[0]) * 3600 + int(parts[1]) * 60 + float(parts[2])
    return float(ts)


def _parse_calendar_episodes() -> list[dict[str, Any]]:
    if not CALENDAR_PATH.exists():
        return []
    text = CALENDAR_PATH.read_text(encoding="utf-8")
    sections = re.split(r"(?=^## Week \d+)", text, flags=re.MULTILINE)
    episodes: list[dict[str, Any]] = []

    for sec in sections:
        m_head = re.match(
            r"^## Week\s+(\d+)\s+[—-]\s+([^—\n]+?)\s+[—-]\s+(.+)$",
            sec.strip().splitlines()[0] if sec.strip() else "",
        )
        if not m_head:
            continue
        ep_num = int(m_head.group(1))
        date_str = m_head.group(2).strip()
        track = m_head.group(3).strip()

        parsed_date: str | None = None
        for fmt in ("%A, %B %d, %Y", "%B %d, %Y"):
            try:
                parsed_date = datetime.strptime(date_str, fmt).date().isoformat()
                break
            except ValueError:
                pass

        def _field(label: str) -> str:
            m = re.search(rf"^\-\s+\*\*{re.escape(label)}:\*\*\s*(.+)$", sec, flags=re.MULTILINE)
            return m.group(1).strip() if m else ""

        teach_bullets: list[str] = []
        m_teach = re.search(
            r"^\-\s+\*\*Teach(?:\s*/\s*Bust)?:\*\*\s*\n((?:\s+\d+\.\s+.+\n?)+)",
            sec,
            flags=re.MULTILINE,
        )
        if m_teach:
            for line in m_teach.group(1).splitlines():
                cleaned = re.sub(r"^\s*\d+\.\s*", "", line).strip()
                if cleaned:
                    teach_bullets.append(cleaned)

        title = _field("Title")
        # Short topic slug from title (first 2-3 meaningful words)
        stop = {"the", "a", "an", "in", "for", "and", "of", "to", "with", "on", "your", "at", "how", "without"}
        words = [w for w in re.findall(r"[a-z0-9]+", title.lower()) if w not in stop]
        short_slug = "_".join(words[:2]) if words else f"topic{ep_num:02d}"

        # Check if an existing epXX_* directory already exists in live/
        existing_dir = None
        for d in sorted(LIVE_DIR.glob(f"ep{ep_num:02d}_*")):
            if d.is_dir():
                existing_dir = d.name
                break
        folder_name = existing_dir or f"ep{ep_num:02d}_{short_slug}"

        cta_raw = _field("CTA")
        m_url = re.search(r"https?://[^\s)]+", cta_raw)
        kit_url = m_url.group(0) if m_url else ""

        episodes.append({
            "episode_num": ep_num,
            "date_display": date_str,
            "date_iso": parsed_date,
            "track": track,
            "title": title,
            "hook": _field("Hook"),
            "teach_points": teach_bullets,
            "example_or_demo": _field("Example") or _field("Demo"),
            "qa_prompt": _field("Q&A Prompt"),
            "cta": cta_raw,
            "kit_url": kit_url,
            "planned_shorts": _field("Cut into Shorts"),
            "note": _field("Note"),
            "folder_name": folder_name,
            "episode_dir": str((LIVE_DIR / folder_name).relative_to(ROOT)),
            "prep_dir": str((LIVE_DIR / folder_name / "notebooklm_prep").relative_to(ROOT)),
            "drive_folder_name": f"Episode {ep_num:02d} - {title.split(':')[0].strip()} (NotebookLM Prep)",
        })

    # Attach next_episode_title for the CTA tease
    for i, ep in enumerate(episodes):
        if i + 1 < len(episodes):
            ep["next_episode_title"] = episodes[i + 1]["title"]
            ep["next_episode_date"] = episodes[i + 1]["date_display"]
        else:
            ep["next_episode_title"] = "Season 2 Kickoff (Viewer Poll Winner)"
            ep["next_episode_date"] = "Next Tuesday"

    return episodes


# =============================================================================
# Pre-Live MCP Tools
# =============================================================================

@mcp.tool()
def parse_season_calendar(episode_num: int = 0) -> str:
    """Read episode details from `live/season_1_calendar.md`.

    Args:
        episode_num: Episode number (e.g. 1, 2, 3). Pass 0 to auto-select the next
            upcoming Tuesday episode relative to today's date.
    """
    episodes = _parse_calendar_episodes()
    if not episodes:
        return json.dumps({"ok": False, "error": f"No episodes found in {CALENDAR_PATH}"})

    if episode_num > 0:
        for ep in episodes:
            if ep["episode_num"] == episode_num:
                return json.dumps({"ok": True, "selected_by": "explicit", "episode": ep}, indent=2)
        return json.dumps({"ok": False, "error": f"Episode {episode_num} not found in calendar."})

    today = date.today().isoformat()
    upcoming = [ep for ep in episodes if ep.get("date_iso") and ep["date_iso"] >= today]
    chosen = upcoming[0] if upcoming else episodes[-1]
    return json.dumps({"ok": True, "selected_by": "next_upcoming", "today": today, "episode": chosen}, indent=2)


@mcp.tool()
def search_open_access_papers(query: str, max_results: int = 5) -> str:
    """Search OpenAlex and Europe PMC for peer-reviewed open-access papers with PDF URLs.

    Args:
        query: Scientific topic query (e.g. 'youth athlete hydration cold hot weather').
        max_results: Maximum papers to return (1-8, default 5).
    """
    n = max(1, min(int(max_results), 8))
    results: list[dict[str, Any]] = []
    seen_keys: set[str] = set()

    # 1. Europe PMC (strongly favors biomedical / sports science with reliable PMC PDFs)
    try:
        r = requests.get(
            "https://www.ebi.ac.uk/europepmc/webservices/rest/search",
            params={
                "query": f"({query}) AND OPEN_ACCESS:y AND HAS_FT:y",
                "format": "json",
                "resultType": "core",
                "pageSize": n,
                "sort": "CITED desc",
            },
            headers=HTTP_HEADERS,
            timeout=15,
        )
        r.raise_for_status()
        for item in r.json().get("resultList", {}).get("result", []):
            pmid = str(item.get("pmid") or "").strip()
            pmcid = str(item.get("pmcid") or "").strip()
            doi = str(item.get("doi") or "").strip()
            key = doi.lower() or pmid or pmcid
            if not key or key in seen_keys:
                continue
            seen_keys.add(key)

            pdf_url = ""
            if pmcid:
                pdf_url = f"https://europepmc.org/backend/ptpmcrender.fcgi?accid={pmcid}&blobtype=pdf"

            authors = item.get("authorString") or ""
            first_author = authors.split(",")[0].strip().split()[0] if authors else "Author"
            results.append({
                "source": "europepmc",
                "title": (item.get("title") or "").strip().rstrip("."),
                "first_author": first_author,
                "authors": authors[:180],
                "journal": item.get("journalTitle") or "",
                "year": item.get("pubYear") or "",
                "pmid": pmid,
                "pmcid": pmcid,
                "doi": doi,
                "cited_by_count": item.get("citedByCount", 0),
                "pdf_url": pdf_url,
                "abstract": (item.get("abstractText") or "")[:900],
            })
    except Exception as exc:
        results.append({"source": "europepmc_error", "error": str(exc)})

    # 2. OpenAlex (broad sports medicine / exercise science coverage with OA PDFs)
    try:
        r = requests.get(
            "https://api.openalex.org/works",
            params={
                "search": query,
                "filter": "is_oa:true,has_fulltext:true",
                "sort": "cited_by_count:desc",
                "per-page": n,
            },
            headers=HTTP_HEADERS,
            timeout=15,
        )
        r.raise_for_status()
        for w in r.json().get("results", []):
            doi = (w.get("doi") or "").replace("https://doi.org/", "").strip()
            pmid = ((w.get("ids") or {}).get("pmid") or "").replace("https://pubmed.ncbi.nlm.nih.gov/", "").strip()
            pmcid = ((w.get("ids") or {}).get("pmcid") or "").replace("https://www.ncbi.nlm.nih.gov/pmc/articles/", "").strip("/")
            best_oa = w.get("best_oa_location") or {}
            pdf_url = best_oa.get("pdf_url") or ""
            if not pdf_url and pmcid:
                pdf_url = f"https://europepmc.org/backend/ptpmcrender.fcgi?accid={pmcid}&blobtype=pdf"
            if not pdf_url:
                continue

            key = doi.lower() or pmid or pmcid or pdf_url
            if key in seen_keys:
                continue
            seen_keys.add(key)

            authorships = w.get("authorships") or []
            first_author_full = (authorships[0].get("author") or {}).get("display_name", "Author") if authorships else "Author"
            first_author = first_author_full.split()[-1] if first_author_full else "Author"

            # Reconstruct abstract snippet from OpenAlex inverted index if present
            abstract_snippet = ""
            inv = w.get("abstract_inverted_index")
            if isinstance(inv, dict):
                pos_words: list[tuple[int, str]] = []
                for word, positions in inv.items():
                    for pos in positions:
                        pos_words.append((pos, word))
                pos_words.sort(key=lambda x: x[0])
                abstract_snippet = " ".join(word for _, word in pos_words)[:900]

            results.append({
                "source": "openalex",
                "title": (w.get("title") or "").strip(),
                "first_author": first_author,
                "journal": ((w.get("primary_location") or {}).get("source") or {}).get("display_name") or "",
                "year": w.get("publication_year") or "",
                "pmid": pmid,
                "pmcid": pmcid,
                "doi": doi,
                "cited_by_count": w.get("cited_by_count", 0),
                "pdf_url": pdf_url,
                "abstract": abstract_snippet,
            })
    except Exception as exc:
        results.append({"source": "openalex_error", "error": str(exc)})

    # Keep clean papers with PDF URLs first, sorted by citations
    clean = [x for x in results if x.get("pdf_url")]
    clean.sort(key=lambda x: int(x.get("cited_by_count") or 0), reverse=True)
    return json.dumps({"ok": True, "query": query, "count": len(clean[:n]), "papers": clean[:n]}, indent=2)


@mcp.tool()
def download_oa_pdf(pdf_url: str, dest_dir: str, filename: str, pmcid: str = "") -> str:
    """Download an open-access study PDF and verify it is a valid PDF file.

    Args:
        pdf_url: Direct PDF URL (from search_open_access_papers).
        dest_dir: Target directory (e.g. 'live/ep02_hydration/notebooklm_prep').
        filename: Output filename ending in .pdf (e.g. '01_Author_2020_Topic.pdf').
        pmcid: Optional PMCID fallback (e.g. 'PMC7123456') if primary URL fails.
    """
    out_dir = _resolve_path(dest_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    safe_name = re.sub(r"[^A-Za-z0-9._-]+", "_", filename).strip("_")
    if not safe_name.lower().endswith(".pdf"):
        safe_name += ".pdf"
    out_path = out_dir / safe_name

    urls_to_try = [u for u in [pdf_url.strip()] if u]
    if pmcid:
        pmc_clean = pmcid.strip()
        if not pmc_clean.upper().startswith("PMC"):
            pmc_clean = f"PMC{pmc_clean}"
        urls_to_try.append(f"https://europepmc.org/backend/ptpmcrender.fcgi?accid={pmc_clean}&blobtype=pdf")
        urls_to_try.append(f"https://pmc.ncbi.nlm.nih.gov/articles/{pmc_clean}/pdf/")

    last_err = "No valid URLs provided"
    for url in urls_to_try:
        try:
            resp = requests.get(
                url,
                headers={**HTTP_HEADERS, "Accept": "application/pdf,*/*;q=0.8"},
                timeout=30,
                allow_redirects=True,
            )
            resp.raise_for_status()
            data = resp.content
            if len(data) < 10_000 or not data[:8].startswith(b"%PDF"):
                last_err = f"Response from {url} was not a valid PDF ({len(data)} bytes)"
                continue
            out_path.write_bytes(data)
            return json.dumps({
                "ok": True,
                "path": str(out_path.relative_to(ROOT)) if out_path.is_relative_to(ROOT) else str(out_path),
                "size_kb": round(len(data) / 1024, 1),
                "source_url": url,
            }, indent=2)
        except Exception as exc:
            last_err = f"{url}: {exc}"

    return json.dumps({"ok": False, "error": last_err, "target": str(out_path)})


@mcp.tool()
def stage_notebooklm_bundle(
    episode_dir: str,
    episode_num: int,
    run_of_show_md: str,
    notebooklm_prompt_md: str,
) -> str:
    """Write `run_of_show.md`, copy it into `notebooklm_prep/00_EpXX_Run_of_Show.md`,
    and write `notebooklm_prep/NOTEBOOKLM_AUDIO_OVERVIEW_PROMPT.md`.

    Automatically verifies the Mandatory Video Disclaimer is included in `run_of_show.md`.
    """
    ep_path = _resolve_path(episode_dir)
    prep_path = ep_path / "notebooklm_prep"
    ep_path.mkdir(parents=True, exist_ok=True)
    prep_path.mkdir(parents=True, exist_ok=True)

    # Enforce mandatory verbatim disclaimer
    if MANDATORY_DISCLAIMER not in run_of_show_md:
        run_of_show_md = (
            run_of_show_md.rstrip()
            + f'\n\n---\n\n## Standing Disclaimer (Mandatory Verbatim)\n> `"{MANDATORY_DISCLAIMER}"`\n'
        )

    ros_main = ep_path / "run_of_show.md"
    ros_prep = prep_path / f"00_Ep{episode_num:02d}_Run_of_Show.md"
    prompt_file = prep_path / "NOTEBOOKLM_AUDIO_OVERVIEW_PROMPT.md"

    ros_main.write_text(run_of_show_md, encoding="utf-8")
    ros_prep.write_text(run_of_show_md, encoding="utf-8")
    prompt_file.write_text(notebooklm_prompt_md, encoding="utf-8")

    staged_files = sorted(p.name for p in prep_path.iterdir() if p.is_file() and not p.name.startswith("."))
    return json.dumps({
        "ok": True,
        "run_of_show": str(ros_main.relative_to(ROOT)) if ros_main.is_relative_to(ROOT) else str(ros_main),
        "prep_dir": str(prep_path.relative_to(ROOT)) if prep_path.is_relative_to(ROOT) else str(prep_path),
        "files_in_bundle": staged_files,
        "pdf_count": sum(1 for f in staged_files if f.lower().endswith(".pdf")),
    }, indent=2)


@mcp.tool()
def upload_prep_to_gdrive(
    prep_dir: str,
    folder_name: str,
    parent_path: str = "YouTube Live/NotebookLM Prep",
    share_email: str = "andy.j.smith35594@gmail.com",
    account: str = "blackflagperformanceal@gmail.com",
) -> str:
    """Upload all files in `notebooklm_prep/` to a nested Google Drive folder using the `gdrive` CLI.

    Default destination: `My Drive / YouTube Live / NotebookLM Prep / <folder_name>`.
    Markdown files (`.md`) are uploaded as Google Docs (`application/vnd.google-apps.document`)
    for 1-click NotebookLM import, matching the Episode 01 convention.
    """
    local_dir = _resolve_path(prep_dir)
    if not local_dir.exists():
        return json.dumps({"ok": False, "error": f"Prep directory does not exist: {local_dir}"})

    gdrive_bin = _find_bin("gdrive")
    if not gdrive_bin:
        return json.dumps({
            "ok": False,
            "uploaded": False,
            "error": (
                "`gdrive` CLI is not on PATH in this shell environment. "
                "Local bundle is complete and ready in "
                f"{local_dir}; run upload inside Antigravity or drag-and-drop into Google Drive."
            ),
            "local_dir": str(local_dir),
            "intended_drive_folder": f"{parent_path}/{folder_name}" if parent_path else folder_name,
        }, indent=2)

    env = dict(os.environ)
    if account:
        env["AGY_ACCOUNT"] = account

    def _run_gdrive(args: list[str]) -> tuple[int, str, str]:
        proc = subprocess.run(
            [gdrive_bin, *args],
            capture_output=True,
            text=True,
            env=env,
        )
        return proc.returncode, proc.stdout.strip(), proc.stderr.strip()

    def _ensure_folder(name: str, parent_id: str = "") -> tuple[str, str]:
        search_args = ["readonly", "search", "--name-exact", name, "--type", "folder", "--json"]
        if parent_id:
            search_args += ["--parent-id", parent_id]
        rc, out, err = _run_gdrive(search_args)
        if rc == 0 and out:
            try:
                items = json.loads(out)
                if isinstance(items, list) and items:
                    fid = items[0].get("id", "")
                    if fid:
                        return fid, ""
            except json.JSONDecodeError:
                pass

        mkdir_args = ["mutate", "mkdir", name, "--json"]
        if parent_id:
            mkdir_args += ["--parent", parent_id]
        rc, out, err = _run_gdrive(mkdir_args)
        if rc != 0:
            return "", f"gdrive mkdir '{name}' failed: {err or out}"
        try:
            fid = json.loads(out).get("id", "")
        except json.JSONDecodeError:
            m = re.search(r"\b([A-Za-z0-9_-]{20,})\b", out)
            fid = m.group(1) if m else ""
        return (fid, "") if fid else ("", f"Could not determine folder ID for '{name}'.")

    # 1. Resolve/create parent folder chain (e.g. "YouTube Live/NotebookLM Prep")
    current_parent_id = ""
    segments = [seg.strip() for seg in parent_path.split("/") if seg.strip()]
    for seg in segments:
        current_parent_id, err_msg = _ensure_folder(seg, current_parent_id)
        if err_msg:
            return json.dumps({"ok": False, "error": err_msg})

    # Share the leaf parent folder (NotebookLM Prep) if present
    if current_parent_id and share_email:
        _run_gdrive([
            "mutate", "share", current_parent_id,
            "--email", share_email, "--role", "writer", "--notify=false",
        ])

    # 2. Reuse or create the episode folder inside parent_path
    folder_id, err_msg = _ensure_folder(folder_name, current_parent_id)
    if err_msg:
        return json.dumps({"ok": False, "error": err_msg})

    # 3. Upload every file in prep_dir
    uploaded: list[dict[str, Any]] = []
    errors: list[str] = []
    for fpath in sorted(local_dir.iterdir()):
        if not fpath.is_file() or fpath.name.startswith("."):
            continue
        cmd = ["mutate", "upload", str(fpath), "--parent", folder_id, "--json"]
        if fpath.suffix.lower() == ".md":
            cmd += ["--mime-type", "application/vnd.google-apps.document"]
        rc, out, err = _run_gdrive(cmd)
        if rc == 0:
            file_id = ""
            try:
                file_id = json.loads(out).get("id", "")
            except json.JSONDecodeError:
                pass
            uploaded.append({"name": fpath.name, "id": file_id})
        else:
            errors.append(f"{fpath.name}: {err or out}")

    # 4. Share episode folder with Andy's personal account if specified
    shared_ok = False
    if share_email:
        rc, _, _ = _run_gdrive([
            "mutate", "share", folder_id,
            "--email", share_email, "--role", "writer", "--notify=false",
        ])
        shared_ok = (rc == 0)

    folder_url = f"https://drive.google.com/drive/folders/{folder_id}"
    full_path = f"{parent_path}/{folder_name}" if parent_path else folder_name
    return json.dumps({
        "ok": len(errors) == 0,
        "uploaded": True,
        "drive_path": full_path,
        "folder_name": folder_name,
        "folder_id": folder_id,
        "folder_url": folder_url,
        "shared_with": share_email if shared_ok else "",
        "files_uploaded": uploaded,
        "errors": errors,
    }, indent=2)


# =============================================================================
# Post-Live MCP Tools
# =============================================================================

@mcp.tool()
def export_live_to_podcast(
    recording_path: str,
    title: str,
    start_time: str = "",
    end_time: str = "",
) -> str:
    """Run `tools/live_to_podcast.py` on an OBS recording to produce a -16 LUFS podcast MP3.

    Args:
        recording_path: Path to OBS `.mp4` / `.mkv` recording.
        title: Episode title for ID3 tags and output filename.
        start_time: Optional start trim (e.g. '02:58' to skip Starting Soon countdown).
        end_time: Optional end trim (e.g. '42:30').
    """
    rec = _resolve_path(recording_path)
    if not rec.exists():
        return json.dumps({"ok": False, "error": f"Recording not found: {rec}"})

    cmd = [sys.executable, str(TOOLS_DIR / "live_to_podcast.py"), str(rec), "--title", title]
    if start_time:
        cmd += ["--start", start_time]
    if end_time:
        cmd += ["--end", end_time]

    proc = subprocess.run(cmd, capture_output=True, text=True, cwd=str(ROOT))
    if proc.returncode != 0:
        return json.dumps({
            "ok": False,
            "error": proc.stderr.strip() or proc.stdout.strip(),
        })

    slug = re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-") or "episode"
    mp3_path = ROOT / "05_exports" / "podcast" / f"{slug}.mp3"
    size_mb = round(mp3_path.stat().st_size / (1024 * 1024), 2) if mp3_path.exists() else 0.0
    return json.dumps({
        "ok": True,
        "mp3_path": str(mp3_path.relative_to(ROOT)) if mp3_path.is_relative_to(ROOT) else str(mp3_path),
        "size_mb": size_mb,
        "stdout": proc.stdout.strip(),
    }, indent=2)


@mcp.tool()
def transcribe_media(
    media_path: str,
    output_dir: str,
    prompt_file: str = "",
    model_size: str = "small.en",
) -> str:
    """Transcribe an audio/video file with faster-whisper (ffmpeg decode) into
    `words.json` and timestamped `transcript.txt` (`[MM:SS] ...`).

    Args:
        media_path: Path to `.mp3`, `.mp4`, `.mkv`, or `.wav`.
        output_dir: Directory to write `words.json` and `transcript.txt`.
        prompt_file: Optional `run_of_show.md` or script for better spelling of terms/names.
        model_size: Whisper model size (default 'small.en').
    """
    src_path = _resolve_path(media_path)
    if not src_path.exists():
        return json.dumps({"ok": False, "error": f"Media file not found: {src_path}"})

    out_dir = _resolve_path(output_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    words_json_path = out_dir / "words.json"
    transcript_txt_path = out_dir / "transcript.txt"

    ffmpeg_bin = _find_bin("ffmpeg")
    if not ffmpeg_bin:
        return json.dumps({"ok": False, "error": "ffmpeg not found on PATH."})

    try:
        import numpy as np
        from faster_whisper import WhisperModel
    except ImportError as exc:
        return json.dumps({"ok": False, "error": f"Missing transcription dependency: {exc}"})

    try:
        pcm = subprocess.run(
            [ffmpeg_bin, "-v", "error", "-i", str(src_path), "-ac", "1", "-ar", "16000", "-f", "f32le", "-"],
            capture_output=True,
            check=True,
        ).stdout
        audio_arr = np.frombuffer(pcm, np.float32)

        initial_prompt = None
        if prompt_file:
            pf = _resolve_path(prompt_file)
            if pf.exists():
                initial_prompt = pf.read_text(encoding="utf-8", errors="ignore")[:800]

        model = WhisperModel(model_size, device="cpu", compute_type="int8")
        segs, _ = model.transcribe(
            audio_arr,
            word_timestamps=True,
            initial_prompt=initial_prompt,
            vad_filter=False,
            beam_size=5,
        )

        out_segments: list[dict[str, Any]] = []
        lines: list[str] = []
        for s in segs:
            ws = [
                {"w": w.word.strip(), "s": round(w.start, 3), "e": round(w.end, 3)}
                for w in (s.words or [])
                if w.word.strip()
            ]
            if ws:
                seg_obj = {
                    "start": ws[0]["s"],
                    "end": ws[-1]["e"],
                    "text": s.text.strip(),
                    "words": ws,
                }
                out_segments.append(seg_obj)
                lines.append(f"[{_fmt_ts(seg_obj['start'])} - {_fmt_ts(seg_obj['end'])}] {seg_obj['text']}")

        words_json_path.write_text(json.dumps(out_segments, indent=1), encoding="utf-8")
        transcript_txt_path.write_text("\n".join(lines) + "\n", encoding="utf-8")

        duration_s = out_segments[-1]["end"] if out_segments else 0.0
        return json.dumps({
            "ok": True,
            "words_json": str(words_json_path.relative_to(ROOT)) if words_json_path.is_relative_to(ROOT) else str(words_json_path),
            "transcript_txt": str(transcript_txt_path.relative_to(ROOT)) if transcript_txt_path.is_relative_to(ROOT) else str(transcript_txt_path),
            "segments": len(out_segments),
            "total_lines": len(lines),
            "duration": _fmt_ts(duration_s),
        }, indent=2)
    except Exception as exc:
        return json.dumps({"ok": False, "error": str(exc)})


@mcp.tool()
def read_transcript_window(transcript_path: str, start_line: int = 1, end_line: int = 200) -> str:
    """Read a numbered slice of a timestamped `transcript.txt` file.

    Args:
        transcript_path: Path to `transcript.txt`.
        start_line: 1-based start line (inclusive).
        end_line: 1-based end line (inclusive, max window 250 lines).
    """
    p = _resolve_path(transcript_path)
    if not p.exists():
        return json.dumps({"ok": False, "error": f"Transcript not found: {p}"})
    all_lines = p.read_text(encoding="utf-8", errors="ignore").splitlines()
    total = len(all_lines)
    s = max(1, int(start_line))
    e = min(total, max(s, min(int(end_line), s + 249)))
    chunk = "\n".join(f"{i}: {all_lines[i - 1]}" for i in range(s, e + 1))
    return json.dumps({
        "ok": True,
        "total_lines": total,
        "start_line": s,
        "end_line": e,
        "has_more": e < total,
        "content": chunk,
    }, indent=2)


@mcp.tool()
def save_clip_candidates(
    episode_dir: str,
    episode_title: str,
    clips_json: str,
    source_video: str = "",
    podcast_mp3: str = "",
    episode_num: int = 0,
    update_qa_log: bool = True,
) -> str:
    """Save 3-5 ranked Short clip candidates to `post_live/clip_candidates.json` and
    `post_live/CLIP_CANDIDATES.md`, with ready-to-run `ffmpeg` and `new_bfp_video.py` commands.

    Args:
        episode_dir: Episode folder (e.g. 'live/ep01_protein').
        episode_title: Episode title.
        clips_json: JSON array of clip candidate dicts (title, slug, start_time, end_time,
            duration_sec, hook_score, hook_line, verbatim_excerpt, why_it_works,
            source_or_claim_check, active_exit_idea).
        source_video: Optional path to the OBS `.mp4` recording for generating ffmpeg cut commands.
        podcast_mp3: Optional exported podcast MP3 path.
        episode_num: Optional episode number for updating `live/qa_and_shorts_log.md`.
        update_qa_log: Append extracted timestamps into `live/qa_and_shorts_log.md` if matching week exists.
    """
    try:
        clips = json.loads(clips_json)
        if not isinstance(clips, list):
            return json.dumps({"ok": False, "error": "clips_json must be a JSON array."})
    except json.JSONDecodeError as exc:
        return json.dumps({"ok": False, "error": f"Invalid clips_json: {exc}"})

    # Sort highest hook_score first
    clips.sort(key=lambda c: float(c.get("hook_score", 0)), reverse=True)

    ep_path = _resolve_path(episode_dir)
    post_dir = ep_path / "post_live"
    post_dir.mkdir(parents=True, exist_ok=True)

    payload = {
        "episode_title": episode_title,
        "episode_num": episode_num,
        "generated_on": date.today().isoformat(),
        "source_video": source_video,
        "podcast_mp3": podcast_mp3,
        "mandatory_disclaimer": MANDATORY_DISCLAIMER,
        "clips": clips,
    }
    json_path = post_dir / "clip_candidates.json"
    json_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")

    # Render clean Markdown report
    src_vid_display = source_video or f"01_raw_footage/live/{ep_path.name}.mp4"
    md_lines = [
        f"# Post-Live Short Clip Candidates — {episode_title}",
        "",
        f"> **Generated:** {date.today().isoformat()}  ",
        f"> **Source Recording:** `{src_vid_display}`  ",
    ]
    if podcast_mp3:
        md_lines.append(f"> **Podcast MP3:** `{podcast_mp3}`  ")
    md_lines += [
        f'> **Mandatory On-Screen Disclaimer:** `"{MANDATORY_DISCLAIMER}"`',
        "",
        "## Summary Ranking",
        "",
        "| Rank | Clip Title | Start | End | Length | Hook Score |",
        "|---|---|---|---|---|---|",
    ]
    for idx, c in enumerate(clips, 1):
        md_lines.append(
            f"| {idx} | **{c.get('title', 'Untitled')}** | `{c.get('start_time', '00:00')}` | "
            f"`{c.get('end_time', '00:00')}` | `{c.get('duration_sec', '?')}s` | **{c.get('hook_score', '?')}/10** |"
        )

    md_lines.append("")
    for idx, c in enumerate(clips, 1):
        slug = _slugify(c.get("slug") or c.get("title") or f"clip-{idx}", sep="-")
        start_t = c.get("start_time", "00:00")
        end_t = c.get("end_time", "00:45")
        clip_out = f"01_raw_footage/clips/{slug}.mp4"
        md_lines += [
            f"---",
            f"## {idx}. {c.get('title', 'Untitled')} — Hook Score: {c.get('hook_score', '?')}/10",
            f"- **Timestamps:** `{start_t}` → `{end_t}` (~{c.get('duration_sec', '?')}s)",
            f"- **Opening Hook Line (verbatim):** *\"{c.get('hook_line', '')}\"*",
            f"- **Why It Works:** {c.get('why_it_works', '')}",
            f"- **Claims & Conflicts Gate Note:** {c.get('source_or_claim_check', 'Verify cited numbers before rendering.')}",
            f"- **Active Exit Idea (Scope-Safe):** {c.get('active_exit_idea', '')}",
            "",
            "**Verbatim Excerpt:**",
            f"> {c.get('verbatim_excerpt', '')}",
            "",
            "**1-Command Extract & Build Short:**",
            "```bash",
            f"mkdir -p 01_raw_footage/clips",
            f"ffmpeg -y -ss {start_t} -to {end_t} -i \"{src_vid_display}\" -c copy \"{clip_out}\"",
            f"python3 tools/new_bfp_video.py {slug} --footage \"{clip_out}\" --tighten",
            "```",
            "",
        ]

    md_path = post_dir / "CLIP_CANDIDATES.md"
    md_path.write_text("\n".join(md_lines), encoding="utf-8")

    # Optionally append a dated clip summary note to live/qa_and_shorts_log.md
    qa_updated = False
    if update_qa_log and episode_num > 0 and QA_LOG_PATH.exists():
        qa_text = QA_LOG_PATH.read_text(encoding="utf-8")
        marker = f"## Week {episode_num} "
        if marker in qa_text and f"<!-- auto-clips-ep{episode_num:02d} -->" not in qa_text:
            block = [f"\n<!-- auto-clips-ep{episode_num:02d} -->", "- **Auto-Mined Clip Candidates:**"]
            for c in clips:
                block.append(
                    f"  - [ ] {c.get('title', 'Clip')} (`{c.get('start_time', '00:00')}–{c.get('end_time', '00:00')}`, "
                    f"Hook {c.get('hook_score', '?')}/10)"
                )
            insert_str = "\n".join(block) + "\n"
            # Insert right before next '## Week' or at end of file
            idx_start = qa_text.index(marker)
            next_week = qa_text.find("\n## Week ", idx_start + len(marker))
            if next_week == -1:
                qa_text = qa_text.rstrip() + "\n" + insert_str
            else:
                qa_text = qa_text[:next_week] + insert_str + qa_text[next_week:]
            QA_LOG_PATH.write_text(qa_text, encoding="utf-8")
            qa_updated = True

    return json.dumps({
        "ok": True,
        "clip_count": len(clips),
        "json_path": str(json_path.relative_to(ROOT)) if json_path.is_relative_to(ROOT) else str(json_path),
        "md_path": str(md_path.relative_to(ROOT)) if md_path.is_relative_to(ROOT) else str(md_path),
        "qa_log_updated": qa_updated,
    }, indent=2)


if __name__ == "__main__":
    mcp.run()
