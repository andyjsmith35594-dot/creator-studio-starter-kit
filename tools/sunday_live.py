#!/usr/bin/env python3
"""Black Flag Performance — Lightweight Sunday Live / NotebookLM Prep & Post-Live Clip Miner.

Designed for speed and Gemini API Free-Tier reliability (1 API call per run instead of 20+):
  - Deterministic Python handles calendar parsing, OpenAlex / Europe PMC paper search,
    relevance filtering, open-access PDF downloads, bundle staging, Google Drive upload,
    podcast MP3 export (`tools/live_to_podcast.py`), and Whisper transcription via
    `tools/live_mcp_server.py`.
  - A single structured JSON Gemini API call drafts `run_of_show.md` +
    `NOTEBOOKLM_AUDIO_OVERVIEW_PROMPT.md` (for `pre-live`) or mines 3-5 Short clip
    candidates (for `post-live`), with automatic HTTP 503/429 model fallback.

Usage:
    # 1. Pre-live (one command — auto-picks next upcoming Tuesday episode)
    python3 tools/sunday_live.py pre-live
    python3 tools/sunday_live.py pre-live --ep 2
    python3 tools/sunday_live.py pre-live --ep 2 --no-upload
    python3 tools/sunday_live.py pre-live --ep 2 --model gemini-3.6-flash
    python3 tools/sunday_live.py pre-live --dry-run

    # 2. Sunday morning periodic trigger daemon
    python3 tools/sunday_live.py trigger
    python3 tools/sunday_live.py trigger --day sun --hour 8 --minute 0
    python3 tools/sunday_live.py trigger --fire-now

    # 3. Post-live (podcast MP3 + Whisper transcript + 3-5 Short clip candidates)
    python3 tools/sunday_live.py post-live 01_raw_footage/live/ep01_protein.mp4 --ep 1 --start 02:58
    python3 tools/sunday_live.py post-live --transcript live/ep01_protein/post_live/transcript.txt --ep 1
    python3 tools/sunday_live.py post-live --dry-run 01_raw_footage/live/ep01_protein.mp4 --ep 1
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
import tempfile
import time
from datetime import date, datetime
from pathlib import Path
from typing import Any

from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent.parent
TOOLS_DIR = ROOT / "tools"
LIVE_DIR = ROOT / "live"
BRAND_VOICE_PATH = ROOT / "brand" / "about_me" / "voice.md"
ROS_TEMPLATE_PATH = LIVE_DIR / "templates" / "run_of_show_template.md"
EP01_PROMPT_BENCHMARK = LIVE_DIR / "ep01_protein" / "notebooklm_prep" / "NOTEBOOKLM_AUDIO_OVERVIEW_PROMPT.md"
STATE_FILE = LIVE_DIR / ".sunday_prep_state.json"

MANDATORY_DISCLAIMER = (
    "General education only, not medical, nutrition, or individual training "
    "advice. Talk to your doctor with health questions."
)

# Ordered model preference: try primary first, then fall back cleanly on HTTP 503 / 429.
DEFAULT_MODEL_CHAIN = [
    "gemini-4-hydrogen",
    "gemini-3.6-flash",
    "gemini-3.5-flash",
]

DAY_MAP = {
    "mon": 0, "monday": 0,
    "tue": 1, "tuesday": 1,
    "wed": 2, "wednesday": 2,
    "thu": 3, "thursday": 3,
    "fri": 4, "friday": 4,
    "sat": 5, "saturday": 5,
    "sun": 6, "sunday": 6,
}

STOPWORDS = {
    "about", "after", "again", "against", "all", "and", "any", "are", "because",
    "been", "before", "being", "between", "both", "but", "can", "could", "days",
    "does", "doing", "down", "during", "each", "episode", "few", "for", "from",
    "general", "guidance", "have", "help", "here", "how", "into", "its", "just",
    "live", "more", "most", "need", "not", "now", "off", "only", "other", "our",
    "out", "over", "parents", "practice", "published", "real", "should", "some",
    "such", "take", "than", "that", "the", "their", "them", "then", "there",
    "these", "they", "this", "those", "through", "track", "under", "very", "want",
    "was", "week", "were", "what", "when", "where", "which", "while", "who", "why",
    "will", "with", "without", "would", "you", "your",
}

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
    datefmt="%H:%M:%S",
)
log = logging.getLogger("sunday_live")

if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))
import live_mcp_server as live_tools  # noqa: E402


# =============================================================================
# Environment, State & Helper Utilities
# =============================================================================

def _load_env() -> None:
    load_dotenv(ROOT / ".env")
    load_dotenv(TOOLS_DIR / ".env")


def _load_state() -> dict[str, Any]:
    if STATE_FILE.exists():
        try:
            return json.loads(STATE_FILE.read_text(encoding="utf-8"))
        except Exception:
            return {}
    return {}


def _save_state(data: dict[str, Any]) -> None:
    STATE_FILE.parent.mkdir(parents=True, exist_ok=True)
    STATE_FILE.write_text(json.dumps(data, indent=2), encoding="utf-8")


def _detect_ep_from_path(path_str: str | None) -> int:
    if not path_str:
        return 0
    m = re.search(r"\bep(\d{1,2})\b", path_str, flags=re.IGNORECASE)
    if not m:
        m = re.search(r"ep(\d{1,2})[_\-]", path_str, flags=re.IGNORECASE)
    return int(m.group(1)) if m else 0


def _resolve_model_chain(requested_model: str | None = None) -> list[str]:
    candidates: list[str] = []
    for raw in (
        requested_model,
        os.environ.get("BFP_LIVE_MODEL"),
        os.environ.get("BFP_DEFAULT_MODEL"),
        *DEFAULT_MODEL_CHAIN,
    ):
        m = (raw or "").strip()
        if m and m not in candidates:
            candidates.append(m)
    return candidates


def _read_text_safe(path: Path, fallback: str = "") -> str:
    try:
        return path.read_text(encoding="utf-8") if path.exists() else fallback
    except Exception:
        return fallback


def _slug_filename(idx: int, first_author: str, year: Any, title: str) -> str:
    author_clean = re.sub(r"[^A-Za-z0-9]+", "", (first_author or "Study").split()[-1]) or "Study"
    year_clean = str(year or "ND")
    words = [w for w in re.findall(r"[A-Za-z0-9]+", title or "") if len(w) > 2][:5]
    topic_clean = "_".join(w.capitalize() for w in words) or "Paper"
    return f"{idx:02d}_{author_clean}_{year_clean}_{topic_clean}.pdf"


# =============================================================================
# Lightweight Gemini REST Client (1 Call, Automatic 503/429 Model Fallback)
# =============================================================================

def _gemini_generate_json(
    *,
    system_instruction: str,
    user_prompt: str,
    response_schema: dict[str, Any],
    requested_model: str | None = None,
    temperature: float = 0.3,
    timeout_seconds: int = 120,
) -> tuple[dict[str, Any], str]:
    """Make a single structured JSON call to Gemini REST API via curl with 503/429 fallback."""
    api_key = (os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY") or "").strip()
    if not api_key:
        raise RuntimeError(
            f"GEMINI_API_KEY is not set in {ROOT / '.env'} (get one at https://aistudio.google.com/app/api-keys)."
        )

    models = _resolve_model_chain(requested_model)
    payload = {
        "system_instruction": {"parts": [{"text": system_instruction}]},
        "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
        "generationConfig": {
            "temperature": temperature,
            "responseMimeType": "application/json",
            "responseSchema": response_schema,
        },
    }

    last_error = "No Gemini models attempted."
    with tempfile.NamedTemporaryFile("w", suffix=".json", encoding="utf-8", delete=False) as tf:
        json.dump(payload, tf)
        payload_path = tf.name

    try:
        for idx, model_name in enumerate(models):
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent?key={api_key}"
            log.info("Calling Gemini model: %s (%d/%d)", model_name, idx + 1, len(models))

            # Retry once on transient 503 before falling back to next model
            for attempt in range(2):
                proc = subprocess.run(
                    [
                        "curl", "-sS",
                        "--max-time", str(timeout_seconds),
                        "-w", "\n%{http_code}",
                        "-X", "POST", url,
                        "-H", "Content-Type: application/json",
                        "--data-binary", f"@{payload_path}",
                    ],
                    capture_output=True,
                    text=True,
                )
                if proc.returncode != 0:
                    last_error = f"curl error ({proc.returncode}): {proc.stderr.strip()}"
                    if attempt == 0:
                        time.sleep(2)
                        continue
                    break

                parts = proc.stdout.rsplit("\n", 1)
                body_str = parts[0] if len(parts) == 2 else proc.stdout
                status_code = int(parts[1].strip()) if len(parts) == 2 and parts[1].strip().isdigit() else 0

                if status_code == 200:
                    data = json.loads(body_str)
                    candidates = data.get("candidates") or []
                    if not candidates:
                        raise RuntimeError(f"Gemini returned 200 with no candidates: {body_str[:400]}")
                    text_parts = [
                        p.get("text", "")
                        for p in (candidates[0].get("content") or {}).get("parts", [])
                        if isinstance(p, dict) and p.get("text")
                    ]
                    raw_text = "".join(text_parts).strip()
                    # Strip accidental markdown fences if any
                    if raw_text.startswith("```"):
                        raw_text = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw_text, flags=re.DOTALL).strip()
                    return json.loads(raw_text), model_name

                err_msg = body_str.replace("\n", " ")[:240]
                last_error = f"HTTP {status_code} on {model_name}: {err_msg}"

                if status_code == 503 and attempt == 0:
                    log.warning("HTTP 503 on '%s' — retrying once in 2s...", model_name)
                    time.sleep(2)
                    continue

                if status_code in (429, 503, 404) and idx + 1 < len(models):
                    log.warning("Model '%s' unavailable (HTTP %d) — falling back to '%s'.", model_name, status_code, models[idx + 1])
                    break

                raise RuntimeError(last_error)

        raise RuntimeError(f"All Gemini models failed. Last error: {last_error}")
    finally:
        try:
            os.unlink(payload_path)
        except OSError:
            pass


# =============================================================================
# Deterministic Research Paper Search & Download (0 Gemini API Calls)
# =============================================================================

def _extract_topic_keywords(ep: dict[str, Any]) -> list[str]:
    text = " ".join([
        ep.get("title", ""),
        " ".join(ep.get("teach_points") or []),
    ]).lower()
    words = re.findall(r"[a-z]{3,}", text)
    seen: list[str] = []
    for w in words:
        if w not in STOPWORDS and w not in seen:
            seen.append(w)
    return seen


def _build_search_queries(ep: dict[str, Any], custom_query: str | None = None) -> list[str]:
    if custom_query and custom_query.strip():
        return [custom_query.strip()]

    title = ep.get("title", "").strip()
    track = ep.get("track", "").lower()
    audience = "youth athletes children" if "youth" in track else "athletes exercise"

    q1 = f"{title} {audience}".strip()
    keywords = _extract_topic_keywords(ep)[:5]
    q2 = f"{' '.join(keywords)} consensus position stand review athletes".strip()
    return [q1, q2] if q2 != q1 else [q1]


def _score_paper_relevance(paper: dict[str, Any], ep: dict[str, Any]) -> float:
    title_kw = [w for w in re.findall(r"[a-z]{3,}", ep.get("title", "").lower()) if w not in STOPWORDS]
    all_kw = _extract_topic_keywords(ep)
    p_title = (paper.get("title") or "").lower()
    p_abs = (paper.get("abstract") or "").lower()

    score = 0.0
    for kw in title_kw:
        if kw in p_title:
            score += 4.0
        elif kw in p_abs:
            score += 1.5
    for kw in all_kw:
        if kw not in title_kw:
            if kw in p_title:
                score += 1.5
            elif kw in p_abs:
                score += 0.5

    # Prefer reviews, position statements, guidelines, and papers with PMIDs + abstracts
    if any(t in p_title for t in ("position", "consensus", "guideline", "review", "meta-analysis", "statement")):
        score += 2.0
    if paper.get("pmid"):
        score += 1.0
    if len(p_abs) > 120:
        score += 1.0
    return score


def fetch_verified_oa_papers(
    ep: dict[str, Any],
    *,
    target_count: int = 3,
    custom_query: str | None = None,
) -> list[dict[str, Any]]:
    """Search OpenAlex/Europe PMC, rank by topic relevance, and download 2-3 valid OA PDFs."""
    queries = _build_search_queries(ep, custom_query=custom_query)
    raw_candidates: list[dict[str, Any]] = []
    seen_keys: set[str] = set()

    for q in queries:
        log.info("Searching open-access papers: %s", q)
        res = json.loads(live_tools.search_open_access_papers(q, max_results=6))
        for p in res.get("papers", []):
            key = (p.get("doi") or p.get("pmid") or p.get("title") or "").lower().strip()
            if key and key not in seen_keys:
                seen_keys.add(key)
                raw_candidates.append(p)

    ranked = sorted(
        raw_candidates,
        key=lambda p: (_score_paper_relevance(p, ep), int(p.get("cited_by_count") or 0)),
        reverse=True,
    )

    prep_dir = ep["prep_dir"]
    downloaded: list[dict[str, Any]] = []
    for paper in ranked:
        if len(downloaded) >= target_count:
            break
        if _score_paper_relevance(paper, ep) < 3.0 and downloaded:
            continue
        idx = len(downloaded) + 1
        fname = _slug_filename(idx, paper.get("first_author", ""), paper.get("year", ""), paper.get("title", ""))
        log.info("Downloading OA PDF (%d/%d): %s", idx, target_count, fname)
        dl = json.loads(
            live_tools.download_oa_pdf(
                pdf_url=paper.get("pdf_url", ""),
                dest_dir=prep_dir,
                filename=fname,
                pmcid=paper.get("pmcid", ""),
            )
        )
        if dl.get("ok"):
            paper_info = dict(paper)
            paper_info["filename"] = fname
            paper_info["local_path"] = dl.get("path", "")
            paper_info["size_kb"] = dl.get("size_kb", 0)
            downloaded.append(paper_info)
        else:
            log.warning("Skipping %s (%s)", fname, dl.get("error", "download failed"))

    return downloaded


# =============================================================================
# Pre-Live & Post-Live Pipelines (1 Gemini Call Each)
# =============================================================================

PRE_LIVE_SYSTEM = f"""You are Coach Andy's Black Flag Performance Episode Prep Producer.
You produce two publication-ready Markdown documents in a single JSON response:
1. `run_of_show_md` — complete 40-minute live show run-of-show matching `live/templates/run_of_show_template.md`.
2. `notebooklm_prompt_md` — hands-free personal prep bundle guide matching Episode 01's exact structure.

