"""Asynchronous Stable Audio 3 API and WAV slicing for continuations."""
from array import array
import io
import json
import math
import os
from pathlib import Path
import re
import secrets
import shutil
import sys
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
import wave

API = "https://api.stability.ai/v2beta/audio"
MAX_SECONDS = 380
TAIL_SEARCH_SECONDS = 4
START_SEARCH_SECONDS = 6
JOIN_SECONDS = 0.16


def seconds(path):
    with wave.open(str(path), "rb") as sound:
        return sound.getnframes() / sound.getframerate()


def tail(path, duration):
    target = io.BytesIO()
    with wave.open(str(path), "rb") as source, wave.open(target, "wb") as output:
        frames = min(source.getnframes(), duration * source.getframerate())
        source.setpos(source.getnframes() - frames)
        output.setparams(source.getparams())
        output.writeframes(source.readframes(frames))
    return target.getvalue(), frames / source.getframerate()


def cut(source_path, target_path, *, start, length):
    """Write the requested PCM window to a standalone WAV."""
    with wave.open(str(source_path), "rb") as source, wave.open(str(target_path), "wb") as output:
        rate = source.getframerate()
        start_frame = round(start * rate)
        count = round(length * rate)
        if start_frame + count > source.getnframes():
            raise ValueError("Stable Audio returned less audio than requested.")
        output.setparams(source.getparams())
        source.setpos(start_frame)
        while count:
            n = min(count, 65536)
            output.writeframesraw(source.readframes(n))
            count -= n


def _samples(data):
    samples = array("h", data)
    if sys.byteorder != "little":
        samples.byteswap()
    return samples


def _levels(sound, start, frames, window):
    sound.setpos(start)
    levels = []
    for index in range(0, frames, window):
        samples = _samples(sound.readframes(min(window, frames - index)))
        levels.append(math.sqrt(sum(value * value for value in samples) / max(1, len(samples))))
    return levels


def _active_windows(levels):
    if not levels:
        return []
    upper_quartile = sorted(levels)[min(len(levels) - 1, int(len(levels) * .75))]
    threshold = max(65, upper_quartile * .15)
    return [index for index, level in enumerate(levels) if level >= threshold and
            (index > 0 and levels[index - 1] >= threshold
             or index + 1 < len(levels) and levels[index + 1] >= threshold)]


def trim_seed(source_path, trimmed_path):
    """Remove a generated trailing fade or silence from the last four seconds."""
    with wave.open(str(source_path), "rb") as sound:
        rate = sound.getframerate()
        total = sound.getnframes()
        window = round(rate * .05)
        scan = min(total, rate * (TAIL_SEARCH_SECONDS + 4))
        first = total - scan
        active = _active_windows(_levels(sound, first, scan, window))
        active_end = min(total, first + (active[-1] + 1) * window) if active else total
        end = max(total - TAIL_SEARCH_SECONDS * rate, active_end)
    cut(source_path, trimmed_path, start=0, length=end / rate)
    return end / rate


