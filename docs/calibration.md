# Physics calibration (2026 regulations, 2026 Monza qualifying)

Status as of 2026-11-05. Parameters live in `packages/sim/src/params.ts`. Test results are in `reports/physics.md`, written by `npm run check`.

## Sources

**Regulations.** These are the FIA documents in force today.
- **[R-C21]** FIA 2026 F1 Regulations, Section C (Technical), Issue 21, 2026-10-19. <https://www.fia.com/system/files/documents/fia_2026_f1_regulations_-_section_c_technical_-_iss_21_-_2026-10-19.pdf>
- **[R-B09]** Section B (Sporting), Issue 09, 2026-10-01. <https://www.fia.com/system/files/documents/fia_2026_f1_regulations_-_section_b_sporting_-_iss_09_-_2026-10-01.pdf>
- **[PIR]** Pirelli 2026 tyre launch, 2025-12-09. <https://press.pirelli.com/pirelli-reveals-2026-f1-tyres-a-fresh-logo-design-and-new-compounds/>
- **[ESPN]** FIA April 2026 energy package. <https://www.espn.com/f1/story/_/id/48548710/>

**2026 Italian round (Monza, qualifying 2026-09-05).**
- **[FIA-Q]** FIA timing documents. Pattern: `https://www.fia.com/sites/default/files/2026_13_ita_f1_<doc>_v01.pdf`. Documents used:
  - `q0_timing_qualifyingsessionmaximumspeeds`
  - `q0_timing_qualifyingsessionweatherreport`
  - `q0_timing_qualifyingsessionbestsectortimes`
  - `r0_timing_racemaximumspeeds`
  - `r0_timing_racefastestlaps`
- **[WIKI]** Qualifying classification. <https://en.wikipedia.org/wiki/2026_Italian_Grand_Prix>
- **[BREMBO26]** Brembo pre-event braking simulation. <https://www.brembo.com/en/motorsport/formula1/2026/facts-monza-2026>
- **[BREMBO25]** Brembo 2025 figures. <https://www.brembo.com/en/motorsport/formula1/2025/facts-formula1-gp-monza>
- **[SF]** Monza harvest limits: 5 MJ qualifying, 7 MJ race. <https://scuderiafans.com/italian-gp-2026-monza-braking-changes-and-f1-energy-limits-explained/>
- **[RACE-E]** Per-circuit qualifying limits, Monza 5 MJ. <https://www.the-race.com/formula-1/f1s-new-energy-rankings-for-qualifying-revealed/>
- **[RACE-P]** Clipping preview. <https://www.the-race.com/formula-1/slower-than-hungary-why-f1-drivers-think-italian-gp-will-be-weird/>
- **[FD-FP2]** FastF1-based FP2 corner speeds. <https://www.formuladream.app/blog/monza-2026-telemetry-analysis>
- **[FD-Q]** FastF1-based qualifying throttle data. <https://www.formuladream.app/blog/italian-gp-2026-qualifying-results>
- **[OPENF1]** OpenF1 car_data and location, session 11357 (qualifying), car 10, lap 17 (the pole lap, 81.786 s). <https://api.openf1.org/v1/car_data?session_key=11357&driver_number=10>

**Geometry.**
- **[LINE]** Our own minimum-curvature line for the circuit, written by `scripts/monza-line.mjs` from `public/track/brianza-park` (OpenStreetMap centreline, ODbL).

## Regulation figures

