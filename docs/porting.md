# Porting: new vehicles and new games

A map for an agent asked to build a new vehicle (rally car, motorbike, arcade car) in this game, or a new game on
the same platform. Nothing here is a separate package: copy the files named, keep what is marked generic, and remake
what is marked specific. Read this whole file first, then the files themselves.

The code falls into three layers:

| Layer | What it is | When porting |
|---|---|---|
| **Platform** | Menus shell, accounts and sign-in, language, analytics, announcements, feedback, multiplayer rooms and ratings, netcode, phone controller pairing | Keep. Re-skin names, colours and copy. |
| **Racing game** | Tracks, laps and sectors, leaderboards, ghosts, daily challenge, race rules, track dressing | Keep for any racing game; remake for a non-racing game. |
| **Vehicle** | The 2026 hybrid open-wheeler: its physics systems, model, cockpit, sounds and the readouts and inputs that only it has | Remake per vehicle. |

## Vehicle layer

### Physics (`packages/sim/src`)
- `vehicle.ts` (generic): ground, wheel state, rigid body, `DriveControls` (steer, throttle, brake, shifts) and the
  `Vehicle` interface every vehicle implements. The game loop, contacts and the network only need this.
- `systems/activeAero.ts` and `systems/ers.ts` (specific): the switchable wings with floor ground effect, and the
  hybrid MGU-K (deploy, superclip, regen). A new vehicle uses them only if it has these systems.
- `car.ts`: the open-wheeler, composing the generic wheel, suspension, tyre and gearbox code with those two modules.
  Its suspension, Pacejka tyres, gravel sinkage, tyre heat, traction control, ABS, diff and body-on-ground code is the
  starting point for any four-wheeled vehicle. A new vehicle is a new class implementing `Vehicle` (copy `car.ts`, drop
  or swap systems, add new ones as `systems/*.ts`).
- `params.ts`: the car's figures. A new vehicle gets its own params function; every figure is marked as a regulation
  or published figure, or an estimate to calibrate (repo rule).
- `contact.ts`: walls and buildings take any `RigidBody`; car-to-car uses the open-wheeler footprint (generalise it to
  a per-vehicle footprint when a second vehicle shares a track).
- Motorbikes need their own dynamics (lean, countersteer, gyroscopic effects, rider weight shift): a new class on the
  same `Vehicle` interface, reusing tyres, ground, surfaces and contacts.

### Screens and inputs that are specific to this car
These read the hybrid or aero state, or offer its inputs. A new vehicle remakes or hides each one:

