import * as THREE from 'three';
import type { CarState } from '@fz/sim/car';
import type { CarParams } from '@fz/sim/params';
import { buildBody } from './car/body';
import { buildCockpit, EYE } from './car/cockpit';
import { mergeGeometries, placeRod, unitRod } from './car/geometry';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { applyLivery, createMaterials } from './car/materials';
import type { Livery } from './car/liveries';
import { createContactShadow, squashTyre } from './car/contactShadow';
import { GRAVEL_RAISE } from '../track/mesh';
import { coverMaterial, coverUv, sidewallMaterial, treadMaterial, tyreUv } from './car/tyreTextures';

// 2026-spec open-wheeler assembled from the body, cockpit and wheels. Group origin is the CG; x forward,
// y up, z right.

export interface CarView {
  group: THREE.Group;
  update(s: CarState): void;
  /** Hide the helmet when the camera sits inside it. */
  setCockpitView(on: boolean): void;
  /** Driver's eye in the car frame (camera position for the cockpit view). */
  eye: THREE.Vector3;
  /** Repaint in another livery (a multiplayer grid slot). */
  setLivery(l: Livery): void;
  /** Runs `fn` when a downloaded part (hands, helmet) joins the model with its own materials. */
  onPart(fn: () => void): void;
  /** False for a car nobody looks into (a rival): its wheel's screen and the driver's arms, most of the work each frame, stand still. */
  inside?: boolean;
  /** Frees the car's geometry, materials and livery art (after removing it from the scene). */
  dispose(): void;
}

const TYRE_WIDTH = { front: 0.28, rear: 0.375 }; // 2026: 25 mm and 30 mm narrower than 2025 (Pirelli)
const RIM_R = 0.2286; // 18-inch rim
const SPIN_SHOW = 15; // rad/s: above this the wheel is drawn at this rate (no strobing)
const TYRE_RATE = 300e3; // N/m tyre vertical rate for the drawn squash only (estimate)
const SQUASH_MAX = 0.025; // m
const WHEEL_COVERS = true; // solid rim covers (reference look); false shows the open ten-pair spokes

