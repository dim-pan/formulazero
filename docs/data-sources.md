# Circuit data sources and licences

First circuit: the real GP layout in the royal park north of Milan, shipped under the working name
**Brianza Park** (id `brianza-park`). The venue's name and logos are not used in the product. 

Checked on 2026-11-05. Pipeline: `npm run track:fetch` (downloads into `scripts/.cache/`, gitignored),
`npm run track:georef` (aligns the SkySat image, writes `scripts/track/data/skysat-georef.json`, only
needed when the OSM centreline changes), then `npm run track:build` (writes `public/track/brianza-park/`).

## What we use

| Data | Source | Licence | Used for |
|---|---|---|---|
| Centreline, gravel traps, barriers, woodland | OpenStreetMap, circuit relation 284565 and the surrounding area | ODbL 1.0, attribution "© OpenStreetMap contributors" | Lap shape, run-off surfaces, wall lines, tree placement |
| Grandstand and building footprints | OpenStreetMap `building=*` ways in the same area extract (`area.osm`) | ODbL 1.0 | Stand positions, length, depth and facing; pit building, podium, paddock and park buildings (`buildings.json`) |
| Elevation | Regione Lombardia, *DTM 5x5, Modello digitale del terreno (ed. 2015)*, ArcGIS ImageServer `BaseMap/DTM5_RL_img` | CC BY 4.0 (per the Geoportale della Lombardia metadata) | Height profile, crossfall, terrain |
| Aerial image | Planet Labs SkySat, 22 Apr 2018, 3541x3541 at about 0.8 m/px, via [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Autodromo_Nazionale_Monza,_April_22,_2018_SkySat.jpg). Credit: **"Planet Labs, Inc., CC BY-SA 4.0"** | CC BY-SA 4.0 | Ground texture (`ground.jpg`), track widths, centre correction, kerbs, run-off surfaces, start line and grid |
| Tree positions (`trees.bin`) | Canopy mask from the Planet Labs SkySat image of the park, 22 Apr 2018, about 0.8 m/px (Wikimedia Commons) | CC BY-SA 4.0, attribution "Planet Labs, Inc., CC BY-SA 4.0"; `trees.bin` is a derivative and is CC BY-SA 4.0 too | Where trees, avenues and edge understory stand; fairways and lawns stay open |
| Racing line (`raceline.json`) | Minimum-curvature line solved on our own centreline and widths by `scripts/track/raceline.mjs` | none | Rubber, the line guide, the race driver |
| Bark and leaf textures (`public/textures/trees/`) | Generated with fal.ai (flux dev, birefnet cut-outs), `scripts/trees/textures.mjs` | Ours | Tree materials |

All three allow reuse in a public game with attribution. **CC BY-SA is share-alike:** `ground.jpg`
is derived from the SkySat image, so it is CC BY-SA 4.0 too, and so is any texture made from it later
(for example by another dressing module). Code and other assets keep their own licences. The attribution strings ship inside
`track.json` (`attribution`) and must appear in the game's credits once there is a credits screen.
ODbL also asks that the derived database (`track.json`) stays available under ODbL if we publish it;
it is served openly with the static site, so that is satisfied.

## Checked and not used

### Regione Lombardia 1 m LiDAR DTM (national catalogue)
- Listed in dati.gov.it / the national geoportal (MASE, PST-A survey 2008-2010) as
  "DTM LiDAR con risoluzione a terra 1 metro - Regione Lombardia", licence **CC BY 4.0**.
- **Coverage fails for us:** the survey only covers the corridors of first- and second-order rivers.
  The park is crossed by the Lambro, so parts of it may be covered, but the circuit as a whole is not.
- **Access fails too:** it is published only as a WMS (rendered images, no elevation values), and on
  2026-11-05 the service returned empty tiles for every request we tried, Lombardy-wide.
- The regional DTM 5x5 we use already folds this LiDAR in along the rivers (its metadata says so), and
  the rest comes from the regional topographic database (stated accuracy 0.3 m in urban areas, 1-2 m
  elsewhere). We smooth it over about 25 m along the lap.

