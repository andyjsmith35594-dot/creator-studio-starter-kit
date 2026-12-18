#!/usr/bin/env python3
"""Automated Claims & Conflicts Gate + Study Card Factory (Google Antigravity SDK).

Audits any draft script or `videos/<slug>/` folder using the Google Antigravity
SDK with strict Pydantic structured output (`response_schema`) and live PubMed /
OpenAlex / CrossRef verification tools.

Features:
  1. Extracts every factual/scientific claim and number verbatim.
  2. Verifies PMIDs, DOIs, and claims against PubMed, OpenAlex, and CrossRef.
  3. Cross-checks prior scripts/transcripts in `videos/` for contradictions.
  4. Optionally auto-generates transparent study card PNGs via `tools/make_study_card.py`
     (`--make-cards`).
  5. Writes `claims_audit.json` and `CLAIMS_AUDIT.md` next to the video/script.
  6. Deterministic Pre-Render Gate (`--check-render <slug>`): blocks rendering
     (exit code 1) if any claim/conflict is unresolved OR if the Mandatory Video
     Disclaimer is missing from `videos/<slug>/project/`.

Usage:
    python3 tools/audit_script.py videos/protein-after-40/script.md
    python3 tools/audit_script.py videos/tendon-short --make-cards
    python3 tools/audit_script.py --check-render tendon-short
"""
from __future__ import annotations

import argparse
import asyncio
import json
import logging
import os
import re
import subprocess
import sys
import urllib.parse
import xml.etree.ElementTree as ET
from datetime import date
from pathlib import Path
from typing import Literal

import pydantic
import requests
from dotenv import load_dotenv
from google.antigravity import Agent, LocalAgentConfig, types

ROOT = Path(__file__).resolve().parent.parent
TOOLS_DIR = Path(__file__).resolve().parent
VIDEOS_DIR = ROOT / "videos"

if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))
try:
    import local_index as _local_index  # noqa: E402
except Exception:
    _local_index = None

MANDATORY_DISCLAIMER = (
    "General education only, not medical, nutrition, or individual training "
    "advice. Talk to your doctor with health questions."
)

HTTP_HEADERS = {
    "User-Agent": "BlackFlagPerformance-ClaimsAuditor/1.0 (mailto:research@blackflagperformance.local)"
}

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
    datefmt="%H:%M:%S",
)
log = logging.getLogger("audit_script")


# =============================================================================
# Strict Pydantic Schema for Structured SDK Output
# =============================================================================

class ClaimAudit(pydantic.BaseModel):
    claim_text: str = pydantic.Field(description="Exact verbatim quote of the factual/scientific claim or number from the script.")
    location_or_time: str = pydantic.Field(description="Section heading, line reference, or timestamp.")
    status: Literal["verified", "flagged_unsupported", "flagged_needs_source", "flagged_conflict"]
    source_pmid_or_doi: str = pydantic.Field(default="", description="Verified PMID or DOI returned by a tool; empty string if none verified.")
    source_title: str = pydantic.Field(default="", description="Exact paper title returned by PubMed/OpenAlex/CrossRef.")
    evidence_summary: str = pydantic.Field(description="Concise summary of what the verified abstract/metadata supports or why it is flagged.")
    question_for_creator: str = pydantic.Field(default="", description="Specific question for the creator if flagged; empty string if verified.")


class ConflictItem(pydantic.BaseModel):
    prior_video: str = pydantic.Field(description="Slug/filename of the prior video in videos/.")
    prior_quote: str = pydantic.Field(description="Relevant quote or number from the prior video.")
    current_quote: str = pydantic.Field(description="Conflicting quote or number in the current script.")
    conflict_reason: str = pydantic.Field(description="Why these statements appear to conflict.")
    question_for_creator: str = pydantic.Field(description="Question for the creator to resolve the contradiction.")


