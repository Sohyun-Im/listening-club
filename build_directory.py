"""Extract each artist's display name from the WASABI 2.0 artist RDF dump."""
import json
from pathlib import Path
import re
import unicodedata
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parent
ARTIST = re.compile(r"^<http://ns\.inria\.fr/wasabi/artist/([^>]+)>\s*$")
LABEL = re.compile(r'^\s+rdfs:label\s+("(?:[^"\\]|\\.)*")')

def read_names():
    records = {}
    subjects = set()
    artist = None
    with ZipFile(ROOT / "data/corpus-artists.zip") as archive, archive.open("artist.ttl") as file:
        for raw in file:
            line = raw.decode()
            if line.startswith("<"):
                match = ARTIST.match(line)
                artist = match[1] if match else None
                if artist:
                    subjects.add(artist)
            if artist and (match := LABEL.match(line)):
                records[artist] = json.loads(match[1].replace("\\'", "'"))
                artist = None
    if subjects != records.keys():
        raise ValueError(f"{len(subjects - records.keys())} artist records have no readable label.")
    return list(records.values())

def sort_key(name):
    return "".join(char for char in unicodedata.normalize("NFKD", name.casefold()) if not unicodedata.combining(char))

if __name__ == "__main__":
    names = sorted(read_names(), key=sort_key)
    path = ROOT / "web/artists.json"
    temp = path.with_suffix(".tmp")
    temp.write_text(json.dumps(names, ensure_ascii=False, separators=(",", ":")))
    temp.replace(path)
    print(f"{len(names):,} artist records")