### Lombardy orthophotos (higher-resolution aerial imagery)
- Regione Lombardia serves the **AGEA 2021 orthophoto at 20 cm** (`BaseMap/Ortofoto2021`) and older
  ones (2015, 2018-2019). Provinces describe the AGEA 2021 imagery as held under a **sub-licence
  agreement** with AGEA, and the service carries no open licence. **Not usable in a public game.**
- AGEA's own new national geoportal (2026) states CC BY 4.0 for its data and services, with 20 cm
  orthophotos delivered on request by email. That could legally unlock real imagery, but it is new,
  downloads were reported as failing for Lombardy, and the licence page should be confirmed first.
- **Used instead:** the CC BY-SA SkySat image above (0.8 m/px) for the ground, with procedural
  textures (asphalt, kerbs, paint, gravel, tarmac run-off) on the track itself.

## Trees
- `python3 scripts/trees/build-trees.py <satellite.jpg>` (numpy, opencv) rebuilds `trees.bin`. It uses the
  shared alignment in `scripts/track/data/skysat-georef.json`, the same transform as the draped ground
  image. Crowns are told from lawns by texture (local variance) and greenness.
- Outside the image (the north edge of the terrain tile) the OSM woodland points in `track.json` are kept.
- Trunks stand more than 3 m outside the barrier lines (`packages/sim/src/track/barrierLine.ts`, so clear of kerbs and
  run-off) and out of the stands and buildings in `buildings.json`; `trees.test.ts` checks both.
- Species mix (oak, hornbeam, plane, poplar, black locust, edge understory), heights (19-29 m, understory
  4-11 m) and the clearance are estimates from the onboard frames and typical park trees in Lombardy.
- The CC BY-SA credit must appear in the game's credits alongside the OSM and DTM credits.

## SkySat alignment (`scripts/track/georef.mjs`)
- The image is not georeferenced. A coarse similarity search on an asphalt mask finds scale, rotation
  and offset; then, at every 2 m centreline sample, the pair of painted edge lines across the road gives
  the imaged road centre, and a Huber-weighted affine is fitted to those matches.
- **Result:** 0.801 x 0.800 m/px, rotation 0.015 deg, shear 0.025 deg. **Residual: 0.88 m RMS,
  0.38 m median, 1.63 m at the 95th percentile** (cross-track, over 1714 of 2898 samples where both
  edge lines are visible; tree shade and the bridges hide the rest). Named control points (chicanes,
  the paired rights, the back straight, the final right-hander, both ends of the start straight) sit
  within 1.3 m. Details in `skysat-georef.json`. The residual mixes image alignment and OSM error,
  which the build then corrects (below).
- A second, independent fit by the trees session (chamfer fit to road pixels, similarity) agrees to
  about 3 px (2.5 m) at the circuit centre and 0.5 % in scale; this one is tighter on the painted lines.

## Measured from the aligned image (`scripts/track/survey.mjs`, in `track:build`)
- **Centreline:** moved onto the imaged road centre (smoothed offset, typically under 1 m, up to
  1.4 m), then resampled. The lap is now 5792.4 m against the published 5793 m.
- **Width per sample:** between the outer edges of the two white edge lines, median-filtered over
  60 m, gaps interpolated, limited to 9-12.5 m. Runs that disagree with the 200 m median by over 1.5 m
  are dropped (the podium over the start straight hides about 60 m of road). Per section (median):
  start straight 12.2 m, first chicane 10.8, long right-hander 10.0, second chicane 10.4, paired
  rights 9.4, straight under the old banking 9.5, left-right-left chicane 10.6, back straight 10.2,
  final right-hander 12.1. The venue publishes 10-12 m; see `survey-report.json`.
- **Kerbs:** at 0.8 m/px the red and white blocks blur into a bright or red-tinted band 1-2 m wide just
  outside an edge line. 32 kerbs found (both sides of all three chicanes, the paired rights, the final
  right-hander and its exit), each with its own width (1-2 m) and length. One more, on the inside of
  the first paired right, is hidden by tree shade in the image and added from the onboard frame
  (`KERBS_FROM_ONBOARD` in `build.mjs`; its extent is an estimate). The style is the tricolour
  red / white / green block pattern seen in the onboard frames, 1 m blocks.
