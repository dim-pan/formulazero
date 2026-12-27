# Adding a track

A runbook for adding a circuit, drawn from the first three (Brianza Park, Dois Lagos, Pearl Marina) and the fixes
each one needed after it shipped. Sources, licences and measured results per circuit stay in
[data-sources.md](data-sources.md); this file is the order of work and the checklist.

## 0. Before any code
- **Name:** a real layout under an unofficial name. Never the venue's name, logos or OSM corner names in the
  product. Pick the id once: renaming it later costs a Supabase migration and a `TRACK_ALIASES` entry (#95).
- **Sources**, one of each, with a licence that allows a public game:
  - Centreline, barriers, buildings, stands: the OSM circuit relation (note its id and whether it has a start node).
  - Elevation: a DTM, not a surface model, if one exists. Used so far: Lombardy DTM 5 m, Sao Paulo 1:1000
    contours, England EA LiDAR (WCS), Wallonia LiDAR (profile service), Catalonia ICGC (WCS), Austria BEV (COG tile),
    Copernicus GLO-30 (a surface model: needs building removal and heavy smoothing). A new source is a block in
    `fetch.mjs` that hands a height function to `writeDtm`.
  - Aerial image: open-licence and **newer than the last layout change**. Note its date and resolution. Planet's
    2018 SkySat series on Wikimedia Commons (CC BY-SA 4.0) covers most GP circuits.
- Write the circuit's section in `data-sources.md` with the table of sources before building.

## 1. Pipeline config
Add an entry to `scripts/track/config.mjs`. Every key a previous track needed:

| Key | What | Learned on |
|---|---|---|
| `relation`, `bbox`, `utm`, `geoidUndulation` | OSM relation, area, projection, geoid offset | Brianza |
| `terrain`, `imagery` | Which fetcher to use; add one to `fetch.mjs` for a new source | Dois Lagos, Pearl |
| `photoCell`, `imageryCell` | Measuring resolution vs ground texture (keep `ground.jpg` under 4096 px) | Dois Lagos |
| `asphalt` | Grey band for the asphalt mask; tune per image or widths and run-off go wrong | Dois Lagos |
| `widthClamp` | Published width band | all |
| `grid` | Slots, first offset, spacing, pole side, measured on the image | all |
| `startShift` | Start line distance from the OSM start node, when the relation has none | Pearl |
| `imageStale` | Lap ranges rebuilt after the image was made | Pearl |
| `camberIntoCorner` | Level any road tilted away from its corner, where the elevation grid is too coarse for crossfall | Pearl |
| `wallOpen` | `[side, from m, to m, offset m]`: barriers moved back at a chicane, inside or on the escape road | Brianza, Pearl |
| `wallLine` | `[side, from m, to m, [[m, offset m], ...]]`: a barrier with its own line, where offsets would cross an escape road | Brianza |
| `elevSmooth` | Profile smoothing; raise it for noisy elevation (Pearl: 90 m) | Pearl |
| `look` | Kerb and run-off paint colours, written to `track.json`; `cleanEdges: true` keeps gravel stones and dust off the road (player tracks always have it) | Pearl |
| `buildings` | Pit, podium, stand styles by OSM way id | all |
| `startNode` | Start node when the relation has no `start` member (look for `raceway=start/finish`) | Pearl, Goldstone |
| `excludeWays` | Relation members that are not the lap (pit lane, two-wheel chicanes) | Pearl, Bergspiel |
| `kerbMaxRadius` | Keep kerbs only near bends, where verges on straights read as kerbs | Goldstone, Sandía Park |
| `imageGravel` | Keep image gravel at the kerb where OSM maps no traps | Sandía Park, Bergspiel |
| `attribution`, `imageryLicence` | Credits shipped in `track.json` | all |

## 2. Build
Run each with `TRACK=<id>`:

```bash
TRACK=<id> npm run track:fetch
```
```bash
TRACK=<id> npm run track:georef
```
```bash
TRACK=<id> npm run track:build
```
```bash
TRACK=<id> node scripts/track/raceline.mjs
```
```bash
TRACK=<id> python3 scripts/trees/build-trees.py
```

- `track:georef` is only for an image that isn't georeferenced (SkySat). Skip it for an orthophoto already in
  the UTM grid (Dois Lagos). Rerun it whenever the OSM centreline changes.
- `track:build` writes `public/track/<id>/` (track.json, terrain.bin, ground.jpg, buildings.json, outline.json) and
  `scripts/track/data/<id>/survey-report.json`. Read the report: it lists the alignment residual, widths,
  kerbs (measured vs estimated) and the run-off share.
- Fetches go to `scripts/.cache/` (gitignored). Large city areas need Overpass; the OSM main API caps the bbox.

## 3. Check the build
Numbers to hit, from previous tracks:
- **Lap length** within 0.5 % of the published figure (Brianza 0.05 %, Pearl 0.3 %).
- **Image alignment** under about 1.2 m RMS cross-track. Higher means the image or the OSM line is off.
- **Widths** inside the published band, with no long clamped runs.
- **Elevation:** grades within about 3 %, road twist under a car under 5 mm at the 99th percentile. Noisy
  elevation shows up as a car rolling back on the grid or wheel lift in sloping corners (#113).
- **Run-off surfaces:** see section 6. Draw them with `scripts/track/surface-map.mjs`; on SkySat tracks,
  `python3 scripts/track/review-strip.py out.png <s0> <s1>` puts the image and the codes side by side.
- **Racing line:** on the road everywhere, wide into hairpins, no swerve before a rebuilt corner (#115).
  `raceline.mjs` solves it on our own road (`minCurvature.js`); rerun it after every `track:build`.

## 4. Game wiring
Every place outside `scripts/track` that a new track touches:
- [ ] `apps/web/src/track/registry.ts`: `TRACKS` entry: name, country, credits, race day and UTC offset, clock
      times, `realPoleMs`, `dressing` (fence crowd zones, gantry, footbridges, braking boards `'auto'`, light
      poles, camera cranes, `standRows`).
- [ ] `apps/web/src/game/flags.ts`: add the country to `Country` and its flag at the shared 3:2 size.
- [ ] `supabase/functions/_shared/rules.ts`: `minLapMs`, `gridSlots`, `lengthM` (from track.json). Lap
      submission and the race server reject a track without this.
- [ ] Home card: in the dev build with `?trailer`, set `window.sim.trailer.apply` to a fixed aerial camera over a signature
      corner and save the canvas as a reference JPEG; add a prompt to `scripts/home-tiles.mjs` (real place name in the
      prompt only) and run it (fal nano-banana-pro edit, `FAL_KEY` from `.env.local`); check for text, logos or a car
      facing the wrong way; save as `public/home/<id>.webp` (1280 wide, quality 78); add the id to `TRACK_ART` and
      `TILE_COLOR` in `apps/web/src/game/homeArt.ts`.
- [ ] `.env.example` / `VITE_TRACKS`: ship it hidden first, then enable it in its own PR (#93).
- [ ] Tests: `registry.test.ts` (dressing ranges), `buildings.test.ts`. `surfaces.test.ts` picks the new id
      up from `public/track/` on its own.
- [ ] `data-sources.md`: commands, sources, measured results, what is estimated.

## 5. Drive it before shipping
- Every corner in chase cam and cockpit, at each time of day.
- Autopilot lap (`window.sim.controls.scripted`): note where it runs wide.
- Sit on the grid without throttle: the car must not roll.
- Hit the walls and buildings: they must be solid (#96).
- A multiplayer room on it, full grid.

## 6. Run-off surfaces
Outside the white lines the surface comes from the image, so it needs cleaning on every track. The codes
also set grip, so a stray patch changes how the car behaves, not just how it looks.

**How the pipeline makes them consistent**
1. `build.mjs` classifies a 2 m cell grid up to 60 m out from each edge (`runoffL/R`: `G` grass, `T` tarmac,
   `S` gravel, `P` paint). OSM gravel and the paint strip behind kerbs are authoritative; everything else
   comes from the image colour (`survey.mjs` `imageClass`). Painted run-off that wins its stretch becomes
   `Q`: drawn in `look.paint`, driven with tarmac run-off grip (`P` stays the road-paint strip by the kerb).
2. `clean-surfaces.mjs` runs a majority vote, drops small image regions, keeps only run-off attached to
   the track, then makes **one band per side**: from the kerb (or a grass verge up to 6 m) to a smooth,
   tapered outer edge, one surface across it per stretch of at least 60 m (paint only where it clearly
   outweighs tarmac), grass beyond. OSM gravel traps further out stay.
3. The game reads the cells as runs per row with each boundary smoothed along the lap (`packages/sim/src/track/runoff.ts`):
   physics and the drawn ribbon share them, and the ribbon's vertices sit on the boundaries, so surfaces meet in clean lines.
4. `build.mjs` tints paved, painted or bare pixels under grass cells in `ground.jpg` to the image's own
   grass colour, because grass blends into the photo with distance (`mesh.ts`).
5. `surfaces.test.ts` checks every track in `public/track/`: no run-off restarting after a grass strip,
   long runs along the lap, and one surface across the band (no paint blotches in tarmac).

**When adding a track**
- Draw the codes from above and compare with the image:
  `node scripts/track/surface-map.mjs public/track/<id> out.png`.
- If the circuit paints its run-off, set `look.paint` in `config.mjs` (sample it from the image, a little
  more saturated), or the paint is drawn with the default green.
- Walls come from the raw codes, before cleaning, so cleaning never moves barriers, stands or trees.

## 7. Street circuits

Set `street: true` in the config and build with `TRACK=<id> node scripts/track/fetch.mjs`, `street.mjs`, `raceline.mjs`, then
`node scripts/track/outline.mjs <id>`. Barriers stand at the road edge and `city.json` holds the buildings, quays, boats and palms that
`apps/web/src/track/city/` draws. `street.test.ts` drives a lap that must not touch a barrier.
Keep `preview: true` in the registry and in `rules.ts` until it is ready: the track then opens only by its address.

## Past fixes, for reference
| Problem | Fix |
|---|---|
| Noisy crossfall on straights (Brianza) | Level straights (#42) |
| Wheel lift in sloping corners (Dois Lagos) | Ground model fix and test (#113) |
| Car rolled back on the grid (Pearl) | `elevSmooth` 90 m; 60 m opening filter on the surface model |
| Image older than the layout (Pearl) | `imageStale`: widths interpolated, kerbs estimated |
| Racing line from the old layout, a bad fit or an unconverged one | Solved exactly on our own road, no source line (`minCurvature.js`) |
| Barriers blocked the chicanes' insides and escape roads | `wallOpen`; the ground there lies in one plane per area (`open` in `track.json`) |
| Corners tilted outward (Pearl) | `camberIntoCorner` |
| No start node in OSM (Pearl) | `startShift` measured on the image |
| Dressing placed for Brianza only | Per-track `dressing` in the registry, `'auto'` braking boards (#81) |
| Buildings not solid | Footprints as collision walls (#96) |
| Id renamed after launch | Migration and `TRACK_ALIASES` (#95) |
| Tarmac strips across grass, kerbs in fragments (Brianza) | `clean-surfaces.mjs` (majority, min regions, one kerb per corner side) |
| Grass and tarmac stripes, painted run-off drawn as grass, old road showing through (Dois Lagos, Pearl) | One run-off band per side, `P` kept, grass tint in `ground.jpg`, `surfaces.test.ts` |
