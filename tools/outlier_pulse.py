#!/usr/bin/env python3
"""
Scheduled Competitor Outlier Pulse for Black Flag Performance.

Reads competitor channels & reel links from `brand/about_me/competitors.md`,
fetches recent uploads via `tools/yt.py` (YouTube Data API v3 when YOUTUBE_API_KEY
is set in `tools/.env`, with automatic zero-key `yt-dlp` fallback) and processes
any Instagram/TikTok reel URLs via `tools/reel_fetch.py`.

Scores outliers against each channel's 90-day median view count, extracts opening
hook structures from transcripts/titles, tags Black Flag Performance content pillars,
and writes clean Markdown + JSON digests into `research/`:
  - research/outlier_pulse.md                 (rolling log, newest on top, last 14 runs)
  - research/outlier_pulse/latest.md          (latest run standalone digest)
  - research/outlier_pulse/latest.json        (latest run structured JSON)
  - research/outlier_pulse/pulse_YYYY-MM-DD.md
  - research/outlier_pulse/pulse_YYYY-MM-DD.json

Usage:
  python3 tools/outlier_pulse.py [--days 7] [--window-days 90] [--min-outlier 1.5]
                                 [--min-views 25000] [--top-hooks 8] [--all-recent]
                                 [--no-transcripts] [--include-discovery]
"""

from __future__ import annotations

import argparse
import json
import os
import re
import statistics
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

# Honor environment CA bundle (e.g. SSL_CERT_FILE / REQUESTS_CA_BUNDLE) for yt_dlp
try:
    import certifi  # type: ignore

    _env_ca = os.environ.get("SSL_CERT_FILE") or os.environ.get("REQUESTS_CA_BUNDLE")
    if _env_ca and os.path.exists(_env_ca):
        certifi.where = lambda _p=_env_ca: _p  # type: ignore
except ImportError:
    pass

try:
    import yt_dlp  # type: ignore
except ImportError:
    yt_dlp = None  # type: ignore

ROOT = Path(__file__).resolve().parent.parent
TOOLS_DIR = ROOT / "tools"
BRAND_DIR = ROOT / "brand" / "about_me"
COMPETITORS_MD = BRAND_DIR / "competitors.md"
RESEARCH_DIR = ROOT / "research"
PULSE_DIR = RESEARCH_DIR / "outlier_pulse"
ROLLING_MD = RESEARCH_DIR / "outlier_pulse.md"
MAX_ROLLING_RUNS = 14

# Default discovery keywords derived from brand/about_me/who_i_am.md
DEFAULT_DISCOVERY_KEYWORDS = [
    "protein myth science",
    "creatine research",
    "vo2 max longevity",
    "sleep muscle recovery study",
    "youth athlete nutrition",
]

# Black Flag Performance content pillars for auto-tagging
PILLAR_KEYWORDS: dict[str, list[str]] = {
    "Nutrition Myths": [
        "protein", "creatine", "supplement", "fasting", "carb", "fat", "calorie",
        "diet", "meal", "caffeine", "electrolyte", "hydration", "breakfast",
        "omega", "vitamin", "magnesium", "collagen", "whey", "sugar", "gut",
    ],
    "Training Science": [
        "hypertrophy", "muscle", "strength", "sets", "reps", "volume", "squat",
        "deadlift", "bench", "warm-up", "warmup", "mobility", "cardio", "zone 2",
        "hiit", "rucking", "walking", "vbt", "velocity", "sprint", "power",
        "tendon", "injury", "lifting", "workout", "training", "exercise",
    ],
    "Recovery & Sleep": [
        "sleep", "recovery", "hrv", "stress", "cortisol", "sauna", "cold plunge",
        "ice bath", "deload", "fatigue", "nervous system", "rest", "nap",
        "circadian", "melatonin", "overtraining",
    ],
    "Longevity Biomarkers": [
        "longevity", "lifespan", "healthspan", "vo2", "bloodwork", "apob",
        "cholesterol", "glucose", "insulin", "aging", "after 40", "after 50",
        "biomarker", "heart", "cancer", "dementia", "alzheimer", "brain",
    ],
}

