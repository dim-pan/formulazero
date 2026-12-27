# FormulaZero creator kit

Make a race track for [FormulaZero](https://playformula0.com) by describing it to Claude, then send friends a link to race on it.

## Start

You need [Node](https://nodejs.org) 20 or newer and [Claude Code](https://claude.com/claude-code) (any coding agent works).

1. Open this folder in Claude Code.
2. Say what you want: "Make me a fast desert track with one brutal hairpin and a long straight."
3. Claude writes the track, checks it and opens it in your browser. Drive it, say what to change, repeat.
4. Pick a name nobody has used yet and say "publish it". The first time, a page asks you to sign in and allow this computer. You get a link like `playformula0.com/t/dune-circuit`.

## Good to know

- A preview is private: the whole track is inside its link, and nothing is saved online.
- Anyone with a published track's link can drive it, and it has its own leaderboard.
- Published tracks are reviewed, and good ones are added to the Community tracks you can pick in the game. New versions are reviewed again before the game shows them.
- Publishing again makes a new version with a fresh leaderboard. Laps on the old version stay with it.
- You can rename a track later. Its lap times stay, and the old link still works.
- Anyone can download a published track and build on it.
- Lost a computer? On another one, run `node fz.mjs login`, then `node fz.mjs logout --all`: that disconnects every kit. Kits unused for 90 days sign in again.
- Use names you made up. Tracks with real venue, series or brand names, or offensive ones, are removed.

Every command: `node fz.mjs`. The track format: [FORMAT.md](FORMAT.md).