class StudyCardTarget(pydantic.BaseModel):
    identifier: str = pydantic.Field(description="Verified PMID (e.g. '39542373') or DOI (e.g. '10.1519/...').")
    title: str = pydantic.Field(description="Exact paper title.")
    highlight_phrase: str = pydantic.Field(default="", description="Optional 2-4 word phrase from the title to highlight on the card.")


class AuditReport(pydantic.BaseModel):
    script_title: str
    claims: list[ClaimAudit]
    conflicts: list[ConflictItem]
    verified_studies: list[StudyCardTarget]
    render_gate_passed: bool = pydantic.Field(
        description="True ONLY if every claim has status='verified' AND conflicts is empty."
    )
    summary: str


# =============================================================================
# Verification & Prior-Script Search Tools (Real APIs, Zero Fabrication)
# =============================================================================

def _fetch_pubmed_abstracts(pmids: list[str]) -> dict[str, dict]:
    """Fetch title, journal, year, DOI, and abstract from NCBI E-utilities."""
    if not pmids:
        return {}
    url = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi"
    resp = requests.get(
        url,
        params={"db": "pubmed", "id": ",".join(pmids), "retmode": "xml"},
        headers=HTTP_HEADERS,
        timeout=15,
    )
    resp.raise_for_status()
    root = ET.fromstring(resp.text)
    results: dict[str, dict] = {}
    for article in root.findall(".//PubmedArticle"):
        pmid = (article.findtext(".//MedlineCitation/PMID") or "").strip()
        title = "".join(article.find(".//ArticleTitle").itertext()).strip() if article.find(".//ArticleTitle") is not None else ""
        journal = (article.findtext(".//Journal/Title") or "").strip()
        year = (
            article.findtext(".//JournalIssue/PubDate/Year")
            or article.findtext(".//JournalIssue/PubDate/MedlineDate")
            or ""
        ).strip()
        doi = ""
        for aid in article.findall(".//ArticleIdList/ArticleId"):
            if aid.attrib.get("IdType") == "doi" and aid.text:
                doi = aid.text.strip()
                break
        abstract_parts = [
            "".join(el.itertext()).strip()
            for el in article.findall(".//Abstract/AbstractText")
        ]
        abstract = " ".join(p for p in abstract_parts if p)[:600]
        if pmid:
            results[pmid] = {
                "pmid": pmid,
                "doi": doi,
                "title": title,
                "journal": journal,
                "year": year,
                "abstract": abstract,
            }
    return results


def search_pubmed(query: str, max_results: int = 3) -> str:
    """Search PubMed via NCBI E-utilities and return verified PMIDs, DOIs, titles, and concise abstracts.

    Args:
        query: PubMed search query (e.g. 'protein intake hypertrophy meta-analysis').
        max_results: Maximum number of papers to return (1-4).
    """
    n = max(1, min(int(max_results), 4))
    try:
        r = requests.get(
            "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi",
            params={"db": "pubmed", "term": query, "retmax": n, "retmode": "json", "sort": "relevance"},
            headers=HTTP_HEADERS,
            timeout=15,
        )
        r.raise_for_status()
        pmids = r.json().get("esearchresult", {}).get("idlist", [])
        if not pmids:
            return json.dumps({"ok": True, "query": query, "results": []})
        details = _fetch_pubmed_abstracts(pmids)
        ordered = [details[pid] for pid in pmids if pid in details]
        return json.dumps({"ok": True, "query": query, "results": ordered}, indent=2)
    except Exception as exc:
        return json.dumps({"ok": False, "error": str(exc)})


