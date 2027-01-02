# FormulaZero - repo rules

Browser driving sim: a 2026-spec hybrid open-wheeler on real circuit layouts. See README.md for an overview.

## Layout (npm workspaces)
- `packages/sim/` (`@fz/sim`) - pure TypeScript vehicle physics (`src/`) and headless track code (`src/track/`:
  ground, walls, racing line, drivers). **Must never import three.js or touch the DOM**: its tsconfig has no
  DOM lib and `src/boundary.test.ts` fails on any package import, so it runs in Vitest and the game server.
  It exports raw `.ts`, so consumers need a TS-aware loader or bundler (Vite, Vitest, tsx); plain `node`
  cannot load it. Body frame: x forward, y up, z right.
- `apps/web/` (`@fz/web`) - the Vite game: `src/game/` three.js rendering, input, camera, HUD, tuning panel,
  telemetry; `src/track/` track meshes and dressing (`city/`: street circuits); `src/pad/` the phone controller.
  Races against the computer (`?mode=race&map=...&rivals=2|4&level=easy|medium|hard&laps=N`): the race is headless in `packages/sim/src/race/`
  (`botRace.ts`; `rider.ts` drives a rival, `hunt.ts` decides who attacks, `pack.ts` keeps them near the player, `levels.ts` holds the balance
  numbers) and drawn by `apps/web/src/game/bots/`, which stands in for the multiplayer session in `main.ts` (`mp`, `bots`). Rivals have the player's
  own car and physics. The slipstream (`tow.ts`) is about twice the real thing on purpose, and is applied outside `Car.step`: it exists in these
  races and online ones (`wake.ts`: each game works out its own car's), so laps that count are driven without it. Q holds it on straights (`follower.ts`): it only steers, and gives the wheel back before
  every turn. After changing grip or braking, run the tests in `race/`.
  How fast rivals take each corner is learnt: after changing the car, a built-in track or `raceDriver.ts`, run `npx tsx scripts/track/practice.ts [track...]`
  (writes `practice` into `raceline.json`; player-made tracks have none). The player gets strikes and penalties as online; rivals do not.
- `packages/net/` (`@fz/net`) - multiplayer wire protocol, clock sync and remote-car interpolation. Same
  headless rules as the sim; shared by the game and the server.
- `apps/server/` (`@fz/server`) - realtime WebSocket game server on Railway (rooms, Supabase JWT auth, relay).
  Clients own their car's physics; the server relays states and sanity-checks them. Run locally with
  `DEV_TOKENS=1 npm run dev -w @fz/server`; load-test with `npm run bots -w @fz/server`. Deployed from
  `apps/server/Dockerfile` (repo root as context) to Railway project `formulazero`, service `game-server`, EU West.
  Deploys drain: on SIGTERM the old server finishes running races (no new starts, room pages say it is updating),
  then closes every room with 1012 and the players reconnect to the new one. Railway routes new connections to the
  new deployment at once and keeps open WebSockets on the old one (tested with stacked deploys).
  Railway's `RAILWAY_DEPLOYMENT_DRAINING_SECONDS` must be at least `drainS` from `/health` (derived from the race rules).
  Room size: `MAX_CARS` in `@fz/net` (8) is the hard limit; the `MAX_PLAYERS` env can only lower it.
  `apps/server/netbench/` measures remote-car accuracy headless (two sims, the real room and `@fz/net` code over
  simulated links and clocks): `npm run netbench [-- --quick]`. Judge netcode changes by its table, not by eye.
  Its slow guard-rail tests run only with `NETBENCH=1` (as CI does), so `npm run check` stays fast.
- `public/` - track data and assets, shared by the web app, scripts and the server.
- `supabase/` - migrations and edge functions; `_shared/rules.ts` reaches the game and server as `@fz/sim/rules`.
- `creator-kit/` - what players give their coding agent to make tracks. `fz.mjs` is built from `src/` and the shared
  `trackSpec.ts`: run `npm run kit` after changing either. Published tracks store only their description, so a change
  to the road an existing description makes would break their leaderboards (a test pins it): add a new `format` instead.
  Laps belong to a track's permanent id, so names can change: `npm run tracks -- list | rename | remove` moderates them.
  Admins (`npm run tracks -- admin <name>`) approve them in the game, under Time trial > Community; an approval covers one
  version and name, so a change waits for another look.
- `api/` - Vercel functions: track share pages (`/t/<slug>`), their preview pictures, and the kit's address.
- `.github/workflows/check.yml` - `npm run check` on every pull request; `main` only takes changes that pass it.
- `.github/workflows/patch.yml` - every push to main goes public on patch.gg with the next free version number. Runs only where the
  `PATCH_PROJECT` variable is set; also needs the `PCH_TOKEN` secret and the
  `VITE_*` variables it reads. It makes `patch.json` (git-ignored) from `patch.template.json`.
- Vercel deploys `main` and branches named `preview/...` only (`vercel.json`).
- `reports/physics.md` - written by the physics tests; numbers to compare with real data.

## Rules
- No F1 branding in the product: no "F1", "Formula 1", team, driver or sponsor names, liveries or
  logos. Code comments may cite the FIA 2026 technical regulations as a data source.
- Circuit: real layout, unofficial name. Never use the venue's name or logos in the product.
- Every physics parameter is either a regulation figure (say so) or an estimate to calibrate (say so).
- Physics changes need a test in `packages/sim/src/*.test.ts` against a real-world figure or a sanity band.
- Record every new asset's source and licence in `ASSETS.md`.
- Asset generation uses fal.ai with `FAL_KEY` from `.env.local`, in Node scripts only. Never ship the
  key in client code.

## Verify before committing
- `npm run check` (tsc for every workspace + Vitest from the root) must pass.
- For visual or feel changes, run `npm run dev` and drive it. `window.sim.controls.scripted` takes
  `{ throttle, brake, steer, boost }` for scripted test drives.
- Commit in small, single-purpose chunks.
