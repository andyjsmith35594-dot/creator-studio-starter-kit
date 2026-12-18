#!/usr/bin/env python3
"""Black Flag Performance — Local Google Antigravity SDK Agent Backend.

HTTP + SSE server powering local buttons ("Audit Claims", "Generate Study Cards",
"Tighten & Scaffold Short", "Script Pacing & Cues") and persistent multi-turn
session history for both `tools/studio/` and `tools/teleprompter/`.

Usage:
    python3 tools/agent_backend/server.py --port 8765
"""
from __future__ import annotations

import argparse
import asyncio
import json
import logging
import os
import sys
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import uvicorn
from dotenv import load_dotenv
from google.antigravity import Agent, LocalAgentConfig, types
from google.antigravity.hooks import hooks
from starlette.applications import Starlette
from starlette.middleware.cors import CORSMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse, StreamingResponse
from starlette.routing import Route

BACKEND_DIR = Path(__file__).resolve().parent
ROOT = BACKEND_DIR.parent.parent
TOOLS_DIR = ROOT / "tools"

if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

from custom_tools import (  # noqa: E402
    ALL_CUSTOM_TOOLS,
    MANDATORY_DISCLAIMER,
    list_raw_footage,
)
from session_store import SDK_SESSIONS_DIR, SessionStore  # noqa: E402

try:
    import local_index as _local_index  # noqa: E402
except Exception:
    _local_index = None

# Load workspace env files (never print keys)
load_dotenv(TOOLS_DIR / ".env")
load_dotenv(ROOT / ".env")

# Ensure localhost WebSocket connections (used by the SDK local runtime) never go through a proxy
for _np_var in ("NO_PROXY", "no_proxy"):
    _cur = os.environ.get(_np_var, "")
    _parts = [p.strip() for p in _cur.split(",") if p.strip()]
    for _host in ("127.0.0.1", "localhost"):
        if _host not in _parts:
            _parts.append(_host)
    os.environ[_np_var] = ",".join(_parts)

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
    datefmt="%H:%M:%S",
)
log = logging.getLogger("bfp_agent_backend")

DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = int(os.environ.get("BFP_AGENT_PORT", "8787"))


def _get_default_model() -> str | None:
    model = (os.environ.get("BFP_DEFAULT_MODEL") or "").strip()
    return model or None


def _get_api_tier_config() -> dict[str, Any]:
    raw_tier = (os.environ.get("BFP_API_TIER") or "tier1").strip().lower()
    if raw_tier == "free":
        tier = "free"
        tier_label = "Free Tier"
        default_limit = 20
    else:
        tier = "tier1"
        tier_label = "Tier 1"
        default_limit = 1000

    raw_limit = (os.environ.get("BFP_DAILY_QUOTA_LIMIT") or "").strip()
    try:
        daily_limit = int(raw_limit) if raw_limit else default_limit
    except ValueError:
        daily_limit = default_limit
    if daily_limit <= 0:
        daily_limit = default_limit

    return {
        "tier": tier,
        "tier_label": tier_label,
        "daily_limit": daily_limit,
        "model": _get_default_model() or "sdk-default",
    }


def _enrich_quota(snap: dict[str, Any], cfg: dict[str, Any]) -> dict[str, Any]:
    return {
        **snap,
        "tier": cfg["tier"],
        "tier_label": cfg["tier_label"],
        "model": cfg["model"],
    }


def _get_quota_payload() -> dict[str, Any]:
    cfg = _get_api_tier_config()
    snap = store.get_quota_status(daily_limit=cfg["daily_limit"])
    return _enrich_quota(snap, cfg)


def _increment_quota_payload(calls: int = 1) -> dict[str, Any]:
    cfg = _get_api_tier_config()
    snap = store.increment_quota(calls, daily_limit=cfg["daily_limit"])
    return _enrich_quota(snap, cfg)