HOOK_PATTERNS: list[tuple[str, list[str]]] = [
    ("Myth-Busting / Contrarian", [
        r"\bmyth\b", r"\blie\b", r"\bwrong\b", r"\bstop\b", r"\bdon'?t\b",
        r"\bnot enough\b", r"\btruth\b", r"\bactually\b", r"\bbullshit\b",
        r"\bfake\b", r"\boverrated\b", r"\bwaste\b", r"\bdebunk",
    ]),
    ("Scare / Mistake Alert", [
        r"\bmistake\b", r"\bruin", r"\bkill", r"\bdanger", r"\bwarning\b",
        r"\bharm", r"\bworst\b", r"\bdestroy", r"\brisk\b", r"\bnever\b",
        r"\bcause[sd]?\b", r"\bloss\b",
    ]),
    ("Data / Study Anchor", [
        r"\bstudy\b", r"\bstudies\b", r"\bresearch\b", r"\bscience\b",
        r"\bmeta-?analysis\b", r"\btrial\b", r"\bdata\b", r"\bproven\b",
        r"\bevidence\b", r"\bpubmed\b", r"\bprofessor\b", r"\bdr\.?\b",
    ]),
    ("Question / Curiosity Gap", [
        r"\?", r"^(?:how|why|what|can|does|do|is|are|should|will)\b",
    ]),
    ("Numbered Framework", [
        r"\b\d+\s+(?:steps?|ways?|rules?|tips?|mistakes?|signs?|reasons?|habits?|pillars?|exercises?|things?)\b",
    ]),
]


def has_youtube_api_key() -> bool:
    if os.environ.get("YOUTUBE_API_KEY"):
        return True
    env_file = TOOLS_DIR / ".env"
    if env_file.exists():
        for line in env_file.read_text(encoding="utf-8", errors="ignore").splitlines():
            s = line.strip()
            if s.startswith("YOUTUBE_API_KEY=") and s.split("=", 1)[1].strip().strip("\"'"):
                return True
    return False


def run_cmd(cmd: list[str], timeout: int = 120) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        cmd,
        cwd=str(ROOT),
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
    )


def parse_competitors(path: Path) -> dict[str, Any]:
    """Extract YouTube handles/channel IDs, reference video IDs, and Reel/TikTok URLs."""
    if not path.exists():
        return {"channels": [], "video_seeds": [], "reel_urls": []}

    text = path.read_text(encoding="utf-8", errors="ignore")
    channels: list[dict[str, str]] = []
    seen_handles: set[str] = set()
    video_seeds: list[dict[str, str]] = []
    reel_urls: list[str] = []
    seen_reels: set[str] = set()

    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or line.startswith(">"):
            continue

        # Extract display name from bold markdown if present: **Name (...)**:
        bold = re.search(r"\*\*([^*]+)\*\*", line)
        label = bold.group(1).strip() if bold else ""
        # Strip inline handle from label if repeated
        clean_label = re.sub(r"\s*\(`?@[\w.-]+`?\)", "", label).strip()

        # 1. Explicit @handle or UC channel ID
        handles = re.findall(r"@([\w.-]+)", line)
        uc_ids = re.findall(r"\b(UC[\w-]{22})\b", line)

        found_channel_in_line = False
        for h in handles:
            key = f"@{h}".lower()
            if key not in seen_handles:
                seen_handles.add(key)
                channels.append({
                    "handle": f"@{h}",
                    "label": clean_label or f"@{h}",
                    "source_line": line,
                })
                found_channel_in_line = True

        for cid in uc_ids:
            key = cid.lower()
            if key not in seen_handles:
                seen_handles.add(key)
                channels.append({
                    "handle": cid,
                    "label": clean_label or cid,
                    "source_line": line,
                })
                found_channel_in_line = True

        # 2. If a numbered benchmark line has YouTube video/shorts URLs but no @handle,
        # record the first video URL as a seed so we can resolve its channel automatically.
        if not found_channel_in_line:
            yt_vid = re.search(
                r"https?://(?:www\.)?(?:youtube\.com/(?:watch\?v=|shorts/)|youtu\.be/)([\w-]{11})",
                line,
            )
            if yt_vid:
                video_seeds.append({
                    "video_id": yt_vid.group(1),
                    "label": clean_label or yt_vid.group(1),
                    "source_line": line,
                })

        # 3. Instagram / TikTok reel URLs
        for m in re.finditer(
            r"https?://(?:www\.)?(?:instagram\.com/(?:reel|p)/[\w-]+/?|tiktok\.com/@[\w.-]+/video/\d+|vm\.tiktok\.com/[\w-]+/?)",
            line,
        ):
            url = m.group(0).split("?")[0]
            if url not in seen_reels:
                seen_reels.add(url)
                reel_urls.append(url)

    return {
        "channels": channels,
        "video_seeds": video_seeds,
        "reel_urls": reel_urls,
    }


class _SilentLogger:
    def debug(self, msg: str) -> None:
        pass

    def warning(self, msg: str) -> None:
        pass

    def error(self, msg: str) -> None:
        pass


def _ydl_extract(url: str, extra_opts: dict[str, Any] | None = None) -> dict[str, Any] | None:
    """Run yt_dlp.YoutubeDL in-process (fast + honors env SSL_CERT_FILE)."""
    if yt_dlp is None:
        return None
    opts: dict[str, Any] = {
        "quiet": True,
        "no_warnings": True,
        "noprogress": True,
        "ignoreerrors": True,
        "socket_timeout": 25,
        "logger": _SilentLogger(),
    }
    if extra_opts:
        opts.update(extra_opts)
    try:
        with yt_dlp.YoutubeDL(opts) as ydl:
            return ydl.extract_info(url, download=False)
    except Exception:
        return None