- **Run-off surface** per 2 m cell: gravel from OSM where mapped (it is newer than the 2018 image),
  otherwise tarmac, gravel or grass from the image colour. Tarmac run-off is now `runoffTarmac`, not
  grass. The first 2 m behind every kerb is the green-painted strip (`paint`, code `P`).
- **Run-off cleaning** (`clean-surfaces.mjs`, every circuit): a majority vote and small-region removal,
  then one band per side from the kerb (or a grass verge up to 6 m) out to an edge smoothed over about
  30 m and tapered at its ends, one surface across it per stretch of at least 60 m, and grass past it.
  Painted run-off seen in the image (teal at Dois Lagos, blue at Pearl Marina) becomes `Q` only where it
  clearly outweighs tarmac over that stretch: drawn in the track's paint colour, driven as tarmac run-off.
  Kerb paint (`P`) and OSM gravel always stay; OSM tarmac stays run-off. Walls are still
  placed from the raw codes. Under grass cells, paved, painted or bare pixels in `ground.jpg` are
  tinted to the image's own grass colour, so the distant drape matches what the car drives on.
  `node scripts/track/surface-map.mjs public/track/<id> out.png` draws the codes from above.
- **Start line and grid:** the painted start line is at lap distance 0 (within 0.5 m of the OSM start
  node). Grid slots alternate sides every 7.95 m, the first 3 m behind the line on the left, 3 m off
  the centreline; 22 are drawn.

## What is still estimated, not measured
- Kerb crown 3 cm; kerb block length 1 m; green paint strip 2 m deep behind each kerb (judged from the
  onboard frames, not measured).
- The red and green bands on the outside of the final right-hander and the green paint along some
  straights (onboard frames) are not modelled.
- Widths on the paired rights and under the old banking measure 9.0-9.5 m, below the published 10 m
  minimum; tree shade over the edges may bias them low by up to about 0.5 m. Where the edge lines are
  hidden (about 45 % of samples) widths are interpolated from the neighbouring measured ones.
- Some kerb detections on the outside of the long right-hander may be the light concrete of the old
  banking run-off rather than kerbs.
- Run-off colour classes from a 2018 image: changes since then (for example new gravel) are only
  right where OSM maps them.
- Walls: past the run-off or 12 m beyond the kerb, pulled in to OSM barriers and to half the gap
  to other parts of the lap.
- Crossfall: from the DTM's slope across the road, limited to ±2.5 %.
- Surface grip multipliers (grass 0.55, gravel 0.45 plus rolling drag, paint 0.85, tarmac run-off
  0.95) are estimates to calibrate.

## Data for other modules
- `public/track/brianza-park/ground.jpg`: the SkySat image resampled north-up onto the world grid,
  0.8 m/px, covering the terrain tile; `track.json` `imagery` gives its world rectangle
  (`x0`, `z0`, `width`, `height`). Row 0 is the north edge (`z0`). CC BY-SA 4.0.
- `scripts/track/data/skysat-georef.json`: world (x, z) to original image pixel affine.
- Surfaces: `TrackGround.surfaceAt(x, z)` / `surfaceOf(locate(x, z))`, or the `runoffL/R` codes.

## Sanity checks (in `packages/sim/src/track/ground.test.ts`)
- Lap length 5796 m from OSM vs the published 5793 m (0.05 %).
- Elevation 178-191.5 m along the lap, a 13.5 m range; the stored profile matches the DTM to 0.6 m
  RMS, with the largest deviations (about 2.8 m) at the two underpasses below the old banking.

## Grandstands, buildings and crowd (estimates)
- `scripts/track/buildings.mjs` (run by `npm run track:build`) keeps OSM grandstands within 200 m of the lap and other
  buildings within 220 m, fits each stand's minimum-area rectangle and faces it toward the nearest centreline point.
  Names stay in the script; `buildings.json` carries geometry only.
