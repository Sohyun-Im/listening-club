"""Keep one continuation queued per deck while independent streams render concurrently."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event, Lock
from urllib.error import HTTPError, URLError
import math
import os
import re
import secrets
import shutil
import subprocess

import breed
import stability_audio as audio

OPEN_SECONDS = 180
BATCH_SECONDS = 900
SEGMENT_SECONDS = 300
CONTEXT_SECONDS = 12
STREAM_ID = re.compile(r"[a-f0-9]{24}")


def plan(minutes):
    left = minutes * 60 - OPEN_SECONDS
    durations = [OPEN_SECONDS]
    while left:
        batch = min(BATCH_SECONDS, left)
        while batch:
            segment = min(SEGMENT_SECONDS, batch)
            durations.append(segment)
            batch -= segment
            left -= segment
    return durations


def config():
    claude = bool(os.environ.get("ANTHROPIC_API_KEY"))
    stability = bool(os.environ.get("STABILITY_API_KEY"))
    return {"enabled": claude and stability, "claude": claude, "stability": stability,
            "seed_backend": os.environ.get("ATLAS_RENDER_BACKEND", "runpod")}


def normalize(source, output):
    executable = shutil.which("ffmpeg", path=os.environ.get("PATH", os.defpath) + ":/opt/homebrew/bin:/usr/local/bin")
    if not executable:
        raise ValueError("FFmpeg is required to prepare listening-session audio.")
    result = subprocess.run([
        executable, "-nostdin", "-v", "error", "-i", str(source),
        "-ar", "44100", "-ac", "2", "-c:a", "pcm_s16le", str(output),
    ], capture_output=True, timeout=60)
    if result.returncode:
        raise ValueError("The audio service returned an unreadable WAV.")


class Stream:
    def __init__(self, session_id, folder, artists, durations):
        self.id = session_id
        self.folder = folder
        self.artists = artists
        self.durations = durations
        self.playing = -1
        self.ready = 0
        self.state = "queued"
        self.error = None
        self.stopped = Event()
        self.prompts = None
        self.opening = False
        self.seed = secrets.randbelow(2**31)

    def chunk(self, index):
        return self.folder / f"{index:03d}.wav"

    def snapshot(self):
        return {
            "id": self.id, "artists": self.artists, "state": self.state,
            "playing": self.playing, "total": len(self.durations), "error": self.error,
            "opening": {"seconds": 20, "url": f"/club-audio/{self.id}/seed.wav"} if self.opening else None,
            "segments": [
                {"index": i, "seconds": self.durations[i], "url": f"/club-audio/{self.id}/{i}.wav"}
                for i in range(self.ready)
            ],
        }


class Sessions:
    def __init__(self, root, gpu_pool):
        self.root = root
        self.gpu_pool = gpu_pool
        worker_count = max(1, min(8, int(os.environ.get("CLUB_WORKERS", 3))))
        self.workers = ThreadPoolExecutor(max_workers=worker_count)
        self.prompt_workers = ThreadPoolExecutor(max_workers=max(2, worker_count))
        self.lock = Lock()
        self.streams = {}

    def start(self, body):
        if not config()["enabled"]:
            raise ValueError("Set ANTHROPIC_API_KEY and STABILITY_API_KEY on the server to start a live session.")
        names, minutes = body.get("artists"), body.get("minutes")
        if (not isinstance(names, list) or len(names) not in (1, 2)
            or not all(isinstance(name, str) and name in breed.artist_names() for name in names)
            or len(set(names)) != len(names)):
            raise ValueError("Select one or two distinct WASABI artists.")
        if type(minutes) is not int or not 3 <= minutes <= 480:
            raise ValueError("Choose a session between 3 and 480 minutes.")
        session_id = secrets.token_hex(12)
        folder = self.root / session_id
        folder.mkdir(parents=True)
        stream = Stream(session_id, folder, names, plan(minutes))
        with self.lock:
            self.streams[session_id] = stream
            self.workers.submit(self._produce, stream, 0)
            return stream.snapshot()

    def _find(self, session_id):
        if not isinstance(session_id, str) or not STREAM_ID.fullmatch(session_id) or session_id not in self.streams:
            raise ValueError("Unknown listening session.")
        return self.streams[session_id]

    def get(self, session_id):
        with self.lock:
            return self._find(session_id).snapshot()

    def audio_file(self, session_id, index):
        with self.lock:
            if not STREAM_ID.fullmatch(session_id):
                return None
            stream = self.streams.get(session_id)
            if stream is None:
                return None
            if index == "seed":
                return stream.folder / "seed.wav" if stream.opening else None
            return stream.chunk(index) if 0 <= index < stream.ready else None

    def played(self, session_id, index):
        with self.lock:
            stream = self._find(session_id)
            if stream.stopped.is_set():
                return stream.snapshot()
            if type(index) is not int or not 0 <= index < stream.ready or index > stream.playing + 1:
                raise ValueError("This segment is not ready for playback.")
            if index <= stream.playing:
                return stream.snapshot()
            stream.playing = index
            if stream.ready == len(stream.durations):
                stream.state = "complete"
            elif stream.state == "ready":
                stream.state = "queued"
                self.workers.submit(self._produce, stream, index + 1)
            return stream.snapshot()

    def stop(self, session_id):
        with self.lock:
            stream = self._find(session_id)
            stream.stopped.set()
            stream.state = "stopped"
            return stream.snapshot()

    def _render_seed(self, folder, stream):
        if stream.stopped.is_set():
            return None
        kind = "cross" if len(stream.artists) == 2 else "parent"
        breed.render(folder, {"kind": kind, "artists": stream.artists, "prompts": stream.prompts,
                              "seed": stream.seed})
        return folder / "track.wav"

    def _produce(self, stream, index):
        with self.lock:
            if stream.stopped.is_set():
                return
            stream.state = "rendering"
        try:
            with TemporaryDirectory(dir=stream.folder) as temporary:
                work = Path(temporary)
                if stream.prompts is None:
                    def write_prompt(name):
                        if stream.stopped.is_set():
                            return None
                        return breed.claude_genome({"artist": name})["prompt"]

                    stream.prompts = list(self.prompt_workers.map(write_prompt, stream.artists))
                    if stream.stopped.is_set():
                        return
                prompt = " ".join(stream.prompts)
                original = None
                length = stream.durations[index]
                if index:
                    reference = stream.chunk(index - 1)
                else:
                    original = self.gpu_pool.submit(self._render_seed, work, stream).result()
                    if original is None:
                        return
                    if audio.seconds(original) != 20:
                        raise ValueError("Stable Audio 3 Medium did not return a 20-second seed.")
                    with self.lock:
                        if stream.stopped.is_set():
                            return
                        reference = stream.folder / "seed.wav"
                        original.replace(reference)
                        stream.opening = True
                    original = work / "trimmed-seed.wav"
                    seed_length = audio.trim_seed(reference, original)
                    reference = original
                    length -= seed_length

                raw = work / "provider.wav"
                normalized = work / "normalized.wav"
                ready = work / "segment.wav"
                context, offset = audio.tail(reference, CONTEXT_SECONDS)
                extra = audio.START_SEARCH_SECONDS + audio.JOIN_SECONDS if original else 0
                finished = audio.generate(
                    prompt + " Continue the existing music seamlessly.", math.ceil(offset + length + extra), raw,
                    audio=context, mask_start=offset, stopped=stream.stopped.is_set,
                )
                if not finished:
                    return
                normalize(raw, normalized)
                if original:
                    audio.join_opener(original, normalized, ready, context_seconds=offset,
                                      total_seconds=stream.durations[index])
                else:
                    audio.cut(normalized, ready, start=offset, length=length)

                with self.lock:
                    if stream.stopped.is_set():
                        return
                    ready.replace(stream.chunk(index))
                    stream.ready += 1
                    stream.state = "complete" if stream.ready == len(stream.durations) else "ready"
        except (HTTPError, URLError, TimeoutError, ValueError, OSError, RuntimeError, subprocess.SubprocessError) as error:
            with self.lock:
                if stream.stopped.is_set():
                    return
                stream.state = "error"
                if isinstance(error, HTTPError):
                    stream.error = f"Stable Audio returned HTTP {error.code}."
                else:
                    stream.error = str(error)
