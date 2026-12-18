#!/usr/bin/env python3
"""Video + audio rough-cut tightener for talking-head footage.

    python3 tools/rough_cut.py raw.mp4 -o speaker.mp4 --aspect 9:16

Detects pauses longer than --max-gap via FFmpeg silencedetect, trims them down
to --keep-gap micro-pauses with audio cross/micro-fades, optionally transcribes
to flag/drop suspected false-start retakes, applies optional alternating
--punch-in scaling, normalizes audio to -16 LUFS, and writes a .cuts.json EDL.
"""
from __future__ import annotations

import argparse
import difflib
import json
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ASPECT_DIMS = {
    "9:16": (1080, 1920),
    "16:9": (1920, 1080),
}


def tool(name: str) -> str:
    found = shutil.which(name)
    if found:
        return found
    for p in (f"/opt/homebrew/bin/{name}", f"/usr/local/bin/{name}"):
        if Path(p).exists():
            return p
    sys.exit(f"{name} not found. Install it with: brew install ffmpeg")


def filter_script_flag(ffmpeg_bin: str) -> str:
    """Return -filter_complex_script on older FFmpeg, or -/filter_complex on FFmpeg 7+/9+."""
    res = subprocess.run(
        [ffmpeg_bin, "-hide_banner", "-h", "full"],
        capture_output=True,
        text=True,
    )
    if "-filter_complex_script" in res.stdout:
        return "-filter_complex_script"
    return "-/filter_complex"


def probe_video_info(path: Path) -> tuple[float, int, int]:
    """Return (duration_seconds, display_width, display_height)."""
    out = subprocess.check_output([
        tool("ffprobe"),
        "-v", "error",
        "-show_entries", "format=duration:stream=codec_type,width,height:stream_side_data=rotation",
        "-of", "json",
        str(path),
    ])
    data = json.loads(out.decode("utf-8"))
    dur = float(data["format"]["duration"])
    vstream = next((s for s in data.get("streams", []) if s.get("codec_type") == "video"), None)
    if vstream is None:
        sys.exit(f"No video stream found in {path}")
    w = int(vstream["width"])
    h = int(vstream["height"])
    rot = 0
    for sd in vstream.get("side_data_list", []):
        if "rotation" in sd:
            rot = int(abs(float(sd["rotation"])))
            break
    if rot in (90, 270):
        w, h = h, w
    return dur, w, h


def detect_integrated_lufs(src: Path) -> float | None:
    """Measure integrated loudness (LUFS) via FFmpeg ebur128."""
    res = subprocess.run(
        [
            tool("ffmpeg"),
            "-hide_banner",
            "-i", str(src),
            "-af", "ebur128=framelog=quiet",
            "-f", "null", "-",
        ],
        capture_output=True,
        text=True,
    )
    if res.returncode != 0:
        return None
    matches = re.findall(r"I:\s*(-?[\d.]+)\s*LUFS", res.stderr)
    if not matches:
        return None
    return float(matches[-1])


def resolve_noise_db(src: Path, noise_arg: str) -> tuple[float, float | None]:
    """Resolve --noise ('auto' or numeric dB) into (noise_db, integrated_lufs)."""
    raw = str(noise_arg).strip()
    if raw.lower() == "auto":
        lufs = detect_integrated_lufs(src)
        if lufs is None:
            return -40.0, None
        noise_db = round(max(-52.0, min(-30.0, lufs - 18.0)), 1)
        return noise_db, lufs
    try:
        return float(raw), None
    except ValueError:
        sys.exit(f"Invalid --noise value: {noise_arg!r} (expected 'auto' or a dB number like -34)")


def detect_silences(src: Path, noise_db: float, max_gap: float) -> tuple[list[tuple[float, float]], list[float], list[float]]:
    """Run FFmpeg silencedetect and return [(start, end), ...] in seconds."""
    res = subprocess.run(
        [
            tool("ffmpeg"),
            "-hide_banner",
            "-i", str(src),
            "-af", f"silencedetect=n={noise_db}dB:d={max_gap}",
            "-f", "null", "-",
        ],
        capture_output=True,
        text=True,
    )
    if res.returncode != 0:
        sys.exit(f"FFmpeg silencedetect failed:\n{res.stderr}")
    starts = [float(x) for x in re.findall(r"silence_start:\s*([\d.]+)", res.stderr)]
    ends = [float(x) for x in re.findall(r"silence_end:\s*([\d.]+)", res.stderr)]
    return list(zip(starts, ends)), starts, ends


