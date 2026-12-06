"""Asynchronous Stable Audio 3 API and WAV slicing for continuations."""
import io
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
import wave

API = "https://api.stability.ai/v2beta/audio"
MAX_SECONDS = 380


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


def cut(source_path, target_path, *, start, length, prefix=None):
    """Keep the generated suffix, optionally prepending the original blend seed."""
    with wave.open(str(source_path), "rb") as source, wave.open(str(target_path), "wb") as output:
        rate = source.getframerate()
        start_frame = round(start * rate)
        count = round(length * rate)
        if start_frame + count > source.getnframes():
            raise ValueError("Stable Audio returned less audio than requested.")
        output.setparams(source.getparams())
        if prefix:
            with wave.open(str(prefix), "rb") as original:
                if (original.getnchannels(), original.getsampwidth(), original.getframerate()) != (
                    source.getnchannels(), source.getsampwidth(), rate
                ):
                    raise ValueError("The blend seed and Stable Audio use different WAV formats.")
                output.writeframesraw(original.readframes(original.getnframes()))
        source.setpos(start_frame)
        while count:
            n = min(count, 65536)
            output.writeframesraw(source.readframes(n))
            count -= n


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