| Parameter | Old | New | Source |
|---|---|---|---|
| Minimum mass | 768 kg | 726 kg + nominal tyre mass in qualifying (724 kg in other sessions). Driver included, fuel excluded | [R-C21] C4.1. The 768 kg figure was the 2024 headline and is not in the current rules. |
| Nominal tyre mass | (in the 768) | 46.4 kg | Secondary sources only (reported team spec sheets). **Not confirmed in an FIA document.** |
| `mass` | 778 kg | 782.4 kg (726 + 46.4 + 10 kg fuel) | Fuel for a qualifying lap is an estimate. No regulated fuel figure exists; formula1.com quotes about 70 kg as a race target. |
| Wheelbase | 3.4 m | 3.4 m (maximum) | [R-C21] C2.3.3 |
| Front weight share | 0.455 | 0.455 | [R-C21] C4.2 requires 0.44 to 0.46 of minimum mass on the front axle in qualifying. Tested. |
| MGU-K power | 350 kW | 350 kW | [R-C21] C5.2.7 |
| MGU-K taper | 1800 - 5v from 290 km/h, 6900 - 20v from 340, zero at 345 | unchanged, confirmed | [R-C21] C5.2.8(i) |
| Overtake curve | full power to 337 km/h, then to zero over 18 km/h | full power to 337.5 km/h, then 7100 - 20v, zero at 355 km/h | [R-C21] C5.2.8(ii). Always enabled in practice and qualifying: [R-B09] B7.2.3(b) |
| MGU-K torque | 450 N m | 500 N m | [R-C21] C5.2.11 |
| Energy store window | 4 MJ | 4 MJ | [R-C21] C5.2.9 |
| Recharge per lap | not modelled | 5 MJ (`rechargePerLap`) | [R-C21] C5.2.10 allows 8.5 MJ; the FIA may lower it per event. Monza qualifying was set at 5 MJ ([SF], [RACE-E]). The race used 7 MJ, plus 0.5 MJ with Overtake. |
| ICE power curve | hand-drawn, 400 kW peak | fuel-flow limit x estimated efficiency, 400 kW from 10,500 rpm | [R-C21] C5.2.3 to C5.2.4: 3000 MJ/h, and 0.27 N + 165 below 10,500 rpm. Brake thermal efficiency of 0.40 to 0.48 is an estimate. |
| Rev limit | 15,000 rpm | 15,000 rpm (estimate) | No crank rpm cap appears in [R-C21] C5; the C9.8.2 gear test uses 15,000 rpm. Monza telemetry peaked at about 12,300 to 12,500 rpm [FD-FP2]. |
| Tyre radius | 0.3525 m front, 0.355 m rear | unchanged | [PIR]: the 18 in rim stays, and diameters shrink by 15 mm front and 10 mm rear from 2025. The 720 mm 2025 baseline is **not confirmed** from a primary source. |
| Gear ratios | 16.59 ... 4.9, upshift 11,800 rpm | 15.85 / 12.1 / 10.0 / 7.91 / 6.76 / 5.98 / 5.18 / 4.61, upshift 12,000 rpm | Measured from the 2026 Monza pole lap [OPENF1]: rpm over rear wheel speed on power. 8th gives ~11,700 rpm at 342 km/h, as on the real lap; upshifts at ~12,000 rpm in every gear. 1st to 3rd rest on few samples. |
| Active aero transition | 0.4 s | 0.4 s | [R-C21] C3.10.10 and C3.11.6: at most 400 ms |

### Code changes that follow from the regulations

- `Car.newLap()` resets the per-lap harvest counter.
- Until lap timing calls `newLap()`, the counter also resets every `rechargeResetDistance` metres (one Monza lap, 5,793 m).
- New `CarState` fields: `lapRecharge`, `lapDistance`, `rideHeight`, `floorFactor`.
- The game needs no change.

## Fitted estimates

The fitting tool is `npm run fit` (`scripts/fit-monza.fit.ts`), which runs the quasi-steady-state lap model in `packages/sim/src/calibration/qss.ts`. The model:
- runs on the [LINE] Monza racing line (the shipped values were fitted on an earlier line of the same circuit), with curvature taken over a ±20 m chord;
- uses the car's own tyre load sensitivity, lateral load transfer, aero balance, the ICE curve, the MGU-K curves and the store window;
- harvests under braking up to the per-lap limit;
- superclips (harvests up to 350 kW at full throttle, per [ESPN]) above a clip speed chosen for the fastest lap.

The optimiser is Nelder-Mead. It is fitted against these targets:

| Target | Value | Source |
|---|---|---|
| Pole lap | 1:21.786 | [WIKI], [FIA-Q] |
| Top speed | 341.5 km/h: pole-lap maximum 342 (car data), 341 reported | [OPENF1] |
| Minimum speeds, pole lap | 71 / 118 / 205 / 184 / 186 / 211 km/h at Rettifilo, Roggia, Lesmo 1, Lesmo 2, Ascari, Parabolica | [OPENF1] |
| Turn 1 braking | 305 -> 82 km/h in ~127 m on the pole lap; 3.8 g peak | [OPENF1], [BREMBO26] |
| Air density | 1.12 kg/m³: 994.6 hPa, 34 °C, 34 % RH | [FIA-Q] weather report |

Weak priors hold the poorly identified values near engineering estimates:
- load sensitivity: 0.12 ± 0.05;
- corner-mode balance: 0.44 ± 0.03;
- straight/corner ClA ratio: 0.45 ± 0.15;
- corner ClA: 4.3 ± 1 m², which is roughly a 2025 high-downforce ClA of 6 less the FIA's projected 30 %;
- corner L/D: 5 ± 1.

