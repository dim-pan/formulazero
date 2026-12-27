# Track format

A track is a JSON file: a list of straights and corners, driven in order from the start line's straight.

```json
{
  "format": 1,
  "name": "Harbour Hook",
  "description": "Optional, 200 characters at most.",
  "theme": "meadow",
  "width": 13,
  "segments": [
    { "straight": 640 },
    { "right": 90, "radius": 55 }
  ]
}
```

| Setting | Values |
| --- | --- |
| `name` | 3 to 32 letters, digits, spaces, dots, dashes or apostrophes. Invented, not a real venue. It also becomes the track's link. |
| `theme` | `meadow` (open grass), `forest` (trees close by), `alpine` (conifers, hills), `desert` (sand, almost no trees) |
| `width` | Road width in metres, 9 to 18. Default 12. |
| `segments` | 4 to 60 pieces. The first must be a straight. |

## Pieces

Each piece is one of:

- `{ "straight": 400 }`: length in metres, 10 to 2000.
- `{ "left": 90, "radius": 40 }` or `{ "right": 90, "radius": 40 }`: degrees turned (5 to 270) and radius in metres (15 to 1000).

Any piece can also have:

| Setting | Meaning |
| --- | --- |
| `climb` | Metres gained over the piece, -60 to 60. Keep the total near 0; the rest is spread around the lap. |
| `width` | Road width here, 9 to 18. It blends in. |
| `runoff` | Outside of the corner: `gravel`, `tarmac` or `grass`. Chosen for you when left out. Gravel and sand never touch the road: a 4 m verge is always added. |
| `barrier` | Metres from the road's edge to the barrier, 3 to 40. |
| `bank` | Corners only: banking in degrees, 0 to 15, always helping the car. |

## Rules

- **One full turn.** Right turns minus left turns must come to 360 (clockwise) or -360. Within 30 degrees is corrected.
- **The lap closes itself** by changing the straights as little as possible. `check` lists the changes by
  segment number (the first piece is 1); `fix` writes them to the file.
- The first straight holds the grid and the start line: 240 m or more after closing. The line is just past
  its middle (55 %).
- A lap is 1.8 to 9 km. The road cannot cross or touch itself.
- Slopes up to 14 %.

## What corners feel like

| Radius | Corner |
| --- | --- |
| 15-25 m | Tight hairpin, first gear |
| 30-50 m | Slow, heavy braking |
| 60-100 m | Medium |
| 120-200 m | Fast, a lift or a dab of brake |
| 250 m and up | Flat out |