- Rows, first-row height and roofs are estimates from the reference photos: steel bleachers at 0.8-0.95 m treads and
  a rise of half the tread; concrete terraces for the main stands; a white truss roof on the main stand opposite the
  pits (2024 design), flat roofs on the two side stands at the line and on the outer stand at the last corner.
- Building heights: OSM `height` or `building:levels` x 3.2 m when given, otherwise 6.5 m; the pit building is 11 m
  with garages facing the pit lane and a canopy on the roof terrace; the podium is a generic 9 m balcony on one column.
- Stands are pushed back at load time until their front is 2.5 m behind the wall line, so they follow wall changes.
- Crowd: about 48k spectators. Beyond 38 m from the camera they are camera-facing sprites cut from fal-generated rows of
  generic spectators, standing at the fences and seated in the stands (`scripts/crowd-sheet.mjs`,
  `scripts/crowd-atlas.py`, all at one scale: standing about 1.75 m, seated about 1.32 m), shaded darker toward the feet.
  Within 38 m they are low-poly 3D figures from Meshy 7.1 (about 600 triangles, one colour per face, no textures;
  `scripts/crowd-meshy.mjs`, `scripts/crowd-figures.py`). About 85 % of seats are filled on big stands and 65 % on
  small ones, plus standing crowds along the fences in five zones seen in the onboard frames. Flags and banners are
  fictional.

## Formats
- `track.json`: centreline samples every 2 m with height, crossfall, widths, kerbs, wall offsets,
  run-off codes per 2 m cell, plus tree positions (about 480 KB, compresses well).
- `terrain.bin`: Int16 heights in cm, 5 m grid with a 450 m margin (about 530 KB).
- `ground.jpg`: 2694x3844 JPEG (about 1.4 MB), draped on grass by world position and blended with
  the procedural grass detail within about 40-260 m of the camera. It decodes to about 55 MB of GPU
  memory with mipmaps; a KTX2 (Basis) version would cut that to about a quarter and is a follow-up.
- Meshes are built at load time from this data rather than shipped as meshopt/KTX2 assets: the data is
  smaller than the meshes would be, and the drawn surface is exactly the one the physics samples.

## Open questions
1. Whether to request AGEA 2021/2024 orthophotos under the CC BY 4.0 terms of the national AGEA
   geoportal, after confirming those terms cover game use.
2. Corner names in OSM (used only inside the build script) are venue-associated; they must not appear
   in the product.

## Second circuit: Dois Lagos (`dois-lagos`)

The real GP layout in southern Sao Paulo, under the name **Dois Lagos** ("two lakes", after the reservoirs beside it); id `dois-lagos` (was `interlago`). Built with
`TRACK=dois-lagos npm run track:fetch`, then `TRACK=dois-lagos npm run track:build` and
`TRACK=dois-lagos node scripts/track/raceline.mjs`; trees with `TRACK=dois-lagos python3 scripts/trees/build-trees.py`.
Per-circuit settings live in `scripts/track/config.mjs`. Checked on 2026-11-07.

