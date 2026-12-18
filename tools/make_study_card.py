#!/usr/bin/env python3
"""Convenience CLI to generate study title cards for Black Flag Performance videos.

Wraps .agents/skills/study-card/scripts/make_study_card.py and adds --video support.

Usage:
    python3 tools/make_study_card.py <source> --video <video_slug> [--highlight <text>] [--theme <pubmed|dark>]
    python3 tools/make_study_card.py 10.1519/SSC.0000000000000888 -o my_card.png

Examples:
    python3 tools/make_study_card.py "https://doi.org/10.1519/SSC.0000000000000888" --video creatine-timing
    python3 tools/make_study_card.py 39542373 --video protein --highlight "Fat-Free Mass"
"""
import argparse
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BASE_SCRIPT = ROOT / ".agents" / "skills" / "study-card" / "scripts" / "make_study_card.py"


def main():
    p = argparse.ArgumentParser(description="Generate a cropped study title card PNG.")
    p.add_argument("source", nargs="?", help="PubMed URL, PMID, DOI, or article URL")
    p.add_argument("--video", help="Video slug in videos/ (saves card directly into project/assets/)")
    p.add_argument("-o", "--output", help="Output PNG path (overridden by --video if provided)")
    p.add_argument("--theme", choices=["pubmed", "dark"], default="pubmed")
    p.add_argument("--width", type=int, default=960)
    p.add_argument("--highlight", default=None, help="Optional phrase in title to highlight")
    p.add_argument("--max-authors", type=int, default=12)
    p.add_argument("--title", default=None)
    p.add_argument("--authors", default=None)
    p.add_argument("--pmid", default=None)
    p.add_argument("--doi", default=None)
    p.add_argument("--journal", default=None)

    args, unknown = p.parse_known_args()

    if not BASE_SCRIPT.exists():
        sys.exit(f"Base script not found at {BASE_SCRIPT}")

    cmd = [sys.executable, str(BASE_SCRIPT)]
    if args.source:
        cmd.append(args.source)

    out_path = None
    if args.video:
        video_dir = ROOT / "videos" / args.video
        if not video_dir.exists():
            sys.exit(f"Error: videos/{args.video} not found. Run new_bfp_video.py first.")
        project_assets = video_dir / "project" / "assets"
        project_assets.mkdir(parents=True, exist_ok=True)
        out_path = project_assets / "study_card.png"
    elif args.output:
        out_path = Path(args.output)
    else:
        out_path = Path("study_card.png")

    cmd.extend(["-o", str(out_path)])
    cmd.extend(["--theme", args.theme])
    cmd.extend(["--width", str(args.width)])
    if args.highlight:
        cmd.extend(["--highlight", args.highlight])
    if args.max_authors:
        cmd.extend(["--max-authors", str(args.max_authors)])
    if args.title:
        cmd.extend(["--title", args.title])
    if args.authors:
        cmd.extend(["--authors", args.authors])
    if args.pmid:
        cmd.extend(["--pmid", args.pmid])
    if args.doi:
        cmd.extend(["--doi", args.doi])
    if args.journal:
        cmd.extend(["--journal", args.journal])
    cmd.extend(unknown)

    res = subprocess.run(cmd)
    if res.returncode == 0 and out_path.exists():
        print(f"✓ Study card saved: {out_path}")
        if args.video:
            extra_dir = ROOT / "videos" / args.video / "assets"
            if extra_dir.exists():
                shutil.copy2(out_path, extra_dir / "study_card.png")
    sys.exit(res.returncode)


if __name__ == "__main__":
    main()
