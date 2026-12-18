#!/usr/bin/env python3
"""
Local low-latency speech-to-text worker for Black Flag Teleprompter (VoiceTrack mode).

Reads JSON-line commands on stdin:
  {"type": "audio", "pcm16": "<base64 int16 mono 16kHz>"}
  {"type": "prompt", "text": "<upcoming script words for vocabulary biasing>"}
  {"type": "reset"}
  {"type": "quit"}

Emits JSON-line events on stdout:
  {"type": "status", "state": "loading" | "ready" | "error", ...}
  {"type": "transcript", "text": "...", "rms": 0.05, "speaking": true, "latency_ms": 140}
  {"type": "activity", "rms": 0.002, "speaking": false}
"""

import argparse
import base64
import json
import sys
import threading
import time
import numpy as np

SAMPLE_RATE = 16000
MAX_WINDOW_SEC = 3.2
MAX_WINDOW_SAMPLES = int(SAMPLE_RATE * MAX_WINDOW_SEC)
TRANSCRIBE_INTERVAL_SEC = 0.26
SILENCE_RMS_THRESHOLD = 0.0085
SILENCE_HANGOVER_SEC = 0.85
SILENCE_CLEAR_SEC = 2.0

# Common Whisper hallucinations on near-silence or breath noise
HALLUCINATIONS = {
    "thank you",
    "thank you.",
    "thanks for watching",
    "thanks for watching.",
    "thank you for watching",
    "thank you for watching.",
    "you",
    "you.",
    "bye",
    "bye.",
    "bye-bye.",
    "subtitles by",
    "...",
    ".",
    "",
}


def emit(payload: dict) -> None:
    try:
        sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
        sys.stdout.flush()
    except BrokenPipeError:
        sys.exit(0)