def build_segments(
    silences: list[tuple[float, float]],
    starts: list[float],
    ends: list[float],
    dur: float,
    keep_gap: float,
) -> tuple[list[tuple[float, float]], int]:
    """Convert detected silences into kept speech segments (start, end) and pause count."""
    # Close an unmatched trailing silence_start at EOF if FFmpeg omitted silence_end.
    pairs = list(silences)
    if len(starts) > len(ends):
        pairs.append((starts[-1], dur))

    segs: list[tuple[float, float]] = []
    cur: float | None = 0.0
    pauses_trimmed = 0

    for s, e in pairs:
        if cur is None:
            break
        if s < 0.05:
            cur = max(0.0, e - 0.05)
            continue
        if e >= dur - 0.01:
            end_t = min(dur, s + 0.20)
            if end_t > cur:
                segs.append((cur, end_t))
            cur = None
            break
        keep = min(keep_gap, max(0.0, e - s))
        pad = keep / 2.0
        seg_end = min(dur, s + pad)
        if seg_end > cur:
            segs.append((cur, seg_end))
        cur = max(0.0, e - pad)
        pauses_trimmed += 1

    if cur is not None and cur < dur:
        segs.append((cur, dur))

    segs = [(round(a, 3), round(b, 3)) for a, b in segs if (b - a) >= 0.08]
    return segs, pauses_trimmed


def norm_word(w: str) -> str:
    return re.sub(r"[^a-z0-9']+", "", w.lower())


def load_words_json(path: Path) -> list[dict]:
    data = json.loads(path.read_text(encoding="utf-8"))
    words: list[dict] = []
    for seg in data:
        for w in seg.get("words", []):
            txt = str(w.get("w", "")).strip()
            if txt:
                words.append({"w": txt, "s": float(w["s"]), "e": float(w["e"])})
    return words


def run_transcribe(src: Path) -> list[dict]:
    transcribe_py = ROOT / "tools" / "transcribe.py"
    if not transcribe_py.exists():
        sys.exit(f"transcribe.py not found at {transcribe_py}")
    with tempfile.TemporaryDirectory(prefix="rough_cut_tr_") as tmp:
        tmp_dir = Path(tmp)
        voice_mp3 = tmp_dir / "voice.mp3"
        subprocess.run(
            [
                tool("ffmpeg"), "-y", "-loglevel", "error",
                "-i", str(src), "-vn", "-acodec", "libmp3lame", "-q:a", "2",
                str(voice_mp3),
            ],
            check=True,
        )
        subprocess.run(
            [sys.executable, str(transcribe_py), "voice.mp3"],
            cwd=tmp_dir,
            check=True,
        )
        return load_words_json(tmp_dir / "words.json")


def build_segments_from_words(
    words: list[dict],
    dur: float,
    max_gap: float,
    keep_gap: float,
) -> tuple[list[dict], list[list[dict]], int]:
    """Build word-protected speech segments from word gaps > max_gap."""
    if not words:
        return [], [], 0

    ordered = sorted(words, key=lambda w: (w["s"], w["e"]))
    groups: list[list[dict]] = []
    cur: list[dict] = [ordered[0]]
    for w in ordered[1:]:
        if (w["s"] - cur[-1]["e"]) > max_gap:
            groups.append(cur)
            cur = [w]
        else:
            cur.append(w)
    groups.append(cur)

    pre_pad = min(keep_gap / 2.0, 0.12)
    post_pad = min(keep_gap / 2.0, 0.14)
    bounds: list[list[float]] = [
        [max(0.0, g[0]["s"] - pre_pad), min(dur, g[-1]["e"] + post_pad)]
        for g in groups
    ]

    for i in range(len(bounds) - 1):
        if bounds[i][1] > bounds[i + 1][0]:
            prev_end_word = groups[i][-1]["e"]
            next_start_word = groups[i + 1][0]["s"]
            if prev_end_word <= next_start_word:
                mid = (prev_end_word + next_start_word) / 2.0
                bounds[i][1] = min(bounds[i][1], max(prev_end_word, mid))
                bounds[i + 1][0] = max(bounds[i + 1][0], min(next_start_word, mid))
            else:
                mid = (bounds[i][1] + bounds[i + 1][0]) / 2.0
                bounds[i][1] = mid
                bounds[i + 1][0] = mid

    seg_dicts: list[dict] = []
    chunk_words: list[list[dict]] = []
    prev_end = 0.0
    for (a, b), g in zip(bounds, groups):
        a_r = max(prev_end, round(a, 3))
        b_r = round(min(dur, b), 3)
        if b_r <= a_r:
            continue
        prev_end = b_r
        seg_dicts.append(
            {
                "index": len(seg_dicts),
                "start": a_r,
                "end": b_r,
                "duration": round(b_r - a_r, 3),
                "kept": True,
                "suspected_retake": False,
            }
        )
        chunk_words.append(g)

    pauses_trimmed = max(0, len(seg_dicts) - 1)
    return seg_dicts, chunk_words, pauses_trimmed


