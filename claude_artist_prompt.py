"""Build or send an Anthropic prompt request from locally saved artist metadata."""
import argparse
from contextlib import closing
import json
import os
from pathlib import Path
import sqlite3
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from fetch_artist import DATA, save

ROOT = Path(__file__).resolve().parent
DATABASE = DATA / "artist-profiles.sqlite"
ENDPOINT = "https://api.anthropic.com/v1/messages"
CATEGORIES = ("instruments", "rhythm", "harmony", "mood", "texture", "era")
PREFIX = "TrackType: Music."
RECIPE_TOKENS = 4096
RETRY_TOKENS = 8192
SCHEMA = {
    "type": "object",
    "additionalProperties": False,
    "required": ["prompt", "boost_words"],
    "properties": {
        "prompt": {"type": "string"},
        "boost_words": {
            "type": "object",
            "additionalProperties": False,
            "required": list(CATEGORIES),
            "properties": {name: {"type": "array", "items": {"type": "string"}} for name in CATEGORIES},
        },
    },
}


def latest(db, artist_id, source, source_id=None):
    query = "SELECT payload FROM snapshots WHERE artist_id=? AND source=?"
    params = [artist_id, source]
    if source_id is not None:
        query += " AND source_id=?"
        params.append(source_id)
    row = db.execute(query + " ORDER BY id DESC LIMIT 1", params).fetchone()
    return json.loads(row[0]) if row else None


def wasabi_tags(artist_id):
    path = DATA / "atlas.sqlite"
    if not path.exists():
        return []
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
        row = db.execute("SELECT tags FROM artist WHERE uri=?", (
            f"http://ns.inria.fr/wasabi/artist/{artist_id}",
        )).fetchone()
    return [tag.strip() for tag in (row[0] or "").split(",") if tag.strip()] if row else []


def recording_summary(title, low, high):
    rhythm = low.get("rhythm", {})
    tonal = low.get("tonal", {})
    timbre = low.get("lowlevel", {})
    values = {
        "estimated_bpm": rhythm.get("bpm"),
        "onsets_per_second": rhythm.get("onset_rate"),
        "estimated_key": tonal.get("key_key"),
        "estimated_scale": tonal.get("key_scale"),
        "key_strength": tonal.get("key_strength"),
        "chord_changes_rate": tonal.get("chords_changes_rate"),
        "spectral_centroid_hz": timbre.get("spectral_centroid", {}).get("mean"),
        "dynamic_complexity": timbre.get("dynamic_complexity"),
    }
    predictions = {
        key: {"label": entry["value"], "probability": round(entry["probability"], 3)}
        for key, entry in high.get("highlevel", {}).items()
        if key.startswith("mood_") and "value" in entry and "probability" in entry
    }
    rounded = {key: round(value, 3) if isinstance(value, float) else value
               for key, value in values.items() if value is not None}
    return {"track": title, **rounded, "mood_estimates": predictions}


def build_context(db, artist_id, release_id, direction):
    profile = latest(db, artist_id, "musicbrainz.artist")
    if profile is None:
        raise ValueError("Fetch this artist's MusicBrainz profile before building the prompt.")
    wiki = latest(db, artist_id, "wikidata") or {}
    descriptions = next(iter(wiki.get("entities", {}).values()), {}).get("descriptions", {})
    context = {
        "musicbrainz_artist": {key: value for key, value in profile.items() if key != "relations"},
        "wikidata_description_en": descriptions.get("en", {}).get("value"),
        "wasabi_tags": wasabi_tags(artist_id),
        "user_direction": direction,
    }
    if release_id is None:
        return context
    release = latest(db, artist_id, "musicbrainz.release", release_id)
    if release is None:
        raise ValueError("Ingest the selected MusicBrainz release first.")
    groups = (latest(db, artist_id, "musicbrainz.release_groups") or {}).get("release-groups", [])
    matching_dates = {
        group["first-release-date"] for group in groups
        if group["title"] == release["title"] and group.get("first-release-date")
    }
    context["selected_release"] = {
        "title": release["title"],
        "edition_date": release.get("date"),
        "first_release_date_from_unique_title_match": next(iter(matching_dates)) if len(matching_dates) == 1 else None,
    }
    recording_titles = {
        track["recording"]["id"]: track["title"]
        for medium in release["media"] for track in medium["tracks"]
    }
    context["acousticbrainz_recordings"] = []
    for recording_id, title in recording_titles.items():
        low = latest(db, artist_id, "acousticbrainz.lowlevel", recording_id)
        high = latest(db, artist_id, "acousticbrainz.highlevel", recording_id)
        if low or high:
            context["acousticbrainz_recordings"].append(recording_summary(title, low or {}, high or {}))
    return context


