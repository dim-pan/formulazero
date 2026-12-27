// Exterior of a 2026-spec open-wheeler, unbranded. Proportions measured from 2026 launch side and top views
// scaled to the regulation wheelbase (3400 mm, C2.3.3) and width (1900 mm). Positions are given as d, metres
// behind the front axle, and h, metres above the ground; group origin is the CG.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { CarParams } from '@fz/sim/params';
import { airfoil, curve, loft, panel, plate, resample, sweep, unitRod, wingLoft, type Section } from './geometry';
import type { CarMaterials } from './materials';

export interface BodyParts {
  group: THREE.Group;
  frontFlaps: THREE.Object3D[];
  rearFlap: THREE.Object3D;
  rainLight: THREE.MeshStandardMaterial;
  /** Chassis-side points for the suspension, by wheel index. */
  X: (d: number) => number;
  H: (h: number) => number;
}

type Key = [d: number, hw: number, hwBot: number, bottom: number, top: number, n: number, cz?: number];

export function buildBody(p: CarParams, m: CarMaterials): BodyParts {
  const group = new THREE.Group();
  const FA = p.front.x;
  const X = (d: number) => FA - d;
  const H = (h: number) => h - p.cgHeight;
  const sec = ([d, hw, hwBot, bottom, top, n, cz]: Key, side = 1): Section =>
    ({ x: X(d), hwTop: hw, hwBot, bottom: H(bottom), top: H(top), n, cz: (cz ?? 0) * side });
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D = group) => {
    const mesh = new THREE.Mesh(geo, mat);
    parent.add(mesh);
    return mesh;
  };

  // Survival cell, nose, cockpit tub and engine cover: one loft along the centreline.
  // In the cockpit (d 1.0 to 1.85) the top drops to the leg-cover level; the rims are separate.
  const spine: Key[] = [
    [-1.1, 0.05, 0.05, 0.14, 0.205, 2.4],
    [-0.98, 0.08, 0.075, 0.13, 0.27, 3],
    [-0.7, 0.105, 0.095, 0.13, 0.35, 3.6],
    [-0.35, 0.128, 0.115, 0.125, 0.44, 3.8],
    [0, 0.152, 0.135, 0.12, 0.52, 3.8],
    [0.4, 0.205, 0.18, 0.1, 0.615, 3.4],
    [0.75, 0.245, 0.22, 0.09, 0.68, 3.6],
    [0.95, 0.27, 0.24, 0.08, 0.665, 4],
    [0.985, 0.28, 0.25, 0.075, 0.4, 4],
    [1.4, 0.31, 0.27, 0.075, 0.38, 4],
    [1.8, 0.31, 0.27, 0.075, 0.38, 4],
    [1.87, 0.31, 0.27, 0.08, 0.79, 4],
    [2.05, 0.29, 0.26, 0.09, 0.8, 3.6],
    [2.4, 0.25, 0.22, 0.1, 0.74, 3.2],
    [2.8, 0.19, 0.17, 0.12, 0.63, 3],
    [3.2, 0.14, 0.14, 0.14, 0.52, 2.8],
    [3.55, 0.1, 0.1, 0.17, 0.44, 2.6],
    [3.85, 0.065, 0.065, 0.2, 0.36, 2.4],
  ];
  // Nose and engine cover resampled smoothly; the cockpit step stays sharp.
  const nose = resample(spine.slice(0, 8).map((k) => sec(k)), 5);
  const tub = spine.slice(8, 11).map((k) => sec(k));
  const tail = resample(spine.slice(11).map((k) => sec(k)), 5);
  add(loft([...nose, ...tub, ...tail], 56), m.paint);

  // Teal nose tip and a stripe up the nose.
  add(loft(resample(spine.slice(0, 3).map(([d, hw, hb, b, t, n]) => sec([d, hw + 0.003, hb + 0.003, b - 0.003, t + 0.003, n])), 4).filter((s) => s.x <= X(-1.11) && s.x >= X(-0.88)), 56), m.accent); // X falls with d: tip is the largest x

  // Cockpit rims either side of the driver: no more than 550 mm apart at the head (C12.2.1).
  for (const side of [-1, 1]) {
    const rim = ([d, inner, outer, top]: [number, number, number, number]): Section =>
      ({ x: X(d), hwTop: (outer - inner) / 2, bottom: H(0.34), top: H(top), cz: side * (outer + inner) / 2, n: 6 });
    add(loft(resample([[0.95, 0.2, 0.272, 0.665], [1.15, 0.212, 0.292, 0.7], [1.4, 0.232, 0.312, 0.735], [1.65, 0.24, 0.312, 0.77], [1.87, 0.24, 0.312, 0.79]].map((k) => rim(k as [number, number, number, number])), 3), 32), m.paint);
    // Head padding: side pads around the helmet.
    const pad = new THREE.Mesh(new RoundedBoxGeometry(0.44, 0.12, 0.08, 4, 0.025), m.padding);
    pad.position.set(X(1.64), H(0.715), side * 0.2);
    group.add(pad);
  }
  // Headrest behind the helmet, interior floor, dash face.
  const headrest = new THREE.Mesh(new RoundedBoxGeometry(0.1, 0.13, 0.36, 4, 0.03), m.padding);
  headrest.position.set(X(1.82), H(0.725), 0);
  group.add(headrest);
  const tubFloor = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.01, 0.44), m.interior);
  tubFloor.position.set(X(1.41), H(0.385), 0);
  // Dash bulkhead in front of the driver's knees, under the cockpit front edge.
  const dash = new THREE.Mesh(new RoundedBoxGeometry(0.04, 0.14, 0.4, 3, 0.012), m.carbonMatte);
  dash.position.set(X(0.97), H(0.43), 0); // stays below the steering wheel
  group.add(dash);
  group.add(tubFloor);

  // Sidepods: inlet behind the halo pillar, deep undercut, downwash ramp to the rear.
  for (const side of [-1, 1]) {
    const pod: Key[] = [
      [1.04, 0.1, 0.05, 0.36, 0.64, 5, 0.44],
      [1.15, 0.17, 0.06, 0.3, 0.66, 5.5, 0.47],
      [1.4, 0.21, 0.06, 0.26, 0.665, 5.5, 0.48],
      [1.9, 0.2, 0.06, 0.23, 0.64, 5, 0.46],
      [2.3, 0.16, 0.06, 0.19, 0.47, 4, 0.39],
      [2.7, 0.11, 0.06, 0.16, 0.33, 3.2, 0.3],
      [3.05, 0.06, 0.05, 0.16, 0.25, 2.6, 0.2],
    ];
    add(loft(resample(pod.map((k) => sec(k, side)), 4), 44), m.paint);
    add(loft([sec([1.036, 0.08, 0.035, 0.39, 0.625, 5, 0.44], side), sec([1.03, 0.08, 0.035, 0.39, 0.625, 5, 0.44], side)], 32), m.inlet);
    // Teal flash along the sidepod shoulder.
    const stripe = curve([[X(1.1), H(0.66), side * 0.5], [X(1.5), H(0.668), side * 0.55], [X(1.95), H(0.64), side * 0.52], [X(2.35), H(0.46), side * 0.43], [X(2.75), H(0.32), side * 0.32]]);
    add(sweep(stripe, (t) => [0.018 * (1 - t * 0.5), 0.006], 48, 8, new THREE.Vector3(0, 1, 0)), m.accent);
    // Floor-front fences under the sidepod.
    for (const [z, hTop] of [[0.32, 0.3], [0.42, 0.26], [0.52, 0.2]] as const) {
      const f = add(plate([[X(0.55), H(0.05)], [X(1.25), H(0.05)], [X(1.2), H(hTop)], [X(0.75), H(hTop * 0.75)]], 0.008), m.carbon);
      f.position.z = side * z;
    }
    // Mirror: a rounded aero housing (blunt nose, flat back) on a stalk from the sidepod, the glass recessed
    // into its rear face; the glass reflects the sky environment.
    const mx = X(1.0), my = H(0.765), mz = side * 0.57;
    const prof = new THREE.Shape();
    prof.moveTo(-0.03, -0.026);
    prof.lineTo(0.0, -0.026);
    prof.bezierCurveTo(0.03, -0.026, 0.042, -0.012, 0.042, 0.0);
    prof.bezierCurveTo(0.042, 0.014, 0.03, 0.028, 0.0, 0.028);
    prof.lineTo(-0.03, 0.028);
    prof.lineTo(-0.03, -0.026);
    const shell = new THREE.ExtrudeGeometry(prof, { depth: 0.16, bevelEnabled: true, bevelThickness: 0.014, bevelSize: 0.008, bevelSegments: 6, curveSegments: 24 });
    shell.translate(0, 0, -0.08);
    const housing = new THREE.Mesh(shell, m.plainPaint);
    housing.position.set(mx, my, mz);
    housing.rotation.x = side * 0.04; // slight droop toward the outer tip
    group.add(housing);
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.05), m.mirror);
    glass.rotation.y = -Math.PI / 2;
    glass.position.set(mx - 0.0385, my + 0.001, mz);
    group.add(glass);
    add(sweep(curve([[X(1.08), H(0.64), side * 0.5], [X(1.05), H(0.7), side * 0.53], [X(1.0), H(0.738), side * 0.555]]), () => [0.035, 0.01], 12, 8, new THREE.Vector3(1, 0, 0)), m.carbon);
  }

  // Airbox and roll hoop above the driver's head, T-camera pod, engine-cover fin.
  const airbox: Key[] = [
    [1.8, 0.1, 0.1, 0.74, 0.93, 3],
    [1.9, 0.11, 0.11, 0.74, 0.97, 3.2],
    [2.1, 0.1, 0.1, 0.72, 0.95, 3],
    [2.5, 0.075, 0.075, 0.68, 0.86, 2.8],
    [2.9, 0.055, 0.055, 0.6, 0.76, 2.6],
    [3.3, 0.045, 0.045, 0.5, 0.64, 2.6],
    [3.6, 0.035, 0.035, 0.42, 0.52, 2.4],
  ];
  add(loft(resample(airbox.map((k) => sec(k)), 4), 36), m.paint);
  for (const z of [-0.042, 0.042]) add(loft([sec([1.797, 0.034, 0.034, 0.79, 0.915, 3.4, z]), sec([1.79, 0.034, 0.034, 0.79, 0.915, 3.4, z])], 28), m.inlet);
  const post = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.08, 0.016), m.carbon);
  post.position.set(X(1.93), H(1.0), 0);
  const tcam = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.022, 0.17), m.accent);
  tcam.position.set(X(1.93), H(1.045), 0);
  group.add(post, tcam);
  add(plate([[X(2.15), H(0.9)], [X(3.45), H(0.6)], [X(3.52), H(0.76)], [X(2.4), H(0.96)]], 0.005), m.paint);

  // Halo: titanium structure under a carbon fairing; flattened loop and a forward-leaning centre pillar.
  const loopPts: [number, number, number][] = [
    [X(1.83), H(0.72), -0.3], [X(1.55), H(0.865), -0.3], [X(1.15), H(0.905), -0.255], [X(0.94), H(0.91), -0.13],
    [X(0.86), H(0.91), 0], [X(0.94), H(0.91), 0.13], [X(1.15), H(0.905), 0.255], [X(1.55), H(0.865), 0.3], [X(1.83), H(0.72), 0.3],
  ];
  // Thick, flat-topped fairing that widens toward the rear mounts and blends into the cockpit sides.
  add(sweep(curve(loopPts), (t) => { const e = Math.abs(t - 0.5) * 2; return [0.078 + 0.02 * e * e, 0.046 + 0.014 * e * e]; }, 120, 20, new THREE.Vector3(0, 1, 0), 3.2), m.plainPaint);
  // Centre pillar: slim at the top, widening into a faired base on the nose.
  add(sweep(curve([[X(0.86), H(0.905), 0], [X(0.81), H(0.82), 0], [X(0.77), H(0.72), 0], [X(0.74), H(0.67), 0]]), (t) => [0.046 + 0.05 * t * t, 0.038 + 0.02 * t], 32, 20, new THREE.Vector3(1, 0, 0), 2.8), m.plainPaint);

  // Floor: wide plate with edge lips, tapering ahead of the rear tyres, and the diffuser.
  const floorHalf: [number, number][] = [[0.55, 0.3], [0.9, 0.62], [1.3, 0.8], [2.9, 0.8], [3.08, 0.6], [3.4, 0.53], [3.7, 0.5]];
  const outline: [number, number][] = [];
  for (const [d, hw] of floorHalf) outline.push([X(d), -hw]);
  for (const [d, hw] of [...floorHalf].reverse()) outline.push([X(d), hw]);
  const floor = add(plate(outline, 0.018, 0.003), m.floorCarbon);
  floor.rotation.x = Math.PI / 2;
  floor.position.y = H(0.055);
  for (const side of [-1, 1]) {
    const edge = curve(floorHalf.slice(1, 5).map(([d, hw]) => [X(d), H(0.08), side * (hw - 0.01)]));
    add(sweep(edge, (t) => [0.008, 0.05 + 0.03 * Math.sin(t * Math.PI)], 40, 8, new THREE.Vector3(0, 1, 0), 4), m.carbon);
  }
  for (const side of [-1, 1]) {
    const board = add(plate([[X(2.72), H(0.06)], [X(3.06), H(0.06)], [X(3.04), H(0.3)], [X(2.86), H(0.27)]], 0.008), m.carbon);
    board.position.z = side * 0.76;
    board.rotation.y = side * 0.12;
    for (let k = 0; k < 6; k++) {
      const d = 2.15 + k * 0.11;
      const tooth = add(plate([[X(d), H(0.06)], [X(d + 0.07), H(0.06)], [X(d + 0.06), H(0.11)]], 0.004, 0.001), m.carbon);
      tooth.position.z = side * 0.79;
      tooth.rotation.y = side * 0.35;
    }
  }
  // Diffuser ramp with strakes.
  const diffuser = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.012, 1.0), m.floorCarbon);
  diffuser.position.set(X(3.48), H(0.19), 0);
  diffuser.rotation.z = -0.3;
  group.add(diffuser);
  for (const z of [-0.48, -0.24, 0, 0.24, 0.48]) {
    const s = add(plate([[X(3.0), H(0.06)], [X(3.95), H(0.33)], [X(3.95), H(0.22)], [X(3.1), H(0.06)]], 0.008), m.carbon);
    s.position.z = z;
  }

  // Front wing (simplified 2026 layout): main plane plus two active flaps, endplates with footplates.
  const fw = new THREE.Group();
  group.add(fw);
  const span = 1.67;
  const main = new THREE.Mesh(airfoil(0.34, span - 0.02, 0.09, 0.05), m.carbon);
  main.position.set(X(-1.24), H(0.085), 0);
  main.rotation.z = -0.05;
  fw.add(main);
  const flaps: THREE.Object3D[] = [];
  const centreSpan = 0.8;
  for (const [d, h, chord, rise] of [[-1.0, 0.115, 0.17, 0.05], [-0.86, 0.16, 0.14, 0.09], [-0.74, 0.205, 0.12, 0.12]] as const) {
    const pivot = new THREE.Group();
    pivot.position.set(X(d), H(h), 0);
    pivot.add(new THREE.Mesh(airfoil(chord, centreSpan, 0.1, 0.07), m.carbon));
    // Outboard sections climb toward the endplates.
    const outSpan = (span - 0.03 - centreSpan) / 2;
    for (const side of [-1, 1]) {
      const seg = new THREE.Mesh(airfoil(chord, outSpan + 0.02, 0.1, 0.07), m.carbon);
      const ang = Math.atan2(rise, outSpan);
      seg.rotation.x = side * ang;
      seg.position.set(0, rise / 2, side * (centreSpan / 2 + outSpan / 2));
      pivot.add(seg);
    }
    fw.add(pivot);
    flaps.push(pivot);
  }
  flaps[2].rotation.z = -0.65; // fixed top element, steepest of the cascade (the two below are active)
  for (const side of [-1, 1]) {
    const ep = add(plate([[X(-1.25), H(0.03)], [X(-0.6), H(0.035)], [X(-0.6), H(0.3)], [X(-0.75), H(0.34)], [X(-1.05), H(0.3)], [X(-1.22), H(0.16)]], 0.01), m.carbon, fw);
    ep.position.z = side * (span / 2);
    // Top of the endplate curls inward over the flaps.
    const lip = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.008, 0.07), m.carbon);
    lip.position.set(X(-0.84), H(0.325), side * (span / 2 - 0.03));
    lip.rotation.x = side * 0.5;
    fw.add(lip);
    const foot = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.008, 0.08), m.carbon);
    foot.position.set(X(-0.9), H(0.03), side * (span / 2 - 0.04));
    fw.add(foot);
    const trim = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.012, 0.012), m.accent);
    trim.position.set(X(-1.0), H(0.27), side * (span / 2 + 0.004));
    fw.add(trim);
  }
  // Nose pylons to the main plane.
  for (const side of [-1, 1]) {
    const py = add(plate([[X(-1.05), H(0.1)], [X(-0.75), H(0.1)], [X(-0.8), H(0.16)], [X(-1.0), H(0.17)]], 0.012), m.carbon);
    py.position.z = side * 0.08;
  }

  // Rear wing (shapes after 2025-26 cars, unbranded): spoon-shaped main plane and active flap whose tips sweep up
  // into sculpted endplates, an open slot gap between them, a central actuator pod, a Gurney lip on the flap and
  // rows of fasteners along the endplate edges. Single swan-neck pylon, no beam wing.
  const rw = new THREE.Group();
  group.add(rw);
  const rSpan = 1.04;
  const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  // One smooth spoon curve across the whole span (a shallow U), with a little extra lift right at the tips.
  // Both elements slope upward: the main plane at about 14 deg, the flap curling on to about 35 deg in corner
  // mode, so the pair reads as one curved fin high on the endplates; with DRS open the flap drops into line.
  const MAIN_H = 0.8;
  const FLAP_CLOSED = -0.62; // rad, flap angle in corner mode (carMesh opens it to about -0.02 for DRS)
  const upsweep = (u: number) => 0.032 * u * u + 0.01 * smooth(0.8, 1, u);
  const mainShape = { span: rSpan, chord: (u: number) => 0.3 - 0.04 * u * u, rise: upsweep, sweep: (u: number) => 0.02 * u * u,
    twist: (u: number) => 0.25 + 0.05 * u * u, thickness: 0.05, camber: 0.06 };
  // Solid graphite paint: the side-projected livery art reads as noise on wing surfaces.
  const mainPlane = new THREE.Mesh(wingLoft(mainShape, 96, 30), m.plainPaint);
  mainPlane.position.set(X(3.6), H(MAIN_H), 0);
  rw.add(mainPlane);
  // The flap's leading edge rides the main plane's trailing edge along the whole span: about 2 cm of overlap and
  // a 1 cm slot, so the two read as one wing, as on the real cars.
  const mainTE = (u: number) => {
    const c = mainShape.chord(u), tw = mainShape.twist(u);
    return { x: mainShape.sweep(u) - c * Math.cos(tw), y: upsweep(u) + c * Math.sin(tw) };
  };
  const te0 = mainTE(0);
  const rearFlap = new THREE.Group();
  rearFlap.position.set(X(3.6) + te0.x + 0.02, H(MAIN_H) + te0.y + 0.01, 0);
  // Leading edge defined in the flap's own (corner-mode) frame, so once rotated it sits on the main plane's
  // trailing edge all the way to the upswept tips; opening DRS lifts the tips' slot a few centimetres.
  const flapLE = (u: number) => {
    const wx = mainTE(u).x - te0.x, wy = mainTE(u).y - te0.y, a = -FLAP_CLOSED;
    return { x: wx * Math.cos(a) - wy * Math.sin(a), y: wx * Math.sin(a) + wy * Math.cos(a) };
  };
  const flapShape = { span: rSpan - 0.004, chord: (u: number) => 0.23 - 0.03 * u * u,
    rise: (u: number) => flapLE(u).y, sweep: (u: number) => flapLE(u).x,
    twist: (_u: number) => 0, thickness: 0.045, camber: 0.06 };
  // Flap and endplates in the livery's accent: the colour that tells cars apart from behind.
  rearFlap.add(new THREE.Mesh(wingLoft(flapShape, 96, 30), m.accent));
  // Gurney lip along the flap's trailing edge, following the upswept tips; dark, to edge the coloured flap.
  const tePts: [number, number, number][] = [];
  for (let k = 0; k <= 40; k++) {
    const z = (k / 40 - 0.5) * (rSpan - 0.03), u = Math.abs(z) / (rSpan / 2);
    const c = flapShape.chord(u), tw = flapShape.twist(u);
    tePts.push([flapShape.sweep(u) - c * Math.cos(tw) + 0.002, flapShape.rise(u) + c * Math.sin(tw) + 0.004, z]);
  }
  rearFlap.add(new THREE.Mesh(sweep(curve(tePts), () => [0.003, 0.009], 96, 6, new THREE.Vector3(0, 1, 0), 4), m.plainPaint));
  // Actuator: pod on the main plane's centre, link up to the flap's leading edge (moves with the flap).
  // Slim central fairing for the actuator, standing on the main plane.
  const pod = new THREE.Mesh(new RoundedBoxGeometry(0.11, 0.06, 0.022, 3, 0.009), m.carbon);
  pod.position.set(X(3.72), H(MAIN_H + 0.075), 0);
  rw.add(pod);
  const link = new THREE.Mesh(new RoundedBoxGeometry(0.03, 0.04, 0.012, 2, 0.004), m.carbon);
  link.position.set(-0.02, -0.012, 0);
  rearFlap.add(link);
  rw.add(rearFlap);
  // DRS pivots 60% of the way back along the flap: opening lifts the leading edge so the slot opens wide, while
  // the flat flap stays below the endplate tops (pivoting at the trailing edge would lift it above them).
  const teLocal = new THREE.Vector2(0.6 * (flapShape.sweep(0) - flapShape.chord(0)), flapShape.rise(0));
  const teWorld = teLocal.clone().rotateAround(new THREE.Vector2(), FLAP_CLOSED).add(new THREE.Vector2(rearFlap.position.x, rearFlap.position.y));
  rearFlap.userData.drsPivot = { teLocal, teWorld };
  rearFlap.rotation.z = FLAP_CLOSED;

  // Endplates.
  // Full-height endplates (2026): square top corner, near-vertical trailing edge, and a lower section that runs
  // down to the diffuser, narrowing and curving inboard (see the bend below).
  const epCurve = new THREE.CatmullRomCurve3([
    // Full width only alongside the wing: top flush with the flap in corner mode (1.05 m), rear edge where the
    // wing ends (4.056 m). Below it the rear edge sweeps forward in a concave curve, tapering to a narrow strip
    // that ends beside the rain light (bent inboard below).
    [3.57, 0.88], [3.555, 0.96], [3.6, 1.03], [3.7, 1.05], [4.015, 1.05], [4.07, 1.03], [4.077, 0.95],
    [4.03, 0.82], [3.97, 0.68], [3.93, 0.52], [3.915, 0.4], [3.9, 0.33], [3.84, 0.33], [3.83, 0.45], [3.8, 0.58],
    [3.72, 0.72], [3.63, 0.82],
  ].map(([d, h]) => new THREE.Vector3(X(d), H(h), 0)), true, 'centripetal');
  const epOutline: [number, number][] = epCurve.getPoints(180).map((p) => [p.x, p.y]);
  const boltGeo = new THREE.CylinderGeometry(0.004, 0.004, 0.003, 10).rotateX(Math.PI / 2);
  const boltMat = new THREE.MeshStandardMaterial({ color: 0xd8dadf, metalness: 0.9, roughness: 0.3 });
  for (const side of [-1, 1]) {
    // Bend the narrow lower part inboard, starting just under the wing, so it curls in to the crash structure.
    const epGeo = panel(epOutline, 0.006, 110, 28);
    const ep0 = epGeo.attributes.position;
    for (let i = 0; i < ep0.count; i++) {
      const h = ep0.getY(i) - H(0);
      ep0.setZ(i, ep0.getZ(i) - side * 0.2 * smooth(0.9, 0.33, h) ** 1.3);
    }
    epGeo.computeVertexNormals();
    const ep = add(epGeo, m.accent, rw);
    ep.position.z = side * (rSpan / 2 + 0.004);
    // Thin support plate from the endplate's foot in to the crash structure, at the rain light's height.
    const footW = rSpan / 2 + 0.004 - 0.2 - 0.055;
    const foot = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.006, footW), m.carbon);
    foot.position.set(X(3.87), H(0.335), side * (0.055 + footW / 2));
    foot.rotation.x = side * 0.06;
    rw.add(foot);
    // Light strip: one continuous LED bar on the top of each trailing edge only, about 15 cm long; it shares the
    // rear light's material, so it glows in the rain and flashes while harvesting.
    const ledZ = ep.position.z;
    const led = new THREE.Mesh(sweep(curve([[X(4.067), H(1.025), ledZ], [X(4.073), H(0.96), ledZ], [X(4.068), H(0.88), ledZ]]), () => [0.009, 0.014], 16, 8, new THREE.Vector3(0, 0, 1), 4), m.rainLight);
    rw.add(led);
    // Fasteners: a row 18 mm inside the top and leading edges, and along the main plane's root.
    const bolts: THREE.Vector3[] = [];
    const ring = epCurve.getSpacedPoints(90);
    const centre = ring.reduce((c, p) => c.add(p), new THREE.Vector3()).divideScalar(ring.length);
    for (const p of ring) {
      const d = X(0) - p.x;
      if (p.y < H(0.97) && d > 3.6) continue; // top edge and leading edge only
      bolts.push(p.clone().add(centre.clone().sub(p).setZ(0).normalize().multiplyScalar(0.018)));
    }
    const tipChord = mainShape.chord(1), tipTwist = mainShape.twist(1);
    const tipLE = new THREE.Vector3(X(3.6) + mainShape.sweep(1), H(MAIN_H) + upsweep(1), 0);
    for (let k = 1; k <= 5; k++) {
      const f = k / 6;
      bolts.push(tipLE.clone().add(new THREE.Vector3(-tipChord * f * Math.cos(tipTwist), tipChord * f * Math.sin(tipTwist) + 0.022, 0)));
    }
    const inst = new THREE.InstancedMesh(boltGeo, boltMat, bolts.length);
    const mtx = new THREE.Matrix4();
    bolts.forEach((b, i) => { mtx.makeTranslation(b.x, b.y, side * (rSpan / 2 + 0.004 + 0.005)); inst.setMatrixAt(i, mtx); });
    rw.add(inst);
  }
  // Twin pylons: two slanted carbon struts from the crash structure up to the main plane's underside.
  for (const side of [-1, 1]) {
    add(sweep(curve([[X(3.86), H(0.4), side * 0.035], [X(3.78), H(0.6), side * 0.08], [X(3.72), H(MAIN_H - 0.035), side * 0.12]]), (t) => [0.012, 0.075 - 0.03 * t], 24, 8, new THREE.Vector3(0, 0, 1), 3), m.carbon);
  }
  // Central exhaust above the crash structure.
  const pipeMat = new THREE.MeshStandardMaterial({ color: 0xb9b3a8, metalness: 1, roughness: 0.28 });
  // Long enough to run forward into the engine cover, so it emerges from the bodywork rather than floating.
  const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.05, 0.85, 28, 1, true).rotateZ(Math.PI / 2), pipeMat);
  pipe.position.set(X(3.695), H(0.52), 0);
  group.add(pipe);
  const pipeIn = new THREE.Mesh(new THREE.CircleGeometry(0.044, 28).rotateY(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x050505 }));
  pipeIn.position.set(X(4.12), H(0.52), 0);
  group.add(pipeIn);
  // Crash structure and rain light.
  add(loft([sec([3.8, 0.05, 0.05, 0.22, 0.34, 3]), sec([4.05, 0.035, 0.035, 0.25, 0.32, 3])], 24), m.carbon);
  const rainMat = m.rainLight;
  // Rain light: a ring of LEDs on a dark carbon panel at the back of the crash structure.
  const lightPanel = new THREE.Mesh(new RoundedBoxGeometry(0.02, 0.13, 0.11, 2, 0.008), m.carbon);
  lightPanel.position.set(X(4.055), H(0.285), 0);
  group.add(lightPanel);
  for (let k = 0; k < 14; k++) {
    const a = (k / 14) * Math.PI * 2;
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.0055, 8, 6), rainMat);
    led.position.set(X(4.067), H(0.285) + Math.sin(a) * 0.036, Math.cos(a) * 0.036);
    group.add(led);
  }

  group.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return { group, frontFlaps: flaps, rearFlap, rainLight: rainMat, X, H };
}

export { unitRod };