def verify_pmid_or_doi(identifier: str) -> str:
    """Verify a specific PMID or DOI against PubMed / CrossRef / OpenAlex.

    Args:
        identifier: A numeric PMID (e.g. '39542373'), PubMed URL, DOI (e.g. '10.1519/...'), or DOI URL.
    """
    raw = identifier.strip()
    pmid_match = re.search(r"(?:pubmed\.ncbi\.nlm\.nih\.gov/|pmid[:\s]*)?(\d{6,9})\b", raw, re.I)
    doi_match = re.search(r"(10\.\d{4,9}/[^\s\"'<>]+)", raw)

    try:
        if doi_match:
            doi = doi_match.group(1).rstrip(".,;)")
            cr = requests.get(
                f"https://api.crossref.org/works/{urllib.parse.quote(doi, safe='')}",
                headers=HTTP_HEADERS,
                timeout=15,
            )
            if cr.status_code == 200:
                msg = cr.json().get("message", {})
                title = (msg.get("title") or [""])[0]
                journal = (msg.get("container-title") or [""])[0]
                year_parts = (msg.get("published-print") or msg.get("published-online") or msg.get("issued") or {}).get("date-parts", [[""]])
                year = str(year_parts[0][0]) if year_parts and year_parts[0] else ""
                abstract = re.sub(r"<[^>]+>", " ", msg.get("abstract") or "").strip()[:700]
                return json.dumps({
                    "ok": True,
                    "source": "crossref",
                    "doi": doi,
                    "title": title,
                    "journal": journal,
                    "year": year,
                    "abstract": abstract,
                }, indent=2)
        if pmid_match and not doi_match:
            pmid = pmid_match.group(1)
            details = _fetch_pubmed_abstracts([pmid])
            if pmid in details:
                return json.dumps({"ok": True, "source": "pubmed", **details[pmid]}, indent=2)
        return json.dumps({"ok": False, "error": f"Could not resolve identifier: {identifier}"})
    except Exception as exc:
        return json.dumps({"ok": False, "error": str(exc)})


def search_openalex(query: str, max_results: int = 3) -> str:
    """Search OpenAlex for scholarly papers, meta-analyses, and DOIs.

    Args:
        query: Search query string.
        max_results: Maximum results to return (1-4).
    """
    n = max(1, min(int(max_results), 4))
    try:
        r = requests.get(
            "https://api.openalex.org/works",
            params={"search": query, "per-page": n},
            headers=HTTP_HEADERS,
            timeout=15,
        )
        r.raise_for_status()
        out = []
        for w in r.json().get("results", []):
            doi = (w.get("doi") or "").replace("https://doi.org/", "")
            pmid = ((w.get("ids") or {}).get("pmid") or "").replace("https://pubmed.ncbi.nlm.nih.gov/", "")
            out.append({
                "title": w.get("title") or "",
                "year": w.get("publication_year"),
                "doi": doi,
                "pmid": pmid,
                "cited_by_count": w.get("cited_by_count"),
                "journal": ((w.get("primary_location") or {}).get("source") or {}).get("display_name") or "",
            })
        return json.dumps({"ok": True, "query": query, "results": out}, indent=2)
    except Exception as exc:
        return json.dumps({"ok": False, "error": str(exc)})