ACTION_DEFS: dict[str, dict[str, Any]] = {
    "audit_claims": {
        "id": "audit_claims",
        "label": "Audit Claims",
        "short_label": "Audit Claims",
        "description": "Verify factual/scientific claims & numbers against PubMed/OpenAlex/CrossRef and prior scripts.",
        "apps": ["studio", "teleprompter"],
    },
    "generate_study_cards": {
        "id": "generate_study_cards",
        "label": "Generate Study Cards",
        "short_label": "Study Cards",
        "description": "Verify cited studies and render transparent PubMed-style title card PNGs into project/assets/.",
        "apps": ["studio", "teleprompter"],
    },
    "tighten_scaffold": {
        "id": "tighten_scaffold",
        "label": "Tighten & Scaffold Short",
        "short_label": "Tighten & Scaffold",
        "description": "Tighten raw talking-head pauses and scaffold a 9:16 Black Flag Short with captions & outro.",
        "apps": ["studio", "teleprompter"],
    },
    "script_check": {
        "id": "script_check",
        "label": "Check Pacing & Cues",
        "short_label": "Pacing & Cues",
        "description": "Check read time, [PAUSE]/[B-ROLL]/[STUDY CARD] cues, and flag uncited claims without rewriting your words.",
        "apps": ["teleprompter", "studio"],
    },
    "frame_qa": {
        "id": "frame_qa",
        "label": "Run Frame QA",
        "short_label": "Frame QA",
        "description": "Inspect rendered HyperFrames sample PNGs for caption/card clearance, contrast, and disclaimer, and auto-patch CSS.",
        "apps": ["studio"],
    },
    "draft_script": {
        "id": "draft_script",
        "label": "Draft Script",
        "short_label": "Draft Script",
        "description": "Draft a teleprompter-ready Black Flag Performance script with verified citations, cues, and disclaimer.",
        "apps": ["studio", "teleprompter"],
    },
    "chat": {
        "id": "chat",
        "label": "Follow-up Chat",
        "short_label": "Chat",
        "description": "Continue an existing persistent agent session with full tool access.",
        "apps": ["studio", "teleprompter"],
    },
}

SYSTEM_INSTRUCTIONS = f"""You are the Black Flag Performance Local Studio & Teleprompter Assistant.

Brand & Editorial Rules (ALWAYS follow):
- Voice & Identity: Sharp, credible, unflinching evidence-based exercise science & nutrition. No bro-science, no hype.
- Creator's Words Are Theirs: Fix grammar only if asked; NEVER silently rewrite the creator's spoken lines.
- Zero Fabrication: NEVER invent a PMID, DOI, study title, author, sample size, or statistic. Only cite studies verified by `search_pubmed`, `search_openalex`, `verify_pmid_or_doi`, or `run_claims_audit_script`.
- Claims & Conflicts Gate: Always flag unsupported claims, missing citations, or contradictions with prior scripts (`search_prior_scripts`), and clearly list **Questions for Creator** to resolve before rendering.
- Mandatory Video Disclaimer: Every video must display verbatim:
  "{MANDATORY_DISCLAIMER}"
- Workspace Safety: Use the provided custom tools to read project files, run audits, generate study cards (`generate_study_card`), tighten/scaffold Shorts (`tighten_and_scaffold_short`), and check the render gate (`check_render_gate`).
- Keep responses concise, structured in clean Markdown with clear headings, bullet points, and clickable file paths relative to the workspace when files are created or updated.
"""


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _safe_str(value: Any, limit: int = 300) -> str:
    text = str(value or "")
    return text if len(text) <= limit else text[: limit - 1] + "…"


@dataclass
class RunState:
    run_id: str
    session_id: str
    action: str
    status: str = "queued"  # queued | running | completed | cancelled | error
    events: list[dict[str, Any]] = field(default_factory=list)
    subscribers: list[asyncio.Queue[dict[str, Any] | None]] = field(default_factory=list)
    tool_events: list[dict[str, Any]] = field(default_factory=list)
    response_chunks: list[str] = field(default_factory=list)
    active_response: Any = None
    task: asyncio.Task[Any] | None = None
    cancelled: bool = False
    error: str = ""

    def emit(self, event_type: str, data: dict[str, Any]) -> None:
        payload = {
            "type": event_type,
            "run_id": self.run_id,
            "session_id": self.session_id,
            "ts": _utc_now(),
            **data,
        }
        self.events.append(payload)
        for q in list(self.subscribers):
            q.put_nowait(payload)

    def finish_stream(self) -> None:
        for q in list(self.subscribers):
            q.put_nowait(None)


store = SessionStore()
active_runs: dict[str, RunState] = {}