/** `livery`: null leaves the car graphite until setLivery (a multiplayer car before its grid slot). */
export function createCarMesh(p: CarParams, livery?: Livery | null): CarView {
  const m = createMaterials(livery);
  const group = new THREE.Group();
  const body = buildBody(p, m);
  group.add(body.group);
  const cockpit = buildCockpit(p.front.x, p.cgHeight, m);
  group.add(cockpit.group);
  const g = -p.cgHeight;

  // Sidewall and used-tread detail, one material per axle (tread widths differ).
  const SPAN = 0.6; // m of lateral arc length the tread maps cover
  const sidewallMat = sidewallMaterial(0xf2d21e, p.front.tyre.radius - 0.012, RIM_R + 0.02);
  const treadMats = [p.front, p.rear].map((ax, k) => treadMaterial((k ? TYRE_WIDTH.rear : TYRE_WIDTH.front) / 2 - 0.045, SPAN, 2 * Math.PI * ax.tyre.radius));
  const coverMat = coverMaterial(RIM_R + 0.002);
  // The rim barrel is an open tube seen from inside from the cockpit: render both faces.
  const rimInside = m.rim.clone(); rimInside.side = THREE.DoubleSide;


  // Wheels: steer pivot -> spin group (tyre, sidewall band, rim, spokes); disc and drum stay still.
  const wheels = [p.front, p.front, p.rear, p.rear].map((ax, i) => {
    const side = i % 2 === 0 ? -1 : 1;
    const front = i < 2;
    const width = front ? TYRE_WIDTH.front : TYRE_WIDTH.rear;
    const r = ax.tyre.radius;
    const w2 = width / 2;
    // Tyre: flat tread, rounded shoulders, sidewall bulging slightly past the rim flange.
    const prof: [number, number][] = [];
    const shoulder = 0.045;
    prof.push([RIM_R + 0.004, -w2 + 0.012], [RIM_R + 0.03, -w2 - 0.004], [r - shoulder - 0.02, -w2 - 0.01]);
    for (let k = 0; k <= 6; k++) { const a = (k / 6) * Math.PI / 2; prof.push([r - shoulder + Math.sin(a) * shoulder, -w2 + shoulder - Math.cos(a) * (shoulder + 0.008)]); }
    for (let k = 0; k <= 6; k++) { const a = (k / 6) * Math.PI / 2; prof.push([r - Math.sin(a) * 0 - (1 - Math.cos(a)) * shoulder, w2 - shoulder + Math.sin(a) * (shoulder + 0.008)]); }
    prof.push([r - shoulder - 0.02, w2 + 0.01], [RIM_R + 0.03, w2 + 0.004], [RIM_R + 0.004, w2 - 0.012]);
    const profile = prof.map(([a, b]) => new THREE.Vector2(a, b));
    const tyreGeo = new THREE.LatheGeometry(profile, 72);
    tyreUv(tyreGeo, profile, 72, SPAN);
    tyreGeo.rotateX(Math.PI / 2);
    const pivot = new THREE.Group();
    pivot.position.set(ax.x, 0, side * ax.halfTrack);
    const spin = new THREE.Group();
    // Own tread material per wheel so each carries its own squash uniforms (same shader program).
    const tread = treadMats[front ? 0 : 1].clone();
    const squash = squashTyre(tread, r, RIM_R);
    spin.add(new THREE.Mesh(tyreGeo, tread));
    // Sidewall graphic in the compound colour (no wheel covers from 2026).
    const deco = new THREE.Mesh(new THREE.RingGeometry(RIM_R + 0.02, r - 0.012, 96, 1), sidewallMat);
    deco.position.z = side * (w2 + 0.0115);
    if (side < 0) deco.rotation.y = Math.PI;
    spin.add(deco);
    // The inboard sidewall carries the same band: the driver sees it from the cockpit.
    const decoIn = new THREE.Mesh(deco.geometry, sidewallMat);
    decoIn.position.z = -side * (w2 + 0.0115);
    if (side > 0) decoIn.rotation.y = Math.PI;
    spin.add(decoIn);
    // Rim: glossy black barrel and lip, ten V-pairs of thin spokes, large hub, centre-lock nut.
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(RIM_R, RIM_R, width - 0.02, 48, 1, true), rimInside);
    barrel.rotation.x = Math.PI / 2;
    spin.add(barrel);
    const lip = new THREE.Mesh(new THREE.TorusGeometry(RIM_R, 0.007, 8, 64), m.rim);
    lip.position.z = side * (w2 - 0.012);
    spin.add(lip);
    const lipIn = new THREE.Mesh(lip.geometry, m.rim);
    lipIn.position.z = -side * (w2 - 0.012);
    spin.add(lipIn);
    // Ten V-pairs of chunky tapered spokes: each pair shares a root at the hub and splits toward the rim
    // (as on the 2026 18-inch rims). Merged into one mesh per wheel.
    const face = side * (w2 - 0.034);
    const spokeGeos: THREE.BufferGeometry[] = [];
    const spoke = (a0: number, a1: number) => {
      const r0 = 0.088, r1 = RIM_R * 0.965;
      const p0 = new THREE.Vector2(Math.cos(a0) * r0, Math.sin(a0) * r0), p1 = new THREE.Vector2(Math.cos(a1) * r1, Math.sin(a1) * r1);
      const n = new THREE.Vector2(-(p1.y - p0.y), p1.x - p0.x).normalize();
      const shape = new THREE.Shape([
        p0.clone().addScaledVector(n, 0.0085), p1.clone().addScaledVector(n, 0.0062),
        p1.clone().addScaledVector(n, -0.0062), p0.clone().addScaledVector(n, -0.0085),
      ]);
      const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.02, bevelEnabled: true, bevelThickness: 0.002, bevelSize: 0.002, bevelSegments: 2 });
      geo.translate(0, 0, face - 0.01);
      spokeGeos.push(geo);
    };
    for (let k = 0; k < 10; k++) {
      const a0 = (k / 10) * Math.PI * 2;
      spoke(a0 - 0.03, a0 - 0.15);
      spoke(a0 + 0.03, a0 + 0.15);
    }
    if (!WHEEL_COVERS) spin.add(new THREE.Mesh(mergeGeometries(spokeGeos), m.rim));
    // Solid dished cover over the rim face, as on the reference render: deepest at the centre.
    if (WHEEL_COVERS) {
      const prof = [[0.0, -0.018], [0.05, -0.017], [0.12, -0.011], [0.19, -0.004], [RIM_R + 0.002, 0.0]].map(([r, z]) => new THREE.Vector2(r, z));
      const coverGeo = new THREE.LatheGeometry(prof, 64);
      coverUv(coverGeo, prof, 64, RIM_R + 0.002);
      const cover = new THREE.Mesh(coverGeo, coverMat);
      cover.rotation.x = side * Math.PI / 2;
      cover.position.z = side * (w2 - 0.008);
      spin.add(cover);
      // Small off-centre mark so rotation still reads.
      const mark = new THREE.Mesh(new THREE.CircleGeometry(0.012, 16), m.nut);
      mark.position.set(0.16, 0, side * (w2 - 0.011));
      if (side < 0) mark.rotation.y = Math.PI;
      spin.add(mark);
      // Inboard face: the same solid dished cover, dipping toward a raised hub, so the driver sees a real
      // wheel rather than an open rim. Spins with the wheel; the sidewall lettering shows the rotation.
      const inner = new THREE.Mesh(coverGeo, coverMat);
      inner.rotation.x = -side * Math.PI / 2;
      inner.position.z = -side * (w2 - 0.008);
      spin.add(inner);
      const innerHub = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.085, 0.02, 40), m.rim);
      innerHub.rotation.x = Math.PI / 2;
      innerHub.position.z = -side * (w2 - 0.024);
      spin.add(innerHub);
    }
    // Large hub with a ring of drive pegs around the nut.
    const hubFace = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.095, 0.04, 40), m.rim);
    hubFace.visible = !WHEEL_COVERS;
    hubFace.rotation.x = Math.PI / 2;
    hubFace.position.z = face;
    spin.add(hubFace);
    for (let k = 0; k < 10; k++) {
      const a = (k / 10) * Math.PI * 2 + Math.PI / 10;
      const peg = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.008, 12), m.nutMetal);
      peg.visible = !WHEEL_COVERS;
      peg.rotation.x = Math.PI / 2;
      peg.position.set(Math.cos(a) * 0.07, Math.sin(a) * 0.07, face + side * 0.022);
      spin.add(peg);
    }
    // Centre-lock nut: round and castellated in dark metal, a thin indicator ring, axle bore in the middle.
    const nutZ = side * (w2 - 0.018);
    const nut = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.043, 0.03, 32), m.nutMetal);
    nut.rotation.x = Math.PI / 2;
    nut.position.z = nutZ;
    spin.add(nut);
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      const lug = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.012, 0.014), m.nutMetal);
      lug.position.set(Math.cos(a) * 0.046, Math.sin(a) * 0.046, nutZ);
      lug.rotation.z = a;
      spin.add(lug);
    }
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.03, 0.0035, 8, 40), m.nut);
    ring.position.z = nutZ + side * 0.016;
    spin.add(ring);
    const bore = new THREE.Mesh(new THREE.CircleGeometry(0.016, 24), m.inlet);
    bore.position.z = nutZ + side * 0.0155;
    if (side < 0) bore.rotation.y = Math.PI;
    spin.add(bore);
    // Brake disc (glows with heat) and duct drum, fixed to the upright.
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.165, 0.165, 0.032, 40), m.disc);
    disc.rotation.x = Math.PI / 2;
    disc.position.z = -side * 0.02;
    // Upright inside the wheel: the outboard ends of every link meet it.
    const uprightZ = -side * (front ? 0.1 : 0.13);
    const upright = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.32, 0.05), m.carbonMatte);
    upright.position.set(0, 0.02, uprightZ);
    const steerArm = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.03, 0.03), m.carbonMatte);
    steerArm.position.set(front ? 0.07 : -0.07, 0.02, uprightZ);
    const inlet = new THREE.Mesh(new RoundedBoxGeometry(0.11, 0.07, 0.07, 3, 0.012), m.carbonMatte);
    inlet.position.set(front ? 0.08 : -0.08, 0.06, -side * (w2 + 0.01));
    const mouth = new THREE.Mesh(new THREE.PlaneGeometry(0.06, 0.045), m.inlet);
    mouth.position.set(front ? 0.136 : -0.136, 0.06, -side * (w2 + 0.01));
    mouth.rotation.y = front ? Math.PI / 2 : -Math.PI / 2;
    pivot.add(spin, disc, upright, steerArm, inlet, mouth);
    pivot.traverse((o) => { o.castShadow = true; o.receiveShadow = true; });
    group.add(pivot);

    // Wishbones, push/pull rod and track rod from fixed chassis points to the moving upright.
    // Inboard pickups sit on the nose (front) or gearbox case (rear): body half-width at that station.
    const inboard = (dx: number) => (front ? 0.155 - 0.09 * dx : 0.117 + 0.114 * dx) - 0.008;
    const rods = Array.from({ length: 6 }, () => { const mm = new THREE.Mesh(unitRod, m.carbon); mm.castShadow = true; group.add(mm); return mm; });
    const chassis = (dx: number, h: number, inset = 1) => new THREE.Vector3(ax.x + dx, g + h, side * inboard(dx) * inset);
    return { pivot, spin, ax, side, rods, chassis, front, squash };
  });

  // Contact shadow under the floor and tyres, fitted to the tyre contact points each frame.
  const contact = createContactShadow(p.rear.x - 0.75, p.front.x + 0.55, Math.max(p.front.halfTrack, p.rear.halfTrack) + 0.4,
    { x0: p.front.x - 0.75, x1: p.front.x - 3.45, halfWidth: 0.72 },
    wheels.map((w) => ({ x: w.ax.x, z: w.side * w.ax.halfTrack, halfLen: 0.36, halfWidth: (w.front ? TYRE_WIDTH.front : TYRE_WIDTH.rear) / 2 + 0.07 })));
  group.add(contact.mesh);
  const contactPts = wheels.map(() => new THREE.Vector3());
  const contactK = [0, 0, 0, 0];

  const tmpB = new THREE.Vector3();
  let heat = [0, 0]; // brake disc temperature above ambient, C, front and rear
  const shownSpin = [0, 0, 0, 0];
  let lastTime = 0;

  let settle = 2; // frames the cockpit still needs to take its shape, and again after a part joins
  cockpit.onPart = () => { settle = 2; };
  const view: CarView = {
    group,
    eye: new THREE.Vector3(p.front.x - EYE.d, EYE.h - p.cgHeight, 0),
    setCockpitView(on: boolean) { for (const o of cockpit.helmetParts) o.visible = !on; },
    setLivery(l: Livery) {
      if (m.livery === l) return;
      applyLivery(m, l);
      cockpit.repaint(l);
    },
    onPart(fn) { cockpit.onPart = () => { settle = 2; fn(); }; },
    dispose() {
      group.traverse((o) => {
        const mesh = o as THREE.Mesh;
        mesh.geometry?.dispose();
        for (const mat of Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : []) mat.dispose();
      });
      m.liveryArt.value.dispose();
    },
    update(s: CarState) {
      group.position.set(s.pos.x, s.pos.y, s.pos.z);
      group.quaternion.set(s.rot.x, s.rot.y, s.rot.z, s.rot.w);
      wheels.forEach((w, i) => {
        const ws = s.wheels[i];
        const springLength = w.ax.restLength - Math.min(ws.compression, w.ax.restLength);
        const hubY = w.ax.hardpointY - springLength;
        w.pivot.position.y = hubY;
        // Gravel is drawn GRAVEL_RAISE above the physics ground: keep the shadow on top of the bed.
        contactPts[i].set(w.ax.x, hubY - w.ax.tyre.radius + (ws.surface === 'gravel' ? GRAVEL_RAISE : 0), w.side * w.ax.halfTrack);
        contactK[i] += ((ws.contact ? 1 : 0) - contactK[i]) * Math.min(1, Math.max(0, s.time - lastTime) * 20);
        w.squash.uSquash.value = ws.contact ? Math.min(SQUASH_MAX, ws.load / TYRE_RATE) : 0;
        w.pivot.rotation.y = w.front ? s.steer : 0;
        // Past 15 rad/s a 60 fps frame would strobe the lettering; show a steady, readable forward spin instead.
        const fast = Math.abs(ws.omega) > SPIN_SHOW;
        shownSpin[i] = fast ? shownSpin[i] + Math.sign(ws.omega) * SPIN_SHOW * Math.min(s.time - lastTime, 0.1) : ws.spin;
        w.spin.rotation.z = -shownSpin[i];
        w.squash.uDown.value.set(Math.sin(shownSpin[i]), -Math.cos(shownSpin[i]));
        const outZ = w.side * (w.ax.halfTrack - (w.front ? 0.1 : 0.13));
        const up = (dy: number, dx = 0) => tmpB.set(w.ax.x + dx, hubY + dy, outZ).clone();
        const [ufw, urw, lfw, lrw, push, track] = w.rods;
        const [hu, hl] = w.front ? [0.4, 0.17] : [0.38, 0.2];
        placeRod(ufw, w.chassis(0.22, hu), up(0.15), 0.013);
        placeRod(urw, w.chassis(-0.2, hu), up(0.15), 0.013);
        placeRod(lfw, w.chassis(0.26, hl), up(-0.11), 0.014);
        placeRod(lrw, w.chassis(-0.22, hl), up(-0.11), 0.014);
        placeRod(push, w.chassis(0.02, w.front ? 0.47 : 0.21, 0.8), up(w.front ? -0.1 : 0.13), 0.012);
        placeRod(track, w.chassis(w.front ? 0.12 : -0.12, 0.3), up(0.02, w.front ? 0.1 : -0.1), 0.011);
      });
      // Floor shadow fades as the floor lifts away (kerb strikes, jumps).
      contact.update(contactPts, contactK, Math.min(1, Math.max(0, 1 - (s.rideHeight - 0.06) / 0.3)), s.steer);
      lastTime = s.time;
      const blend = s.aeroBlend;
      // Flaps pivot at their leading edge; negative z lifts the trailing edge. Corner mode stands them up
      // (the rear flap curls on from the main plane's 14 deg to about 35 deg); straight mode (DRS) lays the rear flap
      // almost flat, pivoting near its trailing edge so the slot opens, as the 2026 active wings do.
      body.frontFlaps[0].rotation.z = -0.3 + blend * 0.22;
      body.frontFlaps[1].rotation.z = -0.5 + blend * 0.32;
      const rf = body.rearFlap, piv = rf.userData.drsPivot as { teLocal: THREE.Vector2; teWorld: THREE.Vector2 };
      const ang = -0.62 + blend * 0.6;
      rf.rotation.z = ang;
      const off = piv.teLocal.clone().rotateAround(new THREE.Vector2(), ang);
      rf.position.x = piv.teWorld.x - off.x;
      rf.position.y = piv.teWorld.y - off.y;
      // Rear light flashes while the MGU-K harvests.
      const harvesting = s.mgukPower < -5000;
      body.rainLight.emissiveIntensity = harvesting ? (Math.sin(s.time * 25) > 0 ? 40 : 2) : 2;
      // Brake glow: heat from braking power, cooled by airflow (rough, for looks only).
      const v = Math.hypot(s.vel.x, s.vel.z);
      const dtv = 1 / 60;
      heat = heat.map((h, k) => {
        const input = s.brakeApplied * v * (k === 0 ? 0.57 : 0.43) * 9;
        return Math.max(0, h + (input - h * (0.15 + v * 0.004)) * dtv);
      });
      m.disc.emissiveIntensity = Math.max(0, (Math.max(...heat) - 350) / 250) * 2.5;
      if (view.inside !== false || settle > 0) { settle--; cockpit.update(s, s.steer); }
    },
  };
  return view;
}
