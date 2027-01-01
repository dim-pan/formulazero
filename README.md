# FormulaZero

![FormulaZero: a race car on the kerb, a track from above, and the view from the cockpit](docs/cover.jpg)

Drive a 2026-spec hybrid open-wheel race car in your browser, on real circuit layouts, alone or against others.

**Play it: [playformula0.com](https://playformula0.com)**

- **Physics:** a 2 kHz simulation in plain TypeScript with load transfer, Pacejka tyres, active aero, tyre heat and hybrid
  energy, checked against published figures ([results](reports/physics.md), [sources](docs/calibration.md)).
- **Tracks:** eight circuits built from open map, elevation and satellite data ([how](docs/adding-a-track.md)).
- **Modes:** time trial with ghosts (other players' and your own best lap), races against 2 or 4 computer rivals (three difficulties, with a slipstream), a daily challenge, and multiplayer races for up to 8 (with the slipstream too).
- **Controls:** keyboard, gamepad, wheel, touch, or a phone as the steering wheel.
- **Make your own track** by describing it to a coding agent: see the [creator kit](creator-kit/README.md).

## Run it

You need [Node](https://nodejs.org) 22 or newer.

```bash
npm install
npm run dev      # http://localhost:5173
npm run check    # types and tests
```

It runs offline as is: no accounts, leaderboards or multiplayer. For those, copy `.env.example` to `.env.local` and add
your own Supabase project (`supabase/`) and game server (`apps/server`).

## What's inside

| Folder | What |
|---|---|
| `packages/sim` | Car physics and track code, no graphics |
| `packages/net` | Multiplayer protocol and remote-car smoothing |
| `apps/web` | The game: three.js, input, menus, phone controller |
| `apps/server` | Realtime game server |
| `supabase` | Database and lap checks |
| `creator-kit` | Tool for making and publishing tracks |
| `public` | Track data, textures, sounds |
| `scripts` | Track building and asset tools |

[CLAUDE.md](CLAUDE.md) has more detail and the rules for changes, for people as well as coding agents.

## Contributing

Issues and pull requests are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md). Run `npm run check` first, and keep real series, team, sponsor and venue names out of
the game. By sending a change you agree to license it the same way as the file it changes.

Found a security problem or a way to fake lap times? Email hello@builtbydimi.com instead of opening an issue.

## Licence

- **Code:** [GNU AGPL v3 or later](LICENSE). If you run a changed version for others, you must share its source with them.
- **Artwork, sounds and track data:** their own licences, listed in [ASSETS.md](ASSETS.md).
- **The FormulaZero name and logo** are not included. Give your version its own name.

Copyright (C) 2026 FormulaZero. Not affiliated with any racing series, team, driver or circuit.
