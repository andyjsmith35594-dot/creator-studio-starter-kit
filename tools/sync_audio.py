#!/usr/bin/env python3
"""Sync external mic audio to a Black Flag Performance video project's speaker.mp4.

Usage:
    python3 tools/sync_audio.py <slug> [--mic <path>] [--max-offset 15] [--retranscribe]

Workflow:
  1. Backs up project/assets/speaker.mp4 -> project/assets/speaker_cam_audio.mp4 (once)
     so subsequent syncs always measure against the original camera audio.
  2. Extracts 8kHz mono PCM from both camera audio and external mic audio.
  3. Uses FFT cross-correlation (numpy) to find the exact offset within ±max_offset sec.
  4. Replaces speaker.mp4 audio track with the aligned external mic normalized to -16 LUFS.
  5. Writes videos/<slug>/audio/sync_meta.json and optionally re-transcribes captions.
"""
import argparse
import json
import shutil
import subprocess
import sys
import tempfile
import wave
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
VIDEOS_DIR = ROOT / "videos"
AUDIO_EXTS = (".wav", ".mp3", ".m4a", ".aac", ".flac", ".aiff")


def find_tool(name: str) -> str:
    found = shutil.which(name)
    if found:
        return found
    for candidate in (f"/opt/homebrew/bin/{name}", f"/usr/local/bin/{name}"):
        if Path(candidate).exists():
            return candidate
    sys.exit(f"{name} not found. Install it with: brew install ffmpeg")


def find_external_mic(project_root: Path) -> Path | None:
    audio_dir = project_root / "audio"
    if not audio_dir.exists():
        return None
    for ext in AUDIO_EXTS:
        candidate = audio_dir / f"external_mic{ext}"
        if candidate.exists():
            return candidate
    return None


def probe_duration(path: Path) -> float:
    out = subprocess.check_output([
        find_tool("ffprobe"),
        "-v", "error",
        "-show_entries", "format=duration",
        "-of", "default=noprint_wrappers=1:nokey=1",
        str(path),
    ])
    return float(out.decode().strip())


def extract_mono_wav(src: Path, dst: Path, sample_rate: int = 8000) -> None:
    subprocess.run(
        [
            find_tool("ffmpeg"),
            "-y",
            "-loglevel", "error",
            "-i", str(src),
            "-vn",
            "-ac", "1",
            "-ar", str(sample_rate),
            "-sample_fmt", "s16",
            str(dst),
        ],
        check=True,
    )


def load_wav_float(path: Path) -> tuple[np.ndarray, int]:
    with wave.open(str(path), "rb") as wf:
        sr = wf.getframerate()
        frames = wf.readframes(wf.getnframes())
    data = np.frombuffer(frames, dtype=np.int16).astype(np.float64)
    if data.size == 0:
        return data, sr
    data = data - np.mean(data)
    std = np.std(data)
    if std > 1e-9:
        data = data / std
    return data, sr


def compute_offset_seconds(cam: np.ndarray, mic: np.ndarray, sr: int, max_offset: float) -> tuple[float, float]:
    """Return (offset_sec, confidence).

    Positive offset_sec means the external mic started AFTER the camera (delay mic by offset_sec).
    Negative offset_sec means the external mic started BEFORE the camera (trim |offset_sec| from mic start).
    """
    if cam.size == 0 or mic.size == 0:
        return 0.0, 0.0

    # Use up to first 60s for fast, accurate correlation
    max_samples = int(sr * 60)
    cam_seg = cam[:max_samples]
    mic_seg = mic[:max_samples]

    n = cam_seg.size + mic_seg.size - 1
    fft_len = 1 << (n - 1).bit_length()
    corr = np.fft.irfft(np.fft.rfft(cam_seg, fft_len) * np.conj(np.fft.rfft(mic_seg, fft_len)), fft_len)

    max_lag = min(int(round(max_offset * sr)), max(cam_seg.size, mic_seg.size) - 1)
    # Positive lags: indices [0 .. max_lag]
    # Negative lags: indices [fft_len - max_lag .. fft_len - 1]
    pos_slice = corr[: max_lag + 1]
    neg_slice = corr[fft_len - max_lag :] if max_lag > 0 else np.array([], dtype=np.float64)

    lags = np.concatenate([np.arange(-max_lag, 0), np.arange(0, max_lag + 1)])
    vals = np.concatenate([neg_slice, pos_slice])

    best_idx = int(np.argmax(vals))
    best_lag = int(lags[best_idx])
    peak = float(vals[best_idx])

    overlap = min(cam_seg.size, mic_seg.size) - abs(best_lag)
    confidence = max(0.0, min(1.0, peak / max(1, overlap)))
    return best_lag / float(sr), confidence


def mux_synced_audio(cam_video: Path, mic_audio: Path, dst_video: Path, offset_sec: float, duration: float) -> None:
    if offset_sec >= 0:
        delay_ms = int(round(offset_sec * 1000))
        if delay_ms > 0:
            shift_filter = f"adelay={delay_ms}|{delay_ms}"
        else:
            shift_filter = "anull"
    else:
        trim_start = abs(offset_sec)
        shift_filter = f"atrim=start={trim_start:.4f},asetpts=PTS-STARTPTS"

    # Pad tail slightly if mic ends earlier than video, then trim to exact video duration, then -16 LUFS loudnorm
    af = (
        f"[1:a]{shift_filter},apad,atrim=0:{duration:.4f},asetpts=PTS-STARTPTS,"
        f"loudnorm=I=-16:TP=-1.0:LRA=7[aout]"
    )

    tmp_out = dst_video.with_name(dst_video.stem + "_sync_tmp.mp4")
    try:
        subprocess.run(
            [
                find_tool("ffmpeg"),
                "-y",
                "-loglevel", "error",
                "-i", str(cam_video),
                "-i", str(mic_audio),
                "-filter_complex", af,
                "-map", "0:v:0",
                "-map", "[aout]",
                "-c:v", "copy",
                "-c:a", "aac",
                "-b:a", "192k",
                "-movflags", "+faststart",
                str(tmp_out),
            ],
            check=True,
        )
        shutil.move(str(tmp_out), str(dst_video))
    finally:
        if tmp_out.exists():
            tmp_out.unlink()


