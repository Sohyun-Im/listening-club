# Crossbreed

The artist workbench runs at http://127.0.0.1:8824/. Pick two WASABI artists, generate the parent tracks, then use **Blend** to render the offspring. **Traits** shows the editable prompt from Claude. Selecting an artist sends the artist name, available WASABI tags, and any matching local profile context to Claude. The local browser can supply a key for the current page, or the server can use `ANTHROPIC_API_KEY`. The page keeps the key in memory. The application sends it only to the local server, which uses it to call Anthropic. The default model is `claude-sonnet-5-5`, with `ATLAS_CLAUDE_MODEL` available as an override.

For an individual parent, enable **Layer steering** to edit phrases for rhythm, instruments, harmony, mood, era and texture. Each phrase needs to appear in the prompt. The corresponding zero-indexed Medium cross-attention blocks are 9–11, 11–13, 12–14, 12–14, 15–17 and 20–22. Steering applies a 4× attention-odds bias to the selected tokens in both attention branches at all eight steps. The default parent render uses the prompt directly.

Parent and offspring renders are 20-second stereo WAVs from Stable Audio 3 Medium. The renderer can use local Apple-Silicon MLX or RunPod. The two parent prompts are stored in the offspring recipe. At each of eight sampler steps the worker evaluates the empty prompt and each parent prompt on the same latent, then takes one step using `v_A + v_B - v_empty`. Each browser tab keeps one shared seed for its renders. Outputs and logs are in `output/<job>/`.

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

## Cocktail Listening Club

