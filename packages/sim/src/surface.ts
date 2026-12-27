// Ground surfaces as the tyres see them. Pure TS: one row per material, read per wheel.
// Sources and derivations: docs/surface/surface-physics.md.

export type SurfaceName = 'tarmac' | 'kerb' | 'runoffTarmac' | 'paint' | 'grass' | 'gravel';

/** Loose-gravel sinkage: the tyre skims at first, then digs in and ploughs. All estimates to calibrate. */
export interface GravelModel {
  skimGrip: number; // friction multiplier before the tyre digs in
  dugGrip: number; // friction multiplier once sunk to sink0
  sink0: number; // equilibrium sinkage at nominal load and low speed, m
  digLength: number; // travel over which sinkage builds, m
  skimSpeed: number; // speed at which equilibrium sinkage halves, m/s
  dragPerSink: number; // rolling-resistance coefficient per m of sinkage
  wedge: number; // extra forward drag factor for a locked wheel (gravel wedge)
  plough: number; // sideways resistance per m of sinkage, as a fraction of load
}

export interface SurfaceModel {
  name: SurfaceName;
  grip: number; // peak friction multiplier (Pacejka lambda_mu)
  stiffness: number; // slip stiffness multiplier (lambda_K); below grip moves the peak to larger slip
  slide: number; // extra friction lost when sliding well past the peak, 0..1
  rollDrag: number; // added rolling resistance coefficient, applied at the contact patch
  bump: number; // amplitude of short random bumps, m
  bumpLength: number; // their wavelength, m
  gravel?: GravelModel;
}

// Estimates from published data (docs/surface/surface-physics.md):
// - paint: road markings run 4-15 pendulum units below asphalt (~0.8x).
// - grass: locked-wheel mu 0.21-0.38 dry vs 0.70 on chipseal (Cenek), so ~0.5x; Crr 0.06-0.11.
// - gravel: arrester beds design Crr 0.25; car tests into 16-32 mm gravel average 0.2-0.3 g coasting,
//   up to 0.8 g braking, ruts deepening along the stop (Ambroz 2020).
export const SURFACES: Record<SurfaceName, SurfaceModel> = {
  tarmac: { name: 'tarmac', grip: 1, stiffness: 1, slide: 0, rollDrag: 0, bump: 0, bumpLength: 1 },
  kerb: { name: 'kerb', grip: 0.92, stiffness: 0.92, slide: 0.05, rollDrag: 0, bump: 0, bumpLength: 1 },
  runoffTarmac: { name: 'runoffTarmac', grip: 0.95, stiffness: 0.95, slide: 0, rollDrag: 0.003, bump: 0.001, bumpLength: 4 },
  paint: { name: 'paint', grip: 0.8, stiffness: 0.8, slide: 0.1, rollDrag: 0, bump: 0, bumpLength: 1 },
  grass: { name: 'grass', grip: 0.5, stiffness: 0.32, slide: 0.25, rollDrag: 0.07, bump: 0.004, bumpLength: 4 },
  gravel: {
    name: 'gravel', grip: 1, stiffness: 0.25, slide: 0.3, rollDrag: 0.03, bump: 0.006, bumpLength: 1.5,
    gravel: {
      skimGrip: 0.12, dugGrip: 0.5, sink0: 0.05, digLength: 6, skimSpeed: 45,
      dragPerSink: 5, wedge: 2, plough: 6,
    },
  },
};

export const TARMAC = SURFACES.tarmac;

/** Fraction of full sinkage (0..1) for a gravel state. */
export const sinkFraction = (g: GravelModel, sink: number) => Math.min(1, Math.max(0, sink / g.sink0));