| File | Car-specific part |
|---|---|
| `apps/web/src/game/cluster.ts` | Dashboard gauges: battery charge, MGU-K power, OVERTAKE/HARVEST/DEPLOY, aero arc. Speed, rpm and gear are generic. |
| `apps/web/src/game/hud.ts` | CORNER/STRAIGHT MODE badge; passes boost to the cluster. |
| `apps/web/src/game/car/cockpit.ts` | Steering-wheel display (MGU-K kW, SOC %, AERO X/Z) and the aero flag lights. |
| `apps/web/src/game/carMesh.ts`, `car/*` | The open-wheeler model; moving wings (`aeroBlend`) and harvest lights. |
| `apps/web/src/game/audio.ts` | MGU-K whine from `mgukPower`. Engine, tyres and wind are generic. |
| `apps/web/src/game/bindings.ts`, `controls.ts` | `boost` and `aero` actions and their default keys and buttons. |
| `apps/web/src/game/touch.ts` | The BOOST tab on the throttle pedal. |
| `apps/web/src/pad/protocol.ts`, `pad/main.ts`, `game/remote.ts` | The boost bit in the phone-controller packet. |
| `apps/web/src/game/intro.ts`, `controlsHelp.ts` | Overtake boost in the first-drive overlay and the controls list. |
| `apps/web/src/game/energyModes.ts`, `planWorker.ts`, `packages/sim/src/strategy.ts` | The energy plan (where to deploy and superclip). |
| `apps/web/src/game/telemetry.ts`, `debug.ts` | SOC, MGU-K and aero columns. |
| `apps/web/src/game/garage.ts` | Model studio; idle controls include boost and aero. |
| `packages/net/src/snapshot.ts` | `aeroBlend` and the car flags on the wire (others' wings and lights). |
| `apps/server/src/checks.ts` | Sanity limits (top speed, acceleration) sized for this car. |
| `apps/web/site/guides.ts` | Guides explaining the car's systems. |

### Recipe: a new vehicle in this game (rally as the example)
1. Physics: a new class implementing `Vehicle` with its params and only the systems it has (rally: all-wheel drive,
   handbrake, no hybrid or active aero). Add surfaces it needs to `surface.ts`. Write tests against real figures.
2. Copy `golden.test.ts` for the new vehicle so its behaviour is pinned once tuned; never edit the open-wheeler's
   fingerprints unless its physics changed on purpose (and then think about `SIM_VERSION`).
3. Go through the table above: remake each car-specific screen and input for the new vehicle, or hide it when the
   vehicle lacks the system. Keep the generic parts (speed, rpm, gear, pedals, steering, look buttons) unchanged.
4. Model, cockpit and sounds: new files beside `car/`, following the same no-branding rules.
5. Multiplayer: add the vehicle kind to the snapshot or room so other clients draw the right model, and size
   `checks.ts` per vehicle class.
6. Leaderboards: laps from different vehicles must not share a board (add the vehicle to the board key, or give
   it its own tracks or modes).

## Racing game layer (keep for racing games)

| File or area | What it does |
|---|---|
| `apps/web/src/track/*`, `packages/sim/src/track/*`, `public/track/*` | Circuits: data, meshes, dressing, racing line, limits, AI drivers. See [adding-a-track.md](adding-a-track.md). |
| `apps/web/src/game/laptimer.ts`, `racingLine.ts`, `ghostCar.ts`, `ghostTrace.ts`, `replay.ts` | Lap and sector timing, the drawn line, ghost cars and input replay. |
| `apps/web/src/game/leaderboard.ts`, `onlineToast.ts`, `crashHint.ts` | In-game time-trial board, open-race prompts, rewind hint. |
| `supabase/functions/submit-lap`, `_shared/rules.ts`, `_shared/ghost.ts`, `_shared/setup.ts` | Server-side lap validation (re-simulates the lap), lap rules per track, ghosts, car setup. |
| Migrations: leaderboard, laps, ghosts, board inputs, daily challenge | Lap boards per track, input and season; the daily challenge. |
| `apps/web/src/game/main.ts` | The game loop and mode wiring (time trial, daily, multiplayer). Racing-specific throughout. |

## Platform layer (keep and re-skin)

### Menus (`apps/web/src/game/home.ts`)
One file, one `homeScreen` closure. Its parts, by the comments that start them:
- **Generic shell:** the header (logo, tabs, driver count, racing now, sign-in, signed-in name, language dropdown),
  the footer (key hints, links), "Views" (tab and view switching), "The header row on narrow desktop windows"
  (responsive fit), "Hover ticks", "Keyboard", "Controller" and "Phones: a setting opens a bottom sheet". Remake
  with the new game's name, tabs and links; the behaviour carries over.
- **Generic pages:** Profile (account and rating), Settings (graphics, controls, language), "A dialog over the menu",
  "A short message at the bottom of the menu".
- **Racing-specific:** the mode tiles, the track picker, the Leaderboard tab's boards (rankings, time trial, daily),
  the daily challenge lobby and the Multiplayer create and join cards (track choice, car contact).

### Generic modules (copy as they are)
- UI pieces: `dropdown.ts` (pill dropdown, bottom sheet on phones), `signin.ts` (Google, Discord, email code; stacks
  over other dialogs), `banners.ts` (top banners, queued one at a time), `announcements.ts`, `cta.ts`, `segments.ts`,
  `feedback.ts`, `leaveConfirm.ts`, `html.ts`, `icons.ts`, `loading.ts`, `startupFailure.ts`, `slowTips.ts`,
  `inAppBrowser.ts`, `laptopNote.ts`, `phoneLanding.ts`, `mobile.ts`, `copyLink.ts`, `discord.ts`.
- Language: `i18n.ts` swaps English text in the DOM; `i18n.zh.ts` is the dictionary, keyed by the English text, so
  a new game brings its own dictionary.
- Analytics: `analytics.ts` (PostHog, strips sign-in tokens from URLs). Keep the event names where the meaning holds,
  so dashboards carry over.
- Inputs: `bindings.ts`, `keybinds.ts`, `controls.ts`, `wheel.ts`, `wheelSetup.ts`, `mouseSteer.ts`, `touch.ts`,
  `pad/*` (phone as controller). Generic apart from the vehicle actions listed above.
- Graphics settings: `graphics.ts`, `autoGraphics.ts`.
- Accounts: the account half of `online.ts` (guest sign-in, linking Google, Discord or email, sign-out, names). Its
  lap and board half is racing-specific.

### Multiplayer and backend
- `packages/net`: clock sync, snapshots, interpolation, direct links. Generic apart from the snapshot's car fields.
- `apps/server`: rooms, auth, ICE, profiles, results and Elo ratings (`rating.ts`) are generic; `race.ts` is a
  racing flow (lobby, start lights, laps, finish) and `checks.ts` is per vehicle.
- `apps/web/src/game/multiplayer/*`: connection, peers, remote cars, race screens (`raceUi.ts`: room page, start
  lights, standings tower).
- Supabase migrations for driver numbers, feedback, announcements and multiplayer ratings are generic. The
  `profiles` table (display names) is created in the first leaderboard migration: keep it, drop the lap tables.
- Info pages (`apps/web/site/*`): `layout.ts` is a generic page shell; the pages' copy is game-specific.

## Recipe: a new game on this platform
1. Copy the repo. Keep the platform layer; decide whether the racing layer stays (another racing game) or goes.
2. Rename the brand everywhere it shows (`home.ts` header, `index.html` titles and meta tags, site layout,
   Supabase project and auth redirect URLs, Vercel and Railway projects).
3. Remake `home.ts`'s racing-specific views for the new game's modes and boards; keep the shell, account, settings
   and navigation code.
4. Replace the vehicle layer (above) or, for a game without vehicles, the sim package entirely; keep the `Ground`
   and rigid-body pieces if the game has physics bodies.
5. Bring a new `i18n.zh.ts` dictionary and new info-page copy.
6. Keep the repo rules: `npm run check` passes, no real brands or venue names, every physics figure sourced or
   marked as an estimate.