| Data | Source | Licence | Used for |
|---|---|---|---|
| Centreline, barriers, woodland, buildings, grandstands | OpenStreetMap, circuit relation 6781071; area via Overpass (the main API caps a city bbox) | ODbL 1.0 | Lap shape, walls, stands and buildings |
| Elevation | Prefeitura de Sao Paulo, GeoSampa WFS `curva_mestra` and `curva_intermediaria` (1:1000 contours, EPSG:31983), rasterised to 5 m by inverse-distance weighting in `fetch.mjs` | CC BY-SA 4.0, the licence [the city names for GeoSampa data](https://prefeitura.sp.gov.br/web/licenciamento/w/licen%C3%A7a-para-uso-de-dados-do-geosampa) | Height profile, crossfall, terrain |
| Aerial image | GeoSampa WMS `ORTO_RGB_2020` (2020 orthophotos), fetched at 0.4 m/px, already in UTM 23S, so no georef step | CC BY-SA 4.0, as above; `ground.jpg` is a derivative, so CC BY-SA 4.0 too | Ground texture (0.5 m/px), widths, kerbs, run-off, tree canopy |

Measured on the GeoSampa 10 cm mosaic: start line (within 1 m of the OSM start node) and grid (pole left, 2 m back,
8 m apart). Braking boards are placed automatically from the slow corners. Estimates: grid lateral offset, width band 10-16 m, asphalt colour band, teal run-off
rule, race day and local times for the sky. OSM maps only 3 grandstands here. The dev autopilot runs wide
at the steep downhill first corner and the lake descent (it brakes as if the road were flat).

## Third circuit: Pearl Marina (`pearl-marina`)

The real GP layout (2021 onward, 5.281 km) on the island east of Abu Dhabi city, under the name **Pearl Marina**.
Built with `TRACK=pearl-marina npm run track:fetch`, `npm run track:georef`, `npm run track:build`,
then `node scripts/track/raceline.mjs` and `python3 scripts/trees/build-trees.py` (all with `TRACK=pearl-marina`).
Checked on 2026-11-09.

| Data | Source | Licence | Used for |
|---|---|---|---|
| Centreline, barriers, buildings, grandstands | OpenStreetMap, circuit relation 11378665 (its pit lane way is skipped) | ODbL 1.0 | Lap shape, walls, stands and buildings |
| Elevation | Copernicus DEM GLO-30 (1 arcsec, EGM2008 heights), AWS open data bucket, resampled to 5 m UTM 40N | Copernicus DEM licence: free use with the attribution in `track.json` | Height profile, terrain |
| Aerial image | Planet Labs SkySat, 12 Oct 2018, 2542x2542 at 0.80 m/px, Wikimedia Commons | CC BY-SA 4.0 | Ground texture, widths, kerbs, run-off, trees |

- **Lap:** 5295.7 m against the published 5281 m (0.3 %). The relation has no start member: the painted start line is
  measured on the image, 140 m past OSM node 1993597495 (`startShift`), just before the gantry, with grid boxes behind it.
- **Image alignment:** 0.80 m/px, rotation -0.015 deg, shear -0.05 deg; residual 1.19 m RMS, 0.50 m median over 1365 of
  2646 samples.
- **The image predates the 2021 rebuild.** Four lap sections (`imageStale` in `config.mjs`: 680-860, 1290-1500, 2720-2860
  and 3530-3960 m; the merge after the old chicane, the hairpin, the junction before the road bridge, the south-east sweep)
  were found where the OSM line leaves the imaged asphalt. There nothing is measured on the image: the OSM centreline
  takes the centre shift and width interpolated from the measured road either side, kerbs are estimated (1.5 m on the
  inside where the radius is under 150 m, listed in the survey report) and the old road shows through as run-off in the
  ground texture. The georef fit skips them too.
- **Crossfall:** GLO-30's 30 m cells cannot show the slope across a 13 m road, and tilted three corners outward by up to
  2.8 %. `camberIntoCorner` levels those.
- **Elevation:** GLO-30 is a surface model, so a 60 m opening (min then max filter) removes stands and buildings.
  Its metre-level noise put 3 % ramps on the main straight (the car rolled back on the grid), so the lap profile is
  smoothed over 90 m (`elevSmooth`) instead of 25 m. The lap spans 9.4 m with one rise to 6.5 m through the turn 2-4
  sweep, beside the landscaped berm; published figures give 10.7 m with the peak at turn 3. Grades stay within 3.1 %;
  road twist under a car is 3.3 mm at the 99th percentile, 7.2 mm at worst (Brianza Park 2.9 and 5.1 mm).
- **Estimates:** widths clamped to 12-16 m; red and white kerbs and blue run-off from the image (`look` in `config.mjs`, written to `track.json`);
  grid 8 m apart, pole left; trees use the park species mix (no palms yet); race day 6 Dec 2026, UTC+4; `minLapMs` 76 s.
- The hotel over the lap is not in the OSM building extract, so it is not modelled.

## Fourth to seventh circuits: Goldstone, Eau Bleue, Sandía Park, Bergspiel

Built on 2026-11-26 with `TRACK=<id> npm run track:fetch`, `track:georef`, `track:build`, `node scripts/track/raceline.mjs`
and `python3 scripts/trees/build-trees.py`. All four use a 2018 Planet Labs SkySat image from Wikimedia Commons
(CC BY-SA 4.0), aligned to the OSM centreline by `georef.mjs`.

| Circuit (layout) | OSM relation | Elevation | Image | Lap (published) | Alignment |
|---|---|---|---|---|---|
| Goldstone (Silverstone) | 51160 (lists ways twice; start node tagged `raceway=start/finish`) | Environment Agency LiDAR Composite DTM 1 m, WCS, Open Government Licence v3 | 2 Jul 2018, 1.0 m/px | 5887.5 m (5891) | 0.82 m RMS over 2504 samples |
| Eau Bleue (Spa) | 284560 | Wallonia LiDAR terrain model 1 m (SPW), sampled through its elevation-profile service; credit SPW | 22 Apr 2018, 0.81 m/px | 6990.4 m (7004) | 2.25 m RMS over 317 samples (forest shade hides the edge lines) |
| Sandía Park (Barcelona, no final chicane) | 284540 | ICGC terrain model 5 m (`icc:met5`, WCS 1.0), CC BY 4.0 | 19 Apr 2018, 0.8 m/px | 4656.7 m (4657) | 0.91 m RMS over 1452 samples |
| Bergspiel (Spielberg) | 5309181 (pit lane, long-lap loop and two-wheel chicane excluded) | BEV ALS DTM 1 m (Austria), 4 m overview of the cloud-optimised tile, CC BY 4.0 | 18 Apr 2018, 0.8 m/px | 4308.3 m (4318) | 1.02 m RMS over 1386 samples |

- **Elevation ranges** along the lap: Goldstone 11 m, Eau Bleue 102 m, Sandía Park 29 m, Bergspiel 63 m (published
  figures: about 102 m at Spa and 65 m at Spielberg). Bergspiel's profile is smoothed over 45 m (`elevSmooth`): at 25 m
  its steep uphill hairpin twisted the road past the registry limit.
- **Image quirks:** Eau Bleue's tarmac is lighter and warmer than the default asphalt band (`asphalt` in `config.mjs`).
  Goldstone's image is 1.0 m/px, so the coarse georef search now covers 0.62-1.1 m/px. The Barcelona image is from the
  chicane era, but today's final corner was already tarmac (two-wheel layout), so nothing is image-stale.
- **Kerbs:** in the Goldstone and Sandía Park images red-tinted verges along the straights read as kerbs, so kerbs are
  kept only within 40 m of a bend tighter than 500 m (`kerbMaxRadius`).
- **Gravel:** OSM maps few gravel traps at Sandía Park and Bergspiel, so image gravel that starts at the kerb is kept
  (`imageGravel`).
- **Racing line:** solved on our own road (`minCurvature.js`); the lines used before put apexes in the wrong place.
- **Estimates:** grids (22 boxes, 8 m apart, pole left), widths clamps, race days (2026 calendar) and clock times, the
  minimum lap times in `rules.ts` (about 6 s under the real pole), tree species (the park mix; Bergspiel's real woods
  are mostly conifers).
- **To confirm:** the reuse terms of the Wallonia LiDAR model (the 2013-2014 model is published with no limitation
  beyond crediting the SPW; the 2021-2022 service carries no licence text).

## Street circuit: Port Azur (Monaco)

Built on 2026-12-27 by `scripts/track/street.mjs`. Opens at `?map=port-azur&mode=trial`.

- **Lap:** OSM relation 148194, 3287.8 m after easing the mapped kinks by up to 1.6 m (published 3337 m).
- **Heights, building heights, trees:** IGN LiDAR HD ground and height-above-ground models, 1 m. **Photo:** IGN BD ORTHO, 0.25 m. Licence Ouverte 2.0.
- **Road heights:** the scan, eased by up to about 2 m so crests do not lift the car off the road and bends do not twist it (`street.mjs`).
- **Buildings:** OSM footprints; fronts are AI-generated textures (fal.ai), not the real facades.
- **Estimates:** road and barrier widths, kerbs, pits, stands, tunnel section, grid, clock times and the minimum lap time.
- **Not confirmed yet:** that the IGN licence covers the data inside Monaco.