def resolve_seed_channel_via_ytdlp(video_id: str) -> str | None:
    """Resolve a YouTube video ID to its channel @handle or channel_id via yt-dlp."""
    info = _ydl_extract(f"https://www.youtube.com/watch?v={video_id}")
    if not info:
        return None
    uploader_id = info.get("uploader_id") or ""
    if uploader_id.startswith("@"):
        return uploader_id
    return info.get("channel_id") or None


def fetch_channel_via_yt_api(handle: str, window_days: int) -> dict[str, Any] | None:
    """Fetch channel uploads using tools/yt.py channel --json (YouTube Data API v3)."""
    p = run_cmd(
        [sys.executable, str(TOOLS_DIR / "yt.py"), "channel", handle, "--days", str(window_days), "--json"],
        timeout=90,
    )
    if p.returncode != 0:
        return None
    try:
        data = json.loads(p.stdout)
        data["fetch_method"] = "yt.py (YouTube Data API v3)"
        return data
    except json.JSONDecodeError:
        return None


def _parse_ytdlp_date(entry: dict[str, Any]) -> datetime | None:
    ts = entry.get("timestamp") or entry.get("release_timestamp")
    if ts:
        try:
            return datetime.fromtimestamp(float(ts), tz=timezone.utc)
        except (ValueError, TypeError, OSError):
            pass
    ud = entry.get("upload_date")
    if ud and len(str(ud)) == 8:
        try:
            return datetime.strptime(str(ud), "%Y%m%d").replace(tzinfo=timezone.utc)
        except ValueError:
            pass
    return None


def _fetch_ytdlp_tab(channel_url: str, max_items: int = 35) -> tuple[str, list[dict[str, Any]]]:
    """Fetch flat-playlist metadata for a single channel tab (/videos or /shorts)."""
    data = _ydl_extract(channel_url, {"extract_flat": True, "playlistend": max_items})
    if not data:
        return "", []
    ch_name = data.get("channel") or data.get("uploader") or data.get("title") or ""
    ch_id = data.get("channel_id") or ""
    entries = data.get("entries") or []
    out: list[dict[str, Any]] = []
    for e in entries:
        if not isinstance(e, dict):
            continue
        vid = e.get("id")
        if not vid or len(str(vid)) != 11:
            continue
        views = e.get("view_count")
        dur = e.get("duration") or 0
        out.append({
            "id": vid,
            "title": e.get("title") or "",
            "channel": ch_name,
            "channelId": ch_id,
            "views": int(views) if views is not None else 0,
            "duration": int(dur) if dur else 0,
            "url": f"https://youtu.be/{vid}",
            "is_short_tab": "/shorts" in channel_url,
            "published_dt": _parse_ytdlp_date(e),
        })
    return ch_name, out


def _enrich_video_date_ytdlp(video_id: str) -> dict[str, Any] | None:
    """Fetch exact publish date & stats for one video via yt-dlp when flat-playlist omits timestamp."""
    info = _ydl_extract(f"https://www.youtube.com/watch?v={video_id}")
    if not info:
        return None
    dt = _parse_ytdlp_date(info)
    return {
        "published_dt": dt,
        "views": int(info.get("view_count") or 0),
        "likes": int(info.get("like_count") or 0),
        "comments": int(info.get("comment_count") or 0),
        "duration": int(info.get("duration") or 0),
        "description": info.get("description") or "",
        "subs": int(info.get("channel_follower_count") or 0),
    }