def annotate_and_detect_retakes(
    seg_dicts: list[dict],
    words: list[dict],
    drop_retakes: bool,
    chunk_words: list[list[dict]] | None = None,
) -> list[dict]:
    """Attach words to segments and flag suspected consecutive false-start retakes."""
    seg_norms: list[list[str]] = []
    for idx, seg in enumerate(seg_dicts):
        if chunk_words is not None:
            matched = chunk_words[idx]
        else:
            a, b = seg["start"], seg["end"]
            matched = [w for w in words if a <= (w["s"] + w["e"]) / 2.0 <= b]
        seg["text"] = " ".join(w["w"] for w in matched)
        seg_norms.append([nw for nw in (norm_word(w["w"]) for w in matched) if nw])

    non_empty = [i for i, norms in enumerate(seg_norms) if norms]
    flagged: list[dict] = []
    for k in range(len(non_empty) - 1):
        i = non_empty[k]
        j = non_empty[k + 1]
        n_cur = seg_norms[i]
        n_nxt = seg_norms[j]
        # Guard against flagging a full long paragraph that happens to open similarly to a short tag.
        if len(n_cur) > max(len(n_nxt) * 1.5, len(n_nxt) + 4):
            continue

        reason = None
        if len(n_cur) >= 3 and len(n_nxt) >= 3 and n_cur[:3] == n_nxt[:3]:
            reason = f"first 3 words match next segment ({' '.join(n_cur[:3])!r})"
        elif 2 <= len(n_cur) <= 5 and len(n_nxt) >= 2 and n_cur[:2] == n_nxt[:2]:
            reason = f"short fragment ({len(n_cur)}w) matches first 2 words of next segment ({' '.join(n_cur[:2])!r})"
        elif len(n_cur) >= 3 and len(n_nxt) >= 3:
            p_cur = n_cur[: min(6, len(n_cur))]
            p_nxt = n_nxt[: min(6, len(n_nxt))]
            ratio = difflib.SequenceMatcher(None, p_cur, p_nxt, autojunk=False).ratio()
            if ratio >= 0.65:
                reason = f"opening similarity {ratio:.2f} with next segment"

        if reason:
            seg_dicts[i]["suspected_retake"] = True
            seg_dicts[i]["retake_reason"] = reason
            if drop_retakes:
                seg_dicts[i]["kept"] = False
            flagged.append(seg_dicts[i])

    return flagged


def build_filter_graph(
    kept_segs: list[dict],
    aspect: str,
    src_w: int,
    src_h: int,
    punch_in: float,
    fade: float,
) -> str:
    """Construct the FFmpeg filter_complex graph string."""
    lines: list[str] = []
    labels: list[str] = []

    target_w, target_h = ASPECT_DIMS.get(aspect, (src_w, src_h))

    for i, seg in enumerate(kept_segs):
        a = seg["start"]
        b = seg["end"]
        d = b - a
        is_punch = punch_in > 1.0 and (i % 2 == 1)

        if aspect in ASPECT_DIMS:
            if is_punch:
                wp = int(round(target_w * punch_in))
                hp = int(round(target_h * punch_in))
                wp += wp % 2
                hp += hp % 2
                vf = (
                    f"scale={wp}:{hp}:force_original_aspect_ratio=increase:flags=lanczos,"
                    f"crop={target_w}:{target_h},setsar=1"
                )
            else:
                vf = (
                    f"scale={target_w}:{target_h}:force_original_aspect_ratio=increase:flags=lanczos,"
                    f"crop={target_w}:{target_h},setsar=1"
                )
        else:
            if is_punch:
                wp = int(round(src_w * punch_in))
                hp = int(round(src_h * punch_in))
                wp += wp % 2
                hp += hp % 2
                vf = f"scale={wp}:{hp}:flags=lanczos,crop={src_w}:{src_h},setsar=1"
            else:
                vf = "setsar=1"

        lines.append(f"[0:v]trim=start={a:.3f}:end={b:.3f},setpts=PTS-STARTPTS,{vf}[v{i}]")

        fd = min(fade, d / 3.0)
        if fd > 0.0:
            fade_out_st = max(0.0, d - fd)
            af = f",afade=t=in:d={fd:.4f},afade=t=out:st={fade_out_st:.4f}:d={fd:.4f}"
        else:
            af = ""
        lines.append(f"[0:a]atrim=start={a:.3f}:end={b:.3f},asetpts=PTS-STARTPTS{af}[a{i}]")
        labels.append(f"[v{i}][a{i}]")

    n = len(kept_segs)
    lines.append("".join(labels) + f"concat=n={n}:v=1:a=1[v][a]")
    lines.append("[a]loudnorm=I=-16:TP=-1.0:LRA=7,aresample=48000[aout]")
    return ";\n".join(lines)


