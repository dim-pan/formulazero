# Assets and licences

The code is under the [GNU AGPL v3 or later](LICENSE). The files below are not covered by it.

## Name and logo
"FormulaZero", its logo and icons (`public/logo.svg`, `icon-512.png`, `apple-touch-icon.png`, `favicon-*.png`, `og-image.jpg`), the loading picture (`loader-bg.webp`), the README banner (`docs/cover.jpg`) and the
press kit (`public/press/`, `public/announce/`) are not licensed for reuse. Give your own version its own name.

## Our artwork and sounds: CC BY-SA 4.0
Credit "FormulaZero, playformula0.com". Most were made with models on [fal.ai](https://fal.ai), then edited.

| Files | Made with |
|---|---|
| `public/textures/surfaces/`, `public/textures/car/`, `asphalt.jpg` | fal.ai (Patina, FLUX) |
| `public/textures/city/` | fal.ai (`scripts/track/city-textures.mjs`) |
| `public/textures/trees/`, `public/textures/crowd.png` | fal.ai (FLUX, BiRefNet) |
| `public/crowd/`, `public/models/helmet.glb`, `public/dressing/camera-crane.glb` | Meshy on fal.ai |
| `public/home/` | fal.ai (Nano Banana Pro, FLUX) |
| `public/home/race.webp` | a screenshot of the game itself (a race against the computer at Bergspiel) |
| `public/announce/race.jpg`, `public/announce/slipstream.jpg` | screenshots of the game itself (the home screen's Race tile; the slipstream meter in a race) |
| `public/audio/ui-*.mp3`, `crowd.mp3`, `cheer.mp3` | fal.ai (ElevenLabs sound effects) |
| `public/dressing/ads.webp` | Drawn by `scripts/dressing/pack-atlas.py`. The boards are parodies, not sponsors |

## Track data (`public/track/`)
Each `track.json` lists its sources under `attribution`. Keep those credits visible if you publish a version.

| What | Source | Licence |
|---|---|---|
| Layouts, walls, buildings, woodland; and data derived from them (`track.json`, `raceline.json`, `packages/sim/src/calibration/monzaTrack.ts`) | (c) OpenStreetMap contributors | ODbL 1.0 |
| `ground.jpg`, `trees.bin`, widths, kerbs, run-off (all tracks but Dois Lagos and Port Azur) | SkySat images (c) Planet Labs, Inc. | CC BY-SA 4.0 |
| The same for Dois Lagos, and its elevation | Prefeitura de Sao Paulo, GeoSampa | CC BY-SA 4.0 |
| Elevation, Brianza Park | Regione Lombardia, DTM 5x5 | CC BY 4.0 |
| Elevation, Pearl Marina | Copernicus DEM GLO-30, (c) DLR e.V. and Airbus | Copernicus DEM licence |
| Elevation, Goldstone | Environment Agency LiDAR | Open Government Licence v3.0 |
| Elevation, Eau Bleue | Relief de la Wallonie, (c) SPW | Credit required; exact terms not confirmed |
| Elevation, Sandia Park | ICGC | CC BY 4.0 |
| Elevation, Bergspiel | BEV | CC BY 4.0 |
| Port Azur: elevation, building heights, trees, sea outline (`terrain.bin`, `city.json`, `trees.bin`, `sea.png`), photos and hills (`ground.jpg`, `hills.*`) | (c) IGN, LiDAR HD, BD ORTHO and RGE ALTI | Licence Ouverte 2.0; coverage outside France not confirmed |

Details: [docs/data-sources.md](docs/data-sources.md).

## Other people's work
| Files | Source | Licence |
|---|---|---|
| `public/audio/engine-ext.mp3` | wandererscapes, Freesound | CC0 1.0 ([credits](public/audio/CREDITS.md)) |
| `public/models/hand_*.glb` | WebXR Input Profiles, (c) 2019 Amazon | MIT ([text](public/models/CREDITS.md)) |
| `public/fonts/` | The Saira Project Authors | SIL OFL 1.1 ([text](public/fonts/OFL.txt)) |
| `public/atmosphere/` | `@takram/three-atmosphere` | MIT |

`public/audio/engine-orders.json` holds sound levels measured from a published recording, no audio.