def search_prior_scripts(keywords: str, exclude_slug: str = "") -> str:
    """Search prior Black Flag Performance scripts, transcripts, canon & live docs for potential conflicts.

    Args:
        keywords: Comma-separated or space-separated keywords (e.g. 'protein, 1.6, tendon, collagen').
        exclude_slug: Current video slug to exclude from results.
    """
    if _local_index is not None:
        try:
            res = _local_index.search(
                keywords,
                exclude_slug=exclude_slug,
                source_types=[
                    "video_script",
                    "video_transcript",
                    "video_notes",
                    "video_audit",
                    "canon",
                    "live",
                ],
                limit=6,
            )
            enriched = []
            for m in res.get("matches", []):
                enriched.append({
                    "video": m["slug"],
                    "slug": m["slug"],
                    "source_type": m["source_type"],
                    "file": m["rel_path"],
                    "rel_path": m["rel_path"],
                    "title": m["title"],
                    "pillar": m["pillar"],
                    "score": m["score"],
                    "snippets": [m["snippet"]] if m.get("snippet") else [],
                    "snippet": m.get("snippet", ""),
                    "numbers": m.get("numbers", []),
                    "identifiers": m.get("identifiers", []),
                })
            return json.dumps({
                "engine": "local_index_fts5",
                "elapsed_ms": res.get("elapsed_ms", 0.0),
                "matches": enriched,
            }, indent=2)
        except Exception as exc:
            log.warning("local_index search failed, falling back to file scan: %s", exc)

    terms = [t.strip().lower() for t in re.split(r"[,\s]+", keywords) if len(t.strip()) >= 3]
    if not terms or not VIDEOS_DIR.exists():
        return json.dumps({"matches": []})

    matches = []
    for vdir in sorted(VIDEOS_DIR.iterdir()):
        if not vdir.is_dir() or vdir.name == exclude_slug:
            continue
        candidate_files = [
            vdir / "script.md",
            vdir / "EDIT_NOTES.md",
            vdir / "audio" / "words.json",
        ]
        for fpath in candidate_files:
            if not fpath.exists():
                continue
            try:
                if fpath.name == "words.json":
                    segs = json.loads(fpath.read_text(encoding="utf-8"))
                    text = "\n".join(
                        (s.get("text") or " ".join(w.get("w", "") for w in s.get("words", []))).strip()
                        for s in segs
                    )
                else:
                    text = fpath.read_text(encoding="utf-8", errors="ignore")
            except Exception:
                continue

            low = text.lower()
            hits = [t for t in terms if t in low]
            if not hits:
                continue

            # Extract up to 2 matching lines as concise snippets
            snippets = []
            for line in text.splitlines():
                l_strip = line.strip()
                if l_strip and any(t in l_strip.lower() for t in hits):
                    snippets.append(l_strip[:160])
                    if len(snippets) >= 2:
                        break
            matches.append({
                "video": vdir.name,
                "file": str(fpath.relative_to(ROOT)),
                "matched_terms": hits,
                "snippets": snippets,
            })
            break  # one primary file per prior video is enough

    return json.dumps({"matches": matches[:5]}, indent=2)


# =============================================================================
# Input Loading, Study Card Factory, Markdown Report, and Pre-Render Gate
# =============================================================================

def resolve_target(target: str) -> tuple[str, str, Path | None, Path]:
    """Return (slug_or_name, text_to_audit, video_dir_or_None, output_dir)."""
    p = Path(target).expanduser()
    if not p.exists() and (VIDEOS_DIR / target).exists():
        p = VIDEOS_DIR / target
    p = p.resolve()

    if p.is_dir():
        slug = p.name
        script_md = p / "script.md"
        words_json = p / "audio" / "words.json"
        if script_md.exists():
            return slug, script_md.read_text(encoding="utf-8"), p, p
        if words_json.exists():
            segs = json.loads(words_json.read_text(encoding="utf-8"))
            lines = []
            for s in segs:
                st = float(s.get("s", s.get("start", 0.0)))
                en = float(s.get("e", s.get("end", 0.0)))
                txt = (s.get("text") or " ".join(w.get("w", "") for w in s.get("words", []))).strip()
                lines.append(f"[{st:.2f}s - {en:.2f}s] {txt}")
            return slug, "\n".join(lines), p, p
        raise FileNotFoundError(f"No script.md or audio/words.json found in {p}")

    if p.is_file():
        video_dir = p.parent if p.parent.parent == VIDEOS_DIR.resolve() else None
        slug = video_dir.name if video_dir else p.stem
        return slug, p.read_text(encoding="utf-8"), video_dir, p.parent

    raise FileNotFoundError(f"Target not found: {target}")