Non-negotiable Black Flag Performance rules:
- Never invent numbers, PMIDs, DOIs, sample sizes, or study results. Only cite facts present in the provided verified paper summaries.
- Always include this exact mandatory disclaimer verbatim: "{MANDATORY_DISCLAIMER}"
- Never use the word "kill" anywhere (use "clear up", "debunk", or "retire").
- Sign written copy as Coach Andy (`— Coach Andy / Black Flag Performance`).
- Plain-English Coach Andy voice with natural contractions (`don't`, `here's`, `you're`, `it's`).
- Write numbers as digits (`25 to 30 grams`, `2%`, `16 oz`), and include metric + imperial conversions whenever citing `g/kg`, `mL/kg`, or `°C`.
- General education only — never prescribe individualized medical, nutrition, or training targets.
"""

PRE_LIVE_SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "run_of_show_md": {"type": "STRING"},
        "notebooklm_prompt_md": {"type": "STRING"},
    },
    "required": ["run_of_show_md", "notebooklm_prompt_md"],
}

POST_LIVE_SYSTEM = """You are the Black Flag Performance Post-Live Short Clip Miner.
Scan the timestamped transcript and extract 3 to 5 standalone Short clip candidates (target 30-60s each, acceptable 25-75s if tight and self-contained).

Rules:
- Use exact verbatim quotes from the transcript for `hook_line` and `verbatim_excerpt` (never rewrite Coach Andy's spoken words).
- Never use the word "kill".
- Score each clip 1.0 to 10.0 (`hook_score`) based on: opening scroll-stop tension (0-3), standalone clarity (0-2.5), credibility/numbers (0-2.5), practical takeaway/exit potential (0-2).
- Return strictly valid JSON matching the schema.
"""

POST_LIVE_SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "clips": {
            "type": "ARRAY",
            "items": {
                "type": "OBJECT",
                "properties": {
                    "rank": {"type": "INTEGER"},
                    "title": {"type": "STRING"},
                    "start": {"type": "STRING"},
                    "end": {"type": "STRING"},
                    "duration_sec": {"type": "NUMBER"},
                    "hook_score": {"type": "NUMBER"},
                    "hook_line": {"type": "STRING"},
                    "verbatim_excerpt": {"type": "STRING"},
                    "why_it_works": {"type": "STRING"},
                },
                "required": [
                    "rank", "title", "start", "end", "duration_sec",
                    "hook_score", "hook_line", "verbatim_excerpt", "why_it_works",
                ],
            },
        }
    },
    "required": ["clips"],
}


def run_pre_live_pipeline(
    *,
    ep_num: int = 0,
    upload_to_drive: bool = True,
    requested_model: str | None = None,
    custom_query: str | None = None,
) -> int:
    cal = json.loads(live_tools.parse_season_calendar(ep_num))
    if not cal.get("ok"):
        log.error("Calendar error: %s", cal.get("error"))
        return 1
    ep = cal["episode"]

    log.info("Starting Lightweight Pre-Live Prep for Ep %02d: %s", ep["episode_num"], ep["title"])

    # 1. Deterministic OA paper search & PDF download (0 API calls)
    papers = fetch_verified_oa_papers(ep, target_count=3, custom_query=custom_query)
    if not papers:
        log.error("Could not download any verified open-access PDFs for Ep %02d.", ep["episode_num"])
        return 1

    # 2. Load voice + template + Ep01 benchmark locally (0 API calls)
    voice_md = _read_text_safe(BRAND_VOICE_PATH)
    ros_template = _read_text_safe(ROS_TEMPLATE_PATH)
    ep01_prompt = _read_text_safe(EP01_PROMPT_BENCHMARK)

    paper_summaries = [
        {
            "filename": p["filename"],
            "title": p.get("title", ""),
            "authors": p.get("authors", p.get("first_author", "")),
            "journal": p.get("journal", ""),
            "year": p.get("year", ""),
            "pmid": p.get("pmid", ""),
            "pmcid": p.get("pmcid", ""),
            "doi": p.get("doi", ""),
            "abstract": (p.get("abstract") or "")[:1800],
        }
        for p in papers
    ]

    user_prompt = (
        f"Draft `run_of_show_md` and `notebooklm_prompt_md` for Episode {ep['episode_num']:02d}.\n\n"
        f"## Episode Metadata\n```json\n{json.dumps(ep, indent=2)}\n```\n\n"
        f"## Verified Downloaded Open-Access Papers (USE ONLY THESE CITATIONS)\n"
        f"```json\n{json.dumps(paper_summaries, indent=2)}\n```\n\n"
        f"## Brand Voice Rules (`brand/about_me/voice.md`)\n{voice_md}\n\n"
        f"## Run-of-Show Template (`live/templates/run_of_show_template.md`)\n{ros_template}\n\n"
        f"## NotebookLM Prompt Benchmark (`live/ep01_protein/notebooklm_prep/NOTEBOOKLM_AUDIO_OVERVIEW_PROMPT.md`)\n{ep01_prompt}\n"
    )

    # 3. Single Gemini call (with automatic 503/429 fallback)
    generated, used_model = _gemini_generate_json(
        system_instruction=PRE_LIVE_SYSTEM,
        user_prompt=user_prompt,
        response_schema=PRE_LIVE_SCHEMA,
        requested_model=requested_model,
    )
    log.info("Drafted Run-of-Show + NotebookLM prompt in 1 API call using '%s'.", used_model)

    # 4. Stage bundle locally (0 API calls)
    stage_res = json.loads(
        live_tools.stage_notebooklm_bundle(
            episode_dir=ep["episode_dir"],
            episode_num=ep["episode_num"],
            run_of_show_md=generated["run_of_show_md"],
            notebooklm_prompt_md=generated["notebooklm_prompt_md"],
        )
    )
    if not stage_res.get("ok"):
        log.error("Failed to stage bundle: %s", stage_res)
        return 1

    # 5. Upload to Google Drive (0 API calls)
    drive_url = "(upload skipped via --no-upload)"
    if upload_to_drive:
        log.info("Uploading prep bundle to Google Drive...")
        up_res = json.loads(
            live_tools.upload_prep_to_gdrive(
                prep_dir=ep["prep_dir"],
                folder_name=ep["drive_folder_name"],
            )
        )
        if up_res.get("ok"):
            drive_url = up_res.get("folder_url") or up_res.get("drive_folder_url") or str(up_res)
        else:
            drive_url = f"Upload warning: {up_res.get('error', up_res)}"
            log.warning("%s", drive_url)

    # 6. Persist completion state
    state = _load_state()
    state["last_completed_episode"] = ep["episode_num"]
    state["last_completed_date"] = date.today().isoformat()
    state["last_iso_week"] = date.today().strftime("%G-W%V")
    state["last_model_used"] = used_model
    _save_state(state)

    print("\n=== Black Flag Sunday Pre-Live Prep Complete ===")
    print(f"Episode:         Ep {ep['episode_num']:02d} — {ep['title']} ({ep['date_display']})")
    print(f"Model Used:      {used_model} (1 API call)")
    print(f"Episode Folder:  {ep['episode_dir']}")
    print(f"Run-of-Show:     {ep['episode_dir']}/run_of_show.md")
    print(f"NotebookLM Dir:  {ep['prep_dir']}")
    print("Downloaded PDFs:")
    for p in papers:
        print(f"  - {p['filename']} ({p.get('journal', '')} {p.get('year', '')} · PMID {p.get('pmid') or 'N/A'})")
    print(f"Google Drive:    {drive_url}\n")
    return 0


async def cmd_pre_live(args: argparse.Namespace) -> int:
    cal = json.loads(live_tools.parse_season_calendar(args.ep))
    if not cal.get("ok"):
        log.error("Calendar error: %s", cal.get("error"))
        return 1
    ep = cal["episode"]

    if args.dry_run:
        api_status = "SET" if (os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY")) else "MISSING"
        gdrive_status = shutil.which("gdrive") or "NOT FOUND (local bundle only)"
        print("Black Flag Sunday Pre-Live Prep — Dry Run (Lightweight 1-Call Mode)")
        print(f"  Episode:        Ep {ep['episode_num']:02d} — {ep['title']} ({ep['date_display']})")
        print(f"  Track:          {ep['track']}")
        print(f"  Target Dir:     {ep['prep_dir']}")
        print(f"  Drive Folder:   YouTube Live/NotebookLM Prep/{ep['drive_folder_name']}")
        print(f"  Upload Enabled: {not args.no_upload}")
        print(f"  gdrive CLI:     {gdrive_status}")
        chain = _resolve_model_chain(args.model)
        print(f"  GEMINI_API_KEY: {api_status}")
        print(f"  Model:          {chain[0] if chain else 'sdk-default'}")
        print(f"  Model Chain:    {' -> '.join(chain)}")
        return 0

    return run_pre_live_pipeline(
        ep_num=args.ep,
        upload_to_drive=not args.no_upload,
        requested_model=args.model,
        custom_query=args.query,
    )


async def cmd_trigger(args: argparse.Namespace) -> int:
    target_weekday = DAY_MAP[args.day.lower()]
    if not (os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY")):
        log.error("GEMINI_API_KEY is not set in %s.", ROOT / ".env")
        return 1

    log.info(
        "Sunday Live Periodic Trigger armed (schedule: %s %02d:%02d local, poll=%ds, upload=%s, models=%s). Press Ctrl+C to stop.",
        args.day.upper(), args.hour, args.minute, args.poll_seconds, not args.no_upload,
        " -> ".join(_resolve_model_chain(args.model)),
    )

    while True:
        now = datetime.now()
        iso_week = now.strftime("%G-W%V")
        state = _load_state()

        should_fire = False
        if args.fire_now:
            should_fire = True
            log.info("TRIGGER (--fire-now): Firing Sunday Pre-Live Prep immediately.")
        elif (
            now.weekday() == target_weekday
            and (now.hour, now.minute) >= (args.hour, args.minute)
            and state.get("last_iso_week") != iso_week
        ):
            should_fire = True
            log.info("TRIGGER: Scheduled %s %02d:%02d reached for week %s.", args.day.upper(), args.hour, args.minute, iso_week)

        if should_fire:
            state["last_iso_week"] = iso_week
            state["last_triggered_at"] = now.isoformat(timespec="seconds")
            _save_state(state)
            code = run_pre_live_pipeline(
                ep_num=args.ep,
                upload_to_drive=not args.no_upload,
                requested_model=args.model,
            )
            if args.fire_now:
                return code

        await asyncio.sleep(args.poll_seconds)


async def cmd_post_live(args: argparse.Namespace) -> int:
    rec_path: Path | None = None
    if args.recording:
        rec_path = Path(args.recording).expanduser()
        if not rec_path.is_absolute():
            rec_path = (ROOT / rec_path).resolve()
        if not rec_path.exists():
            log.error("Recording file not found: %s", rec_path)
            return 1

    transcript_path: Path | None = None
    if args.transcript:
        transcript_path = Path(args.transcript).expanduser()
        if not transcript_path.is_absolute():
            transcript_path = (ROOT / transcript_path).resolve()
        if not transcript_path.exists():
            log.error("Transcript file not found: %s", transcript_path)
            return 1

    if not rec_path and not transcript_path:
        log.error("Provide a recording path (e.g. 01_raw_footage/live/ep01_protein.mp4) OR --transcript <path>.")
        return 2

    ep_num = args.ep or _detect_ep_from_path(str(rec_path or transcript_path))
    cal = json.loads(live_tools.parse_season_calendar(ep_num)) if ep_num > 0 else {"ok": False}

    if cal.get("ok"):
        ep = cal["episode"]
        episode_dir = ep["episode_dir"]
        episode_title = args.title or f"Ep {ep['episode_num']:02d}: {ep['title']}"
        ep_num = ep["episode_num"]
    else:
        slug = re.sub(r"[^a-z0-9]+", "_", (rec_path or transcript_path).stem.lower()).strip("_")
        episode_dir = f"live/{slug}"
        episode_title = args.title or (rec_path or transcript_path).stem

    rec_rel = str(rec_path.relative_to(ROOT)) if (rec_path and rec_path.is_relative_to(ROOT)) else (str(rec_path) if rec_path else "")
    tr_rel = str(transcript_path.relative_to(ROOT)) if (transcript_path and transcript_path.is_relative_to(ROOT)) else (str(transcript_path) if transcript_path else "")

    if args.dry_run:
        api_status = "SET" if (os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY")) else "MISSING"
        print("Black Flag Post-Live Podcast & Clip Miner — Dry Run (Lightweight 1-Call Mode)")
        print(f"  Episode:        Ep {ep_num:02d} — {episode_title}")
        print(f"  Episode Dir:    {episode_dir}")
        print(f"  Recording:      {rec_rel or '(none — transcript mode)'}")
        print(f"  Transcript:     {tr_rel or f'{episode_dir}/post_live/transcript.txt (will generate)'}")
        print(f"  Podcast Export: {bool(rec_rel and not args.skip_podcast)} (start={args.start or '0:00'}, end={args.end or 'EOF'})")
        print(f"  Update QA Log:  {not args.no_qa_log}")
        chain = _resolve_model_chain(args.model)
        print(f"  GEMINI_API_KEY: {api_status}")
        print(f"  Model:          {chain[0] if chain else 'sdk-default'}")
        print(f"  Model Chain:    {' -> '.join(chain)}")
        return 0

    post_dir = f"{episode_dir}/post_live"
    ros_path = ROOT / episode_dir / "run_of_show.md"
    podcast_mp3 = ""

    # 1. Podcast export (0 API calls)
    if rec_rel and not args.skip_podcast:
        log.info("Exporting normalized -16 LUFS podcast MP3...")
        pod_res = json.loads(
            live_tools.export_live_to_podcast(
                recording_path=rec_rel,
                title=episode_title,
                start_time=args.start or "",
                end_time=args.end or "",
            )
        )
        if pod_res.get("ok"):
            podcast_mp3 = pod_res.get("output_mp3", "")
        else:
            log.warning("Podcast export warning: %s", pod_res.get("error", pod_res))

    # 2. Whisper transcription (0 API calls)
    if not tr_rel:
        log.info("Transcribing recording with Whisper...")
        tr_res = json.loads(
            live_tools.transcribe_media(
                media_path=rec_rel,
                output_dir=post_dir,
                prompt_file=str(ros_path.relative_to(ROOT)) if ros_path.exists() else "",
            )
        )
        if not tr_res.get("ok"):
            log.error("Transcription failed: %s", tr_res)
            return 1
        tr_rel = tr_res.get("transcript_txt", f"{post_dir}/transcript.txt")

    transcript_full = _read_text_safe(ROOT / tr_rel if not Path(tr_rel).is_absolute() else Path(tr_rel))
    if not transcript_full.strip():
        log.error("Transcript is empty: %s", tr_rel)
        return 1

    # 3. Single Gemini call to mine 3-5 Short clip candidates
    voice_md = _read_text_safe(BRAND_VOICE_PATH)
    ros_md = _read_text_safe(ros_path)
    user_prompt = (
        f"Mine 3 to 5 ranked Short clip candidates for `{episode_title}`.\n\n"
        f"## Voice Rules\n{voice_md}\n\n"
        f"## Run-of-Show (if available)\n{ros_md[:6000]}\n\n"
        f"## Timestamped Transcript\n{transcript_full[:60000]}\n"
    )
    mined, used_model = _gemini_generate_json(
        system_instruction=POST_LIVE_SYSTEM,
        user_prompt=user_prompt,
        response_schema=POST_LIVE_SCHEMA,
        requested_model=args.model,
    )
    clips = mined.get("clips") or []
    log.info("Mined %d clip candidates in 1 API call using '%s'.", len(clips), used_model)

    # 4. Save clip candidates (0 API calls)
    save_res = json.loads(
        live_tools.save_clip_candidates(
            episode_dir=episode_dir,
            episode_title=episode_title,
            clips_json=json.dumps(clips),
            source_video=rec_rel,
            podcast_mp3=podcast_mp3,
            episode_num=ep_num,
            update_qa_log=not args.no_qa_log,
        )
    )
    if not save_res.get("ok"):
        log.error("Failed to save clip candidates: %s", save_res)
        return 1

    print("\n=== Black Flag Post-Live Pipeline Complete ===")
    print(f"Episode:      {episode_title}")
    print(f"Model Used:   {used_model} (1 API call)")
    print(f"Podcast MP3:  {podcast_mp3 or '(skipped)'}")
    print(f"Transcript:   {tr_rel}")
    print(f"Clips Saved:  {save_res.get('markdown_path', f'{post_dir}/CLIP_CANDIDATES.md')} ({len(clips)} clips)\n")
    return 0


# =============================================================================
# CLI Entry Point
# =============================================================================

def parse_args() -> argparse.Namespace:
    ap = argparse.ArgumentParser(
        description="Black Flag Performance — Lightweight Sunday Live / NotebookLM Prep & Post-Live Clip Miner."
    )
    sub = ap.add_subparsers(dest="command", required=True)

    # pre-live
    p_pre = sub.add_parser("pre-live", help="Pull week's OA study PDFs, compile Run-of-Show + NotebookLM prompt, upload to Drive.")
    p_pre.add_argument("--ep", type=int, default=0, help="Episode number (default: auto-detect next upcoming Tuesday episode).")
    p_pre.add_argument("--no-upload", action="store_true", help="Build local notebooklm_prep/ bundle without uploading to Google Drive.")
    p_pre.add_argument("--dry-run", action="store_true", help="Verify episode resolution and environment without calling Gemini.")
    p_pre.add_argument("--model", default=None, help="Preferred Gemini model (auto-falls back on 503/429; overrides BFP_LIVE_MODEL).")
    p_pre.add_argument("--query", default=None, help="Optional custom OpenAlex/Europe PMC paper search query.")

    # trigger
    p_trig = sub.add_parser("trigger", help="Run Sunday morning periodic trigger daemon.")
    p_trig.add_argument("--day", default="sun", choices=list(DAY_MAP.keys()), help="Day of week to trigger (default: sun).")
    p_trig.add_argument("--hour", type=int, default=8, help="Local hour (0-23) to trigger (default: 8).")
    p_trig.add_argument("--minute", type=int, default=0, help="Local minute (0-59) to trigger (default: 0).")
    p_trig.add_argument("--poll-seconds", type=int, default=60, help="Periodic trigger check interval in seconds (default: 60).")
    p_trig.add_argument("--ep", type=int, default=0, help="Optional fixed episode number (default: auto-detect next upcoming).")
    p_trig.add_argument("--no-upload", action="store_true", help="Skip Google Drive upload when triggered.")
    p_trig.add_argument("--fire-now", action="store_true", help="Fire the periodic trigger once immediately for testing.")
    p_trig.add_argument("--model", default=None, help="Preferred Gemini model (overrides BFP_LIVE_MODEL).")

    # post-live
    p_post = sub.add_parser("post-live", help="Export podcast MP3, transcribe stream, and mine 3-5 Short clip candidates.")
    p_post.add_argument("recording", nargs="?", default=None, help="Path to OBS recording (.mp4 / .mkv).")
    p_post.add_argument("--ep", type=int, default=0, help="Episode number (auto-detected from filename if omitted).")
    p_post.add_argument("--title", default=None, help="Override episode title for podcast ID3 tag & report.")
    p_post.add_argument("--start", default=None, help="Optional start trim timestamp for podcast MP3 (e.g. 02:58).")
    p_post.add_argument("--end", default=None, help="Optional end trim timestamp for podcast MP3 (e.g. 42:30).")
    p_post.add_argument("--skip-podcast", action="store_true", help="Skip tools/live_to_podcast.py export.")
    p_post.add_argument("--transcript", default=None, help="Use an existing timestamped transcript.txt and skip Whisper.")
    p_post.add_argument("--no-qa-log", action="store_true", help="Do not append mined clips to live/qa_and_shorts_log.md.")
    p_post.add_argument("--dry-run", action="store_true", help="Verify paths and episode resolution without executing.")
    p_post.add_argument("--model", default=None, help="Preferred Gemini model (auto-falls back on 503/429; overrides BFP_LIVE_MODEL).")

    return ap.parse_args()


def main() -> None:
    _load_env()
    args = parse_args()
    try:
        if args.command == "pre-live":
            code = asyncio.run(cmd_pre_live(args))
        elif args.command == "trigger":
            code = asyncio.run(cmd_trigger(args))
        elif args.command == "post-live":
            code = asyncio.run(cmd_post_live(args))
        else:
            code = 2
    except KeyboardInterrupt:
        log.info("Stopped by user.")
        code = 130
    except Exception as exc:
        log.error("Fatal error: %s", exc)
        code = 1
    sys.exit(code)


if __name__ == "__main__":
    main()
