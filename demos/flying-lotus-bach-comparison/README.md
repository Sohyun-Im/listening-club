# Flying Lotus × Bach demo

Six 20-second stereo previews from Stable Audio 3 Medium on the Mac. All six use seed 271828 and the same eight-step sampler as the other two comparisons.

| Take | Conditioning |
| --- | --- |
| [Flying Lotus · regular](01-flying-lotus-regular.mp3) | A short prompt naming the artist and an experimental electronic beat. |
| [Flying Lotus · enhanced](02-flying-lotus-enhanced.mp3) | Claude's brief about an analog synth lead, off-grid drums and jazz-tinged electric piano, with layer steering. |
| [Bach · regular](03-bach-regular.mp3) | A short prompt naming the composer and instrumental Baroque music. |
| [Bach · enhanced](04-bach-enhanced.mp3) | Claude's brief for a pipe-organ fugue in a stone church, with layer steering. |
| [Ordinary prompt mix](05-ordinary-mixed-prompt.mp3) | The two enhanced briefs concatenated and encoded as one prompt. |
| [Composable blend](06-composable-blend.mp3) | The two briefs are encoded separately. At each step, the sampler uses `v_FlyingLotus + v_Bach - v_empty` on the same noisy latent. |

Both blend takes have phrase boosting off. The solo comparisons change the text and apply the workbench's phrase steering.

## WASABI inputs

Claude received the artist names and the published WASABI tags in order. Flying Lotus had *hip hop music*, *experimental music*, *hip hop*, *idm*, *experimental*, *instrumental*, *downtempo*, *glitch*, *dubstep*, *chillout*, *ambient*, and *instrumental hip-hop*. Bach had an empty tag list in the local atlas. Neither prompt had cached MusicBrainz, Wikidata or AcousticBrainz context in this run. The pipe-organ fugue is Claude's interpretation of the composer name.

The enhanced Bach take emphasized “pedal bass,” “Stately, devout, intellectual mood,” “Resonant stone church acoustics” and “Early 18th-century German Baroque style.” Flying Lotus cues included “loose, off-grid kick and snare,” “stuttering glitch edits” and “jazz-tinged extended chords.”

[Exact prompts and render settings](render-recipes.json)