def generate_study_cards(
    studies: list[dict],
    video_dir: Path | None,
    output_dir: Path,
    theme: str = "pubmed",
) -> list[dict]:
    """Generate transparent study card PNGs for verified studies via tools/make_study_card.py."""
    if not studies:
        return []
    cards_dir = (video_dir / "project" / "assets") if (video_dir and (video_dir / "project").exists()) else (output_dir / "study_cards")
    cards_dir.mkdir(parents=True, exist_ok=True)

    generated = []
    for idx, study in enumerate(studies, 1):
        ident = (study.get("identifier") or "").strip()
        if not ident:
            continue
        safe_id = re.sub(r"[^a-zA-Z0-9._-]+", "_", ident).strip("_")[:48]
        out_png = cards_dir / (f"study_card_{idx:02d}_{safe_id}.png" if len(studies) > 1 else "study_card.png")
        cmd = [
            sys.executable,
            str(ROOT / "tools" / "make_study_card.py"),
            ident,
            "-o", str(out_png),
            "--theme", theme,
        ]
        hl = (study.get("highlight_phrase") or "").strip()
        if hl:
            cmd.extend(["--highlight", hl])
        log.info("Generating study card %d/%d: %s -> %s", idx, len(studies), ident, out_png.name)
        res = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True)
        generated.append({
            "identifier": ident,
            "path": str(out_png),
            "ok": res.returncode == 0 and out_png.exists(),
            "error": "" if res.returncode == 0 else (res.stderr or res.stdout)[-400:],
        })
    return generated


def render_markdown_report(report: dict, cards: list[dict], slug: str) -> str:
    gate_badge = "PASS" if report.get("render_gate_passed") else "BLOCKED (resolve flagged items before rendering)"
    lines = [
        f"# Claims & Conflicts Audit — {report.get('script_title') or slug}",
        "",
        f"- **Date:** {date.today().isoformat()}",
        f"- **Render Gate:** **{gate_badge}**",
        f"- **Summary:** {report.get('summary', '')}",
        "",
        "## 1. Claims Audit",
        "| # | Claim (exact words) | Time / Section | Source (PMID / DOI) | Status | Notes |",
        "|---|---|---|---|---|---|",
    ]
    for i, c in enumerate(report.get("claims", []), 1):
        status_icon = "✅ verified" if c["status"] == "verified" else f"⚠️ {c['status']}"
        src = c.get("source_pmid_or_doi") or "—"
        note = (c.get("evidence_summary") or "").replace("|", "/").replace("\n", " ")
        claim_txt = (c.get("claim_text") or "").replace("|", "/").replace("\n", " ")
        lines.append(f"| {i} | {claim_txt} | {c.get('location_or_time', '')} | {src} | {status_icon} | {note} |")

    conflicts = report.get("conflicts", [])
    lines.extend(["", "## 2. Prior-Script Conflicts"])
    if not conflicts:
        lines.append("No contradictions found against prior scripts in `videos/`.")
    else:
        for i, cf in enumerate(conflicts, 1):
            lines.append(f"{i}. **vs `{cf['prior_video']}`:** {cf['conflict_reason']}")
            lines.append(f"   - Prior: \"{cf['prior_quote']}\"")
            lines.append(f"   - Current: \"{cf['current_quote']}\"")
            lines.append(f"   - **Question:** {cf['question_for_creator']}")

    questions = [
        c["question_for_creator"]
        for c in report.get("claims", [])
        if c["status"] != "verified" and c.get("question_for_creator")
    ] + [cf["question_for_creator"] for cf in conflicts if cf.get("question_for_creator")]

    if questions:
        lines.extend(["", "## 3. Questions for Creator (Must Resolve Before Rendering)"])
        for i, q in enumerate(questions, 1):
            lines.append(f"{i}. {q}")

    if cards:
        lines.extend(["", "## 4. Study Cards Generated"])
        for card in cards:
            rel = Path(card["path"]).relative_to(ROOT) if Path(card["path"]).is_relative_to(ROOT) else card["path"]
            mark = "✅" if card["ok"] else "❌"
            lines.append(f"- {mark} `{card['identifier']}` → `{rel}`" + (f" ({card['error']})" if card.get("error") else ""))

    lines.extend([
        "",
        "## 5. Mandatory Video Disclaimer Check",
        f"Every rendered video must display verbatim: `\"{MANDATORY_DISCLAIMER}\"`",
        "",
    ])
    return "\n".join(lines)