def compute_output_timings(seg_dicts: list[dict]) -> tuple[float, list[float]]:
    """Populate out_start/out_end on kept segments and return (new_duration, output_cut_times)."""
    t = 0.0
    cut_times: list[float] = []
    kept_seen = 0
    for seg in seg_dicts:
        if not seg.get("kept", True):
            seg["out_start"] = None
            seg["out_end"] = None
            continue
        if kept_seen > 0:
            cut_times.append(round(t, 3))
        dur = max(0.0, seg["end"] - seg["start"])
        seg["out_start"] = round(t, 3)
        t += dur
        seg["out_end"] = round(t, 3)
        kept_seen += 1
    return round(t, 3), cut_times


def render_video(
    src: Path,
    dst: Path,
    filter_graph: str,
) -> None:
    ffmpeg_bin = tool("ffmpeg")
    flag = filter_script_flag(ffmpeg_bin)
    dst.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile("w", suffix=".txt", encoding="utf-8", delete=False) as tf:
        tf.write(filter_graph)
        script_path = Path(tf.name)
    try:
        cmd = [
            ffmpeg_bin,
            "-y",
            "-loglevel", "error",
            "-i", str(src),
            flag, str(script_path),
            "-map", "[v]",
            "-map", "[aout]",
            "-r", "30",
            "-c:v", "libx264",
            "-preset", "fast",
            "-crf", "18",
            "-g", "30",
            "-keyint_min", "30",
            "-sc_threshold", "0",
            "-pix_fmt", "yuv420p",
            "-c:a", "aac",
            "-b:a", "192k",
            str(dst),
        ]
        subprocess.run(cmd, check=True)
    finally:
        script_path.unlink(missing_ok=True)


def parse_args() -> argparse.Namespace:
    ap = argparse.ArgumentParser(description="Tighten talking-head video + audio pauses.")
    ap.add_argument("input", help="path to raw talking-head video")
    ap.add_argument("-o", "--output", help="output MP4 path (default: <input_stem>_tight.mp4)")
    ap.add_argument("--max-gap", type=float, default=0.40, help="silences longer than this (s) are trimmed (default: 0.40)")
    ap.add_argument("--keep-gap", type=float, default=0.20, help="target micro-gap kept between segments (default: 0.20)")
    ap.add_argument("--noise", default="auto", help="dB threshold for FFmpeg silencedetect, or 'auto' (default: auto)")
    ap.add_argument("--fade", type=float, default=0.015, help="audio micro-fade in/out at each splice in seconds (default: 0.015)")
    ap.add_argument("--aspect", choices=["keep", "9:16", "16:9"], default="keep", help="target aspect ratio (default: keep)")
    ap.add_argument("--punch-in", type=float, default=1.0, help="alternating scale factor on odd segments, e.g. 1.10 (default: 1.0)")
    ap.add_argument("--transcribe", action="store_true", help="run transcribe.py to map words and flag suspected false-start retakes")
    ap.add_argument("--words", help="existing words.json path (skips re-transcribing)")
    ap.add_argument("--drop-retakes", action="store_true", help="auto-drop earlier segments flagged as suspected retakes")
    ap.add_argument("--edl", help="render directly from kept:true segments in an existing .cuts.json")
    ap.add_argument("--cuts-out", help="output .cuts.json path (default: <output_stem>.cuts.json)")
    ap.add_argument("--dry-run", action="store_true", help="detect segments/retakes and write .cuts.json without rendering")
    return ap.parse_args()


