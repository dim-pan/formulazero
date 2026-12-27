// Starting grid: one box per car, behind the start/finish line, from track.json's `grid` (measured from aerial
// imagery). Shared by the painted boxes, the multiplayer spawn and the server's room size. Pure TS.
import type { TrackGround } from './ground';

export interface GridBox {
  /** 0 is pole. */
  slot: number;
  /** Lap distance of the box's front bar, m. */
  s: number;
  /** Lateral offset of the box centre from the centreline, m (the sign of TrackGround.locate's d). */
  d: number;
  width: number;
}

export interface GridPose { x: number; z: number; heading: number }

/** Gap between the car's nose and the box's front bar, m. */
const NOSE_GAP = 0.2;

/** Every painted grid box on this track, pole first. */
export function gridBoxes(ground: TrackGround): GridBox[] {
  const D = ground.data, G = D.grid;
  return Array.from({ length: G.slots }, (_, slot) => ({
    slot,
    s: D.startLine - G.first - slot * G.spacing,
    d: (slot % 2 === 0 ? G.firstSide : -G.firstSide) * G.offset,
    width: G.width,
  }));
}

/** Point `d` m to the side of the centreline at lap distance s (positive d as TrackGround.locate reports it). */
export function sideOf(ground: TrackGround, s: number, d: number): { x: number; z: number; heading: number } {
  const p = ground.poseAt(s);
  const tp = ground.locate(p.x, p.z)!;
  return { x: p.x + tp.nx * d, z: p.z + tp.nz * d, heading: p.heading };
}

/** Where a car's centre of mass sits in box `slot`, facing the lap direction. `noseX`: CG to nose tip, m. */
export function gridPose(ground: TrackGround, slot: number, noseX: number): GridPose {
  const boxes = gridBoxes(ground);
  const box = boxes[Math.min(Math.max(0, slot), boxes.length - 1)];
  return sideOf(ground, box.s - noseX - NOSE_GAP, box.d);
}