def check_render_gate(slug_or_dir: str) -> int:
    """Deterministic pre-render gate: blocks render if claims are flagged or disclaimer is missing."""
    vdir = Path(slug_or_dir).expanduser()
    if not vdir.exists() and (VIDEOS_DIR / slug_or_dir).exists():
        vdir = VIDEOS_DIR / slug_or_dir
    vdir = vdir.resolve()

    if not vdir.exists():
        print(f"FAIL: Video directory not found: {slug_or_dir}")
        return 1

    errors: list[str] = []

    # 1. Claims & Conflicts audit JSON check
    audit_json = vdir / "claims_audit.json"
    if not audit_json.exists():
        errors.append(
            f"Missing {audit_json.relative_to(ROOT)} — run `python3 tools/audit_script.py {vdir.name}` first."
        )
    else:
        data = json.loads(audit_json.read_text(encoding="utf-8"))
        flagged = [c for c in data.get("claims", []) if c.get("status") != "verified"]
        conflicts = data.get("conflicts", [])
        if flagged:
            errors.append(f"{len(flagged)} claim(s) still flagged/unverified in claims_audit.json.")
        if conflicts:
            errors.append(f"{len(conflicts)} unresolved conflict(s) with prior scripts in claims_audit.json.")
        if not data.get("render_gate_passed", False) and not flagged and not conflicts:
            errors.append("claims_audit.json has render_gate_passed=false.")

    # 2. Mandatory Video Disclaimer check (when HyperFrames project exists)
    proj = vdir / "project"
    if proj.exists():
        found_disclaimer = False
        for html_file in proj.rglob("*.html"):
            if MANDATORY_DISCLAIMER in html_file.read_text(encoding="utf-8", errors="ignore"):
                found_disclaimer = True
                break
        if not found_disclaimer:
            errors.append(
                f'Mandatory Video Disclaimer missing from {proj.relative_to(ROOT)}/*.html: "{MANDATORY_DISCLAIMER}"'
            )

    if errors:
        print(f"RENDER GATE BLOCKED for `{vdir.name}`:")
        for e in errors:
            print(f"  ✗ {e}")
        return 1

    print(f"RENDER GATE PASSED for `{vdir.name}` (all claims verified, 0 conflicts, mandatory disclaimer present).")
    return 0


def _build_preindexed_stances_block(script_text: str, exclude_slug: str = "", limit: int = 5) -> str:
    """Build a compact zero-API-call block of prior Black Flag stances & numeric claims."""
    if _local_index is None or not script_text.strip():
        return ""
    try:
        res = _local_index.find_potential_conflicts(script_text, exclude_slug=exclude_slug, limit=limit)
    except Exception as exc:
        log.warning("local_index conflict pre-scan failed: %s", exc)
        return ""

    matches = res.get("matches") or []
    prior_claims = res.get("prior_claims") or []
    if not matches and not prior_claims:
        return ""

    lines = [
        "## Pre-Indexed Prior Black Flag Stances (0 API Calls)",
        f"Keywords checked: {', '.join(res.get('keywords') or [])} | Query time: {res.get('elapsed_ms', 0)} ms",
    ]
    for m in matches[:limit]:
        nums = f" | Numbers: {', '.join(m['numbers'][:4])}" if m.get("numbers") else ""
        lines.append(f"- [{m['source_type']}] `{m['slug']}` ({m['rel_path']}){nums}: {m.get('snippet', '')}")
    if prior_claims:
        lines.append("Relevant prior numeric claims:")
        for c in prior_claims[:5]:
            lines.append(f"  - `{c['slug']}` ({c['source_type']}): {c['claim_text']}")
    return "\n".join(lines)


