#!/usr/bin/env python3
"""Zero-Quota Local Conflict & Claim Indexer (SQLite FTS5 + Claims Ledger).

Indexes all Black Flag Performance scripts, transcripts, edit notes, audits,
canon docs, live run-of-shows, and research notes into `tools/agent_backend/local_index.db`
using Python's standard library only (zero external deps, zero API calls).

Usage:
    python3 tools/local_index.py rebuild [--force] [--json]
    python3 tools/local_index.py search "<query>" [--exclude <slug>] [--pillar <name>] [--limit 8] [--json]
    python3 tools/local_index.py conflicts <file_or_slug> [--exclude <slug>] [--json]
    python3 tools/local_index.py stats [--json]
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sqlite3
import sys
import time
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
DB_PATH = ROOT / "tools" / "agent_backend" / "local_index.db"
VIDEOS_DIR = ROOT / "videos"
CANON_DIR = ROOT / "brand" / "black_flag_cannon"
LIVE_DIR = ROOT / "live"
RESEARCH_DIR = ROOT / "research"

PILLARS: tuple[str, ...] = (
    "Nutrition Myths",
    "Training Science",
    "Recovery & Sleep",
    "Longevity Biomarkers",
)

PILLAR_KEYWORDS: dict[str, tuple[str, ...]] = {
    "Nutrition Myths": (
        "protein", "whey", "casein", "collagen", "creatine", "leucine", "amino",
        "carbohydrate", "carbs", "fat", "calorie", "calories", "kcal", "diet",
        "nutrition", "supplement", "supplements", "electrolyte", "hydration",
        "sodium", "sugar", "fiber", "meal", "breakfast", "shake", "label",
        "fasting", "macro", "macros", "vitamin", "multivitamin", "fda",
        "grams", "g/kg", "digest", "absorption", "food",
    ),
    "Training Science": (
        "strength", "hypertrophy", "tendon", "tendons", "muscle", "muscles",
        "squat", "deadlift", "bench", "lift", "lifting", "weights", "resistance",
        "training", "workout", "workouts", "sets", "reps", "volume", "intensity",
        "rpe", "autoregulated", "isometric", "eccentric", "plyometric", "sprint",
        "warm-up", "warmup", "rucking", "zone 2", "vo2", "power", "athlete",
        "athletic", "youth", "kids", "tactical", "progressive overload", "force",
    ),
    "Recovery & Sleep": (
        "sleep", "recovery", "circadian", "nap", "rem", "deep sleep", "cortisol",
        "rest", "deload", "fatigue", "soreness", "doms", "sauna", "cold plunge",
        "ice bath", "halftime", "rewarm", "stress", "hrv", "melatonin",
        "overtraining", "readiness", "gas station",
    ),
    "Longevity Biomarkers": (
        "longevity", "aging", "healthspan", "lifespan", "biomarker", "biomarkers",
        "inflammation", "crp", "hba1c", "insulin", "glucose", "mitochondria",
        "apob", "ldl", "hdl", "cholesterol", "blood pressure", "cardiovascular",
        "heart", "cancer", "brain", "cognitive", "metabolic", "older adult",
        "older adults", "sarcopenia", "bone density", "grip strength", "mortality",
    ),
}

STOPWORDS: frozenset[str] = frozenset({
    "audience", "because", "before", "being", "below", "between", "black",
    "both", "build", "called", "cannot", "check", "could", "daily", "doctor",
    "does", "doing", "down", "during", "each", "education", "enough", "every",
    "everything", "first", "flag", "format", "from", "general", "getting",
    "going", "good", "great", "have", "having", "health", "here", "high",
    "hook", "into", "just", "keep", "know", "last", "like", "line", "little",
    "long", "look", "made", "make", "many", "medical", "more", "most", "much",
    "must", "need", "never", "next", "only", "other", "over", "part", "pause",
    "payoff", "people", "performance", "punch", "question", "questions",
    "quick", "really", "right", "roll", "said", "same", "says", "script",
    "section", "shorts", "should", "show", "since", "some", "something",
    "still", "study", "such", "take", "talk", "target", "than", "that",
    "their", "them", "then", "there", "these", "they", "thing", "things",
    "think", "this", "those", "through", "time", "title", "today", "training",
    "under", "until", "very", "video", "want", "water", "week", "weeks",
    "well", "were", "what", "when", "where", "which", "while", "will", "with",
    "without", "work", "would", "your", "yourself",
})

# Regexes for deterministic numeric claim & study identifier extraction
_NUM_UNIT_RE = re.compile(
    r"(?:~|about|around|up to|at least|over|under)?\s*"
    r"\b\d+(?:[.,]\d+)?(?:\s*[–-]\s*\d+(?:[.,]\d+)?)?\s*"
    r"(?:g/kg(?:/day|/d)?|mg/kg|grams?|mg|mcg|ug|%|percent|sets?|reps?|"
    r"mins?|minutes?|hours?|hrs?|years?|yrs?|weeks?|wks?|days?|kcal|cal|calories|"
    r"lbs?|kg|bpm)\b",
    re.IGNORECASE,
)
_SAMPLE_SIZE_RE = re.compile(r"\bn\s*=\s*\d{1,6}\b", re.IGNORECASE)
_PMID_RE = re.compile(
    r"(?:PMID[:\s#]*|pubmed\.ncbi\.nlm\.nih\.gov/)(\d{6,9})\b",
    re.IGNORECASE,
)
_DOI_RE = re.compile(r"\b(10\.\d{4,9}/[^\s\"'<>)\],;]+)")
_TIMESTAMP_NOISE_RE = re.compile(r"\[\s*\d+(?:\.\d+)?s\s*-\s*\d+(?:\.\d+)?s\s*\]")
_ISO_DATE_RE = re.compile(r"\b20\d{2}-\d{2}-\d{2}\b")


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _connect() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(DB_PATH), timeout=15.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    return conn


def _init_schema(conn: sqlite3.Connection) -> None:
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS documents (
            id INTEGER PRIMARY KEY,
            source_type TEXT NOT NULL,
            slug TEXT NOT NULL,
            rel_path TEXT UNIQUE NOT NULL,
            title TEXT NOT NULL,
            pillar TEXT NOT NULL,
            mtime REAL NOT NULL,
            size INTEGER NOT NULL,
            word_count INTEGER NOT NULL,
            body TEXT NOT NULL,
            indexed_at TEXT NOT NULL
        );

        CREATE VIRTUAL TABLE IF NOT EXISTS documents_fts USING fts5(
            title,
            slug,
            pillar,
            body,
            content='documents',
            content_rowid='id',
            tokenize='porter unicode61'
        );

        CREATE TRIGGER IF NOT EXISTS documents_ai AFTER INSERT ON documents BEGIN
            INSERT INTO documents_fts(rowid, title, slug, pillar, body)
            VALUES (new.id, new.title, new.slug, new.pillar, new.body);
        END;

        CREATE TRIGGER IF NOT EXISTS documents_ad AFTER DELETE ON documents BEGIN
            INSERT INTO documents_fts(documents_fts, rowid, title, slug, pillar, body)
            VALUES ('delete', old.id, old.title, old.slug, old.pillar, old.body);
        END;

        CREATE TRIGGER IF NOT EXISTS documents_au AFTER UPDATE ON documents BEGIN
            INSERT INTO documents_fts(documents_fts, rowid, title, slug, pillar, body)
            VALUES ('delete', old.id, old.title, old.slug, old.pillar, old.body);
            INSERT INTO documents_fts(rowid, title, slug, pillar, body)
            VALUES (new.id, new.title, new.slug, new.pillar, new.body);
        END;

        CREATE TABLE IF NOT EXISTS claims_ledger (
            id INTEGER PRIMARY KEY,
            doc_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
            slug TEXT NOT NULL,
            source_type TEXT NOT NULL,
            rel_path TEXT NOT NULL,
            claim_text TEXT NOT NULL,
            numbers_json TEXT NOT NULL,
            identifiers_json TEXT NOT NULL,
            pillar TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_claims_doc_id ON claims_ledger(doc_id);
        CREATE INDEX IF NOT EXISTS idx_documents_source_type ON documents(source_type);
        CREATE INDEX IF NOT EXISTS idx_documents_pillar ON documents(pillar);
        """
    )
    conn.commit()


