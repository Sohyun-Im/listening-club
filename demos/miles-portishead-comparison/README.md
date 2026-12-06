# Miles Davis × Portishead demo

All six clips use Stable Audio 3 Medium on local MLX, a 20-second window, seed 271828, and the same eight-step sampler. Each comparison changes the conditioning in the way specified below. These are examples from one seed.

| Take | Conditioning |
| --- | --- |
| [Miles Davis · regular](01-miles-regular.mp3) | One short prompt naming the artist and instrumental jazz. |
| [Miles Davis · enhanced](02-miles-enhanced.mp3) | Claude's musical brief with selected phrases emphasized in cross-attention. |
| [Portishead · regular](03-portishead-regular.mp3) | One short prompt naming the artist and trip-hop. |
| [Portishead · enhanced](04-portishead-enhanced.mp3) | Claude's musical brief with selected phrases emphasized in cross-attention. |
| [Ordinary prompt mix](05-ordinary-mixed-prompt.mp3) | Both enhanced briefs concatenated into one prompt with a single leading `TrackType: Music.` No phrase emphasis. |
| [Composable blend](06-composable-blend.mp3) | The same briefs encoded separately. At each step the model evaluates both briefs and an empty prompt on one shared noisy latent. The sampler takes one step using `v_Miles + v_Portishead - v_empty`. No phrase emphasis. |

[Exact render prompts and settings](render-recipes.json)

## From WASABI to Claude

1. **Resolve the artist.** The app maps a displayed sleeve to its source name, then queries the local atlas for the WASABI artist URI and the published, comma-separated tag prompt. Tags enter the Claude context in their published order. Claude decides which ones are musically relevant.
2. **Add the profile when available.** WASABI's RDF supplies the external MusicBrainz and Wikidata IDs during ingestion. The app reads local SQLite snapshots. It adds the MusicBrainz artist profile with its `relations` field removed, plus the English Wikidata description. If exactly one release has been ingested, it adds the title, edition date and original release date when a unique title match supports it.
3. **Add available acoustic estimates for that release.** Per recording, the app can send estimated BPM, onset rate, key and scale, key strength, chord-change rate, spectral centroid, dynamic complexity and mood classifier labels with probabilities. Miles had six summaries for *Kind of Blue*. Claude received the 2003 edition date and the 1959 original release date. Portishead had only its WASABI name and tags in this run.
4. **Write the recipe.** The system prompt asks Claude for an original 50–100 word brief about the audible arrangement, with a recognizable lead instrument near the start where supported. It uses the release era and recurring cues, treats audio analysis as estimates, and leaves artist and release names out of the Stable Audio prompt. The JSON schema returns `prompt` and six `boost_words` lists. Each boost is a verbatim phrase that should occur once in the prompt. The app filters incompatible or overlapping suggestions and keeps at most eight.

**Miles Davis tags, in order**

trumpet, cool jazz, bebop, instrumental, jazz trumpet, pure jazz, 50s, hard bop, bop, experimental, chillout.

**Portishead tags, in order**

trip hop, downtempo, female vocalists, chillout, alternative, electronica, experimental, beautiful, chill, indie, ambient.

The Record Wall also uses RDF genres to file artists into bins. The atlas indexes WASABI embeddings, cultural and harmonic similarity, dissimilarity, genre exemplars and chord-theory edges. Those graphs serve the atlas. This prompt call receives tags and optional profile context. Its AcousticBrainz summaries describe properties such as estimated chord-change rate. They contain no artist-specific chord progression.

## Where the enhancements act

| Phrase group | Stable Audio Medium blocks, zero-indexed |
| --- | --- |
| Rhythm | 9–11 |
| Instruments | 11–13 |
| Harmony and mood | 12–14 |
| Era | 15–17 |
| Texture | 20–22 |

The enhanced solo takes apply a `log(4)` bias to the matching text-token logits in both branches of differential cross-attention at each of eight steps. This increases the selected tokens' odds before softmax. The live Listening Club normally passes Claude's prompt directly for a solo seed. The enhanced solo takes here use the workbench's optional layer steering.