SYSTEM_INSTRUCTIONS = """You are the Black Flag Performance Claims & Conflicts Gate auditor.

Your job is to rigorously audit every factual, scientific, physiological, nutritional, or numeric claim in the provided script/transcript using ONLY verified tool outputs.

Rules:
1. Extract every concrete factual/scientific claim or number verbatim from the script.
2. Be fast and economical with tool calls (aim for <= 8 tool calls total):
   - If the script already cites a PMID or DOI, call `verify_pmid_or_doi` directly.
   - Otherwise, run 1 targeted `search_pubmed` (or `search_openalex`) call per distinct scientific topic—do NOT run repeated variations if the first search already answers it.
   - Review the `Pre-Indexed Prior Black Flag Stances (0 API Calls)` block in the prompt first; only call `search_prior_scripts` if you need an extra targeted query for a specific topic.
   - NEVER invent a PMID, DOI, author, or study result. Only cite identifiers actually returned by a tool call.
   - Mark `status="verified"` ONLY when a returned abstract/metadata directly supports the claim and number.
   - If a claim cannot be confirmed from the returned abstracts, mark `status="flagged_unsupported"` or `status="flagged_needs_source"` and write a clear `question_for_creator`.
3. If `search_prior_scripts` reveals a real contradiction with a past Black Flag Performance video, populate `conflicts` and mark the conflicting claim `flagged_conflict`.
4. Populate `verified_studies` with verified PMIDs/DOIs that deserve a visual study title card in the video, including a crisp 2-4 word `highlight_phrase` taken verbatim from the paper's title.
5. Set `render_gate_passed = True` ONLY if EVERY claim is `verified` AND `conflicts` is empty. Otherwise set `render_gate_passed = False`.
"""


def _ensure_loopback_no_proxy() -> None:
    """Ensure local SDK harness WebSocket (127.0.0.1) is never routed through an HTTP proxy."""
    for var in ("NO_PROXY", "no_proxy"):
        cur = os.environ.get(var, "")
        parts = [p.strip() for p in cur.split(",") if p.strip()]
        for host in ("127.0.0.1", "localhost"):
            if host not in parts:
                parts.append(host)
        os.environ[var] = ",".join(parts)