def classify_pillar(text: str, title: str = "") -> str:
    """Deterministically classify text into one of the 4 Black Flag pillars or 'General'."""
    low_title = (title or "").lower()
    low_body = (text or "").lower()
    if not low_title and not low_body:
        return "General"

    scores: dict[str, int] = {p: 0 for p in PILLARS}
    for pillar, keywords in PILLAR_KEYWORDS.items():
        score = 0
        for kw in keywords:
            if " " in kw or "-" in kw or "/" in kw:
                if kw in low_title:
                    score += 3
                body_hits = low_body.count(kw)
            else:
                pat = rf"\b{re.escape(kw)}\b"
                if re.search(pat, low_title):
                    score += 3
                body_hits = len(re.findall(pat, low_body))
            if body_hits:
                score += min(body_hits, 4)
        scores[pillar] = score

    best_pillar, best_score = max(scores.items(), key=lambda kv: kv[1])
    return best_pillar if best_score >= 2 else "General"


def extract_claims_for_ledger(text: str) -> list[dict[str, Any]]:
    """Extract sentences containing concrete numeric units or PMID/DOI study identifiers."""
    if not text:
        return []

    cleaned = _TIMESTAMP_NOISE_RE.sub(" ", text)
    # Split on newlines or sentence endings while keeping decimal numbers intact
    raw_segments = re.split(r"\n+|(?<=[.!?])\s+(?=[A-Z0-9\"'\[])", cleaned)

    claims: list[dict[str, Any]] = []
    seen: set[str] = set()

    for seg in raw_segments:
        line = re.sub(r"^\s*(?:[-*•#>|]+\s*|\d+\.\s+)", "", seg).strip()
        line = re.sub(r"\s+", " ", line)
        if len(line) < 16 or len(line) > 450:
            continue
        # Skip pure CSS/timing/boilerplate metadata lines
        low = line.lower()
        if "general education only, not medical, nutrition" in low:
            continue
        if line.startswith("|---") or line.startswith("```"):
            continue

        line_no_dates = _ISO_DATE_RE.sub("", line)
        numbers = [
            re.sub(r"\s+", " ", m.group(0)).strip()
            for m in _NUM_UNIT_RE.finditer(line_no_dates)
        ]
        numbers.extend(
            re.sub(r"\s+", "", m.group(0))
            for m in _SAMPLE_SIZE_RE.finditer(line_no_dates)
        )

        identifiers: list[str] = []
        for m in _PMID_RE.finditer(line):
            identifiers.append(f"PMID:{m.group(1)}")
        for m in _DOI_RE.finditer(line):
            doi = m.group(1).rstrip(".,;)")
            identifiers.append(f"DOI:{doi}")

        # Deduplicate preserving order
        numbers = list(dict.fromkeys(numbers))
        identifiers = list(dict.fromkeys(identifiers))

        if not numbers and not identifiers:
            continue

        norm_key = line.lower()
        if norm_key in seen:
            continue
        seen.add(norm_key)

        claims.append(
            {
                "claim_text": line,
                "numbers": numbers,
                "identifiers": identifiers,
            }
        )

    return claims