def _build_action_prompt(action: str, payload: dict[str, Any]) -> tuple[str, str]:
    """Build (session_title, prompt) for a preset button action or follow-up chat."""
    project_slug = str(payload.get("project_slug") or "").strip()
    script_text = str(payload.get("script_text") or "").strip()
    script_name = str(payload.get("script_name") or "").strip()
    footage_path = str(payload.get("footage_path") or "").strip()
    user_prompt = str(payload.get("prompt") or "").strip()
    theme = str(payload.get("theme") or "pubmed").strip()
    tighten = bool(payload.get("tighten", True))
    drop_retakes = bool(payload.get("drop_retakes", False))

    if action == "audit_claims":
        label = project_slug or script_name or "Current Script"
        title = f"Audit Claims — {label}"
        parts = ["Run a thorough Black Flag Performance Claims & Conflicts Gate audit."]
        if project_slug:
            parts.append(f"Target project slug: `{project_slug}`.")
            parts.append(
                f"Call `read_project_context(slug={project_slug!r})` and `run_claims_audit_script(target={project_slug!r})` "
                "(or verify every claim/number with `verify_pmid_or_doi` / `search_pubmed` and `search_prior_scripts`)."
            )
            parts.append(f"Also run `check_render_gate(slug={project_slug!r})` if a project folder exists.")
        if script_text:
            parts.append(
                f"Here is the live script text ({script_name or 'Teleprompter script'}):\n\n```markdown\n{script_text[:12000]}\n```"
            )
            if _local_index is not None:
                try:
                    pre = _local_index.find_potential_conflicts(script_text, exclude_slug=project_slug, limit=5)
                    pre_matches = pre.get("matches") or []
                    if pre_matches:
                        pre_lines = [
                            "## Pre-Indexed Prior Black Flag Stances (0 API Calls)",
                            f"Keywords: {', '.join(pre.get('keywords') or [])} ({pre.get('elapsed_ms', 0)} ms)",
                        ]
                        for m in pre_matches:
                            nums = f" | Numbers: {', '.join(m['numbers'][:4])}" if m.get("numbers") else ""
                            pre_lines.append(f"- [{m['source_type']}] `{m['slug']}` ({m['rel_path']}){nums}: {m.get('snippet', '')}")
                        parts.append("\n".join(pre_lines))
                except Exception:
                    pass
            parts.append(
                "Verify every scientific/numeric claim using `verify_pmid_or_doi` / `search_pubmed` / `search_openalex`, "
                "review the pre-indexed prior stances (or call `search_prior_scripts` if needed) for contradictions with prior videos, and list exact **Questions for Creator** "
                "for anything flagged or uncited."
            )
        if user_prompt:
            parts.append(f"Extra creator note: {user_prompt}")
        parts.append(
            "Summarize: (1) Verified claims with real PMIDs/DOIs, (2) Flagged claims or conflicts with prior videos, "
            "(3) Questions for Creator, and (4) Recommended study cards."
        )
        return title, "\n\n".join(parts)

    if action == "generate_study_cards":
        label = project_slug or script_name or "Script Studies"
        title = f"Study Cards — {label}"
        parts = ["Generate cropped, transparent PubMed-style study title cards for the verified studies in this video/script."]
        if project_slug:
            parts.append(
                f"Target project slug: `{project_slug}`. First call `read_project_context(slug={project_slug!r})` "
                "to inspect `claims_audit.json`, `script.md`, `EDIT_NOTES.md`, and existing assets."
            )
        if script_text:
            parts.append(f"Script text ({script_name or 'Teleprompter'}):\n\n```markdown\n{script_text[:12000]}\n```")
        if user_prompt:
            parts.append(f"Specific studies or instructions from creator: {user_prompt}")
        parts.append(
            f"For each cited or relevant study, verify the real PMID/DOI using `verify_pmid_or_doi` or `search_pubmed` "
            f"(NEVER invent IDs), then call `generate_study_card(source=..., video_slug={project_slug!r}, theme={theme!r}, highlight=...)` "
            "with a crisp 2-4 word verbatim highlight phrase from the title. Report every generated PNG path."
        )
        return title, "\n\n".join(parts)

    if action == "tighten_scaffold":
        label = project_slug or (Path(footage_path).stem if footage_path else "New Short")
        title = f"Tighten & Scaffold — {label}"
        parts = ["Tighten raw talking-head footage and scaffold a 9:16 Black Flag Short."]
        if footage_path and project_slug:
            parts.append(
                f"Call `tighten_and_scaffold_short(slug={project_slug!r}, footage_path={footage_path!r}, "
                f"tighten={tighten!r}, drop_retakes={drop_retakes!r})`."
            )
        else:
            parts.append(
                "First call `list_raw_footage()` to see the newest raw recordings in `01_raw_footage/`. "
                + (f"Use footage path `{footage_path}` if valid. " if footage_path else "Use the newest raw recording if the creator did not specify one. ")
                + (f"Use project slug `{project_slug}`. " if project_slug else "Derive a clean kebab-case slug from the filename/topic. ")
                + f"Then call `tighten_and_scaffold_short(..., tighten={tighten!r}, drop_retakes={drop_retakes!r})`."
            )
        if user_prompt:
            parts.append(f"Extra instructions: {user_prompt}")
        parts.append(
            "When finished, report the created project directory, whether tightening & transcription succeeded, "
            "and the next recommended step (e.g., Audit Claims or Preview in Studio)."
        )
        return title, "\n\n".join(parts)

    if action == "script_check":
        label = script_name or project_slug or "Teleprompter Script"
        title = f"Pacing & Cues — {label}"
        parts = [
            "Review this script for Teleprompter readiness WITHOUT rewriting the creator's voice or lines."
        ]
        if project_slug and not script_text:
            parts.append(f"Call `read_project_context(slug={project_slug!r})` to read the script/transcript.")
        if script_text:
            parts.append(f"Script ({label}):\n\n```markdown\n{script_text[:12000]}\n```")
        if user_prompt:
            parts.append(f"Creator note: {user_prompt}")
        parts.append(
            "Provide:\n"
            "1. Word count & estimated read time at 145 WPM (Shorts target: 45–60s).\n"
            "2. Suggested `[PAUSE]`, `[B-ROLL]`, and `[STUDY CARD]` cue placements (referring to exact phrases without changing wording).\n"
            "3. Any factual/numeric claims that need a citation before filming.\n"
            "4. Confirmation reminder for the Mandatory Video Disclaimer."
        )
        return title, "\n\n".join(parts)

    if action == "frame_qa":
        label = project_slug or "Current Project"
        title = f"Frame QA — {label}"
        inspect_only = bool(payload.get("inspect_only", False))
        max_rounds = int(payload.get("max_rounds") or 2)
        parts = [
            "Run Multimodal Frame QA (`qa_frames.py`) on the HyperFrames composition to verify layout, contrast, "
            "caption clearance (`y ≈ 1175px`), lower-third study/warning cards (`y ≈ 1320–1395px`), and Mandatory Video Disclaimer visibility."
        ]
        if project_slug:
            parts.append(
                f"Call `run_frame_qa(slug={project_slug!r}, inspect_only={inspect_only!r}, max_rounds={max_rounds!r})`."
            )
        else:
            parts.append(
                "First call `list_workspace_videos()` to see available projects with `has_project=true`, "
                "or ask the creator which project slug to inspect."
            )
        if user_prompt:
            parts.append(f"Extra instructions: {user_prompt}")
        parts.append(
            "Summarize: (1) Overall pass/fail status, (2) Frame-by-frame inspection results, "
            "(3) Any CSS coordinate/contrast patches applied (and remind to Reload Preview in Studio if patched), "
            "and (4) Report paths (`FRAME_QA.md` / `frame_qa_report.json`)."
        )
        return title, "\n\n".join(parts)

    if action == "draft_script":
        label = project_slug or script_name or "New Script"
        title = f"Draft Script — {label}"
        studio_meta: dict[str, Any] = {}
        inbox_files: list[str] = []
        existing_script = ""
        if project_slug:
            vdir = ROOT / "videos" / project_slug
            studio_json = vdir / "studio.json"
            if studio_json.exists():
                try:
                    studio_meta = json.loads(studio_json.read_text(encoding="utf-8"))
                except Exception:
                    studio_meta = {}
            inbox_dir = vdir / "assets_inbox"
            if inbox_dir.exists():
                inbox_files = sorted(
                    p.name for p in inbox_dir.iterdir() if p.is_file() and not p.name.startswith(".")
                )
            script_file = vdir / "SCRIPT.md"
            if script_file.exists():
                existing_script = script_file.read_text(encoding="utf-8", errors="ignore")[:8000]

        aspect = str(studio_meta.get("aspect") or payload.get("aspect") or "9:16").strip()
        edit_goal = str(studio_meta.get("editGoal") or payload.get("editGoal") or "").strip()
        reference = studio_meta.get("reference") if isinstance(studio_meta.get("reference"), dict) else None
        target_len = (
            "5–12 min (~750–1,800 words, 16:9 Long-Form)"
            if aspect == "16:9"
            else "45–60s (~110–145 words @ 145 WPM, 9:16 Short)"
        )

        parts = [
            f"Draft a teleprompter-ready Black Flag Performance script for project `{label}` (format: `{aspect}`, target length: {target_len}).",
            "Read `brand/about_me/` (voice, positioning, competitors) and `brand/hook_rubric.md` first so the script matches the creator's exact voice: sharp, calm, credible, evidence-based, zero hype.",
        ]
        if edit_goal:
            parts.append(f"**Edit Goal:** {edit_goal}")
        if reference:
            ref_lines = ["**Outlier Reference Metadata:**"]
            if reference.get("channel"):
                score_val = reference.get("outlierScore")
                score_str = f" ({float(score_val):.1f}× outlier)" if score_val is not None else ""
                ref_lines.append(f"- Channel: {reference.get('channel')}{score_str}")
            if reference.get("title"):
                ref_lines.append(f"- Title: {reference.get('title')}")
            if reference.get("archetype"):
                ref_lines.append(f"- Hook Archetype: {reference.get('archetype')}")
            if reference.get("openingHook"):
                ref_lines.append(f"- Opening Hook: \"{reference.get('openingHook')}\"")
            if reference.get("url"):
                ref_lines.append(f"- URL: {reference.get('url')}")
            ref_lines.append(
                "Adapt the reference's hook structure and curiosity gap into an original Black Flag Performance opening — NEVER copy lines verbatim."
            )
            parts.append("\n".join(ref_lines))
        if inbox_files:
            parts.append(
                "**Assets Inbox (`assets_inbox/`):**\n"
                + "\n".join(f"- videos/{project_slug}/assets_inbox/{fname}" for fname in inbox_files)
            )
        if script_text or existing_script:
            parts.append(
                "Current draft/notes in `SCRIPT.md`:\n\n```markdown\n"
                + (script_text or existing_script)[:8000]
                + "\n```"
            )
        if user_prompt:
            parts.append(f"Creator instructions: {user_prompt}")

        parts.append(
            "Mandatory Requirements:\n"
            "1. Verify EVERY statistic, sample size, and study claim with `search_pubmed`, `search_openalex`, or `verify_pmid_or_doi` — NEVER invent a study, PMID, DOI, or number.\n"
            "2. Check consistency with prior videos using `search_prior_scripts` and flag any conflicts or open questions.\n"
            "3. Include teleprompter cues `[PAUSE]`, `[B-ROLL]`, and `[STUDY CARD]` cleanly inline.\n"
            f'4. Include the exact Mandatory Video Disclaimer verbatim:\n   "{MANDATORY_DISCLAIMER}"\n'
            + (
                f"5. Write the finished clean Markdown script directly to `videos/{project_slug}/SCRIPT.md` (and also output the full Markdown script in your reply inside a ```markdown block)."
                if project_slug
                else "5. Output the full clean Markdown script in your reply inside a ```markdown block."
            )
        )
        return title, "\n\n".join(parts)

    # Default: follow-up chat
    short_title = (user_prompt[:52] + "…") if len(user_prompt) > 52 else (user_prompt or "Studio Agent Chat")
    if project_slug:
        prompt = f"[Active project: `{project_slug}`]\n\n{user_prompt}"
    elif script_text and not payload.get("session_id"):
        prompt = f"[Loaded script: `{script_name or 'Teleprompter'}`]\n\n```markdown\n{script_text[:8000]}\n```\n\n{user_prompt}"
    else:
        prompt = user_prompt or "How can you help with my current project?"
    return short_title, prompt