| Parameter | Old | New | Reasoning |
|---|---|---|---|
| `aero.rho` | 1.18 | 1.12 | 2026 Monza qualifying conditions [FIA-Q] |
| `corner.clA` | 4.98 | 5.156 | Refitted with the brake torque cap |
| `corner.cdA` | 1.11 | 1.076 | Fitted; L/D prior |
| `corner.balance` | 0.441 | 0.456 | Fitted |
| `straight.clA` | 1.47 | 1.757 | Fitted |
| `straight.cdA` | 0.93 | 0.949 | Fitted. Set mainly by the top speed and clipping. |
| `straight.balance` | 0.46 | 0.46 | Estimate, not identifiable |
| tyre `mu0` | 2.03 | 2.007 | Fitted |
| tyre `loadSens` | 0.061 | 0.049 | Fitted; sits below its prior |
| `brakes.maxTorque` | 22,000 N m | 8,400 N m | Derived: Brembo 1,637 kW and 3.8 g at turn 1 leave ~23.6 kN at the tyres after drag |
| Pacejka B, C, E | 14/1.6/0.1, 13/1.45/0.1 | unchanged | Estimate. Lap data only sees peak grip, not slip-curve shape. |

Result (QSS, brake-capped):
- lap 1:21.583, against the 1:21.786 pole;
- top speed 337.8 km/h, against 342;
- turn 1: 336 -> 89 km/h in 135 m, 3.8 g peak (pole lap ~127 m);
- apexes 85 / 119 / 193 / 171 / 169 / 209 km/h (pole lap 71 / 118 / 205 / 184 / 186 / 211);
- harvest 3.3 MJ, deploy 7.3 MJ, superclip above 337 km/h.

Without superclip the car would carry more speed down the straights than real cars did. That fits the reports of cars flatlining at Monza [RACE-P].

## Ground effect (new, all estimates)

Floor downforce is `floorClA x floorFactor(h)`, where `h` is the mean floor height at the two axles. The wing modes keep their own ClA values, which apply at `refHeight`.

| Parameter | Value | Meaning |
|---|---|---|
| `floorClA` | 1.4 m² | Floor share at `refHeight` |
| `staticHeight` | 50 mm | Floor height at rest |
| `refHeight` | 30 mm | Roughly the floor height at 200 km/h |
| `gain` | 15 /m | +1.5 % floor downforce per mm lower |
| `peakHeight` | 15 mm | Stall starts below this |
| `stallHeight` | 6 mm | Fully stalled at and below this |
| `stallFraction` | 0.6 | Floor downforce left when fully stalled |

On flat ground the floor drops as speed rises and stays above the stall at 300 km/h (`packages/sim/src/aero.test.ts`). The 2026 floors are flatter than the 2022 to 2025 venturi floors, and no 2026 ride-height or floor data is public.

## Remaining gaps

- **Braking (resolved).** The brakes are now torque-limited (8,400 N m in all), so the car stops in ~105 m from 305 km/h at a ~4 g peak, like the pole lap and Brembo's 3.8 g.
- **Corner geometry.** The fast corners in the lap model run 12 to 17 km/h below the pole-lap minimums, and the first chicane 14 km/h above. The OpenF1 location feed of the pole lap is a candidate replacement line (needs outlier filtering). Earlier note: the fast corners ran 13 to 22 km/h below the FP2 minimums (Lesmo 1 190 vs 203, Ascari 167 vs 189), and the chicanes run 6 to 12 km/h above. The line is smoothed OSM with satellite widths, so kerb use and the real line are missing. Better geometry (the track session's LiDAR centreline) would let tyres and downforce be fitted separately.
- **Qualifying corner speeds.** The apex targets are FP2 averages. Qualifying corner minimums were not found, apart from 211 km/h at Parabolica on the pole lap [FD-Q].
- **Energy strategy.** The model deploys greedily and superclips above one fixed speed per lap. Real teams optimise deployment per corner. The out-lap recharge limit is unclear (9 MJ or 4 MJ in different reports).
- **Not modelled in the car:** superclip and lift-and-coast harvest. In the car the MGU-K harvests under braking only. The QSS models superclip.
- **Speed-trap position** is not published, so the fit uses the lap's maximum speed.
- **Nominal tyre mass and 2026 tyre dimensions** are unconfirmed from primary sources.
