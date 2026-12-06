# Flying Lotus × Norah Jones demo

Six 20-second stereo previews. All runs use local Stable Audio 3 Medium, seed 271828, and the same eight-step sampler as the Miles Davis × Portishead comparison.

| Take | Conditioning |
| --- | --- |
| [Flying Lotus · regular](01-flying-lotus-regular.mp3) | A short prompt naming the artist and an experimental electronic beat. |
| [Flying Lotus · enhanced](02-flying-lotus-enhanced.mp3) | Claude's brief plus cross-attention phrase steering. |
| [Norah Jones · regular](03-norah-jones-regular.mp3) | A short prompt naming the artist and vocal jazz. |
| [Norah Jones · enhanced](04-norah-jones-enhanced.mp3) | Claude's brief plus cross-attention phrase steering. |
| [Ordinary prompt mix](05-ordinary-mixed-prompt.mp3) | Both enhanced briefs concatenated and encoded as one prompt. |
| [Composable blend](06-composable-blend.mp3) | The same briefs encoded separately. Each denoising step uses `v_FlyingLotus + v_NorahJones - v_empty` on the shared noisy latent. |

Both blend takes have phrase steering off. The solo comparisons change the text and steering together.

## Inputs and order

The local WASABI atlas resolved each source name and returned its tag prompt. The tags below were sent to Claude in their published order. The app can append a cached MusicBrainz profile, English Wikidata description, release dates and AcousticBrainz estimates when present. For this pair, Claude received only the names and WASABI tags.

- **Flying Lotus** — hip hop music, experimental music, hip hop, idm, experimental, instrumental, downtempo, glitch, dubstep, chillout, ambient, instrumental hip-hop.
- **Norah Jones** — pop, blue-eyed soul, female vocalists, singer-songwriter, chillout, vocal jazz, easy listening, piano, alternative, vocal, soul, chill.

Claude returned a musical brief and verbatim emphasis phrases grouped by instruments, rhythm, harmony, mood, texture and era. The enhanced Flying Lotus take emphasizes cues such as “loose, off-grid kick and snare” and “jazz-tinged electric piano chords.” The enhanced Norah Jones take emphasizes “foreground warm female vocal,” “felt-touch piano” and “unhurried slow swing.” Claude inferred arrangement and era from the available evidence. The solo renderer applies the selected phrases at a 4× attention-odds bias in the corresponding blocks at every step.

[Exact prompts and render settings](render-recipes.json)
