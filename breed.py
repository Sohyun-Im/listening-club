"""WASABI prompts and RunPod render jobs for the artist breeding interface."""
from array import array
from contextlib import closing
from functools import lru_cache
import json
import os
from pathlib import Path
import re
import secrets
import shlex
import sqlite3
import subprocess
import sys
import wave
from urllib.error import URLError

import claude_artist_prompt as claude

ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data"
OUTPUT = ROOT / "output"
JOB = re.compile(r"[0-9a-f]{18}")
ROUTING = {
    "rhythm": (9, 10, 11),
    "instruments": (11, 12, 13),
    "harmony": (12, 13, 14),
    "mood": (12, 13, 14),
    "era": (15, 16, 17),
    "texture": (20, 21, 22),
}
CUE_PATTERNS = {
    "rhythm": r"\b(swing|breakbeats?|breaks|downtempo|uptempo|syncopat\w*|shuffle|drum and bass)\b",
    "instruments": r"\b(vocal\w*|singers?|trumpet|sax\w*|guitar\w*|piano|rhodes|synth\w*|organ|strings|flute|harp|drums?|percussion)\b",
    "harmony": r"\b(chords?|modal|atonal|dissonan\w*|harmon\w*|voicings?)\b",
    "mood": r"\b(dark|bright|melanchol\w*|mellow|relax\w*|chillout|chill|energetic|euphori\w*|dreamy|beautiful|aggressive)\b",
    "era": r"\b(?:19|20)?[0-9]{2}s\b",
    "texture": r"\b(lo[ -]?fi|grainy|distort\w*|reverb\w*|tape|vinyl|acoustic|fuzz\w*|crackle|washed out)\b",
}


def suggested_cues(tags):
    return {facet: [tag for tag in tags if re.search(pattern, tag, re.IGNORECASE)][:4]
            for facet, pattern in CUE_PATTERNS.items()}


def saved_cues(recipe, prompt):
    return {
        facet: [phrase for phrase in recipe.get("boost_words", {}).get(facet, [])
                if isinstance(phrase, str) and len(phrase) <= 120
                and re.search(re.escape(phrase), prompt, re.IGNORECASE)][:4]
        for facet in ROUTING
    }


@lru_cache(maxsize=1)
def artist_names():
    return frozenset(json.loads((ROOT / "web/artists.json").read_text()))


def genome(name):
    if not isinstance(name, str) or name not in artist_names():
        raise ValueError("Select an artist from the WASABI catalog.")
    with closing(sqlite3.connect(f"file:{DATA / 'atlas.sqlite'}?mode=ro", uri=True)) as db:
        rows = db.execute("SELECT uri, tags FROM artist WHERE name = ? COLLATE NOCASE", (name,)).fetchall()
    if len(rows) == 1:
        uri, raw_tags = rows[0]
        if uri and (DATA / "artist-profiles.sqlite").is_file():
            with closing(sqlite3.connect(f"file:{DATA / 'artist-profiles.sqlite'}?mode=ro", uri=True)) as db:
                saved = db.execute(
                    "SELECT payload FROM snapshots WHERE artist_id=? AND source=? ORDER BY id DESC LIMIT 1",
                    (uri.rsplit("/", 1)[-1], "claude.stable_audio_recipe"),
                ).fetchone()
            if saved:
                recipe = json.loads(saved[0]).get("recipe", {})
                prompt = recipe.get("prompt")
                if isinstance(prompt, str) and 10 <= len(prompt.strip()) <= 1400:
                    return {"prompt": prompt.strip(), "source": "Saved artist prompt",
                            "cues": saved_cues(recipe, prompt)}
        tags = list(dict.fromkeys(tag.strip() for tag in (raw_tags or "").split(",") if tag.strip()))
        if tags:
            tags = tags[:8]
            description = ", ".join(tags)
            return {"prompt": f"TrackType: Music. An original track with these musical cues: {description}.",
                    "source": "WASABI tags", "cues": suggested_cues(tags)}
    return {"prompt": f"TrackType: Music. An original track drawing on the musical style of {name}.",
            "source": "Artist name only", "cues": {facet: [] for facet in ROUTING}}


