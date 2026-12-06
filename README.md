# Crossbreed

The artist workbench runs at http://127.0.0.1:8824/. Pick two WASABI artists, generate the parent tracks, then use **Blend** to render the offspring. **Traits** shows the editable prompt from Claude. Selecting an artist sends the artist name, available WASABI tags, and any matching local profile context to Claude. The local browser can supply a key for the current page, or the server can use `ANTHROPIC_API_KEY`. The page keeps the key in memory. The application sends it only to the local server, which uses it to call Anthropic. The default model is `claude-sonnet-5-5`, with `ATLAS_CLAUDE_MODEL` available as an override.

For an individual parent, enable **Layer steering** to edit phrases for rhythm, instruments, harmony, mood, era and texture. Each phrase needs to appear in the prompt. The corresponding zero-indexed Medium cross-attention blocks are 9–11, 11–13, 12–14, 12–14, 15–17 and 20–22. Steering applies a 4× attention-odds bias to the selected tokens in both attention branches at all eight steps. The default parent render uses the prompt directly.

Parent and offspring renders are 20-second Stereo WAVs from Stable Audio 3 Medium on RunPod. The two parent prompts are stored in the offspring recipe. At each of eight sampler steps the worker evaluates the empty prompt and each parent prompt on the same latent, then takes one step using `v_A + v_B - v_empty`. Each browser tab keeps one shared seed for its renders. Outputs and logs are in `output/<job>/`.

To serve the app manually, run `ATLAS_PORT=8824 python3 server.py`. Remote settings can be set with `ATLAS_SSH_HOST`, `ATLAS_SSH_PORT`, `ATLAS_SSH_IDENTITY`, `ATLAS_SSH_KNOWN_HOSTS`, and `ATLAS_REMOTE_PYTHON`. An independently verified SSH host key and the existing CUDA MLX inference runtime on the pod are required.