def join_opener(seed_path, generated_path, target_path, *, context_seconds, total_seconds):
    """Skip the extension's quiet lead-in and overlap the two active regions."""
    with (wave.open(str(seed_path), "rb") as seed,
          wave.open(str(generated_path), "rb") as generated,
          wave.open(str(target_path), "wb") as output):
        rate = seed.getframerate()
        channels = seed.getnchannels()
        if (seed.getsampwidth() != 2 or generated.getsampwidth() != 2
            or generated.getframerate() != rate or generated.getnchannels() != channels):
            raise ValueError("The opener and continuation use different PCM formats.")
        start = round(context_seconds * rate)
        window = round(rate * .05)
        scan = min(generated.getnframes() - start, round(rate * (START_SEARCH_SECONDS + 2)))
        active = _active_windows(_levels(generated, start, scan, window))
        if active:
            start += min(START_SEARCH_SECONDS * rate, active[0] * window)
        overlap = round(JOIN_SECONDS * rate)
        outgoing_frames = seed.getnframes()
        tail_frames = total_seconds * rate - outgoing_frames
        if start + overlap + tail_frames > generated.getnframes():
            raise ValueError("Stable Audio returned too little audio to join the opener.")
        output.setparams(seed.getparams())
        output.writeframesraw(seed.readframes(outgoing_frames - overlap))
        outgoing = _samples(seed.readframes(overlap))
        generated.setpos(start)
        incoming = _samples(generated.readframes(overlap))
        for frame in range(overlap):
            phase = frame / (overlap - 1) * math.pi / 2
            fade_out, fade_in = math.cos(phase), math.sin(phase)
            for index in range(frame * channels, (frame + 1) * channels):
                value = round(outgoing[index] * fade_out + incoming[index] * fade_in)
                outgoing[index] = max(-32768, min(32767, value))
        if sys.byteorder != "little":
            outgoing.byteswap()
        output.writeframesraw(outgoing.tobytes())
        while tail_frames:
            frames = min(tail_frames, 65536)
            output.writeframesraw(generated.readframes(frames))
            tail_frames -= frames


def multipart(fields, audio):
    boundary = "club-" + secrets.token_hex(16)
    chunks = []
    for name, value in fields.items():
        chunks.append(f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'.encode())
    if audio:
        chunks.extend([
            (f'--{boundary}\r\nContent-Disposition: form-data; name="audio"; filename="context.wav"'
             '\r\nContent-Type: audio/wav\r\n\r\n').encode(), audio, b"\r\n",
        ])
    return b"".join((*chunks, f"--{boundary}--\r\n".encode())), f"multipart/form-data; boundary={boundary}"


def write_audio(response, dest):
    if response.headers.get("finish-reason", "").upper() == "CONTENT_FILTERED":
        raise ValueError("Stable Audio filtered this generation.")
    with dest.open("wb") as stream:
        shutil.copyfileobj(response, stream)


def generate(prompt, duration, dest: Path, *, audio=None, mask_start=None, stopped=lambda: False):
    if not 1 <= duration <= MAX_SECONDS:
        raise ValueError("Invalid Stable Audio duration.")
    key = os.environ["STABILITY_API_KEY"]
    fields = {"model": "stable-audio-3", "prompt": prompt, "duration": duration, "output_format": "wav"}
    method = "text-to-audio"
    if audio is not None:
        method = "inpaint"
        fields.update(mask_start=mask_start, mask_end=duration)
    body, mime = multipart(fields, audio)
    headers = {"Authorization": f"Bearer {key}", "Accept": "audio/*"}
    submitted = Request(f"{API}/stable-audio/{method}", data=body, headers={**headers, "Content-Type": mime})
    if stopped():
        return False
    with urlopen(submitted, timeout=60) as response:
        if response.headers.get_content_type().startswith("audio/"):
            write_audio(response, dest)
            return True
        job = json.load(response).get("id", "")
    if not isinstance(job, str) or not re.fullmatch(r"[A-Za-z0-9_-]{10,128}", job):
        raise ValueError("Stable Audio returned an invalid generation ID.")
    request = Request(f"{API}/results/{job}", headers=headers)
    deadline = time.monotonic() + 570
    while not stopped() and time.monotonic() < deadline:
        delay = 3
        try:
            with urlopen(request, timeout=45) as response:
                if response.status == 200:
                    write_audio(response, dest)
                    return True
                if response.status != 202:
                    raise ValueError(f"Unexpected Stable Audio status {response.status}.")
        except HTTPError as error:
            if error.code == 429:
                delay = 60
            elif error.code not in (500, 502, 503, 504):
                raise
        except (URLError, TimeoutError):
            pass
        end = time.monotonic() + delay
        while not stopped() and time.monotonic() < end:
            time.sleep(min(1, max(0, end - time.monotonic())))
    if stopped():
        return False
    raise TimeoutError("Stable Audio took too long to render this segment.")