def claude_genome(data, request_key=""):
    name = data.get("artist")
    if not isinstance(name, str) or name not in artist_names():
        raise ValueError("Select an artist from the WASABI catalog.")
    key = os.environ.get("ANTHROPIC_API_KEY") or request_key
    if not key:
        raise ValueError("Set a Claude API key to write the artist prompt.")
    if len(key) > 512 or not re.fullmatch(r"[!-~]+", key):
        raise ValueError("Enter a valid Claude API key.")

    context = {"artist_name": name, "wasabi_tags": []}
    with closing(sqlite3.connect(f"file:{DATA / 'atlas.sqlite'}?mode=ro", uri=True)) as db:
        profiles = db.execute(
            "SELECT uri, tags FROM artist WHERE name = ? COLLATE NOCASE", (name,),
        ).fetchall()
    database = DATA / "artist-profiles.sqlite"
    if len(profiles) == 1:
        uri, raw_tags = profiles[0]
        context["wasabi_tags"] = [tag.strip() for tag in (raw_tags or "").split(",") if tag.strip()]
        if uri and database.is_file():
            artist_id = uri.rsplit("/", 1)[-1]
            with closing(sqlite3.connect(database.as_uri() + "?mode=ro", uri=True)) as db:
                if claude.latest(db, artist_id, "musicbrainz.artist"):
                    releases = db.execute(
                        "SELECT DISTINCT source_id FROM snapshots WHERE artist_id=? AND source=?",
                        (artist_id, "musicbrainz.release"),
                    ).fetchall()
                    release = releases[0][0] if len(releases) == 1 else None
                    context.update(claude.build_context(db, artist_id, release, ""))

    model = os.environ.get("ATLAS_CLAUDE_MODEL", "claude-sonnet-5-5")
    try:
        recipe = claude.call_claude(claude.make_request(context, model), key, validate=claude.usable_recipe)
    except (URLError, TimeoutError) as error:
        raise ValueError("Could not reach the Claude API. Try writing the prompt again.") from error
    return {"prompt": recipe["prompt"], "source": "Claude", "cues": recipe["boost_words"]}

def parent_recipe(data):
    name = data.get("artist")
    if not isinstance(name, str) or name not in artist_names():
        raise ValueError("Select an artist from the WASABI catalog.")
    prompt = data.get("prompt")
    if not isinstance(prompt, str) or not 10 <= len(prompt.strip()) <= 1400:
        raise ValueError("Enter a prompt between 10 and 1,400 characters.")
    seed = data.get("seed")
    if type(seed) is not int or not 0 <= seed < 2**31:
        raise ValueError("Invalid render seed.")
    prompt = prompt.strip()
    recipe = {"kind": "parent", "artists": [name], "prompts": [prompt], "seed": seed}
    steering = data.get("steering")
    if steering is None:
        return recipe
    if not isinstance(steering, dict) or any(facet not in ROUTING for facet in steering):
        raise ValueError("Choose valid layer-steering categories.")
    selected = {}
    for facet, values in steering.items():
        if not isinstance(values, list) or len(values) > 4:
            raise ValueError("Use up to four phrases per category.")
        if any(not isinstance(value, str) or not 1 <= len(value.strip()) <= 120 for value in values):
            raise ValueError("Keep each steering phrase between 1 and 120 characters.")
        phrases = list(dict.fromkeys(value.strip() for value in values))
        for phrase in phrases:
            if not re.search(re.escape(phrase), prompt, re.IGNORECASE):
                raise ValueError(f'Add “{phrase}” to the prompt, or remove it from {facet}.')
        if phrases:
            selected[facet] = {"blocks": ROUTING[facet], "phrases": phrases}
    if not selected:
        raise ValueError("Add at least one phrase to steer.")
    return {**recipe, "steering": {"odds": 4, "cues": selected}}