def fetch_channel_via_ytdlp(handle: str, label: str, days: int, window_days: int) -> dict[str, Any] | None:
    """Zero-API-key fallback using yt-dlp on /videos and /shorts tabs."""
    if handle.startswith("UC"):
        base = f"https://www.youtube.com/channel/{handle}"
    else:
        clean = handle if handle.startswith("@") else f"@{handle}"
        base = f"https://www.youtube.com/{clean}"

    ch_name_v, vids_long = _fetch_ytdlp_tab(f"{base}/videos", max_items=30)
    ch_name_s, vids_short = _fetch_ytdlp_tab(f"{base}/shorts", max_items=30)
    ch_name = ch_name_v or ch_name_s or label

    # Deduplicate by video ID while preserving tab order (newest first per tab)
    combined: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    for v in vids_long + vids_short:
        if v["id"] not in seen_ids:
            seen_ids.add(v["id"])
            combined.append(v)

    if not combined:
        return None

    # Compute baseline median across the fetched recent catalog (up to 60 recent uploads)
    view_counts = [v["views"] for v in combined if v["views"] > 0]
    med = statistics.median(view_counts) if view_counts else 0

    # Flat-playlist often omits exact publish dates; inspect the top N newest from each tab
    # until we pass the lookback cutoff so we only enrich recent uploads.
    cutoff = datetime.now(timezone.utc) - timedelta(days=days)
    recent_candidates: list[dict[str, Any]] = []
    subs = 0

    for tab_list in (vids_long[:8], vids_short[:8]):
        older_streak = 0
        for item in tab_list:
            dt = item.get("published_dt")
            extra: dict[str, Any] | None = None
            if dt is None:
                extra = _enrich_video_date_ytdlp(item["id"])
                if extra:
                    dt = extra.get("published_dt")
                    if extra.get("views"):
                        item["views"] = extra["views"]
                    if extra.get("duration"):
                        item["duration"] = extra["duration"]
                    item["likes"] = extra.get("likes", 0)
                    item["comments"] = extra.get("comments", 0)
                    item["description"] = extra.get("description", "")
                    if extra.get("subs") and not subs:
                        subs = extra["subs"]
            if dt is None:
                continue
            item["published"] = dt.strftime("%Y-%m-%dT%H:%M:%SZ")
            item["published_dt"] = dt
            if dt >= cutoff:
                older_streak = 0
                recent_candidates.append(item)
            else:
                older_streak += 1
                if older_streak >= 2:
                    break

    # Deduplicate enriched recent uploads
    final_uploads: list[dict[str, Any]] = []
    seen_recent: set[str] = set()
    for v in recent_candidates:
        if v["id"] in seen_recent:
            continue
        seen_recent.add(v["id"])
        v["outlier"] = round(v["views"] / med, 2) if med else None
        v.pop("published_dt", None)
        final_uploads.append(v)

    return {
        "channel": ch_name,
        "id": combined[0].get("channelId") or handle,
        "handle": handle,
        "subs": subs,
        "window_days": window_days,
        "median_views_in_window": med,
        "baseline_sample_size": len(view_counts),
        "uploads": final_uploads,
        "fetch_method": "yt-dlp fallback (no YOUTUBE_API_KEY)",
    }


def fetch_discovery_via_yt_api(keywords: list[str], days: int) -> list[dict[str, Any]]:
    """Run tools/yt.py search for niche keywords (only when YOUTUBE_API_KEY is available)."""
    found: list[dict[str, Any]] = []
    seen: set[str] = set()
    for kw in keywords[:5]:
        p = run_cmd(
            [sys.executable, str(TOOLS_DIR / "yt.py"), "search", kw, "--days", str(days), "--max", "10", "--json"],
            timeout=60,
        )
        if p.returncode != 0:
            continue
        try:
            items = json.loads(p.stdout)
        except json.JSONDecodeError:
            continue
        for v in items:
            if v.get("id") in seen:
                continue
            vps = v.get("views_per_sub") or 0
            if vps >= 1.0 or (v.get("views") or 0) >= 25000:
                seen.add(v["id"])
                v["discovery_keyword"] = kw
                v["is_new_channel"] = True
                found.append(v)
    found.sort(key=lambda x: x.get("views_per_sub") or 0, reverse=True)
    return found[:10]


def fetch_reel_via_reel_fetch(url: str) -> dict[str, Any] | None:
    """Invoke tools/reel_fetch.py on an Instagram/TikTok reel URL and read its meta.json."""
    p = run_cmd([sys.executable, str(TOOLS_DIR / "reel_fetch.py"), url], timeout=120)
    if p.returncode != 0:
        return {"url": url, "error": (p.stdout + "\n" + p.stderr).strip()[-300:]}
    m = re.search(r"OK\s+(\S+)\s+->\s+(.+?)\s+likes=", p.stdout)
    if not m:
        return {"url": url, "error": p.stdout.strip()[-300:] or "Unexpected reel_fetch output"}
    reel_dir = Path(m.group(2).strip())
    meta_file = reel_dir / "meta.json"
    if not meta_file.exists():
        return {"url": url, "error": "meta.json missing after reel_fetch"}
    meta = json.loads(meta_file.read_text(encoding="utf-8"))
    meta["local_dir"] = str(reel_dir)
    return meta


def _parse_vtt_file(path: Path, chunk: int = 10) -> str:
    lines: list[tuple[float, str]] = []
    seen: set[str] = set()
    for block in path.read_text(encoding="utf-8", errors="ignore").split("\n\n"):
        m = re.search(r"(\d+):(\d+):([\d.]+) -->", block)
        if not m:
            continue
        t = int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3))
        for raw in block.split("\n")[1:]:
            txt = re.sub(r"<[^>]+>", "", raw).strip()
            if not txt or "-->" in txt or txt in seen:
                continue
            seen.add(txt)
            lines.append((t, txt))
    out: list[str] = []
    buf: list[str] = []
    start = 0.0
    for t, txt in lines:
        if not buf:
            start = t
        buf.append(txt)
        if t - start >= chunk:
            s = int(start)
            out.append(f"[{s // 60}:{s % 60:02d}] " + " ".join(buf))
            buf = []
    if buf:
        s = int(start)
        out.append(f"[{s // 60}:{s % 60:02d}] " + " ".join(buf))
    return "\n".join(out)