def main() -> None:
    args = parse_args()
    src = Path(args.input).expanduser().resolve()
    if not src.exists():
        sys.exit(f"Input video not found: {src}")

    out_path = Path(args.output).expanduser().resolve() if args.output else src.with_name(f"{src.stem}_tight.mp4")
    cuts_out = Path(args.cuts_out).expanduser().resolve() if args.cuts_out else out_path.with_suffix(".cuts.json")

    orig_dur, src_w, src_h = probe_video_info(src)
    flagged_retakes: list[dict] = []
    noise_db: float | None = None
    integrated_lufs: float | None = None
    segmentation_mode = "edl"

    if args.edl:
        edl_path = Path(args.edl).expanduser().resolve()
        if not edl_path.exists():
            sys.exit(f"EDL file not found: {edl_path}")
        edl_data = json.loads(edl_path.read_text(encoding="utf-8"))
        seg_dicts = []
        for idx, s in enumerate(edl_data.get("segments", [])):
            a, b = float(s["start"]), float(s["end"])
            if (b - a) < 0.08:
                continue
            item = dict(s)
            item["index"] = idx
            item["start"] = round(a, 3)
            item["end"] = round(b, 3)
            item["duration"] = round(b - a, 3)
            item["kept"] = bool(s.get("kept", True))
            seg_dicts.append(item)
        pauses_trimmed = int(edl_data.get("pauses_trimmed", max(0, len([s for s in seg_dicts if s["kept"]]) - 1)))
    else:
        noise_db, integrated_lufs = resolve_noise_db(src, args.noise)
        if str(args.noise).strip().lower() == "auto":
            lufs_info = f" (integrated {integrated_lufs:.1f} LUFS)" if integrated_lufs is not None else " (ebur128 fallback)"
            print(f"• Auto noise threshold: {noise_db:.1f} dB{lufs_info}")

        words: list[dict] | None = None
        if args.words:
            words_path = Path(args.words).expanduser().resolve()
            if not words_path.exists():
                sys.exit(f"Words JSON not found: {words_path}")
            words = load_words_json(words_path)
        elif args.transcribe:
            words = run_transcribe(src)

        if words:
            segmentation_mode = "words"
            seg_dicts, chunk_words, pauses_trimmed = build_segments_from_words(
                words, orig_dur, args.max_gap, args.keep_gap
            )
            flagged_retakes = annotate_and_detect_retakes(
                seg_dicts, words, args.drop_retakes, chunk_words=chunk_words
            )
        else:
            segmentation_mode = "silencedetect"
            silences, starts, ends = detect_silences(src, noise_db, args.max_gap)
            segs, pauses_trimmed = build_segments(silences, starts, ends, orig_dur, args.keep_gap)
            seg_dicts = [
                {
                    "index": i,
                    "start": a,
                    "end": b,
                    "duration": round(b - a, 3),
                    "kept": True,
                    "suspected_retake": False,
                }
                for i, (a, b) in enumerate(segs)
            ]
            if words is not None:
                flagged_retakes = annotate_and_detect_retakes(seg_dicts, words, args.drop_retakes)

    kept_segs = [s for s in seg_dicts if s.get("kept", True)]
    if not kept_segs:
        sys.exit("No kept speech segments remaining to render.")

    new_dur, cut_times = compute_output_timings(seg_dicts)
    saved = round(orig_dur - new_dur, 3)

    cuts_payload = {
        "source": str(src),
        "output": str(out_path),
        "orig_duration": round(orig_dur, 3),
        "new_duration": new_dur,
        "saved_seconds": saved,
        "pauses_trimmed": pauses_trimmed,
        "segmentation": segmentation_mode,
        "output_cut_times": cut_times,
        "segments": seg_dicts,
    }
    if noise_db is not None:
        cuts_payload["noise_db"] = noise_db
    if integrated_lufs is not None:
        cuts_payload["integrated_lufs"] = integrated_lufs

    cuts_out.parent.mkdir(parents=True, exist_ok=True)
    cuts_out.write_text(json.dumps(cuts_payload, indent=2), encoding="utf-8")

    if flagged_retakes:
        action = "dropped" if args.drop_retakes else "flagged for review"
        print(f"• Suspected false-start retakes ({len(flagged_retakes)} {action}):")
        for s in flagged_retakes:
            snippet = s.get("text", "")[:70]
            print(f"  - seg {s['index']} [{s['start']:.2f}s–{s['end']:.2f}s]: {s.get('retake_reason')} | {snippet!r}")

    if not args.dry_run:
        fg = build_filter_graph(
            kept_segs=kept_segs,
            aspect=args.aspect,
            src_w=src_w,
            src_h=src_h,
            punch_in=args.punch_in,
            fade=args.fade,
        )
        render_video(src, out_path, fg)

    mode = "dry-run" if args.dry_run else "rendered"
    print(
        f"✓ {mode}: {orig_dur:.2f}s -> {new_dur:.2f}s "
        f"(saved {saved:.2f}s, {len(kept_segs)} segments, {len(cut_times)} cuts) · EDL: {cuts_out}"
    )


if __name__ == "__main__":
    main()