def cross_recipe(data):
    parents = data.get("parents")
    if not isinstance(parents, list) or len(parents) != 2:
        raise ValueError("Generate both parents first.")
    recipes = []
    for job in parents:
        if not isinstance(job, str) or not JOB.fullmatch(job):
            raise ValueError("Invalid parent render.")
        folder = OUTPUT / job
        if not (folder / "track.wav").is_file():
            raise ValueError("Generate both parents first.")
        state = json.loads((folder / "status.json").read_text())
        recipe = json.loads((folder / "recipe.json").read_text())
        if state["state"] != "done" or recipe.get("kind") != "parent":
            raise ValueError("Select two finished parent tracks.")
        recipes.append(recipe)
    a, b = recipes
    if a["artists"] == b["artists"]:
        raise ValueError("Choose two different artists.")
    return {"kind": "cross", "artists": a["artists"] + b["artists"],
            "prompts": a["prompts"] + b["prompts"], "seed": a["seed"], "parents": parents}


def peaks(path, count=72):
    with wave.open(str(path), "rb") as wav:
        frames = wav.getnframes()
        if (wav.getnchannels(), wav.getsampwidth(), wav.getframerate(), frames) != (2, 2, 44100, 882000):
            raise ValueError("The Medium renderer returned an invalid WAV.")
        levels = []
        for i in range(count):
            segments = (i + 1) * frames // count - i * frames // count
            samples = array("h", wav.readframes(segments))
            if sys.byteorder != "little":
                samples.byteswap()
            levels.append(max(max(samples), -min(samples)))
    if not max(levels):
        raise ValueError("The Medium renderer returned silent audio.")
    return [round(level / max(levels), 3) for level in levels]


def render_command():
    backend = os.environ.get("ATLAS_RENDER_BACKEND", "runpod")
    if backend == "local":
        runtime = Path(os.environ.get(
            "SA3_MLX_RUNTIME", str(Path.home() / "development/sa3-looper/.local-runtime/mlx"),
        )).expanduser()
        python = os.path.expanduser(os.environ.get("ATLAS_LOCAL_PYTHON", sys.executable))
        if not (runtime / "scripts/sa3_mlx.py").is_file():
            raise FileNotFoundError("The local Stable Audio MLX runtime is missing.")
        env = {key: value for key, value in os.environ.items()
               if key not in {"ANTHROPIC_API_KEY", "STABILITY_API_KEY", "OPENAI_API_KEY"}}
        env.update(ATLAS_MODEL_ROOT=str(runtime), ATLAS_LOCAL_MODEL_DATA=str(DATA),
                   PYTHONPATH=os.pathsep.join(map(str, (runtime, runtime.parent / "python-deps"))))
        return [python, "-u", "-"], env, "local-mlx"
    if backend != "runpod":
        raise ValueError("ATLAS_RENDER_BACKEND must be local or runpod.")
    host = os.environ.get("ATLAS_SSH_HOST", "root@194.68.245.38")
    port = os.environ.get("ATLAS_SSH_PORT", "22150")
    identity = os.environ.get("ATLAS_SSH_IDENTITY", "~/.ssh/id_ed25519")
    known_hosts = os.environ.get("ATLAS_SSH_KNOWN_HOSTS", str(DATA / "runpod-known-hosts"))
    python = os.environ.get("ATLAS_REMOTE_PYTHON", "/root/sa3_render_env/bin/python")
    remote = shlex.join([
        "env", "CUDA_HOME=/usr/local/cuda-13.2",
        "PYTHONPATH=/workspace/sa3/genre_harmony_medium",
        python, "-u", "-",
    ])
    command = [
        "ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=12",
        "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=3",
        "-o", "StrictHostKeyChecking=yes", "-o", f"UserKnownHostsFile={known_hosts}",
        "-p", port, "-i", os.path.expanduser(identity), host, remote,
    ]
    return command, None, "runpod"


def render(folder, recipe):
    command, env, backend = render_command()
    source = (ROOT / "breed_worker.py").read_bytes()
    payload = ("RECIPE = " + repr(recipe) + "\n").encode() + source
    draft = folder / "track.partial"
    log_file = folder / f"{backend}.log"
    try:
        with draft.open("wb") as wav, log_file.open("wb") as log:
            result = subprocess.run(command, input=payload, stdout=wav, stderr=log, timeout=600, env=env)
        if result.returncode:
            lines = log_file.read_text(errors="replace").splitlines()
            raise RuntimeError(lines[-1][-300:] if lines else f"The {backend} renderer closed before returning audio.")
        waveform = peaks(draft)
        draft.replace(folder / "track.wav")
        return waveform
    finally:
        draft.unlink(missing_ok=True)
