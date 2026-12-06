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
const aliases = new Map(Object.entries({
  "Ariana Grande": "Ariana Venti",
  "Miles Davis": "Miles Bavis",
  "Björk": "Björklet",
  "Portishead": "Portisbed",
  "Stevie Wonder": "Stevie Wander",
  "Flying Lotus": "Floating Lotus",
  "Bill Evans": "Bill Heavens",
  "Herbie Hancock": "Herbie Handclap",
  "Massive Attack": "Massive Snack",
  "Norah Jones": "Norah Tones",
  "David Byrne": "David Fern",
  "Boards of Canada": "Bored of Canada",
  "Alice Coltrane": "Alice Coltrails",
  "Fela Kuti": "Fela Cutie",
  "Aphex Twin": "Aphex Triplet",
  "Black Sabbath": "Black Sherbet",
  "Taylor Swift": "Taylor Drift",
  "João Gilberto": "João Chillberto",
  "Kendrick Lamar": "Kendrick Llama",
  "Radiohead": "Pillowhead",
  "Rihanna": "Riharmonia",
  "Bob Dylan": "Bob Dylamp",
  "Muddy Waters": "Muddy Otters",
  "Johann Sebastian Bach": "Johann Sebastian Batch",
}));
const endings = ["wave", "tone", "loop", "pop", "beam", "bop", "jam", "echo"];

function nameHash(name) {
  return [...name].reduce((sum, char) => (sum * 31 + char.codePointAt(0)) >>> 0, 0);
}

export function stageName(name) {
  if (aliases.has(name)) return aliases.get(name);
  const ending = endings[nameHash(name) % endings.length];
  const words = name.trim().split(/\s+/);
  const last = Array.from(words.at(-1));
  const stem = last.length > 4 ? last.slice(0, -2).join("") : last.join("");
  words[words.length - 1] = `${stem}${ending}`;
  return words.join(" ");
}

export function sleeveColor(name) {
  return palette[nameHash(name) % palette.length];
}

export function sleeveRecord({ id, artist: sourceArtist, genre, audio, seconds }) {
  const artist = stageName(sourceArtist);
  return { id, artist, title: artist, sourceArtist, genre, audio, seconds };
}

export function buildSleeveCatalog(index, releases, searchKey) {
  const picks = releases.map((release) => ({
    id: release.id,
    name: release.artist,
    key: searchKey(release.artist),
    sourceKey: searchKey(release.sourceArtist),
    record: release,
  }));
  const picksByArtist = new Map(picks.map((artist) => [artist.sourceKey, artist]));
  const archive = (index?.bins ?? []).map((bin) => {
    const artists = bin.artists.map(([id, sourceArtist, genre]) => {
      const sourceKey = searchKey(sourceArtist);
      const pick = picksByArtist.get(sourceKey);
      const name = pick?.name ?? stageName(sourceArtist);
      return { id, name, key: searchKey(name), sourceKey, sourceArtist, genre, record: pick?.record };
    });
    const preferred = artists.findIndex((artist) => artist.sourceArtist === frontArtists[bin.id]);
    const featured = artists.findIndex((artist) => artist.id === bin.front);
    return { id: bin.id, title: bin.title, artists, front: preferred >= 0 ? preferred : Math.max(0, featured) };
  });
  const collections = [{ id: "club-picks", title: "Club picks", artists: picks, front: 0 }, ...archive];
  const archiveArtists = archive.flatMap((bin) => bin.artists);
  const indexedKeys = new Set(archiveArtists.map((artist) => artist.sourceKey));
  const searchable = archiveArtists.concat(picks.filter((artist) => !indexedKeys.has(artist.sourceKey)));
  return { collections, searchable, total: index?.total, positions: new Map() };
}

export function recordFor(artist) {
  return artist.record ?? {
    id: `artist:${artist.id}`,
    title: artist.name,
    artist: artist.name,
    genre: artist.genre,
    sourceArtist: artist.sourceArtist,
  };
}
