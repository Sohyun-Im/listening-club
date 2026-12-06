"""File the local WASABI artist corpus into broad Listening Club genre bins."""

import json
import re
import sqlite3
from urllib.parse import unquote
from zipfile import ZipFile

from build_directory import ARTIST, LABEL, ROOT, sort_key


# Match explicit genre phrases from the RDF and the published artist tag table.
# Precedence handles compound genres such as jazz-funk and punk rock.
BIN_RULES = [
    ("jazz", "Jazz", r"\bjazz\b|\b(?:be|hard |post )bop\b|\bfusion jazz\b|\bswing(?: music)?\b|\bbig band\b|\bdixieland\b"),
    ("electronic", "Electronic", r"\belectroni(?:c|ca)\b|\b(?:trip|glitch) hop\b|\b(?:synthpop|electropop|techno|trance|dubstep|downtempo|edm|idm|electroclash|drumstep)\b|\b(?:deep |acid |progressive |tech |electro )?house\b|\bdrum (?:and|n) bass\b|\b(?:ambient|industrial electronic)\b"),
    ("soul", "Soul & Funk", r"\b(?:soul|motown|funk|neo soul|rhythm (?:and )?blues|rnb|r(?: and)? b|disco|quiet storm)\b"),
    ("hip-hop", "Hip-Hop", r"\bhip hop\b|\b(?:rap|rapping|grime|boom bap|turntablism|trap)\b"),
    ("metal-punk", "Metal & Punk", r"\b(?:metal|punk|metalcore|grindcore|deathcore|hardcore punk|industrial rock)\b"),
    ("blues-gospel", "Blues & Gospel", r"\b(?:blues|gospel|worship|spirituals)\b"),
    ("folk-country", "Folk & Country", r"\b(?:folk|country|americana|bluegrass|celtic|traditional country|honky tonk|chanson)\b"),
    ("latin-caribbean", "Latin & Caribbean", r"\b(?:latin|latino|brazilian|reggae|dancehall|reggaeton|ska|salsa|samba|bossa nova|tango|bachata|merengue|cumbia|tejano|vallenato|caribbean|calypso|son cubano|dub)\b"),
    ("global", "Global", r"\b(?:world(?: music|beat)?|afrobeat[s]?|afropop|highlife|juju|mbalax|ra[iï]|bhangra|qawwali|bollywood|filmi|fado|ethnic|soukou[s]?|flamenco|minyo|minyo music|enka|arabic music|oriental music)\b"),
    ("classical", "Classical", r"\b(?:classical|opera|operatic|orchestral|chamber music|early music|baroque|renaissance music|symphonic music|minimalism|choral|lieder)\b"),
    ("rock", "Rock", r"\brock\b|\b(?:shoegaze|postrock|new wave|grunge|britpop|rockabilly|emo|aor)\b"),
    ("pop", "Pop", r"\bpop\b|\b(?:jpop|kpop|mandopop|cantopop|idol music|schlager|doo wop|adult contemporary)\b"),
]
CLASSIFIERS = [(bin_id, re.compile(pattern)) for bin_id, _, pattern in BIN_RULES]
WALL_ORDER = ["jazz", "electronic", "soul", "hip-hop", "rock", "pop", "metal-punk",
              "folk-country", "blues-gospel", "latin-caribbean", "global", "classical", "unfiled"]
BIN_TITLES = {**{bin_id: title for bin_id, title, _ in BIN_RULES}, "unfiled": "Unfiled A–Z"}
GENRE_PROPERTY = re.compile(r"^\s*(?:dbo:genre|schema:genre)\b")
GENRE_VALUE = re.compile(r'<http://dbpedia\.org/resource/([^>]+)>|("(?:[^"\\]|\\.)*")')
FAN_COUNT = re.compile(r"^\s*wsb:deezer_fans\s+(\d+)")


def read_metadata():
    artist = None
    reading_genres = False
    with ZipFile(ROOT / "data/corpus-artists.zip").open("artist.ttl") as source:
        for raw in source:
            line = raw.decode()
            if line.startswith("<"):
                if artist:
                    yield artist
                match = ARTIST.match(line)
                artist = [match[1], "", [], 0] if match else None
                reading_genres = False
            if not artist:
                continue
            if match := LABEL.match(line):
                artist[1] = json.loads(match[1].replace("\\'", "'"))
            if match := FAN_COUNT.match(line):
                artist[3] = int(match[1])
            if GENRE_PROPERTY.match(line) or reading_genres:
                for uri, literal in GENRE_VALUE.findall(line):
                    if uri:
                        value = unquote(uri).replace("_", " ")
                    else:
                        value = json.loads(literal.replace("\\'", "'"))
                    if value and value not in artist[2]:
                        artist[2].append(value)
                reading_genres = not line.rstrip().endswith((";", "."))
    if artist:
        yield artist


def genre_bin(terms):
    for term in terms:
        key = re.sub(r"[^\w]+", " ", sort_key(term)).strip()
        for bin_id, pattern in CLASSIFIERS:
            if pattern.search(key):
                return bin_id, term
    return "unfiled", ""


def build():
    source = ROOT / "data/atlas.sqlite"
    with sqlite3.connect(f"file:{source}?mode=ro", uri=True) as db:
        tags = {
            uri.rsplit("/", 1)[-1]: tuple(tag.strip() for tag in value.split(","))
            for uri, value in db.execute("SELECT uri, tags FROM artist WHERE tags != ''")
        }
    bins = {bin_id: [] for bin_id in WALL_ORDER}
    representatives = {}
    for artist_id, name, genres, fans in read_metadata():
        if not name:
            raise ValueError(f"Missing WASABI label for {artist_id}")
        bin_id, genre = genre_bin(genres)
        if bin_id == "unfiled":
            bin_id, genre = genre_bin(tags.get(artist_id, ()))
        bins[bin_id].append([artist_id, name, genre])
        if bin_id not in representatives or fans > representatives[bin_id][0]:
            representatives[bin_id] = (fans, artist_id)

    sections = []
    for bin_id, artists in bins.items():
        if not artists:
            continue
        artists.sort(key=lambda entry: (sort_key(entry[1]), entry[0]))
        sections.append({"id": bin_id, "title": BIN_TITLES[bin_id],
                         "front": representatives[bin_id][1], "artists": artists})
    index = {"total": sum(len(section["artists"]) for section in sections), "bins": sections}
    flat = [artist for group in sections for artist in group["artists"]]
    directory = json.loads((ROOT / "web/artists.json").read_text())
    if sorted(artist[1] for artist in flat) != sorted(directory) or len({artist[0] for artist in flat}) != len(directory):
        raise ValueError("Artist bins differ from the complete WASABI directory.")
    destination = ROOT / "web/club/artist-bins.json"
    pending = destination.with_suffix(".tmp")
    pending.write_text(json.dumps(index, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    pending.replace(destination)
    print(f"{index['total']:,} artists in {len(sections)} bins")
    for section in sections:
        print(f"{section['title']}: {len(section['artists']):,}")


if __name__ == "__main__":
    build()