async def _execute_agent_run(
    run: RunState,
    *,
    prompt: str,
    existing_conversation_id: str | None = None,
) -> None:
    """Run the Google Antigravity SDK agent and push live SSE events into `run`."""
    run.status = "running"
    run.emit("status", {"status": "running", "message": "Starting Google Antigravity SDK agent…"})

    # Per-run lifecycle hooks for live tool progress streaming
    @hooks.pre_tool_call_decide
    async def on_pre_tool(data: types.ToolCall) -> types.HookResult:
        tool_name = getattr(data, "name", "tool")
        tool_args = getattr(data, "args", None) or getattr(data, "arguments", None) or {}
        evt = {
            "phase": "start",
            "tool": tool_name,
            "args": _safe_str(tool_args, 240),
            "ts": _utc_now(),
        }
        run.tool_events.append(evt)
        run.emit("tool_start", {"tool": tool_name, "args": evt["args"]})
        return types.HookResult(allow=True)

    @hooks.post_tool_call
    async def on_post_tool(data: Any) -> None:
        tool_name = getattr(data, "name", None) or getattr(getattr(data, "tool_call", None), "name", "tool")
        evt = {
            "phase": "end",
            "tool": str(tool_name),
            "ts": _utc_now(),
        }
        run.tool_events.append(evt)
        run.emit("tool_end", {"tool": str(tool_name)})
        quota_snap = _increment_quota_payload(1)
        run.emit("quota", quota_snap)

    @hooks.on_tool_error
    async def on_tool_err(data: Exception) -> None:
        msg = _safe_str(data, 300)
        evt = {
            "phase": "error",
            "error": msg,
            "ts": _utc_now(),
        }
        run.tool_events.append(evt)
        run.emit("tool_error", {"error": msg})
        return None

    api_key = os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY")
    if not api_key:
        err_msg = (
            "GEMINI_API_KEY is not set. Add GEMINI_API_KEY=... to tools/.env "
            "(get a key at https://aistudio.google.com/app/api-keys)."
        )
        run.status = "error"
        run.error = err_msg
        store.update_session(run.session_id, status="error")
        store.add_message(run.session_id, role="assistant", action=run.action, content=err_msg, status="error")
        run.emit("error", {"error": err_msg})
        run.finish_stream()
        return

    config_kwargs: dict[str, Any] = {
        "system_instructions": SYSTEM_INSTRUCTIONS,
        "tools": ALL_CUSTOM_TOOLS,
        "hooks": [on_pre_tool, on_post_tool, on_tool_err],
        "workspaces": [str(ROOT)],
        "save_dir": str(SDK_SESSIONS_DIR),
        "api_key": api_key,
        "capabilities": types.CapabilitiesConfig(
            agent_behavior=types.AgentBehavior.AUTONOMOUS,
        ),
    }
    if existing_conversation_id:
        config_kwargs["conversation_id"] = existing_conversation_id
    default_model = _get_default_model()
    if default_model:
        config_kwargs["model"] = default_model

    config = LocalAgentConfig(**config_kwargs)

    # Count initial model call toward daily API telemetry
    initial_quota = _increment_quota_payload(1)
    run.emit("quota", initial_quota)

    try:
        async with Agent(config=config) as agent:
            conv_id = getattr(agent, "conversation_id", "") or existing_conversation_id or ""
            if conv_id:
                store.update_session(run.session_id, conversation_id=conv_id, status="running")
                run.emit("session", {"conversation_id": conv_id})

            response = await agent.chat(prompt)
            run.active_response = response

            async for chunk in response:
                if run.cancelled:
                    break
                text_chunk = str(chunk)
                if text_chunk:
                    run.response_chunks.append(text_chunk)
                    run.emit("token", {"text": text_chunk})

            final_conv_id = getattr(agent, "conversation_id", "") or conv_id
            full_text = "".join(run.response_chunks).strip()

            if run.cancelled:
                run.status = "cancelled"
                store.update_session(run.session_id, conversation_id=final_conv_id, status="cancelled")
                store.add_message(
                    run.session_id,
                    role="assistant",
                    action=run.action,
                    content=full_text or "(Run cancelled by user)",
                    tool_events=run.tool_events,
                    status="cancelled",
                )
                run.emit("cancelled", {"conversation_id": final_conv_id, "text": full_text})
            else:
                run.status = "completed"
                store.update_session(run.session_id, conversation_id=final_conv_id, status="completed")
                store.add_message(
                    run.session_id,
                    role="assistant",
                    action=run.action,
                    content=full_text,
                    tool_events=run.tool_events,
                    status="completed",
                )
                run.emit(
                    "done",
                    {
                        "status": "completed",
                        "conversation_id": final_conv_id,
                        "text": full_text,
                        "tool_count": sum(1 for e in run.tool_events if e.get("phase") == "start"),
                    },
                )
    except asyncio.CancelledError:
        run.cancelled = True
        run.status = "cancelled"
        partial = "".join(run.response_chunks).strip()
        store.update_session(run.session_id, status="cancelled")
        store.add_message(
            run.session_id,
            role="assistant",
            action=run.action,
            content=partial or "(Run cancelled by user)",
            tool_events=run.tool_events,
            status="cancelled",
        )
        run.emit("cancelled", {"text": partial})
    except Exception as exc:
        log.exception("Agent run %s failed", run.run_id)
        raw_err = f"{type(exc).__name__}: {exc}"
        lower_err = raw_err.lower()
        if "429" in raw_err or "resource_exhausted" in lower_err or "quota" in lower_err:
            tier_label = _get_api_tier_config()["tier_label"]
            err_msg = (
                f"{tier_label} quota/rate limit reached (Gemini API 429 / RESOURCE_EXHAUSTED). "
                "Wait for your quota window to reset or check your API key/tier in .env.\n\n"
                f"Details: {raw_err}"
            )
        else:
            err_msg = raw_err
        run.status = "error"
        run.error = err_msg
        store.update_session(run.session_id, status="error")
        store.add_message(
            run.session_id,
            role="assistant",
            action=run.action,
            content=f"Error: {err_msg}",
            tool_events=run.tool_events,
            status="error",
        )
        run.emit("error", {"error": err_msg})
    finally:
        run.emit("quota", _get_quota_payload())
        run.active_response = None
        run.finish_stream()


