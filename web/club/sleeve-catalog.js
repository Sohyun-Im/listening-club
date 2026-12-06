const frontArtists = {
  jazz: "Miles Davis",
  electronic: "Björk",
  soul: "Stevie Wonder",
  "hip-hop": "Kendrick Lamar",
  rock: "Radiohead",
  pop: "Rihanna",
  "metal-punk": "Black Sabbath",
  "folk-country": "Bob Dylan",
  "blues-gospel": "Muddy Waters",
  "latin-caribbean": "João Gilberto",
  global: "Fela Kuti",
  classical: "Johann Sebastian Bach",
};

const palette = ["#685071", "#815231", "#45605a", "#6a5937", "#803f47", "#374c63"];

export function sleeveColor(name) {
  const color = [...name].reduce((sum, char) => (sum * 31 + char.codePointAt(0)) >>> 0, 0);
  return palette[color % palette.length];
}

export function buildSleeveCatalog(index, releases, searchKey) {
  const picks = releases.map((release) => ({
    id: release.id,
    name: release.artist,
    key: searchKey(release.artist),
    album: searchKey(release.title),
    record: release,
  }));
  const picksByArtist = new Map(picks.map((artist) => [artist.key, artist]));
  const archive = (index?.bins ?? []).map((bin) => {
    const artists = bin.artists.map(([id, name, genre]) => {
      const key = searchKey(name);
      const pick = picksByArtist.get(key);
      return { id, name, key, genre, album: pick?.album, record: pick?.record };
    });
    const preferred = artists.findIndex((artist) => artist.name === frontArtists[bin.id]);
    const featured = artists.findIndex((artist) => artist.id === bin.front);
    return { id: bin.id, title: bin.title, artists, front: preferred >= 0 ? preferred : Math.max(0, featured) };
  });
  const collections = [{ id: "club-picks", title: "Club picks", artists: picks, front: 0 }, ...archive];
  const archiveArtists = archive.flatMap((bin) => bin.artists);
  const indexedKeys = new Set(archiveArtists.map((artist) => artist.key));
  const searchable = archiveArtists.concat(picks.filter((artist) => !indexedKeys.has(artist.key)));
  return { collections, searchable, total: index?.total, positions: new Map() };
}

export function recordFor(artist) {
  return artist.record ?? {
    id: `artist:${artist.id}`,
    title: artist.name,
    artist: artist.name,
    genre: artist.genre,
    artistOnly: true,
  };
}