def extract_transcript_hook(video_id: str) -> str:
    """Pull opening ~15-20s transcript via yt_dlp captions (cached in research/<id>/transcript_en.txt)."""
    vid_dir = RESEARCH_DIR / video_id
    cache_file = vid_dir / "transcript_en.txt"
    text = ""
    if cache_file.exists():
        text = cache_file.read_text(encoding="utf-8", errors="ignore")
    elif yt_dlp is not None:
        vid_dir.mkdir(parents=True, exist_ok=True)
        # Check if a .vtt was already downloaded from an earlier partial run
        vtts = sorted(vid_dir.glob("subs*.vtt"), key=lambda p: ("orig" not in p.name, len(p.name)))
        if not vtts:
            for lang in ("en-orig", "en"):
                opts = {
                    "quiet": True,
                    "no_warnings": True,
                    "noprogress": True,
                    "ignoreerrors": True,
                    "skip_download": True,
                    "writesubtitles": True,
                    "writeautomaticsub": True,
                    "subtitleslangs": [lang],
                    "subtitlesformat": "vtt",
                    "outtmpl": str(vid_dir / "subs.%(ext)s"),
                    "socket_timeout": 25,
                    "logger": _SilentLogger(),
                }
                try:
                    with yt_dlp.YoutubeDL(opts) as ydl:
                        ydl.download([f"https://www.youtube.com/watch?v={video_id}"])
                except Exception:
                    pass
                vtts = sorted(vid_dir.glob("subs*.vtt"), key=lambda p: ("orig" not in p.name, len(p.name)))
                if vtts:
                    break
        if vtts:
            text = _parse_vtt_file(vtts[0])
            cache_file.write_text(text, encoding="utf-8")
    else:
        p = run_cmd([sys.executable, str(TOOLS_DIR / "yt.py"), "transcript", video_id], timeout=90)
        if p.returncode == 0 and p.stdout.strip():
            text = p.stdout.strip()
        elif cache_file.exists():
            text = cache_file.read_text(encoding="utf-8", errors="ignore")

    if not text.strip():
        return ""

    # Grab the first 2 timestamped chunks (~0:00 to 0:20) and clean up
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    opening_chunks = lines[:2]
    joined = " ".join(re.sub(r"^\[\d+:\d{2}\]\s*", "", ln) for ln in opening_chunks)
    joined = re.sub(r"\s+", " ", joined).strip()
    if len(joined) > 280:
        joined = joined[:277].rsplit(" ", 1)[0] + "..."
    return joined


def classify_hook_structure(title: str, opening_transcript: str = "") -> dict[str, Any]:
    """Classify the hook archetype, format, and Black Flag Performance pillar match."""
    combined = f"{title} {opening_transcript}".lower()
    matched_archetypes: list[str] = []
    for name, patterns in HOOK_PATTERNS:
        if any(re.search(pat, combined, re.IGNORECASE) for pat in patterns):
            matched_archetypes.append(name)

    primary_archetype = matched_archetypes[0] if matched_archetypes else "Direct Value / Explainer"

    # Map to Black Flag Performance content pillars
    pillar_scores: list[tuple[int, str]] = []
    for pillar, kws in PILLAR_KEYWORDS.items():
        score = sum(1 for kw in kws if kw in combined)
        if score > 0:
            pillar_scores.append((score, pillar))
    pillar_scores.sort(reverse=True)
    pillars = [p for _, p in pillar_scores[:2]] or ["General Performance"]

    # Audience track hint
    if any(w in combined for w in ("youth", "kid", "teen", "child", "parent", "school", "high school")):
        track = "Youth Parents"
    elif any(w in combined for w in ("coach", "vbt", "velocity", "cscs", "athlete", "team", "pe ")):
        track = "Coach / PE"
    else:
        track = "Adult Lifters (25–45)"

    return {
        "archetype": primary_archetype,
        "secondary_signals": matched_archetypes[1:],
        "pillars": pillars,
        "track": track,
        "opening_hook": opening_transcript,
    }


def fmt_dur(seconds: int | None) -> str:
    if not seconds:
        return "—"
    s = int(seconds)
    return f"{s // 60}:{s % 60:02d}"