Open [Cocktail Listening Club](http://127.0.0.1:8824/club/) while the atlas server is running. The Record Wall lists all 77,492 artists in the local WASABI release and an 18-sleeve Club picks bin. Open a bin to flip through the sleeves, jump to a letter in a genre bin, or search by an artist's display name or source name. The decks continue playing as you move between the wall and the booth. The room soundtrack loops a Stable Audio 3 jazz track and fades down when a deck starts. Preview mode loops included clips. Live mode generates a three-minute opener and queues continuations for the selected session length.

### Demo comparisons

Each set compares regular solo prompts, Claude briefs with layer steering, one combined prompt, and composable guidance.

- [Flying Lotus × Bach](demos/flying-lotus-bach-comparison/README.md)
- [Miles Davis × Portishead](demos/miles-portishead-comparison/README.md)
- [Flying Lotus × Norah Jones](demos/flying-lotus-norah-jones-comparison/README.md)

### Live generation

A fresh checkout includes the browser indexes, preview media, and atlas. To rebuild `data/atlas.sqlite` for the artist metadata endpoints and live prompt writing, use `python3 build.py` with NumPy, PyArrow, and UMAP installed. The WASABI graph release supplies `artist_embeddings_v0.3.parquet`, `artist_tag_prompts_v0.3.2.parquet`, and `graphs.zip` for `data/`. Existing local atlas installations can reuse their generated database and optional artist profile cache.


Set `ANTHROPIC_API_KEY` and `STABILITY_API_KEY` in the owner-only `.env.local` beside `server.py`, or set them in the server process environment. Restart the atlas server after editing the file. `.env.example` lists the optional settings. FFmpeg is needed to normalize generated WAVs. Set `ATLAS_RENDER_BACKEND=local` to use the Mac’s MLX Metal runtime for seeds. Local checkpoints use the existing runtime and the Medium weights in `data/`. The `runpod` backend uses the configured worker through verified SSH.

Playing a cued artist requests a Claude brief and a 20-second Stable Audio 3 Medium seed. Blends use composable guidance for their 20-second seeds. The hosted Stable Audio API extends either seed to three minutes. The deck buffers a single three-minute opener. The server trims quiet edges and overlaps the local seed and first hosted extension by 160 ms. The untouched 20-second seed is saved separately. A 15-minute section is planned as three 5-minute segments, with a shorter final segment if needed. Each continuation supplies the last 12 seconds of the preceding render as context and publishes only the new audio. The app preloads the next segment during playback.

Cueing a record on Deck B leaves the current deck playing. Pressing Play on Deck B or Play Blend keeps the current audio running while the new audio loads, then starts a four-second crossfade. Ready continuations play through without a new fade.

The queue runs up to three streams concurrently by default (`CLUB_WORKERS`). Each stream uses one segment of lookahead and only schedules more when playback begins on the ready segment. Stopping cancels local polling and future work. The upstream request may already have been submitted and charged. An active queue is tied to the local server process. Completed WAVs remain in `output/club/<session>/`.

The local API exposes `GET /api/club/config`, `POST /api/club/start` with `artists` and `minutes`, `GET /api/club/status?id=…`, `POST /api/club/played` with `id` and `index`, and `POST /api/club/stop` with `id`. A ready segment includes a byte-range WAV URL.

The genre bins use the first recognized artist genre from the WASABI RDF, then the published WASABI artist tag prompts. Unfiled A–Z holds the remaining artists. Run `python3 build_club_wall.py` to rebuild the bin index from the local data. The 3D rack, Record Wall, and decks use original printed sleeves and playful display names. Search accepts both the display name and the source artist name, and generation uses the source artist name.

### Walkthrough

The first-person room opens by default and is also available at [Room](http://127.0.0.1:8824/club/#room). Walk with WASD or tap a destination, then drag to look. The 3D rack and the Record Wall share the same WASABI genre bins and your position in each stack. Click a labeled compartment or choose its bin when you reach the rack. Flip the layered sleeves in the room, or open the same bin in the menu to search or jump by letter. Pick up to two sleeves from either view. Place them on Deck A or B in pickup order, or carry both to the listening chair to cue them on separate decks. Sitting plays the cued preview with tape hiss. Flipping or placing a sleeve and lowering the needle use local sound effects.

The room uses a locally bundled Three.js 0.187.0 build. The room controls lead to the Record Wall and the booth. Both views have a return link.

### Anime room artwork

These background plates were made with built-in ImageGen for the local app.

**Skyline window** · [anime-skyline.webp](web/club/assets/anime-skyline.webp)

> A panorama of a fictional modern riverside city at rainy blue hour, painted full bleed in hand-painted late-1980s anime background art. View from across a calm broad river at a slightly raised outdoor vantage, with large, tall office buildings and residential towers across the water. Make the city feel inhabited and quiet, with rectangular glass and masonry high-rises of varied heights, subtle dark rooftop details, hundreds of tiny warm office lights, haze between the distant layers and slanted fine rain. A few blue-green buildings, deep indigo sky brushed with lavender and a muted blush at the horizon, warm amber and quiet teal reflections in the river. Use believable modern European architecture, with no famous or recognizable landmarks or distinctive signature buildings, no spires, ferris wheels, clock towers, branding, signage or text. Tallest clusters at one quarter and three quarters across the image. Keep the tops fully visible beneath the clouds, low waterfront and water in the lower quarter, with river reaching every part of the bottom edge. An understated and peaceful composition, with rich gouache brushwork, subtle ink contours and film grain, drawn and colorful without looking like science fiction. Exactly 2:1 wide horizontal. The artwork is entirely outdoors, sky to water, open panorama wall to wall, without a frame, interior, foreground objects, or people.

**Skyline booth** · [anime-skyline-booth.webp](web/club/assets/anime-skyline-booth.webp)

> A small targeted image edit. Repaint ONLY the distant exterior scene seen through the existing left-side window panes. Replace the historical buildings and the clock tower seen through the glass with a beautiful contemporary city skyline across the river, tall rectangular glass and masonry towers, warmly lit windows, varied heights, cool blue-violet haze, rainy blue hour with soft teal and amber reflections on the water. An anonymous modern European city, understated and calm, with absolutely no landmarks, clock towers, spires, ferris wheels, signage or logos. Preserve the exact room and 16:9 composition from this reference: leave the existing rain streaks, mullions, frame, overhanging foliage, the perspective, the amber lamps, record racks, turntable, chairs, tables, small flowers, reflections, curtains, floor and the open wall in the middle. Patiently match the hand-painted moody anime brushwork, proportions and colors of the reference.

**Record wall** · [anime-wall.webp](web/club/assets/anime-wall.webp)

> Create a wide 16:9 background illustration for a record wall in a quiet 1980s Japanese listening café on a rainy night. Hand-painted anime background art with crisp drawn edges, layered gouache, and subtle film grain. Use deep midnight-indigo and lavender shadows, rain-blue reflections, muted rose, and warm honey light. Composition is a straight-on wall. Leave the central 72 percent uninterrupted painted indigo-stained walnut panels with natural vertical grain, reserved for an interactive record rack that will be overlaid later. At the far left edge, show a sliver of a blue rainy window. At the far right, show a warm frosted wall lamp and the edge of a burgundy curtain. Keep the atmosphere sheltered and relaxed, with rich color and soft shadows. Full-bleed background, no people, furniture or shelves in the middle, text, logos, borders, or UI.

**Booth** · [anime-booth.webp](web/club/assets/anime-booth.webp)

> Create a wide 16:9 hand-painted anime film background of a small 1980s Japanese hi-fi listening café after rain. Quiet night with richly colored layers of gouache, understated ink lines, and soft grain. Large rain-streaked window at the left side reveals an indigo city with teal and muted pink reflections. A little amber lamp on the right lights walnut vinyl shelves, upholstered rose tones, and a deep violet curtain. A corner of a turntable and hi-fi furniture peeks in around the far right edge. The central area is a softly lit room and open so a real interactive turntable console can be overlaid. Colorful but restful, with deep midnight-blue shadows and small pools of honey light. Full-bleed composition, no people, text, logos, watermark, or UI.

**Room window** · [anime-city.webp](web/club/assets/anime-city.webp)

> Create a wide 2:1 hand-painted anime background plate of a Japanese neighborhood seen at blue hour from a quiet listening café window. This image becomes the view through a three-dimensional window, so draw only the exterior view, edge to edge. Distant rooftops, a few cream and coral apartment lights, blue-violet clouds and faint rain on the glass. Teal blue street reflections and one soft pink glow. Rich hand-painted gouache textures, clean understated ink lines, restrained contrast, softly receding skyline, and a relaxed late-night atmosphere. Compose interesting rooftops in the middle third. No visible lettering, people, vehicles in close-up, watermark, UI, window frame or interior.

**Velvet curtains** · [anime-curtain.webp](web/club/assets/anime-curtain.webp)

> Create a front-facing painted fabric texture for a curtain in a quiet, richly colored 1980s anime listening room. Show only closely spaced vertical folds of dusty mulberry velvet from top to bottom. Deep lavender, ink-blue and bruised rose in the shadow folds, with subtle apricot highlights and hand-painted gouache grain. Deep, soft and restful. Uninterrupted full-bleed curtain fabric, flat and orthographic with folds aligned straight vertically. No ties, header, window, silhouette, borders, text, or UI. Tall portrait aspect ratio, around 2:3.

**Woven rug** · [anime-rug.webp](web/club/assets/anime-rug.webp)

> An orthographic, exactly top-down painted texture of a well-used rectangular woven rug for a 1980s Japanese anime listening room. Full-bleed rug fills the image edge to edge and has a visible woven border just inside all four edges. Muted mulberry and dusty plum center with a refined repeating geometric weave, thin periwinkle lines, and faded honey accents, in a small-scale understated pattern. Soft brushed gouache and paper grain, evenly lit, rich and relaxed. No perspective, floor outside the rug, cast shadows, objects, fringe, words, or UI. Landscape 4:3.

**Ceiling planks** · [anime-ceiling.webp](web/club/assets/anime-ceiling.webp)

> Create a seamless-looking painted texture plate of old dark indigo walnut ceiling planks for a cozy 1980s Japanese hi-fi café drawn as a hand-painted anime background. A straight-on close-up of uninterrupted fine-grain timber boards running vertically, with subtle dusk-blue, warm umber and violet variation between boards. Small tactile brush marks, gouache grain, and soft ink edges. Uniform diffuse illumination with no lighting hotspots. Full-bleed, no seams at the image boundaries except the ordinary plank joints, no rafters or decoration, furniture, labels, objects or pinstripes. Wide landscape, 16:9.

### Listening-room photographs

Both photographs were created with built-in ImageGen and optimized for the local UI.

**Wall** · [club-wall.webp](web/club/assets/club-wall.webp)

> Use case photorealistic-natural. A straight-on photograph of the back wall in an intimate Japanese record listening club around 1985. Wide 16:9 room at eye level. The center 76 percent is simply a broad uninterrupted brown wall of dark stained walnut millwork, subtle vertical grooves, with a softly lit matte finish and spacious negative space, no fixtures or shelf in the center. At the extreme left and right edges, partly cropped by the frame, are the outer sides of two floorstanding vintage wooden hi-fi loudspeakers and thick warm brown velvet acoustic curtains. Warm amber light grazes from above and falls off into deep black at the bottom edges. Deep chestnut wood with a touch of burnt orange. Shot on 35 mm color film, subtle grain, tactile honest materials, natural shadows, real interior photography. Dark overall but a trace of warm detail. This image sits physically behind a record display which will be built in front of the wall. Absolutely no record sleeves, no racks, no written or printed text, people, signs, logos, watermarks, UI, graphics, bars or foreground furniture.

**Booth** · [listening-room.webp](web/club/assets/listening-room.webp)

> Use case photorealistic-natural. Create a wide photographic banner for a local music web app called Listening Club. Photograph a small, beautifully worn Japanese hi-fi listening bar at night circa 1986, seen from across the low counter. On the right half, show two large vintage walnut loudspeakers with dark cloth and large round drivers, a silver-faced analog receiver with a dim orange-lit tuning bar, and an understated black turntable. A narrow magenta tube lamp and violet-purple reflections draw the eye across the shelves of records behind the hi-fi. Slightly angled perspective and believable materials, 35 mm film still, pushed ISO with organic grain and subtle lens halation, warm lamp pools, rich blacks, intimate and quiet. Keep all significant hardware on the right and the left third dim with soft shadow so the app can legibly overlay a title there. Horizontal landscape, crop safe through the center at a very wide banner ratio. No people, no visible text, signage, typography, logos, watermark, UI elements, ornate decoration, or synthwave graphics.

### Temporary radio link

With the booth running on port 8826, run `python3 listening_radio.py /path/to/opening.wav --title "Test broadcast"`. The relay streams that file while the booth is idle. Open the local booth link printed by the relay, then play a deck to broadcast the booth mix. Closing the booth returns the station to the opening file.

Run `cloudflared tunnel --url http://127.0.0.1:8830` and share its HTTPS link. Port 8830 only serves the listener and its audio. The local booth and audio input run on separate ports. The station uses FFmpeg and live HLS, so listeners have a short playback delay. Keep both relay and tunnel running for the duration of the session.