def make_request(context, model):
    return {
        "model": model,
        "max_tokens": RECIPE_TOKENS,
        "system": (ROOT / "claude_system_prompt.txt").read_text().strip(),
        "messages": [{"role": "user", "content": json.dumps(context, ensure_ascii=False)}],
        "output_config": {"format": {"type": "json_schema", "schema": SCHEMA}},
    }


def validate_recipe(recipe):
    prompt = recipe["prompt"]
    if not prompt.startswith(PREFIX) or len(prompt) > 800:
        raise ValueError("The returned prompt has the wrong opening or exceeds 800 characters.")
    groups = recipe["boost_words"]
    if set(groups) != set(CATEGORIES) or any(len(group) > 2 for group in groups.values()):
        raise ValueError("The returned boost groups do not match the requested categories or sizes.")
    spans = []
    for words in groups.values():
        for phrase in words:
            if not phrase.strip() or prompt.count(phrase) != 1 or len(phrase) > 100:
                raise ValueError(f"Boost phrase must occur exactly once in the prompt: {phrase!r}")
            start = prompt.index(phrase)
            spans.append((start, start + len(phrase)))
    spans.sort()
    if len(spans) > 8 or any(left[1] > right[0] for left, right in zip(spans, spans[1:])):
        raise ValueError("Boost phrases overlap or exceed the eight-phrase limit.")
    return recipe



def usable_recipe(recipe):
    """Keep a valid brief and the highest-priority compatible boost phrases."""
    prompt = recipe["prompt"]
    if not isinstance(prompt, str):
        raise ValueError("Claude did not return a text prompt.")
    supplied = recipe["boost_words"]
    accepted = {category: [] for category in CATEGORIES}
    spans = []
    for rank in range(2):
        for category in CATEGORIES:
            candidates = supplied.get(category, [])
            if rank >= len(candidates) or len(spans) == 8:
                continue
            phrase = candidates[rank].strip()
            if not phrase or len(phrase) > 100 or prompt.count(phrase) != 1:
                continue
            start = prompt.index(phrase)
            stop = start + len(phrase)
            if any(start < previous_stop and previous_start < stop
                   for previous_start, previous_stop in spans):
                continue
            accepted[category].append(phrase)
            spans.append((start, stop))
    return validate_recipe({"prompt": prompt, "boost_words": accepted})

def _request_claude(payload, key):
    request = Request(ENDPOINT, data=json.dumps(payload).encode(), headers={
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
        "Content-Type": "application/json",
    })
    try:
        with urlopen(request, timeout=90) as response:
            data = json.load(response)
    except HTTPError as error:
        raise ValueError(f"Claude API returned HTTP {error.code}.") from error
    return data


def call_claude(payload, key, *, validate=validate_recipe):
    data = _request_claude(payload, key)
    if data.get("stop_reason") == "max_tokens" and payload["max_tokens"] < RETRY_TOKENS:
        # Start fresh so a partial structured response never reaches the recipe validator.
        data = _request_claude({**payload, "max_tokens": RETRY_TOKENS}, key)
    if data.get("stop_reason") == "max_tokens":
        raise ValueError("Claude reached the recipe token limit. Try generating the recipe again.")
    if data.get("stop_reason") != "end_turn":
        raise ValueError(f"Claude stopped before returning a complete recipe: {data.get('stop_reason')}")
    text = "".join(block["text"] for block in data["content"] if block["type"] == "text")
    return validate(json.loads(text))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("artist_id", help="WASABI artist ID")
    parser.add_argument("--release", help="MusicBrainz release ID to scope audio evidence")
    parser.add_argument("--direction", default="")
    parser.add_argument("--model", default="claude-sonnet-5-5")
    parser.add_argument("--send", action="store_true", help="Send to Claude using ANTHROPIC_API_KEY")
    args = parser.parse_args()
    try:
        with closing(sqlite3.connect(DATABASE.as_uri() + "?mode=ro", uri=True)) as db:
            context = build_context(db, args.artist_id, args.release, args.direction)
        request = make_request(context, args.model)
        if args.send:
            key = os.environ.get("ANTHROPIC_API_KEY")
            if not key:
                raise ValueError("Set ANTHROPIC_API_KEY in your environment to make a live call.")
            recipe = call_claude(request, key)
            with closing(sqlite3.connect(DATABASE)) as db:
                save(db, args.artist_id, "claude.stable_audio_recipe", args.release or args.artist_id,
                     {"model": args.model, "context": context, "recipe": recipe})
            request = recipe
        print(json.dumps(request, ensure_ascii=False, indent=2))
    except (KeyError, TypeError, ValueError, URLError, OSError, sqlite3.Error) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