def age_label(published_iso: str, now: datetime) -> str:
    try:
        dt = datetime.fromisoformat(published_iso.replace("Z", "+00:00"))
        delta = now - dt
        hours = int(delta.total_seconds() // 3600)
        if hours < 24:
            return f"{max(hours, 1)}h ago"
        return f"{delta.days}d ago"
    except Exception:
        return published_iso[:10] if published_iso else "—"


def render_markdown_digest(payload: dict[str, Any]) -> str:
    run_date = payload["run_date"]
    run_ts = payload["run_timestamp_local"]
    cfg = payload["config"]
    outliers = payload["outliers"]
    channels = payload["channels"]
    reels = payload["reels"]
    discovery = payload["discovery"]
    warnings = payload["warnings"]

    lines: list[str] = [
        f"# Competitor Outlier Pulse — {run_date}",
        "",
        f"> **Generated:** {run_ts} | **Lookback:** Last {cfg['days']} days | **Baseline:** {cfg['window_days']}-day median | **Data Source:** {payload['data_source']}",
        f"> **Thresholds:** ≥ {cfg['min_outlier']}× channel median OR ≥ {cfg['min_views']:,} views"
        + (" *(All-recent mode)*" if cfg["all_recent"] else ""),
        "",
    ]

    if warnings:
        lines.append("## Notices")
        for w in warnings:
            lines.append(f"- {w}")
        lines.append("")

    # Top Outliers Table
    lines.append(f"## Top Outliers ({len(outliers)} found)")
    if not outliers:
        lines.append("_No competitor uploads crossed the outlier threshold in this window._")
        lines.append("")
    else:
        lines.append("| # | Outlier × | Views | Format | Channel | Title | Age | Hook Archetype | Pillar |")
        lines.append("|---|---|---|---|---|---|---|---|---|")
        for idx, v in enumerate(outliers, 1):
            ox = f"**{v['outlier']}×**" if v.get("outlier") is not None else "—"
            fmt = "Short" if (v.get("duration") or 0) <= 180 else f"Long ({fmt_dur(v.get('duration'))})"
            title_clean = v["title"].replace("|", "\\|")
            hook = v.get("hook_analysis", {})
            arch = hook.get("archetype", "—")
            pillar = ", ".join(hook.get("pillars", [])) or "—"
            lines.append(
                f"| {idx} | {ox} | {v['views']:,} | {fmt} | {v['channel']} | [{title_clean}]({v['url']}) | {v['age']} | {arch} | {pillar} |"
            )
        lines.append("")

        # Hook Structure Breakdown for top items
        lines.append("## Extracted Hook Structures")
        for idx, v in enumerate(outliers[: cfg["top_hooks"]], 1):
            hook = v.get("hook_analysis", {})
            ox = f"{v['outlier']}×" if v.get("outlier") is not None else "—"
            lines.append(f"### {idx}. {v['title']} ({v['channel']} · {v['views']:,} views · {ox})")
            lines.append(f"- **Link:** {v['url']}")
            lines.append(f"- **Hook Archetype:** {hook.get('archetype', '—')}" + (
                f" (+ {', '.join(hook['secondary_signals'])})" if hook.get("secondary_signals") else ""
            ))
            lines.append(f"- **BFP Pillar / Track:** {', '.join(hook.get('pillars', []))} · {hook.get('track', '—')}")
            if hook.get("opening_hook"):
                lines.append(f"- **Opening Lines (0–20s):** \"{hook['opening_hook']}\"")
            else:
                lines.append("- **Opening Lines (0–20s):** _(Transcript unavailable — evaluate from title framing)_")
            lines.append("")

    # Channel Baselines Summary
    lines.append("## Channel Watch List Summary")
    lines.append("| Channel | Handle | Median Views | Recent Uploads Checked | Outliers | Method |")
    lines.append("|---|---|---|---|---|---|")
    for ch in channels:
        med_str = f"{int(ch['median_views']):,}" if ch.get("median_views") else "—"
        lines.append(
            f"| {ch['channel']} | `{ch['handle']}` | {med_str} | {ch['recent_count']} | {ch['outlier_count']} | {ch['fetch_method']} |"
        )
    lines.append("")

    # Discovery (if enabled)
    if discovery:
        lines.append("## Niche Discovery (New Channels)")
        lines.append("| Views/Subs | Views | Channel | Title | Keyword |")
        lines.append("|---|---|---|---|---|")
        for d in discovery:
            vps = f"{d.get('views_per_sub')}×" if d.get("views_per_sub") is not None else "—"
            t = d["title"].replace("|", "\\|")
            lines.append(f"| {vps} | {d['views']:,} | {d['channel']} *(new)* | [{t}]({d['url']}) | `{d.get('discovery_keyword', '')}` |")
        lines.append("")

    # Reels (if any in competitors.md)
    if reels:
        lines.append("## Tracked Reels / TikToks (`reel_fetch.py`)")
        for r in reels:
            if r.get("error"):
                lines.append(f"- {r['url']} — _Fetch failed: {r['error']}_")
            else:
                desc = (r.get("description") or "").replace("\n", " ")[:140]
                lines.append(
                    f"- **{r.get('uploader') or r.get('channel') or 'Unknown'}** ({r.get('view_count') or 0:,} views, {r.get('like_count') or 0:,} likes) — {r['url']} — _{desc}_"
                )
        lines.append("")

    return "\n".join(lines).strip() + "\n"


def update_rolling_markdown(new_section: str, run_date: str) -> None:
    """Prepend newest run to research/outlier_pulse.md and keep the last 14 runs."""
    header = "# Black Flag Performance — Competitor Outlier Pulse Log\n\n"
    sep = "\n---\n\n"
    existing_blocks: list[str] = []

    if ROLLING_MD.exists():
        raw = ROLLING_MD.read_text(encoding="utf-8", errors="ignore")
        body = raw[len(header):] if raw.startswith(header) else raw
        for blk in body.split("\n---\n"):
            b = blk.strip()
            if not b:
                continue
            # Replace an earlier run from the same date to keep one clean entry per day
            if b.startswith(f"# Competitor Outlier Pulse — {run_date}"):
                continue
            existing_blocks.append(b)

    all_blocks = [new_section.strip()] + existing_blocks[: MAX_ROLLING_RUNS - 1]
    ROLLING_MD.write_text(header + sep.join(all_blocks) + "\n", encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(description="Run Scheduled Competitor Outlier Pulse.")
    parser.add_argument("--days", type=int, default=7, help="Lookback window for recent uploads (default: 7)")
    parser.add_argument("--window-days", type=int, default=90, help="Baseline window for channel median (default: 90)")
    parser.add_argument("--min-outlier", type=float, default=1.5, help="Minimum outlier multiplier (default: 1.5)")
    parser.add_argument("--min-views", type=int, default=25000, help="Minimum view count to qualify as outlier (default: 25000)")
    parser.add_argument("--top-hooks", type=int, default=8, help="Extract transcript hooks for top N outliers (default: 8)")
    parser.add_argument("--all-recent", action="store_true", help="Include all recent uploads regardless of outlier score")
    parser.add_argument("--no-transcripts", action="store_true", help="Skip transcript extraction (faster)")
    parser.add_argument("--include-discovery", action="store_true", help="Run YouTube keyword discovery (requires YOUTUBE_API_KEY)")
    parser.add_argument("--competitors", type=str, default=str(COMPETITORS_MD), help="Path to competitors.md")
    args = parser.parse_args()

    now_utc = datetime.now(timezone.utc)
    now_local = datetime.now().astimezone()
    run_date = now_local.strftime("%Y-%m-%d")

    PULSE_DIR.mkdir(parents=True, exist_ok=True)
    comp_path = Path(args.competitors)
    parsed = parse_competitors(comp_path)

    channels_to_check = list(parsed["channels"])
    seen_handles = {c["handle"].lower() for c in channels_to_check}
    warnings: list[str] = []

    # Resolve any video-seed benchmark channels that didn't list an @handle
    for seed in parsed["video_seeds"]:
        resolved = resolve_seed_channel_via_ytdlp(seed["video_id"])
        if resolved and resolved.lower() not in seen_handles:
            seen_handles.add(resolved.lower())
            channels_to_check.append({
                "handle": resolved,
                "label": seed["label"],
                "source_line": seed["source_line"],
            })

    api_available = has_youtube_api_key()
    if not api_available:
        warnings.append(
            "YOUTUBE_API_KEY not found in `tools/.env` — ran automatically with zero-key `yt-dlp` fallback. "
            "Add `YOUTUBE_API_KEY` to `tools/.env` (see `tools/YT_API_KEY_SETUP.md`) to enable full 90-day API baselines & keyword discovery."
        )

    cutoff = now_utc - timedelta(days=args.days)
    all_outliers: list[dict[str, Any]] = []
    channel_summaries: list[dict[str, Any]] = []
    methods_used: set[str] = set()

    for ch_cfg in channels_to_check:
        handle = ch_cfg["handle"]
        label = ch_cfg["label"]
        data = None
        if api_available:
            data = fetch_channel_via_yt_api(handle, args.window_days)
            if data is None:
                warnings.append(f"`yt.py channel {handle}` failed or hit quota — fell back to `yt-dlp`.")
        if data is None:
            data = fetch_channel_via_ytdlp(handle, label, args.days, args.window_days)

        if data is None:
            warnings.append(f"Could not fetch channel `{handle}` ({label}).")
            channel_summaries.append({
                "channel": label,
                "handle": handle,
                "median_views": 0,
                "recent_count": 0,
                "outlier_count": 0,
                "fetch_method": "failed",
            })
            continue

        methods_used.add(data.get("fetch_method", "unknown"))
        med = data.get("median_views_in_window") or 0
        recent_uploads: list[dict[str, Any]] = []
        ch_outlier_count = 0

        for v in data.get("uploads", []):
            pub = v.get("published") or ""
            try:
                dt = datetime.fromisoformat(pub.replace("Z", "+00:00"))
            except Exception:
                continue
            if dt < cutoff:
                continue
            recent_uploads.append(v)
            ox = v.get("outlier")
            is_outlier = (
                args.all_recent
                or (ox is not None and ox >= args.min_outlier)
                or (v.get("views", 0) >= args.min_views)
            )
            if is_outlier:
                ch_outlier_count += 1
                all_outliers.append({
                    "id": v["id"],
                    "title": v["title"],
                    "channel": data.get("channel") or label,
                    "handle": handle,
                    "views": v.get("views", 0),
                    "likes": v.get("likes", 0),
                    "comments": v.get("comments", 0),
                    "duration": v.get("duration", 0),
                    "published": pub,
                    "age": age_label(pub, now_utc),
                    "channel_median": med,
                    "outlier": ox,
                    "url": v.get("url") or f"https://youtu.be/{v['id']}",
                })

        channel_summaries.append({
            "channel": data.get("channel") or label,
            "handle": handle,
            "subs": data.get("subs", 0),
            "median_views": med,
            "recent_count": len(recent_uploads),
            "outlier_count": ch_outlier_count,
            "fetch_method": data.get("fetch_method", "unknown"),
        })

    # Rank outliers by multiplier first, then views
    all_outliers.sort(key=lambda x: ((x.get("outlier") or 0.0), x.get("views") or 0), reverse=True)

    # Extract hook structures (pulling transcripts for top N outliers)
    for idx, v in enumerate(all_outliers):
        opening = ""
        if not args.no_transcripts and idx < args.top_hooks:
            opening = extract_transcript_hook(v["id"])
        v["hook_analysis"] = classify_hook_structure(v["title"], opening)

    # Optional niche discovery via yt.py search
    discovery: list[dict[str, Any]] = []
    if args.include_discovery and api_available:
        discovery = fetch_discovery_via_yt_api(DEFAULT_DISCOVERY_KEYWORDS, args.days)

    # Optional Instagram/TikTok reels from competitors.md via tools/reel_fetch.py
    reels: list[dict[str, Any]] = []
    for url in parsed["reel_urls"]:
        res = fetch_reel_via_reel_fetch(url)
        if res:
            reels.append(res)

    payload = {
        "run_date": run_date,
        "run_timestamp_utc": now_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "run_timestamp_local": now_local.strftime("%Y-%m-%d %I:%M %p %Z"),
        "data_source": ", ".join(sorted(methods_used)) or "none",
        "config": {
            "days": args.days,
            "window_days": args.window_days,
            "min_outlier": args.min_outlier,
            "min_views": args.min_views,
            "top_hooks": args.top_hooks,
            "all_recent": args.all_recent,
            "competitors_file": str(comp_path),
        },
        "channels": channel_summaries,
        "outliers": all_outliers,
        "discovery": discovery,
        "reels": reels,
        "warnings": warnings,
    }

    md_text = render_markdown_digest(payload)

    # Write dated + latest JSON and Markdown digests
    dated_json = PULSE_DIR / f"pulse_{run_date}.json"
    dated_md = PULSE_DIR / f"pulse_{run_date}.md"
    latest_json = PULSE_DIR / "latest.json"
    latest_md = PULSE_DIR / "latest.md"

    json_str = json.dumps(payload, indent=2, ensure_ascii=False)
    dated_json.write_text(json_str, encoding="utf-8")
    latest_json.write_text(json_str, encoding="utf-8")
    dated_md.write_text(md_text, encoding="utf-8")
    latest_md.write_text(md_text, encoding="utf-8")
    update_rolling_markdown(md_text, run_date)

    # Print compact machine-readable summary to stdout
    summary = {
        "status": "ok",
        "run_date": run_date,
        "data_source": payload["data_source"],
        "channels_checked": len(channel_summaries),
        "outliers_found": len(all_outliers),
        "reels_processed": len(reels),
        "warnings": warnings,
        "outputs": {
            "rolling_markdown": str(ROLLING_MD),
            "latest_markdown": str(latest_md),
            "latest_json": str(latest_json),
            "dated_markdown": str(dated_md),
            "dated_json": str(dated_json),
        },
        "top_3": [
            {
                "channel": v["channel"],
                "title": v["title"],
                "views": v["views"],
                "outlier": v["outlier"],
                "archetype": v["hook_analysis"]["archetype"],
                "url": v["url"],
            }
            for v in all_outliers[:3]
        ],
    }
    print(json.dumps(summary, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