def _extract_markdown_title(text: str, fallback: str) -> str:
    comment_title = re.search(r"Title:\s*([^\n#>]+)", text)
    if comment_title:
        return comment_title.group(1).strip()[:140]
    generic = {"HOOK", "INTRO", "OUTRO", "CHAPTER 1", "THE SCIENCE", "THE FIX", "THE MYTH", "THE TRUTH", "DISCLAIMER"}
    for line in text.splitlines():
        s = line.strip()
        if s.startswith("# "):
            heading = s[2:].strip()
            if heading.upper() not in generic:
                return heading[:140]
    return fallback


def _parse_words_json(fpath: Path) -> str:
    raw = fpath.read_text(encoding="utf-8", errors="ignore")
    data = json.loads(raw)
    if not isinstance(data, list):
        return ""
    lines: list[str] = []
    for seg in data:
        if not isinstance(seg, dict):
            continue
        txt = (seg.get("text") or "").strip()
        if not txt and isinstance(seg.get("words"), list):
            txt = " ".join(str(w.get("w", "")).strip() for w in seg["words"] if isinstance(w, dict)).strip()
        if txt:
            lines.append(txt)
    return "\n".join(lines)


def _parse_claims_audit_json(fpath: Path, slug: str) -> tuple[str, str]:
    raw = fpath.read_text(encoding="utf-8", errors="ignore")
    data = json.loads(raw)
    title = (data.get("script_title") or f"{slug} Claims Audit").strip()
    parts: list[str] = [title]
    if data.get("summary"):
        parts.append(f"Summary: {data['summary']}")

    for c in data.get("claims", []) or []:
        if not isinstance(c, dict):
            continue
        status = c.get("status", "")
        src = c.get("source_pmid_or_doi") or ""
        src_title = c.get("source_title") or ""
        claim_txt = c.get("claim_text") or ""
        ev = c.get("evidence_summary") or ""
        line = f"[{status}] {claim_txt}"
        if src:
            line += f" (Source: {src})"
        if src_title:
            line += f" — {src_title}"
        if ev:
            line += f". {ev}"
        parts.append(line)

    for cf in data.get("conflicts", []) or []:
        if not isinstance(cf, dict):
            continue
        parts.append(
            f"Conflict vs {cf.get('prior_video', '')}: {cf.get('conflict_reason', '')} "
            f"Prior: {cf.get('prior_quote', '')} Current: {cf.get('current_quote', '')}"
        )

    for st in data.get("verified_studies", []) or []:
        if not isinstance(st, dict):
            continue
        parts.append(f"Verified Study: {st.get('identifier', '')} — {st.get('title', '')}")

    return title, "\n".join(parts)