The [WASABI artist directory](http://127.0.0.1:8824/directory.html) uses the full WASABI 2.0 artist dump. Rebuild it with `python3 build_directory.py` and `data/corpus-artists.zip`.

## Local artist profiles

From this directory, run `python3 fetch_artist.py 56d93f73ce06f50c0fed8a41` for Miles Davis. The argument is the artist's WASABI ID. The command looks up external identifiers in the local corpus, then fetches the MusicBrainz profile and release groups and the Wikidata entity for the IDs present. Each successful fetch is saved as a timestamped snapshot in `data/artist-profiles.sqlite`. This command runs independently of the directory web server.

To ingest the AcousticBrainz analyses for Miles Davis’s selected *Kind of Blue* edition, run:

```sh
python3 fetch_artist.py 56d93f73ce06f50c0fed8a41 --acoustic-release 3aaa9d21-4982-4c13-a1bb-caa57195fee6
```

This imports the release's recording IDs and available low-level and high-level responses into the same SQLite database. It reuses existing recording snapshots and reports unavailable analyses by track.

## Previous Crossfade prototype

A local WASABI artist atlas with manual cross-attention patching and Stable Audio 3 Medium generation on Apple Silicon.

To restart the local server from this folder, run `ATLAS_PORT=8824 python3 server.py`. The Mac renderer uses the existing MLX runtime in `~/development/sa3-looper/.local-runtime/mlx`. Set `SA3_MLX_RUNTIME` to use another checkout.

Pick a lane, then tap artist keywords to assign them. Tap a patched word in its own lane to remove it, or select another lane and tap the word to move it. Manual words take precedence over enhanced suggestions in the same lane. Missing boost phrases are appended to the shared prompt before any take is rendered. The three comparison takes share the exact prompt, RNG seed, duration, and eight-step sampler schedule. The boost applies an additive log-odds bias before softmax in the chosen cross-attention blocks. Both branches of Medium's differential cross-attention receive it.

Enhance uses the optional OpenAI key supplied in the page or `OPENAI_API_KEY` in the server environment. It sends selected artist metadata and the text in the prompt field. It does not send audio or store the key. Override the OpenAI model with `ATLAS_LLM_MODEL`.

- Data and graph release: https://zenodo.org/records/24511585
- Cultural vectors and artist keyword tables: https://github.com/gfazekas-decpbh/wsim-tools
- Mac inference runtime and Medium weights: https://github.com/Stability-AI/stable-audio-3

The projection uses the published 128-dimensional artist vectors. Graph tabs display original observed edges over that fixed cultural projection. Chord theory and genre exemplars are indexed in the database. The chord theory table is available through `/api/theory`. It does not describe an individual artist's chord progressions.

Database and map generation uses `PYTHONPATH=deps python3 build.py` and requires NumPy, PyArrow, UMAP, and PyNNDescent. It reads the three downloaded files in `data/`. Render WAVs, recipes, and logs land under `output/`.

## Listening Club

Open [Listening Club](http://127.0.0.1:8824/club/) while the atlas server is running. The wall holds all 77,492 artists in the local WASABI release and an 18-sleeve Club picks bin. Open a bin to flip through the sleeves, jump to a letter in a genre bin, or search for an artist or one of the featured releases. The two decks play saved Stable Audio previews and continue playing as you move between the wall and the booth. Gain automation gives tracks and the lobby bed a 1.2-second handoff. The lobby returns when the last audible deck stops. The mixer uses a cached composable render for matching pairs and labels example audio for the others. The session setting shows a 3-minute opening followed by 15-minute batches. Playback loops the local clips for the configured session length.

### Live generation

Set `ANTHROPIC_API_KEY` and `STABILITY_API_KEY` in the owner-only `.env.local` beside `server.py`, or set them in the server process environment. Restart the atlas server after editing the file. `.env.example` lists the optional settings. FFmpeg is needed to normalize generated WAVs. The current blend opener also uses the configured RunPod worker through verified SSH.

Playing a cued artist requests one Claude brief and a 3-minute Stable Audio opener. The blend renders a 20-second composable seed on RunPod, then extends it to 3 minutes through Stable Audio. A 15-minute section is planned as three 5-minute segments, with a shorter final segment if needed. Each continuation supplies the last 12 seconds of the preceding render as context and publishes only the new audio. The app preloads the next segment during playback. If the provider takes longer than the current segment, the room bed can fill the wait.

The queue runs up to three streams concurrently by default (`CLUB_WORKERS`). Each stream uses one segment of lookahead and only schedules more when playback begins on the ready segment. Stopping cancels local polling and future work. The upstream request may already have been submitted and charged. An active queue is tied to the local server process. Completed WAVs remain in `output/club/<session>/`.

The local API exposes `GET /api/club/config`, `POST /api/club/start` with `artists` and `minutes`, `GET /api/club/status?id=…`, `POST /api/club/played` with `id` and `index`, and `POST /api/club/stop` with `id`. A ready segment includes a byte-range WAV URL.

The genre bins use the first recognized artist genre from the WASABI RDF, then the published WASABI artist tag prompts. Unfiled A–Z holds the remaining artists. Run `python3 build_club_wall.py` to rebuild the bin index from the local data. Each featured sleeve links to its source, and other artists have printed-name sleeves. The room bed is an original local loop.

### Walkthrough

The first-person room opens by default and is also available at [Room](http://127.0.0.1:8824/club/#room). Walk with WASD or tap a destination, then drag to look. The 3D rack and the close-up wall share the same WASABI genre bins and your position in each stack. Click a labeled compartment or choose its bin when you reach the rack. Flip the layered sleeves in the room, or open the same bin in the close-up to search or jump by letter. Pick up a sleeve from either view. You can set it on Deck A or B before sitting, or carry it straight to the listening chair and let the club place it. Sitting plays the cued preview with tape hiss. Footsteps follow the distance walked. The Foley and hiss are synthesized local sounds.

The room uses a locally bundled Three.js 0.187.0 build. The record wall and booth remain directly accessible from their tabs.

### Listening-room photographs

Both photographs were created with built-in ImageGen and optimized for the local UI.

**Wall** · [club-wall.webp](web/club/assets/club-wall.webp)

> Use case photorealistic-natural. A straight-on photograph of the back wall in an intimate Japanese record listening club around 1985. Wide 16:9 room at eye level. The center 76 percent is simply a broad uninterrupted brown wall of dark stained walnut millwork, subtle vertical grooves, with a softly lit matte finish and spacious negative space, no fixtures or shelf in the center. At the extreme left and right edges, partly cropped by the frame, are the outer sides of two floorstanding vintage wooden hi-fi loudspeakers and thick warm brown velvet acoustic curtains. Warm amber light grazes from above and falls off into deep black at the bottom edges. Deep chestnut wood with a touch of burnt orange. Shot on 35 mm color film, subtle grain, tactile honest materials, natural shadows, real interior photography. Dark overall but a trace of warm detail. This image sits physically behind a record display which will be built in front of the wall. Absolutely no record sleeves, no racks, no written or printed text, people, signs, logos, watermarks, UI, graphics, bars or foreground furniture.

**Booth** · [listening-room.webp](web/club/assets/listening-room.webp)

> Use case photorealistic-natural. Create a wide photographic banner for a local music web app called Listening Club. Photograph a small, beautifully worn Japanese hi-fi listening bar at night circa 1986, seen from across the low counter. On the right half, show two large vintage walnut loudspeakers with dark cloth and large round drivers, a silver-faced analog receiver with a dim orange-lit tuning bar, and an understated black turntable. A narrow magenta tube lamp and violet-purple reflections draw the eye across the shelves of records behind the hi-fi. Slightly angled perspective and believable materials, 35 mm film still, pushed ISO with organic grain and subtle lens halation, warm lamp pools, rich blacks, intimate and quiet. Keep all significant hardware on the right and the left third dim with soft shadow so the app can legibly overlay a title there. Horizontal landscape, crop safe through the center at a very wide banner ratio. No people, no visible text, signage, typography, logos, watermark, UI elements, ornate decoration, or synthwave graphics.
