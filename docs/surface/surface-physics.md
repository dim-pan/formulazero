# Per-wheel surface physics

## Before this change
- Every wheel is modelled on its own. Each corner raycasts the ground at its hardpoint and gets its own load from spring, damper, bump stop and anti-roll bar. Each wheel has its own slip ratio and slip angle, and its own combined-slip Pacejka force at its own contact point.
- The surface reaches the tyre through `GroundSample.grip`, a flat multiplier on the force after the tyre model, and `rollDrag`, an extra rolling-resistance coefficient. Both are per wheel. Two wheels on grass already make an asymmetric force.
- Limits:
  - Grip scales only the peak. The curve keeps its tarmac shape, so grass behaves like a weaker tarmac rather than a slippery, progressive surface.
  - Gravel is a constant drag with no dig-in.
  - Kerbs are a smooth 3 cm crown with no ribs.
  - Traction control ignores a driven wheel that is in the air (its slip reads 0).

## Formulas
- **Per-surface Pacejka scaling (MF λ factors):** `D = λμ·μ(Fz)·Fz` and slip stiffness `K' = λK·K`. With the normalised curve this means feeding the tyre slip × λK/λμ and scaling the output by λμ, which moves peak slip by λμ/λK.
  - λK < λμ gives a softer, later peak: the "wet-like" feel.
  - Source: Pacejka 2012 eqs 4.E7-4.E8 via the MFeval ports.
- **Sliding drop:** `F = D·magic(s)·(1 - f·smoothstep(s from 1 to 3))`, where f is the extra friction lost past the peak on loose surfaces. BeamNG uses static and sliding coefficients: deep mud 0.55/0.35, asphalt 1.0/0.9.
- **Rolling resistance:** `Fr = Crr·Fz`, opposing wheel rotation.
  - Measured Crr: tarmac 0.012, grass 0.06-0.11 (MATEC 2018).
  - Pea gravel arrester beds: 0.25 (Colorado DOT); Oregon DOT measured 0.17-0.76, mean 0.34.
- **Gravel sinkage** (Bekker/Wong, simplified to one state per wheel):
  - `dz/dt = (z_eq - z)·max(|v|, 2)/L_dig`, with `z_eq = z0·(Fz/Fz0)^0.6·skim(v)` and `skim(v) = 1/(1 + (v/v_skim)²)`.
  - Exponential update, so it is unconditionally stable at 2 kHz.
  - The 0.6 is a simple stand-in for Bekker's pressure-sinkage curve.
- **Gravel resistance:**
  - `Crr_eff = 0.03 + k_z·z`, about 0.25 at z = 50 mm. Wong's dry sand gives about 0.20 for an F1 wheel at 49 mm sinkage.
  - Plus sideways ploughing from the rut wall: `Fy_plough = -c_p·z·chord(z)·vy` (saturating), with `chord = 2·sqrt(D·z - z²)`.
  - Grip blends from skimming (λμ 0.12, near-zero friction) to dug in (λμ 0.5).
- **Target deceleration:** the Ambroz 2020 car tests into 16-32 mm gravel at 40-78 km/h measured 0.2-0.3 g coasting and up to 0.8 g braking, with the ruts deepening along the stop.

## Values (estimates to calibrate, in `packages/sim/src/surface.ts`)
| Surface | lambda_mu (grip) | lambda_K (stiffness) | slide drop | Crr extra | Other |
|---|---|---|---|---|---|
| tarmac | 1 | 1 | 0 | 0 | |
| kerb | 0.92 | 0.92 | 0.05 | 0 | contact averaged over the patch; rumble audio |
| paint | 0.8 | 0.8 | 0.1 | 0 | markings 4-15 pendulum units below the road |
| runoffTarmac | 0.95 | 0.95 | 0 | 0.003 | 1 mm bumps |
| grass | 0.5 | 0.32 | 0.25 | 0.07 | 0.3-0.55x tarmac (Cenek); peak slip 1.56x later; 4 mm bumps |
| gravel | 0.12 skim -> 0.5 dug | 0.25 | 0.3 | 0.03 + 5 x sinkage | sink0 50 mm, digLength 6 m, skimSpeed 45 m/s, wedge 2, plough 6 |

Calibration checks (packages/sim/src/surface.test.ts): gravel adds under 0.1 g in the first 0.15 s (skim), then 0.15-0.4 g coasting (Ambroz: 0.2-0.3 g) and 0.7-1.3 g total braking (Ambroz: up to 0.8 g average, 1.24 g peak).

## Kerb spin fix
- Average the ground over the contact patch (front, centre and rear of the patch along the wheel heading), on every surface. A single point "climbs" the crown edge, which ACC fixed with a 5-point patch.
- Traction control also watches airborne driven wheels by slip speed, so a wheel can't spin up in the air and land past the peak.
- The progressive grass curve means two wheels dropping off the kerb onto grass slide gradually instead of snapping.

## Notes
- `SIM_VERSION` stays at 1 so the leaderboard is kept. Tarmac changed slightly (contact patch averaging), so old replays re-simulate slightly differently.
- Debug overlays (Settings > Debug) draw each tyre's force, surface drag, load and friction circle.
