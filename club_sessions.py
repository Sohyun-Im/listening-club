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
    return {"enabled": claude and stability, "claude": claude, "stability": stability}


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
        self.seed = secrets.randbelow(2**31)

    def chunk(self, index):
        return self.folder / f"{index:03d}.wav"

    def snapshot(self):
        return {
            "id": self.id, "artists": self.artists, "state": self.state,
            "playing": self.playing, "total": len(self.durations), "error": self.error,
            "segments": [
                {"index": i, "seconds": self.durations[i], "url": f"/club-audio/{self.id}/{i}.wav"}
                for i in range(self.ready)
            ],
        }


class Sessions:
    def __init__(self, root, gpu_pool):
        self.root = root
        self.gpu_pool = gpu_pool
        self.workers = ThreadPoolExecutor(max_workers=max(1, min(8, int(os.environ.get("CLUB_WORKERS", 3)))))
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
            return stream.chunk(index) if stream and 0 <= index < stream.ready else None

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

    def _seed_blend(self, folder, stream):
        if stream.stopped.is_set():
            return None
        blend_path = folder / "track.wav"
        breed.render(folder, {"kind": "cross", "artists": stream.artists, "prompts": stream.prompts,
                              "seed": stream.seed})
        return blend_path

    def _produce(self, stream, index):
        with self.lock:
            if stream.stopped.is_set():
                return
            stream.state = "rendering"
        try:
            with TemporaryDirectory(dir=stream.folder) as temporary:
                work = Path(temporary)
                if stream.prompts is None:
                    stream.prompts = []
                    for name in stream.artists:
                        if stream.stopped.is_set():
                            return
                        stream.prompts.append(breed.claude_genome({"artist": name})["prompt"])
                prompt = " ".join(stream.prompts)
                original = None
                reference = None
                length = stream.durations[index]
                if index:
                    reference = stream.chunk(index - 1)
                elif len(stream.artists) == 2:
                    original = self.gpu_pool.submit(self._seed_blend, work, stream).result()
                    if original is None:
                        return
                    reference = original
                    length -= round(audio.seconds(original))

                raw = work / "provider.wav"
                normalized = work / "normalized.wav"
                ready = work / "segment.wav"
                offset = 0
                if reference:
                    context, offset = audio.tail(reference, CONTEXT_SECONDS)
                    finished = audio.generate(
                        prompt + " Continue the existing music seamlessly.", math.ceil(offset + length), raw,
                        audio=context, mask_start=offset, stopped=stream.stopped.is_set,
                    )
                else:
                    finished = audio.generate(prompt, length, raw, stopped=stream.stopped.is_set)
                if not finished:
                    return
                normalize(raw, normalized)
                audio.cut(normalized, ready, start=offset, length=length, prefix=original)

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
