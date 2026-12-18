#!/usr/bin/env python3
"""
Black Flag Performance — OBS Live Recording to Podcast MP3 Exporter

Extracts clean voice audio from an OBS .mp4/.mkv recording, trims optional
pre-stream countdown / outro, normalizes to standard podcast loudness (-16 LUFS,
-1.0 dBTP), encodes a 128 kbps mono MP3, and embeds ID3 tags + 3000x3000 cover art.

Usage:
  python3 tools/live_to_podcast.py 01_raw_footage/live/ep01.mp4 \
      --title "Ep 01: Protein Without Overthinking It" \
      --start 02:58
"""

import argparse
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_COVER = ROOT / "03_graphics" / "podcast" / "bfp_podcast_cover_3000x3000.png"
DEFAULT_OUT_DIR = ROOT / "05_exports" / "podcast"


def slugify(text: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return slug or "episode"


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Convert an OBS live recording (.mp4/.mkv) into a normalized -16 LUFS podcast MP3."
    )
    parser.add_argument("input", type=Path, help="Path to OBS recording (.mp4 or .mkv)")
    parser.add_argument("--title", required=True, help="Episode title for ID3 tag and output filename")
    parser.add_argument("--start", default=None, help="Optional start trim timestamp (e.g. 02:58 to skip countdown)")
    parser.add_argument("--end", default=None, help="Optional end trim timestamp (e.g. 42:30)")
    parser.add_argument("--out", type=Path, default=None, help="Optional explicit output .mp3 path")
    parser.add_argument("--cover", type=Path, default=DEFAULT_COVER, help="Podcast cover image (default: 3000x3000 PNG)")
    args = parser.parse_args()

    if not args.input.exists():
        print(f"Error: input file not found: {args.input}", file=sys.stderr)
        return 1

    out_path = args.out or (DEFAULT_OUT_DIR / f"{slugify(args.title)}.mp3")
    out_path.parent.mkdir(parents=True, exist_ok=True)

    cmd = ["ffmpeg", "-y"]
    if args.start:
        cmd += ["-ss", args.start]
    if args.end:
        cmd += ["-to", args.end]
    cmd += ["-i", str(args.input)]

    has_cover = args.cover and args.cover.exists()
    if has_cover:
        cmd += ["-i", str(args.cover)]

    # Podcast-standard voice chain: 80 Hz rumble filter + broadcast -16 LUFS normalization
    cmd += [
        "-map", "0:a:0",
        "-af", "highpass=f=80,loudnorm=I=-16:TP=-1.0:LRA=11",
        "-ac", "1",
        "-ar", "44100",
        "-c:a", "libmp3lame",
        "-b:a", "128k",
    ]

    if has_cover:
        cmd += [
            "-map", "1:v:0",
            "-c:v", "mjpeg",
            "-id3v2_version", "3",
            "-metadata:s:v", "title=Album cover",
            "-metadata:s:v", "comment=Cover (front)",
        ]

    cmd += [
        "-metadata", f"title={args.title}",
        "-metadata", "artist=Coach Andy",
        "-metadata", "album=Black Flag Performance",
        "-metadata", "genre=Podcast",
        "-metadata", "comment=General education only, not medical, nutrition, or individual training advice. Talk to your doctor with health questions.",
        str(out_path),
    ]

    print(f"Exporting podcast MP3 -> {out_path}")
    subprocess.run(cmd, check=True)
    size_mb = out_path.stat().st_size / (1024 * 1024)
    print(f"Done! {out_path} ({size_mb:.1f} MB)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