def _discover_sources() -> list[dict[str, Any]]:
    """Collect all source files across videos/, brand/black_flag_cannon/, live/, and research/."""
    sources: list[dict[str, Any]] = []

    def add_source(path: Path, source_type: str, slug: str, fallback_title: str) -> None:
        if not path.is_file():
            return
        try:
            rel_path = str(path.relative_to(ROOT)).replace(os.sep, "/")
        except ValueError:
            rel_path = str(path)
        sources.append(
            {
                "path": path,
                "rel_path": rel_path,
                "source_type": source_type,
                "slug": slug,
                "fallback_title": fallback_title,
            }
        )

    # 1. videos/*/
    if VIDEOS_DIR.is_dir():
        for vdir in sorted(VIDEOS_DIR.iterdir()):
            if not vdir.is_dir() or vdir.name.startswith("."):
                continue
            slug = vdir.name
            nice = slug.replace("-", " ").replace("_", " ").title()
            add_source(vdir / "script.md", "video_script", slug, nice)
            add_source(vdir / "script.txt", "video_script", slug, nice)
            add_source(vdir / "EDIT_NOTES.md", "video_notes", slug, f"{nice} — Edit Notes")
            add_source(vdir / "audio" / "words.json", "video_transcript", slug, f"{nice} — Transcript")
            add_source(vdir / "claims_audit.json", "video_audit", slug, f"{nice} — Claims Audit")

    # 2. brand/black_flag_cannon/*.md
    if CANON_DIR.is_dir():
        for md in sorted(CANON_DIR.glob("*.md")):
            if md.name.startswith("."):
                continue
            slug = md.stem
            nice = slug.replace("-", " ").replace("_", " ").title()
            add_source(md, "canon", slug, f"Canon: {nice}")

    # 3. live/ep*/run_of_show.md and live/season_1_calendar.md
    if LIVE_DIR.is_dir():
        for ros in sorted(LIVE_DIR.glob("ep*/run_of_show.md")):
            slug = ros.parent.name
            nice = slug.replace("-", " ").replace("_", " ").title()
            add_source(ros, "live", slug, f"Live {nice}")
        cal = LIVE_DIR / "season_1_calendar.md"
        if cal.is_file():
            add_source(cal, "live", "season_1_calendar", "Season 1 Live Calendar")

    # 4. research/*.md and research/outlier_pulse/latest.md
    if RESEARCH_DIR.is_dir():
        for md in sorted(RESEARCH_DIR.glob("*.md")):
            if md.name.startswith("."):
                continue
            slug = md.stem
            nice = slug.replace("-", " ").replace("_", " ").title()
            add_source(md, "research", slug, f"Research: {nice}")
        pulse_latest = RESEARCH_DIR / "outlier_pulse" / "latest.md"
        if pulse_latest.is_file():
            add_source(pulse_latest, "research", "outlier_pulse", "Competitor Outlier Pulse (Latest)")

    return sources


def _read_source_content(item: dict[str, Any]) -> tuple[str, str]:
    """Return (title, body) for a discovered source item."""
    fpath: Path = item["path"]
    stype: str = item["source_type"]
    fallback: str = item["fallback_title"]

    if stype == "video_transcript":
        body = _parse_words_json(fpath)
        return fallback, body
    if stype == "video_audit":
        return _parse_claims_audit_json(fpath, item["slug"])

    body = fpath.read_text(encoding="utf-8", errors="ignore")
    title = _extract_markdown_title(body, fallback)
    return title, body