# =============================================================================
# HTTP & SSE Route Handlers
# =============================================================================

async def health_endpoint(_request: Request) -> JSONResponse:
    has_key = bool(os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY"))
    tier_cfg = _get_api_tier_config()
    return JSONResponse(
        {
            "ok": True,
            "service": "bfp-agent-backend",
            "workspace": str(ROOT),
            "has_api_key": has_key,
            "model": tier_cfg["model"],
            "tier": tier_cfg["tier"],
            "active_runs": sum(1 for r in active_runs.values() if r.status in ("queued", "running")),
            "actions": list(ACTION_DEFS.keys()),
            "quota": _get_quota_payload(),
        }
    )


async def quota_endpoint(_request: Request) -> JSONResponse:
    quota = _get_quota_payload()
    return JSONResponse({"ok": True, "quota": quota, **quota})


async def actions_endpoint(_request: Request) -> JSONResponse:
    return JSONResponse({"ok": True, "actions": list(ACTION_DEFS.values())})


async def raw_footage_endpoint(request: Request) -> JSONResponse:
    limit = int(request.query_params.get("limit", "20"))
    data = json.loads(list_raw_footage(limit=limit))
    return JSONResponse({"ok": True, **data})


# =============================================================================
# Zero-Quota Local Index Endpoints (NO quota_usage increment)
# =============================================================================

async def local_index_stats_endpoint(_request: Request) -> JSONResponse:
    if _local_index is None:
        return JSONResponse({"ok": False, "error": "local_index module unavailable"}, status_code=503)
    try:
        stats = _local_index.get_stats()
        return JSONResponse({"ok": True, **stats})
    except Exception as exc:
        return JSONResponse({"ok": False, "error": str(exc)}, status_code=500)


async def local_index_search_endpoint(request: Request) -> JSONResponse:
    if _local_index is None:
        return JSONResponse({"ok": False, "error": "local_index module unavailable"}, status_code=503)
    q = str(request.query_params.get("q") or "").strip()
    pillar = str(request.query_params.get("pillar") or "").strip()
    exclude = str(request.query_params.get("exclude") or "").strip()
    try:
        limit = int(request.query_params.get("limit") or "8")
    except ValueError:
        limit = 8
    try:
        res = _local_index.search(q, exclude_slug=exclude, pillar=pillar, limit=limit)
        return JSONResponse({"ok": True, **res})
    except Exception as exc:
        return JSONResponse({"ok": False, "error": str(exc)}, status_code=500)


async def local_index_rebuild_endpoint(request: Request) -> JSONResponse:
    if _local_index is None:
        return JSONResponse({"ok": False, "error": "local_index module unavailable"}, status_code=503)
    force = request.query_params.get("force", "").lower() in {"1", "true", "yes"}
    try:
        body = await request.body()
        if body:
            payload = json.loads(body.decode("utf-8"))
            if isinstance(payload, dict) and "force" in payload:
                force = bool(payload["force"])
    except Exception:
        pass
    try:
        res = _local_index.rebuild_index(force=force)
        stats = _local_index.get_stats()
        return JSONResponse({"ok": True, **res, "stats": stats})
    except Exception as exc:
        return JSONResponse({"ok": False, "error": str(exc)}, status_code=500)


async def list_sessions_endpoint(request: Request) -> JSONResponse:
    project_slug = request.query_params.get("project_slug") or None
    app_source = request.query_params.get("app_source") or None
    limit = int(request.query_params.get("limit", "50"))
    sessions = store.list_sessions(project_slug=project_slug, app_source=app_source, limit=limit)
    return JSONResponse({"ok": True, "sessions": sessions})


async def get_session_endpoint(request: Request) -> JSONResponse:
    session_id = request.path_params["session_id"]
    session = store.get_session(session_id)
    if not session:
        return JSONResponse({"ok": False, "error": "Session not found"}, status_code=404)
    return JSONResponse({"ok": True, "session": session})


async def delete_session_endpoint(request: Request) -> JSONResponse:
    session_id = request.path_params["session_id"]
    deleted = store.delete_session(session_id)
    if not deleted:
        return JSONResponse({"ok": False, "error": "Session not found"}, status_code=404)
    return JSONResponse({"ok": True, "deleted": session_id})


async def start_run_endpoint(request: Request) -> JSONResponse:
    try:
        payload = await request.json()
    except Exception:
        return JSONResponse({"ok": False, "error": "Invalid JSON body"}, status_code=400)

    action = str(payload.get("action") or "chat").strip()
    if action not in ACTION_DEFS:
        return JSONResponse({"ok": False, "error": f"Unknown action: {action}"}, status_code=400)

    app_source = str(payload.get("app_source") or "studio").strip()
    project_slug = str(payload.get("project_slug") or "").strip()
    requested_session_id = str(payload.get("session_id") or "").strip()

    title, prompt = _build_action_prompt(action, payload)
    existing_conv_id: str | None = None

    if requested_session_id:
        existing = store.get_session(requested_session_id)
        if not existing:
            return JSONResponse({"ok": False, "error": "Session not found"}, status_code=404)
        session_id = requested_session_id
        existing_conv_id = existing.get("conversation_id") or None
        store.update_session(session_id, status="running")
    else:
        created = store.create_session(
            title=title,
            action=action,
            project_slug=project_slug,
            app_source=app_source,
            metadata={
                "script_name": payload.get("script_name") or "",
                "footage_path": payload.get("footage_path") or "",
            },
        )
        session_id = created["id"]

    # Record user turn cleanly
    user_display = str(payload.get("prompt") or "").strip() or f"[{ACTION_DEFS[action]['label']}]"
    if project_slug and action != "chat":
        user_display = f"[{ACTION_DEFS[action]['label']}] ({project_slug})"
    store.add_message(session_id, role="user", action=action, content=user_display, status="completed")

    run_id = uuid.uuid4().hex[:12]
    run = RunState(run_id=run_id, session_id=session_id, action=action)
    active_runs[run_id] = run

    run.task = asyncio.create_task(
        _execute_agent_run(run, prompt=prompt, existing_conversation_id=existing_conv_id)
    )

    return JSONResponse(
        {
            "ok": True,
            "run_id": run_id,
            "session_id": session_id,
            "action": action,
            "status": "running",
        }
    )


async def stream_run_endpoint(request: Request) -> StreamingResponse | JSONResponse:
    run_id = request.path_params["run_id"]
    run = active_runs.get(run_id)
    if not run:
        return JSONResponse({"ok": False, "error": "Run not found"}, status_code=404)

    async def event_generator():
        q: asyncio.Queue[dict[str, Any] | None] = asyncio.Queue()
        # Replay events already emitted before subscriber attached
        for past in list(run.events):
            yield f"event: {past['type']}\ndata: {json.dumps(past)}\n\n"

        if run.status in ("completed", "cancelled", "error"):
            return

        run.subscribers.append(q)
        try:
            while True:
                if await request.is_disconnected():
                    break
                try:
                    evt = await asyncio.wait_for(q.get(), timeout=15.0)
                except asyncio.TimeoutError:
                    yield ": keepalive\n\n"
                    continue
                if evt is None:
                    break
                yield f"event: {evt['type']}\ndata: {json.dumps(evt)}\n\n"
        finally:
            if q in run.subscribers:
                run.subscribers.remove(q)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


async def cancel_run_endpoint(request: Request) -> JSONResponse:
    run_id = request.path_params["run_id"]
    run = active_runs.get(run_id)
    if not run:
        return JSONResponse({"ok": False, "error": "Run not found"}, status_code=404)

    run.cancelled = True
    if run.active_response is not None and hasattr(run.active_response, "cancel"):
        try:
            await run.active_response.cancel()
        except Exception:
            pass
    if run.task and not run.task.done():
        run.task.cancel()

    return JSONResponse({"ok": True, "run_id": run_id, "status": "cancelling"})


routes = [
    Route("/health", health_endpoint, methods=["GET"]),
    Route("/api/quota", quota_endpoint, methods=["GET"]),
    Route("/api/actions", actions_endpoint, methods=["GET"]),
    Route("/api/raw-footage", raw_footage_endpoint, methods=["GET"]),
    Route("/api/local-index/stats", local_index_stats_endpoint, methods=["GET"]),
    Route("/api/local-index/search", local_index_search_endpoint, methods=["GET"]),
    Route("/api/local-index/rebuild", local_index_rebuild_endpoint, methods=["POST"]),
    Route("/api/sessions", list_sessions_endpoint, methods=["GET"]),
    Route("/api/sessions/{session_id}", get_session_endpoint, methods=["GET"]),
    Route("/api/sessions/{session_id}", delete_session_endpoint, methods=["DELETE"]),
    Route("/api/runs", start_run_endpoint, methods=["POST"]),
    Route("/api/runs/{run_id}/stream", stream_run_endpoint, methods=["GET"]),
    Route("/api/runs/{run_id}/cancel", cancel_run_endpoint, methods=["POST"]),
]

app = Starlette(routes=routes)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


def main() -> None:
    parser = argparse.ArgumentParser(description="Black Flag Performance Local Agent Backend")
    parser.add_argument("--host", default=DEFAULT_HOST)
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    args = parser.parse_args()

    log.info("Starting Black Flag Agent Backend on http://%s:%d", args.host, args.port)
    uvicorn.run(app, host=args.host, port=args.port, log_level="info")


if __name__ == "__main__":
    main()
