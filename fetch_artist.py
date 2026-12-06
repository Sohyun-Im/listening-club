"""Fetch artist metadata by WASABI ID and keep each source response in SQLite."""
import argparse
from contextlib import closing
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import sqlite3
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from uuid import UUID
from zipfile import ZipFile

DATA = Path(__file__).resolve().parent / "data"
MUSICBRAINZ = "https://musicbrainz.org/ws/2/"
USER_AGENT = "CrossfadeArtistDirectory/0.1 (local artist metadata research)"


def wasabi_record(artist_id):
    record_uri = f"<http://ns.inria.fr/wasabi/artist/{artist_id}>".encode()
    with ZipFile(DATA / "corpus-artists.zip") as archive, archive.open("artist.ttl") as rows:
        for line in rows:
            if line.rstrip() == record_uri:
                block = [line]
                for field in rows:
                    if not field.strip():
                        break
                    block.append(field)
                return b"".join(block).decode()
    raise ValueError(f"WASABI artist ID {artist_id} was not found.")


def source_ids(record):
    patterns = {
        "musicbrainz": r'mo:musicbrainz_guid\s+"([a-f0-9-]{36})"',
        "wikidata": r'wsb:wikidata_page\s+<https?://www\.wikidata\.org/wiki/(Q\d+)>',
    }
    return {name: match[1] for name, pattern in patterns.items() if (match := re.search(pattern, record))}


def get_json(url):
    request = Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
    for backoff in (3, 8, None):
        try:
            with urlopen(request, timeout=25) as response:
                return json.load(response)
        except HTTPError as error:
            if backoff is None or error.code not in (429, 502, 503, 504):
                raise
            retry_after = error.headers.get("Retry-After", "")
            time.sleep(max(backoff, int(retry_after)) if retry_after.isdecimal() else backoff)


def musicbrainz_discography(mbid):
    groups = []
    while True:
        time.sleep(1.1)
        query = urlencode({"artist": mbid, "fmt": "json", "limit": 100, "offset": len(groups)})
        response = get_json(f"{MUSICBRAINZ}release-group?{query}")
        batch = response["release-groups"]
        count = response["release-group-count"]
        groups.extend(batch)
        if len(groups) >= count:
            return {"release-group-count": count, "release-groups": groups}
        if not batch:
            raise ValueError("MusicBrainz returned an empty page before the end of the discography.")


def save(db, artist_id, source, source_id, data, media_type="application/json"):
    payload = json.dumps(data, ensure_ascii=False) if media_type == "application/json" else data
    with db:
        db.execute("""
            INSERT INTO snapshots(artist_id, source, source_id, fetched_at, media_type, payload)
            VALUES (?, ?, ?, ?, ?, ?)
        """, (artist_id, source, source_id, datetime.now(timezone.utc).isoformat(), media_type, payload))


def cached_json(db, artist_id, source, source_id, url):
    row = db.execute("""
        SELECT payload FROM snapshots
        WHERE artist_id=? AND source=? AND source_id=?
        ORDER BY id DESC LIMIT 1
    """, (artist_id, source, source_id)).fetchone()
    if row:
        return json.loads(row[0])
    payload = get_json(url)
    save(db, artist_id, source, source_id, payload)
    return payload


def acoustic_release(db, artist_id, release_id):
    release = cached_json(db, artist_id, "musicbrainz.release", release_id,
                          f"{MUSICBRAINZ}release/{release_id}?inc=recordings&fmt=json")
    recordings = {
        track["recording"]["id"]: track["title"]
        for medium in release["media"] for track in medium["tracks"]
    }
    errors = []
    counts = {"low-level": 0, "high-level": 0}
    for recording_id, title in recordings.items():
        for level, source in (("low-level", "acousticbrainz.lowlevel"), ("high-level", "acousticbrainz.highlevel")):
            try:
                url = f"https://acousticbrainz.org/api/v1/{recording_id}/{level}"
                cached_json(db, artist_id, source, recording_id, url)
                counts[level] += 1
            except HTTPError as error:
                if error.code == 404:
                    print(f"{title}: no AcousticBrainz {level} record.")
                else:
                    errors.append(f"{title} ({level}): {error}")
            except (URLError, ValueError, TimeoutError) as error:
                errors.append(f"{title} ({level}): {error}")
    print(f"{release['title']}: {len(recordings)} recordings, "
          f"{counts['low-level']} low-level, {counts['high-level']} high-level saved.")
    return errors


def fetch(artist_id, release_id=None):
    if not re.fullmatch(r"[0-9a-f]{24}", artist_id):
        raise ValueError("Expected a 24-character WASABI artist ID.")
    release_id = str(UUID(release_id)) if release_id else None
    record = wasabi_record(artist_id)
    ids = source_ids(record)
    errors = []
    with closing(sqlite3.connect(DATA / "artist-profiles.sqlite")) as db:
        db.execute("""
            CREATE TABLE IF NOT EXISTS snapshots (
                id INTEGER PRIMARY KEY,
                artist_id TEXT NOT NULL,
                source TEXT NOT NULL,
                source_id TEXT NOT NULL,
                fetched_at TEXT NOT NULL,
                media_type TEXT NOT NULL,
                payload TEXT NOT NULL
            )
        """)
        db.execute("CREATE INDEX IF NOT EXISTS artist_source ON snapshots(artist_id, source, fetched_at)")
        if release_id:
            if not db.execute("SELECT 1 FROM snapshots WHERE artist_id=? AND source='wasabi' LIMIT 1", (artist_id,)).fetchone():
                save(db, artist_id, "wasabi", artist_id, record, "text/turtle")
            try:
                return acoustic_release(db, artist_id, release_id)
            except (URLError, ValueError, KeyError, TimeoutError) as error:
                return [f"AcousticBrainz import: {error}"]
        save(db, artist_id, "wasabi", artist_id, record, "text/turtle")
        print("Saved WASABI artist record.")
        if mbid := ids.get("musicbrainz"):
            try:
                query = urlencode({"inc": "aliases+genres+tags+artist-rels+url-rels", "fmt": "json"})
                profile = get_json(f"{MUSICBRAINZ}artist/{mbid}?{query}")
                save(db, artist_id, "musicbrainz.artist", mbid, profile)
                print(f"Saved MusicBrainz artist profile for {profile['name']}.")
                discography = musicbrainz_discography(mbid)
                save(db, artist_id, "musicbrainz.release_groups", mbid, discography)
                print(f"Saved {len(discography['release-groups'])} MusicBrainz release groups.")
            except (URLError, ValueError, KeyError) as error:
                errors.append(f"MusicBrainz: {error}")
        if qid := ids.get("wikidata"):
            try:
                entity = get_json(f"https://www.wikidata.org/wiki/Special:EntityData/{qid}.json")
                save(db, artist_id, "wikidata", qid, entity)
                print(f"Saved Wikidata entity {qid}.")
            except (URLError, ValueError, KeyError) as error:
                errors.append(f"Wikidata: {error}")
    return errors


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("artist_id", help="The WASABI artist ID, rather than an artist name.")
    parser.add_argument("--acoustic-release", metavar="MBID",
                        help="Ingest AcousticBrainz for every recording on this MusicBrainz release.")
    args = parser.parse_args()
    try:
        problems = fetch(args.artist_id, args.acoustic_release)
    except ValueError as error:
        parser.exit(1, f"{error}\n")
    if problems:
        parser.exit(1, "\n".join(problems) + "\n")