def retranscribe_project(project_root: Path, speaker_mp4: Path, duration: float) -> None:
    audio_dir = project_root / "audio"
    audio_dir.mkdir(parents=True, exist_ok=True)
    voice_mp3 = audio_dir / "voice.mp3"
    words_json = audio_dir / "words.json"
    captions_html = project_root / "project" / "compositions" / "captions.html"

    print("Extracting synced voice.mp3 for transcription...")
    subprocess.run(
        [
            find_tool("ffmpeg"),
            "-y",
            "-loglevel", "error",
            "-i", str(speaker_mp4),
            "-vn",
            "-ac", "1",
            "-ar", "16000",
            "-b:a", "96k",
            str(voice_mp3),
        ],
        check=True,
    )

    print("Running tools/transcribe.py...")
    subprocess.run(
        [sys.executable, str(ROOT / "tools" / "transcribe.py"), str(voice_mp3), str(words_json)],
        check=True,
        cwd=str(ROOT),
    )

    if words_json.exists() and captions_html.parent.exists():
        sys.path.insert(0, str(ROOT / "tools"))
        import new_bfp_video  # noqa: E402

        n_groups = new_bfp_video.write_captions(words_json, captions_html, duration)
        print(f"Regenerated captions.html ({n_groups} caption groups).")


def main() -> None:
    parser = argparse.ArgumentParser(description="Sync external mic audio to speaker.mp4")
    parser.add_argument("slug", help="Project folder name inside videos/")
    parser.add_argument("--mic", help="Optional path to external mic audio file")
    parser.add_argument("--max-offset", type=float, default=15.0, help="Max alignment window in seconds (default: 15)")
    parser.add_argument("--retranscribe", action="store_true", help="Re-run Whisper transcription & captions after sync")
    args = parser.parse_args()

    project_root = VIDEOS_DIR / args.slug
    if not project_root.exists():
        sys.exit(f"Project not found: videos/{args.slug}")

    speaker_mp4 = project_root / "project" / "assets" / "speaker.mp4"
    if not speaker_mp4.exists():
        sys.exit(f"Missing speaker.mp4: {speaker_mp4}")

    if args.mic:
        mic_src = Path(args.mic).expanduser().resolve()
        if not mic_src.exists():
            sys.exit(f"External mic file not found: {mic_src}")
        audio_dir = project_root / "audio"
        audio_dir.mkdir(parents=True, exist_ok=True)
        ext = mic_src.suffix.lower() or ".wav"
        mic_path = audio_dir / f"external_mic{ext}"
        if mic_src != mic_path:
            shutil.copy2(str(mic_src), str(mic_path))
            print(f"Copied external mic → audio/{mic_path.name}")
    else:
        mic_path = find_external_mic(project_root)
        if not mic_path:
            sys.exit(f"No external_mic.* file found in videos/{args.slug}/audio/")

    backup_mp4 = project_root / "project" / "assets" / "speaker_cam_audio.mp4"
    if not backup_mp4.exists():
        print("Backing up original camera-audio speaker.mp4 → speaker_cam_audio.mp4")
        shutil.copy2(str(speaker_mp4), str(backup_mp4))

    duration = probe_duration(backup_mp4)
    print(f"Measuring sync offset between camera audio and {mic_path.name} (window ±{args.max_offset:.1f}s)...")

    with tempfile.TemporaryDirectory(prefix="bfp_sync_") as tmpdir:
        cam_wav = Path(tmpdir) / "cam.wav"
        mic_wav = Path(tmpdir) / "mic.wav"
        extract_mono_wav(backup_mp4, cam_wav, sample_rate=8000)
        extract_mono_wav(mic_path, mic_wav, sample_rate=8000)

        cam_arr, sr = load_wav_float(cam_wav)
        mic_arr, _ = load_wav_float(mic_wav)
        offset_sec, confidence = compute_offset_seconds(cam_arr, mic_arr, sr, args.max_offset)

    offset_ms = round(offset_sec * 1000, 1)
    print(f"Detected offset: {offset_ms:+.1f} ms (confidence: {confidence:.3f})")
    if confidence < 0.08:
        print("WARNING: Low cross-correlation confidence — double-check sync in live preview.")

    print("Muxing synced external mic audio (-16 LUFS / -1.0 dBTP) into speaker.mp4...")
    mux_synced_audio(backup_mp4, mic_path, speaker_mp4, offset_sec, duration)

    meta = {
        "syncedAt": datetime.now(timezone.utc).isoformat(),
        "micFile": f"audio/{mic_path.name}",
        "offsetMs": offset_ms,
        "confidence": round(confidence, 4),
        "durationSec": round(duration, 3),
        "retranscribed": bool(args.retranscribe),
    }
    meta_path = project_root / "audio" / "sync_meta.json"
    meta_path.write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
    print(f"Saved sync metadata → videos/{args.slug}/audio/sync_meta.json")

    if args.retranscribe:
        retranscribe_project(project_root, speaker_mp4, duration)

    print("Audio sync complete.")


if __name__ == "__main__":
    main()