def rebuild_index(force: bool = False) -> dict[str, Any]:
    """Incrementally index all workspace sources (or force full re-parse)."""
    t0 = time.perf_counter()
    sources = _discover_sources()
    discovered_paths = {s["rel_path"] for s in sources}

    indexed = 0
    skipped = 0
    removed = 0

    with _connect() as conn:
        _init_schema(conn)

        existing_rows = {
            row["rel_path"]: (row["id"], row["mtime"], row["size"])
            for row in conn.execute("SELECT id, rel_path, mtime, size FROM documents")
        }

        # Prune deleted files
        for rel_path, (doc_id, _m, _s) in existing_rows.items():
            if rel_path not in discovered_paths:
                conn.execute("DELETE FROM documents WHERE id = ?", (doc_id,))
                removed += 1

        now_iso = _utc_now()

        for item in sources:
            fpath: Path = item["path"]
            rel_path: str = item["rel_path"]
            try:
                st = fpath.stat()
            except OSError:
                continue

            mtime = float(st.st_mtime)
            size = int(st.st_size)
            prev = existing_rows.get(rel_path)

            if not force and prev is not None and abs(prev[1] - mtime) < 1e-6 and prev[2] == size:
                skipped += 1
                continue

            try:
                title, body = _read_source_content(item)
            except Exception:
                continue

            body = body.strip()
            word_count = len(body.split()) if body else 0
            pillar = classify_pillar(body, title)
            claims = extract_claims_for_ledger(body)

            if prev is not None:
                doc_id = prev[0]
                conn.execute(
                    """
                    UPDATE documents
                    SET source_type = ?, slug = ?, title = ?, pillar = ?,
                        mtime = ?, size = ?, word_count = ?, body = ?, indexed_at = ?
                    WHERE id = ?
                    """,
                    (
                        item["source_type"],
                        item["slug"],
                        title,
                        pillar,
                        mtime,
                        size,
                        word_count,
                        body,
                        now_iso,
                        doc_id,
                    ),
                )
                conn.execute("DELETE FROM claims_ledger WHERE doc_id = ?", (doc_id,))
            else:
                cur = conn.execute(
                    """
                    INSERT INTO documents (
                        source_type, slug, rel_path, title, pillar,
                        mtime, size, word_count, body, indexed_at
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        item["source_type"],
                        item["slug"],
                        rel_path,
                        title,
                        pillar,
                        mtime,
                        size,
                        word_count,
                        body,
                        now_iso,
                    ),
                )
                doc_id = int(cur.lastrowid)

            if claims:
                conn.executemany(
                    """
                    INSERT INTO claims_ledger (
                        doc_id, slug, source_type, rel_path, claim_text,
                        numbers_json, identifiers_json, pillar
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    [
                        (
                            doc_id,
                            item["slug"],
                            item["source_type"],
                            rel_path,
                            c["claim_text"],
                            json.dumps(c["numbers"]),
                            json.dumps(c["identifiers"]),
                            pillar,
                        )
                        for c in claims
                    ],
                )
            indexed += 1

        conn.commit()
        total_docs = int(conn.execute("SELECT COUNT(*) FROM documents").fetchone()[0])
        total_claims = int(conn.execute("SELECT COUNT(*) FROM claims_ledger").fetchone()[0])

    elapsed_ms = round((time.perf_counter() - t0) * 1000, 2)
    return {
        "indexed": indexed,
        "skipped": skipped,
        "removed": removed,
        "total_docs": total_docs,
        "total_claims": total_claims,
        "elapsed_ms": elapsed_ms,
    }


def ensure_fresh_index() -> dict[str, Any]:
    """Run fast incremental index sync (skips unchanged files in a few ms)."""
    return rebuild_index(force=False)


def _sanitize_fts_query(query: str) -> tuple[str, list[str]]:
    """Safely convert any arbitrary query string into a valid FTS5 MATCH expression."""
    raw = (query or "").strip()
    if not raw:
        return "", []

    # Extract meaningful tokens including decimal/slash units like '1.6' or 'g/kg' or DOIs
    raw_tokens = re.findall(r"[A-Za-z0-9][A-Za-z0-9._/-]*", raw)
    tokens: list[str] = []
    seen: set[str] = set()
    for tok in raw_tokens:
        clean = tok.strip("._/-").replace('"', "")
        if not clean:
            continue
        if clean.upper() in {"AND", "OR", "NOT", "NEAR"}:
            continue
        low = clean.lower()
        if low in seen:
            continue
        seen.add(low)
        tokens.append(clean)

    if not tokens:
        return "", []

    quoted = [f'"{t}"' for t in tokens[:14]]
    return " OR ".join(quoted), tokens


def search(
    query: str,
    *,
    exclude_slug: str = "",
    source_types: list[str] | None = None,
    pillar: str = "",
    limit: int = 8,
) -> dict[str, Any]:
    """BM25 full-text search across the local index with safe FTS5 sanitization."""
    ensure_fresh_index()
    t0 = time.perf_counter()

    fts_expr, tokens = _sanitize_fts_query(query)
    if not fts_expr:
        return {"query": query, "elapsed_ms": 0.0, "total": 0, "matches": []}

    limit_n = max(1, min(int(limit), 50))
    where_clauses = ["documents_fts MATCH ?"]
    params: list[Any] = [fts_expr]

    if exclude_slug:
        where_clauses.append("d.slug != ?")
        params.append(exclude_slug)

    if pillar and pillar.lower() not in {"all", "all pillars"}:
        where_clauses.append("d.pillar = ?")
        params.append(pillar)

    if source_types:
        clean_types = [s for s in source_types if s]
        if clean_types:
            placeholders = ",".join("?" for _ in clean_types)
            where_clauses.append(f"d.source_type IN ({placeholders})")
            params.extend(clean_types)

    where_sql = " AND ".join(where_clauses)

    sql = f"""
        SELECT
            d.id,
            d.slug,
            d.source_type,
            d.rel_path,
            d.title,
            d.pillar,
            bm25(documents_fts, 3.0, 2.0, 1.5, 1.0) AS rank_score,
            snippet(documents_fts, 3, '[[', ']]', ' … ', 24) AS snippet_text
        FROM documents_fts
        JOIN documents d ON d.id = documents_fts.rowid
        WHERE {where_sql}
        ORDER BY rank_score ASC
        LIMIT ?
    """
    params.append(limit_n)

    matches: list[dict[str, Any]] = []
    low_tokens = [t.lower() for t in tokens]

    with _connect() as conn:
        rows = conn.execute(sql, params).fetchall()
        for r in rows:
            doc_id = r["id"]
            ledger_rows = conn.execute(
                "SELECT claim_text, numbers_json, identifiers_json FROM claims_ledger WHERE doc_id = ?",
                (doc_id,),
            ).fetchall()

            # Prefer numbers/identifiers from claims matching query tokens, else top doc claims
            doc_numbers: list[str] = []
            doc_identifiers: list[str] = []
            relevant_nums: list[str] = []
            relevant_ids: list[str] = []

            for lr in ledger_rows:
                nums = json.loads(lr["numbers_json"] or "[]")
                idents = json.loads(lr["identifiers_json"] or "[]")
                claim_low = (lr["claim_text"] or "").lower()
                is_rel = any(tok in claim_low for tok in low_tokens)
                if is_rel:
                    relevant_nums.extend(nums)
                    relevant_ids.extend(idents)
                doc_numbers.extend(nums)
                doc_identifiers.extend(idents)

            chosen_nums = list(dict.fromkeys(relevant_nums or doc_numbers))[:8]
            chosen_ids = list(dict.fromkeys(relevant_ids or doc_identifiers))[:6]

            snippet_clean = re.sub(r"\s+", " ", (r["snippet_text"] or "")).strip()
            matches.append(
                {
                    "slug": r["slug"],
                    "source_type": r["source_type"],
                    "rel_path": r["rel_path"],
                    "title": r["title"],
                    "pillar": r["pillar"],
                    "score": round(-float(r["rank_score"] or 0.0), 4),
                    "snippet": snippet_clean,
                    "numbers": chosen_nums,
                    "identifiers": chosen_ids,
                }
            )

    elapsed_ms = round((time.perf_counter() - t0) * 1000, 2)
    return {
        "query": query,
        "elapsed_ms": elapsed_ms,
        "total": len(matches),
        "matches": matches,
    }


def find_potential_conflicts(
    script_text: str,
    *,
    exclude_slug: str = "",
    limit: int = 6,
) -> dict[str, Any]:
    """Extract top distinctive topic keywords & numbers from a script and find prior stances."""
    ensure_fresh_index()
    t0 = time.perf_counter()

    text = (script_text or "").strip()
    if not text:
        return {
            "keywords": [],
            "numbers": [],
            "elapsed_ms": 0.0,
            "matches": [],
            "prior_claims": [],
        }

    # Strip HTML comments, boilerplate disclaimer & cue brackets before keyword extraction
    cleaned = re.sub(r"<!--[\s\S]*?-->", " ", text)
    cleaned = re.sub(r"\[[^\]]+\]", " ", cleaned)
    cleaned = re.sub(
        r"general education only,?\s*not medical,?\s*nutrition,?\s*or individual training advice\.?\s*talk to your doctor with health questions\.?",
        " ",
        cleaned,
        flags=re.IGNORECASE,
    )
    cleaned = re.sub(r"['’][a-z]+\b", "", cleaned)

    words = re.findall(r"\b[a-zA-Z]{4,}\b", cleaned.lower())
    counts = Counter(w for w in words if w not in STOPWORDS)
    top_keywords = [w for w, _cnt in counts.most_common(8)]

    extracted_claims = extract_claims_for_ledger(text)
    script_numbers: list[str] = []
    for c in extracted_claims:
        script_numbers.extend(c["numbers"])
    script_numbers = list(dict.fromkeys(script_numbers))[:6]

    query_parts = top_keywords + [re.sub(r"[^\w./-]", "", n) for n in script_numbers[:3]]
    query = " ".join(p for p in query_parts if p)

    res = search(
        query,
        exclude_slug=exclude_slug,
        source_types=["video_script", "video_transcript", "video_notes", "video_audit", "canon", "live"],
        limit=limit,
    )

    # Pull matching concrete numeric claims from claims_ledger for top matched docs
    prior_claims: list[dict[str, Any]] = []
    matched_paths = [m["rel_path"] for m in res["matches"]]
    if matched_paths and top_keywords:
        placeholders = ",".join("?" for _ in matched_paths)
        with _connect() as conn:
            rows = conn.execute(
                f"""
                SELECT slug, source_type, rel_path, claim_text, numbers_json, identifiers_json
                FROM claims_ledger
                WHERE rel_path IN ({placeholders})
                """,
                matched_paths,
            ).fetchall()
            scored_claims: list[tuple[int, dict[str, Any]]] = []
            kw_set = set(top_keywords[:6])
            for r in rows:
                ctext = r["claim_text"]
                clow = ctext.lower()
                hits = sum(1 for kw in kw_set if kw in clow)
                if hits > 0:
                    scored_claims.append(
                        (
                            hits,
                            {
                                "slug": r["slug"],
                                "source_type": r["source_type"],
                                "rel_path": r["rel_path"],
                                "claim_text": ctext,
                                "numbers": json.loads(r["numbers_json"] or "[]"),
                                "identifiers": json.loads(r["identifiers_json"] or "[]"),
                            },
                        )
                    )
            scored_claims.sort(key=lambda item: item[0], reverse=True)
            prior_claims = [item[1] for item in scored_claims[:8]]

    elapsed_ms = round((time.perf_counter() - t0) * 1000, 2)
    return {
        "keywords": top_keywords,
        "numbers": script_numbers,
        "elapsed_ms": elapsed_ms,
        "matches": res["matches"],
        "prior_claims": prior_claims,
    }


def get_stats() -> dict[str, Any]:
    """Return index DB size, document/claim counts, breakdowns, and last indexed timestamp."""
    ensure_fresh_index()
    with _connect() as conn:
        total_docs = int(conn.execute("SELECT COUNT(*) FROM documents").fetchone()[0])
        total_claims = int(conn.execute("SELECT COUNT(*) FROM claims_ledger").fetchone()[0])
        by_source = {
            r["source_type"]: int(r["cnt"])
            for r in conn.execute(
                "SELECT source_type, COUNT(*) AS cnt FROM documents GROUP BY source_type ORDER BY cnt DESC"
            )
        }
        by_pillar = {
            r["pillar"]: int(r["cnt"])
            for r in conn.execute(
                "SELECT pillar, COUNT(*) AS cnt FROM documents GROUP BY pillar ORDER BY cnt DESC"
            )
        }
        last_row = conn.execute("SELECT MAX(indexed_at) AS last_ts FROM documents").fetchone()
        last_indexed_at = last_row["last_ts"] if last_row and last_row["last_ts"] else None

    db_size_kb = round(DB_PATH.stat().st_size / 1024, 2) if DB_PATH.exists() else 0.0
    try:
        rel_db = str(DB_PATH.relative_to(ROOT)).replace(os.sep, "/")
    except ValueError:
        rel_db = str(DB_PATH)

    return {
        "db_path": rel_db,
        "db_size_kb": db_size_kb,
        "total_docs": total_docs,
        "total_claims": total_claims,
        "by_source": by_source,
        "by_pillar": by_pillar,
        "last_indexed_at": last_indexed_at,
    }


def _resolve_conflict_input(target: str) -> tuple[str, str]:
    p = Path(target).expanduser()
    if p.is_file():
        slug = p.parent.name if p.parent.parent == VIDEOS_DIR else p.stem
        return slug, p.read_text(encoding="utf-8", errors="ignore")
    vdir = VIDEOS_DIR / target
    if vdir.is_dir():
        for cand in (vdir / "script.md", vdir / "script.txt", vdir / "EDIT_NOTES.md"):
            if cand.is_file():
                return target, cand.read_text(encoding="utf-8", errors="ignore")
    return "", target


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Zero-Quota Local Conflict & Claim Indexer (SQLite FTS5)"
    )
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_rebuild = sub.add_parser("rebuild", help="Rebuild or incrementally update local_index.db")
    p_rebuild.add_argument("--force", action="store_true", help="Force re-parse of all files.")
    p_rebuild.add_argument("--json", action="store_true", help="Output JSON.")

    p_search = sub.add_parser("search", help="BM25 full-text search across indexed docs")
    p_search.add_argument("query", help="Search query string.")
    p_search.add_argument("--exclude", default="", help="Slug to exclude.")
    p_search.add_argument("--pillar", default="", help="Filter by pillar name.")
    p_search.add_argument("--limit", type=int, default=8, help="Max results (default: 8).")
    p_search.add_argument("--json", action="store_true", help="Output JSON.")

    p_conf = sub.add_parser("conflicts", help="Find potential conflicts for a script or slug")
    p_conf.add_argument("target", help="Path to script file, video slug, or raw text.")
    p_conf.add_argument("--exclude", default="", help="Slug to exclude.")
    p_conf.add_argument("--limit", type=int, default=6, help="Max matched docs.")
    p_conf.add_argument("--json", action="store_true", help="Output JSON.")

    p_stats = sub.add_parser("stats", help="Show index stats")
    p_stats.add_argument("--json", action="store_true", help="Output JSON.")

    args = parser.parse_args()

    if args.cmd == "rebuild":
        res = rebuild_index(force=args.force)
        if args.json:
            print(json.dumps(res, indent=2))
        else:
            print(
                f"Indexed {res['indexed']} · Skipped {res['skipped']} · Removed {res['removed']} "
                f"→ {res['total_docs']} docs, {res['total_claims']} numeric claims ({res['elapsed_ms']} ms)"
            )
        return

    if args.cmd == "search":
        res = search(args.query, exclude_slug=args.exclude, pillar=args.pillar, limit=args.limit)
        if args.json:
            print(json.dumps(res, indent=2))
        else:
            print(f"Search '{res['query']}' — {res['total']} match(es) in {res['elapsed_ms']} ms")
            for i, m in enumerate(res["matches"], 1):
                nums = f" | nums: {', '.join(m['numbers'][:4])}" if m["numbers"] else ""
                print(f"  {i}. [{m['source_type']}] {m['title']} ({m['pillar']}) — {m['rel_path']}{nums}")
                print(f"     {m['snippet']}")
        return

    if args.cmd == "conflicts":
        inferred_slug, text = _resolve_conflict_input(args.target)
        ex_slug = args.exclude or inferred_slug
        res = find_potential_conflicts(text, exclude_slug=ex_slug, limit=args.limit)
        if args.json:
            print(json.dumps(res, indent=2))
        else:
            print(
                f"Conflict check ({res['elapsed_ms']} ms) · keywords={res['keywords']} · numbers={res['numbers']}"
            )
            for i, m in enumerate(res["matches"], 1):
                print(f"  {i}. [{m['source_type']}] {m['slug']} ({m['rel_path']}) — {m['snippet']}")
            if res["prior_claims"]:
                print("  Matching numeric claims:")
                for c in res["prior_claims"]:
                    print(f"    - [{c['slug']}] {c['claim_text']}")
        return

    if args.cmd == "stats":
        res = get_stats()
        if args.json:
            print(json.dumps(res, indent=2))
        else:
            print(
                f"Local Index: {res['db_path']} ({res['db_size_kb']} KB)\n"
                f"  Docs:   {res['total_docs']}\n"
                f"  Claims: {res['total_claims']}\n"
                f"  Sources: {res['by_source']}\n"
                f"  Pillars: {res['by_pillar']}\n"
                f"  Updated: {res['last_indexed_at']}"
            )


if __name__ == "__main__":
    main()