async def run_audit(args: argparse.Namespace) -> int:
    _ensure_loopback_no_proxy()
    load_dotenv(ROOT / ".env")
    load_dotenv(ROOT / "tools" / ".env")

    model = (args.model or "").strip() or os.environ.get("BFP_DEFAULT_MODEL", "").strip() or None

    if args.check_render:
        return check_render_gate(args.check_render)

    if not args.target:
        log.error("Provide a script path or video slug, or use --check-render <slug>.")
        return 2

    slug, text, video_dir, output_dir = resolve_target(args.target)

    if args.dry_run:
        api_status = "SET" if os.environ.get("GEMINI_API_KEY") else "MISSING"
        print("Black Flag Claims & Conflicts Auditor — Dry Run")
        print(f"  Target:         {args.target}")
        print(f"  Resolved slug:  {slug}")
        print(f"  Input length:   {len(text)} chars")
        print(f"  Output dir:     {output_dir}")
        print(f"  Make cards:     {args.make_cards}")
        print(f"  Model:          {model or 'sdk-default'}")
        print(f"  GEMINI_API_KEY: {api_status}")
        return 0

    if not os.environ.get("GEMINI_API_KEY"):
        log.error(
            "GEMINI_API_KEY is not set. Add GEMINI_API_KEY=your-key to %s "
            "(create a key at https://aistudio.google.com/app/api-keys).",
            ROOT / ".env",
        )
        return 1

    config_kwargs: dict = dict(
        system_instructions=SYSTEM_INSTRUCTIONS,
        tools=[search_pubmed, verify_pmid_or_doi, search_openalex, search_prior_scripts],
        response_schema=AuditReport,
        capabilities=types.CapabilitiesConfig(
            agent_behavior=types.AgentBehavior.AUTONOMOUS,
            enabled_tools=[types.BuiltinTools.FINISH],
        ),
        budget_config=types.BudgetConfig(
            max_model_calls=8,
            max_tool_calls=14,
        ),
    )
    if model:
        config_kwargs["model"] = model
    config = LocalAgentConfig(**config_kwargs)

    prior_stances_block = _build_preindexed_stances_block(text, exclude_slug=slug, limit=5)
    prompt_parts = [
        f"Audit the following Black Flag Performance script/transcript (current slug: `{slug}`).\n"
        f"Verify every factual/scientific claim and number via PubMed/OpenAlex/CrossRef, "
        f"and check the pre-indexed prior stances below (or call `search_prior_scripts` with `exclude_slug='{slug}'` if needed) for contradictions."
    ]
    if prior_stances_block:
        prompt_parts.append(prior_stances_block)
    prompt_parts.append(f"--- SCRIPT START ---\n{text}\n--- SCRIPT END ---")
    prompt = "\n\n".join(prompt_parts)

    log.info("Running Claims & Conflicts SDK audit for `%s` (%d chars)...", slug, len(text))
    async with Agent(config) as agent:
        response = await agent.chat(prompt)
        data = await response.structured_output()

    if not data:
        log.error("Agent did not return valid structured output.")
        return 1

    # Enforce deterministic render_gate_passed invariant in Python as well
    has_flagged = any(c.get("status") != "verified" for c in data.get("claims", []))
    has_conflicts = bool(data.get("conflicts"))
    data["render_gate_passed"] = (not has_flagged) and (not has_conflicts)

    cards: list[dict] = []
    if args.make_cards and data.get("verified_studies"):
        cards = generate_study_cards(data["verified_studies"], video_dir, output_dir, theme=args.theme)
        data["generated_study_cards"] = cards

    json_path = output_dir / "claims_audit.json"
    md_path = output_dir / "CLAIMS_AUDIT.md"
    json_path.write_text(json.dumps(data, indent=2), encoding="utf-8")
    md_path.write_text(render_markdown_report(data, cards, slug), encoding="utf-8")

    n_claims = len(data.get("claims", []))
    n_flagged = sum(1 for c in data.get("claims", []) if c.get("status") != "verified")
    n_conflicts = len(data.get("conflicts", []))
    gate = "PASS" if data["render_gate_passed"] else "BLOCKED"

    print(f"\n✓ Audit complete for `{slug}` — Render Gate: {gate}")
    print(f"  Claims:    {n_claims} total ({n_claims - n_flagged} verified, {n_flagged} flagged)")
    print(f"  Conflicts: {n_conflicts}")
    if cards:
        ok_cards = sum(1 for c in cards if c["ok"])
        print(f"  Cards:     {ok_cards}/{len(cards)} generated")
    print(f"  JSON:      {json_path.relative_to(ROOT) if json_path.is_relative_to(ROOT) else json_path}")
    print(f"  Report:    {md_path.relative_to(ROOT) if md_path.is_relative_to(ROOT) else md_path}")

    return 0 if data["render_gate_passed"] else 1


def parse_args() -> argparse.Namespace:
    ap = argparse.ArgumentParser(
        description="Automated Claims & Conflicts Gate + Study Card Factory (Google Antigravity SDK)."
    )
    ap.add_argument("target", nargs="?", help="Path to script.md or video folder/slug in videos/.")
    ap.add_argument("--make-cards", action="store_true", help="Auto-generate study card PNGs for verified studies.")
    ap.add_argument("--theme", choices=["pubmed", "dark"], default="pubmed", help="Study card theme (default: pubmed).")
    ap.add_argument("--check-render", metavar="SLUG", help="Run deterministic pre-render gate on videos/<SLUG>.")
    ap.add_argument("--model", default=None, help="Optional Gemini model ID override (defaults to BFP_DEFAULT_MODEL or SDK default).")
    ap.add_argument("--dry-run", action="store_true", help="Check target and API key without calling Gemini.")
    return ap.parse_args()


def main() -> None:
    args = parse_args()
    try:
        code = asyncio.run(run_audit(args))
    except KeyboardInterrupt:
        code = 130
    sys.exit(code)


if __name__ == "__main__":
    main()
