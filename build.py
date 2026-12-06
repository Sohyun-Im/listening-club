"""Build the local atlas from the published WASABI tables and graph release."""
import csv
import gzip
import io
import json
import sqlite3
from pathlib import Path
from zipfile import ZipFile

import numpy as np
import pyarrow.parquet as pq
from umap import UMAP

DATA = Path(__file__).resolve().parent / "data"

def rows(archive, prefix):
    file = next(name for name in archive.namelist() if name.split("/")[-1].startswith(prefix) and name.endswith((".csv", ".csv.gz")))
    with archive.open(file) as source:
        stream = gzip.GzipFile(fileobj=source) if file.endswith(".gz") else source
        yield from csv.DictReader(io.TextIOWrapper(stream, encoding="utf-8"))

def run():
    table = pq.read_table(DATA / "artist_embeddings_v0.3.parquet")
    fields = table.column_names
    vector = next(name for name in fields if name in ("vector", "element"))
    vectors = np.stack(table[vector].to_pylist()).astype(np.float32)
    print("Projecting", vectors.shape, flush=True)
    xy = UMAP(n_neighbors=28, min_dist=0.16, metric="cosine", random_state=42, low_memory=True).fit_transform(vectors)
    entries = []
    lookup = {}
    tags = {row["artist"]: row["prompt"] for row in pq.read_table(DATA / "artist_tag_prompts_v0.3.2.parquet").to_pylist()}
    for item, (x, y) in zip(table.drop([vector]).to_pylist(), xy, strict=True):
        uri = item["artist"]
        lookup[uri] = len(entries)
        entries.append([item["name"], round(float(x), 4), round(float(y), 4), round(item["popularity_z"] or 0, 3), bool(tags.get(uri))])
    db_file = DATA / "atlas.build.sqlite"
    db_file.unlink(missing_ok=True)
    with sqlite3.connect(db_file) as db, ZipFile(DATA / "graphs.zip") as archive:
        db.executescript("""
        CREATE TABLE artist(id INTEGER PRIMARY KEY, uri TEXT, name TEXT, tags TEXT);
        CREATE TABLE edge(kind TEXT, src INTEGER, dst INTEGER, rank INTEGER, score REAL, genre TEXT);
        CREATE TABLE chord(i TEXT, j TEXT, relation TEXT, weight REAL);
        CREATE TABLE span(genre TEXT, artist INTEGER, role TEXT);
        """)
        db.executemany("INSERT INTO artist VALUES(?,?,?,?)", (
            (i, uri, entries[i][0], tags.get(uri, "")) for uri, i in lookup.items()
        ))
        for kind, prefix in (
            ("cultural", "artist_similarity_cultural"),
            ("harmonic", "artist_similarity_musical"),
            ("contrast", "artist_dissimilarity"),
        ):
            def edges():
                for row in rows(archive, prefix):
                    a = lookup.get(row["source"])
                    b = lookup.get(row["target"])
                    if a is not None and b is not None:
                        yield kind, a, b, int(row["rank"]), float(row.get("score") or row["hybrid_z"]), row.get("genre")
            db.executemany("INSERT INTO edge VALUES(?,?,?,?,?,?)", edges())
            print(kind, db.execute("SELECT count(*) FROM edge WHERE kind=?", (kind,)).fetchone()[0], flush=True)
        db.executemany("INSERT INTO chord VALUES(?,?,?,?)", ((r["i"],r["j"],r["kind"],r["w"]) for r in rows(archive,"chord_theory_graph")))
        db.executemany("INSERT INTO span VALUES(?,?,?)", ((r["genre"],lookup[r["artist"]],r["role"]) for r in rows(archive,"genre_span") if r["artist"] in lookup))
        db.execute("CREATE INDEX edge_lookup ON edge(src,kind,rank)")
    db_file.replace(DATA / "atlas.sqlite")
    (DATA / "map.json").write_text(json.dumps(entries, ensure_ascii=False, separators=(",",":")))
    print(f"Ready: {len(entries)} artists, {sum(r[4] for r in entries)} tagged.", flush=True)

if __name__ == "__main__":
    run()