class VoiceWorker:
    def __init__(self, model_name: str):
        self.model_name = model_name
        self.model = None
        self.lock = threading.Lock()
        self.buffer = np.zeros(0, dtype=np.float32)
        self.prompt_text = ""
        self.last_speech_ts = 0.0
        self.last_rms = 0.0
        self.dirty = False
        self.running = True
        self.last_emitted_text = ""

    def load_model(self) -> None:
        emit({"type": "status", "state": "loading", "model": self.model_name})
        try:
            from faster_whisper import WhisperModel

            self.model = WhisperModel(
                self.model_name,
                device="cpu",
                compute_type="int8",
                cpu_threads=4,
            )
            # Warm up once on a tiny silent buffer so first real utterance is instant
            warm = np.zeros(int(SAMPLE_RATE * 0.5), dtype=np.float32)
            segs, _ = self.model.transcribe(
                warm,
                language="en",
                beam_size=1,
                best_of=1,
                temperature=0.0,
                vad_filter=False,
                without_timestamps=True,
            )
            list(segs)
            emit({"type": "status", "state": "ready", "model": self.model_name})
        except Exception as exc:
            emit({"type": "status", "state": "error", "message": str(exc)})
            sys.exit(1)

    def push_audio(self, pcm16_b64: str) -> None:
        raw = base64.b64decode(pcm16_b64)
        if not raw:
            return
        samples = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
        if samples.size == 0:
            return

        rms = float(np.sqrt(np.mean(samples * samples)))
        now = time.monotonic()

        with self.lock:
            self.last_rms = rms
            if rms >= SILENCE_RMS_THRESHOLD:
                self.last_speech_ts = now
                self.dirty = True
            self.buffer = np.concatenate((self.buffer, samples))
            if self.buffer.size > MAX_WINDOW_SAMPLES:
                self.buffer = self.buffer[-MAX_WINDOW_SAMPLES:]

    def set_prompt(self, text: str) -> None:
        with self.lock:
            self.prompt_text = (text or "").strip()[:360]

    def reset(self) -> None:
        with self.lock:
            self.buffer = np.zeros(0, dtype=np.float32)
            self.dirty = False
            self.last_speech_ts = 0.0
            self.last_emitted_text = ""

    def inference_loop(self) -> None:
        last_activity_emit = 0.0
        while self.running:
            time.sleep(0.05)
            now = time.monotonic()

            with self.lock:
                since_speech = now - self.last_speech_ts if self.last_speech_ts > 0 else 999.0
                speaking = since_speech <= SILENCE_HANGOVER_SEC
                rms = self.last_rms

                # Clear stale audio after a real pause so resuming after a pause or retake is crisp
                if self.last_speech_ts > 0 and since_speech > SILENCE_CLEAR_SEC and self.buffer.size > 0:
                    self.buffer = np.zeros(0, dtype=np.float32)
                    self.dirty = False
                    self.last_emitted_text = ""

                if not speaking or not self.dirty or self.buffer.size < int(SAMPLE_RATE * 0.35):
                    should_emit_activity = (now - last_activity_emit) >= 0.2
                    if should_emit_activity:
                        last_activity_emit = now
                    audio_copy = None
                    prompt_copy = ""
                else:
                    audio_copy = self.buffer.copy()
                    prompt_copy = self.prompt_text
                    self.dirty = False
                    should_emit_activity = False

            if audio_copy is None:
                if should_emit_activity:
                    emit({"type": "activity", "rms": round(rms, 4), "speaking": False})
                continue

            t0 = time.monotonic()
            try:
                segments, _ = self.model.transcribe(
                    audio_copy,
                    language="en",
                    beam_size=1,
                    best_of=1,
                    temperature=0.0,
                    condition_on_previous_text=False,
                    initial_prompt=prompt_copy or None,
                    no_speech_threshold=0.65,
                    log_prob_threshold=-1.0,
                    compression_ratio_threshold=2.2,
                    without_timestamps=True,
                    vad_filter=False,
                )
                text = " ".join(seg.text.strip() for seg in segments).strip()
            except Exception as exc:
                emit({"type": "status", "state": "error", "message": str(exc)})
                continue

            latency_ms = int((time.monotonic() - t0) * 1000)
            cleaned = text.strip().lower()
            if cleaned in HALLUCINATIONS and rms < SILENCE_RMS_THRESHOLD * 2.0:
                text = ""

            if text:
                self.last_emitted_text = text
                emit(
                    {
                        "type": "transcript",
                        "text": text,
                        "rms": round(rms, 4),
                        "speaking": True,
                        "latency_ms": latency_ms,
                    }
                )
            else:
                emit({"type": "activity", "rms": round(rms, 4), "speaking": speaking})

            # Pace loop to avoid starving stdin thread
            elapsed = time.monotonic() - t0
            remaining = TRANSCRIBE_INTERVAL_SEC - elapsed
            if remaining > 0:
                time.sleep(remaining)

    def run(self) -> None:
        self.load_model()
        worker_thread = threading.Thread(target=self.inference_loop, daemon=True)
        worker_thread.start()

        for line in sys.stdin:
            line = line.strip()
            if not line:
                continue
            try:
                msg = json.loads(line)
            except json.JSONDecodeError:
                continue

            msg_type = msg.get("type")
            if msg_type == "audio":
                pcm16 = msg.get("pcm16")
                if pcm16:
                    self.push_audio(pcm16)
            elif msg_type == "prompt":
                self.set_prompt(msg.get("text", ""))
            elif msg_type == "reset":
                self.reset()
            elif msg_type == "quit":
                self.running = False
                break

        self.running = False


def main() -> None:
    parser = argparse.ArgumentParser(description="Black Flag Teleprompter VoiceTrack Worker")
    parser.add_argument("--model", default="tiny.en", help="faster-whisper model name (tiny.en, base.en, small.en)")
    args = parser.parse_args()
    worker = VoiceWorker(args.model)
    worker.run()


if __name__ == "__main__":
    main()
