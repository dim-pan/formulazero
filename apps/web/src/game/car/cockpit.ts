// Driver and cockpit: steering wheel with a live display and shift lights, gloved hands that turn with
// the wheel, two-bone arms, helmet and HANS. Placed with the same d/h convention as body.ts.
import * as THREE from 'three';
import { RetryGLTFLoader } from '../assets';
import { GAUNTLET_LEN, loadGripHands } from './hands';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { CarState } from '@fz/sim/car';
import { capsule, curve, loft, mergeGeometries, sweep, type Section } from './geometry';
import type { CarMaterials } from './materials';
import { LIVERIES, type Livery } from './liveries';
import { SuitLimb, radii } from './limbs';
import { gauntletMaterial } from './gloveDesign';

/** Driver's eye point, metres behind the front axle and above the ground. */
export const EYE = { d: 1.4, h: 0.755 };
const WHEEL = { d: 1.02, h: 0.605, tilt: 0.26 }; // centre, rake back toward the driver (rad)
const SHOULDER = { d: 1.55, h: 0.63, z: 0.19 }; // at the cockpit rim, just behind and below the eyes, as in a real car
const UPPER_ARM = 0.3, FOREARM = 0.27;
const HAND_DY = -0.02; // hands sit on the grips just below the ears
export const STEER_RATIO = 4.6; // steering wheel rad per road-wheel rad: ~80 deg at full lock, as in hairpins

/** Button cap: colour fill with a printed label. */
function labelTexture(label: string, color: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const col = new THREE.Color(color);
  g.fillStyle = `#${col.getHexString()}`;
  g.fillRect(0, 0, 128, 128);
  const light = col.r * 0.3 + col.g * 0.59 + col.b * 0.11 > 0.55;
  g.fillStyle = light ? '#111' : '#fff';
  g.font = `bold ${label.length > 3 ? 34 : label.length > 2 ? 42 : 56}px Arial, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(label, 64, 66);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Rotary dial face: coloured position sector band with printed numbers 1 to 12. */
function dialTexture(color: number, seed: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  const col = `#${new THREE.Color(color).getHexString()}`;
  g.fillStyle = '#121417';
  g.beginPath(); g.arc(128, 128, 128, 0, Math.PI * 2); g.fill();
  g.translate(128, 128);
  for (let k = 0; k < 12; k++) {
    const a = -Math.PI / 2 + ((k + 0.5) / 12) * Math.PI * 1.7 - Math.PI * 0.35;
    g.fillStyle = (k + seed) % 4 === 0 ? '#e8e8e8' : col;
    g.beginPath(); g.arc(0, 0, 122, a - 0.12, a + 0.12); g.arc(0, 0, 80, a + 0.12, a - 0.12, true); g.fill();
    g.save();
    g.rotate(a + Math.PI / 2);
    g.fillStyle = '#111';
    g.font = 'bold 30px Arial, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(String(k + 1), 0, -101);
    g.restore();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** White function labels printed on the wheel face (my own set), 0.29 x 0.17 m, centred 35 mm below the display. */
function faceLabels(): THREE.CanvasTexture {
  const W = 1160, Hh = 680, k = 4000; // px per metre
  const c = document.createElement('canvas');
  c.width = W; c.height = Hh;
  const g = c.getContext('2d')!;
  g.fillStyle = '#f2f2f2';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const at = (z: number, y: number) => [W / 2 + z * k, Hh / 2 - (y + 0.035) * k] as const;
  const put = (t: string, z: number, y: number, size = 30) => { g.font = `bold ${size}px Arial, sans-serif`; const [x, yy] = at(z, y); g.fillText(t, x, yy); };
  put('ENTRY', -0.12, 0.004); put('MID', 0.12, 0.004);
  put('EXIT', -0.072, -0.049, 26); put('DIFF', 0.069, -0.049, 26);
  put('BB-', -0.072, -0.063, 24); put('BB+', 0.069, -0.063, 24);
  put('AERO', -0.075, 0.04, 22); put('ENERGY', 0.072, 0.04, 22);
  put('MODE', 0.001, -0.081, 20); put('STRAT', 0.041, -0.08, 20); put('TYRE', -0.016, -0.115, 20); put('MFB', 0.023, -0.111, 20);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/**
 * Suit artwork for a swept limb (design UVs: u round the limb, 0 = outer seam; v from shoulder or hip to wrist or
 * ankle). An original design in the car's colours: graphite body, teal shoulder yoke and outer stripe with white
 * piping, darker rib-knit stretch panels under the arm and behind the elbow or knee, and contrast stitching.
 */
function suitDesign(kind: 'arm' | 'leg', l: Livery): THREE.CanvasTexture {
  const n = 1024;
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const g = c.getContext('2d')!;
  const Y = (v: number) => (1 - v) * n; // canvas top is v = 1
  // Canvas texels are not square on the limb: round vs along, so lettering is squashed along v to read true.
  const aspect = kind === 'arm' ? 0.5 : 0.35; // circumference / length
  const rect = (u0: number, u1: number, v0: number, v1: number, col: string) => {
    g.fillStyle = col;
    for (const o of [0, 1, -1]) g.fillRect((u0 + o) * n, Y(v1), (u1 - u0) * n, (v1 - v0) * n);
  };
  const stitch = (pts: [number, number][], col = '#56636f') => {
    g.strokeStyle = col; g.lineWidth = 2; g.setLineDash([7, 6]);
    g.beginPath(); pts.forEach(([u, v], i) => (i ? g.lineTo(u * n, Y(v)) : g.moveTo(u * n, Y(v)))); g.stroke();
    g.setLineDash([]);
  };
  const knit = (u0: number, u1: number, v0: number, v1: number) => {
    rect(u0, u1, v0, v1, '#161c24');
    g.strokeStyle = 'rgba(255,255,255,0.05)'; g.lineWidth = 2;
    for (let u = u0; u < u1; u += 0.008) { g.beginPath(); g.moveTo(u * n, Y(v0)); g.lineTo(u * n, Y(v1)); g.stroke(); }
    stitch([[u0, v0], [u0, v1]]); stitch([[u1, v0], [u1, v1]]);
  };
  // Sponsor patch (the @builtbydimi self-promo, as on the trackside boards), centred at u, v.
  const patch = (u: number, v: number, w: number, text: string, bg: string | null, fg: string, font: string, border = false) => {
    const h = w * 0.34 * aspect;
    for (const o of [0, 1]) {
      const x = (u + o - w / 2) * n, y = Y(v + h / 2), W = w * n, H = h * n;
      if (bg) { g.fillStyle = bg; g.beginPath(); g.roundRect(x, y, W, H, 10); g.fill(); }
      if (border) { g.strokeStyle = '#e9ecef'; g.lineWidth = 3; g.beginPath(); g.roundRect(x + 4, y + 4, W - 8, H - 8, 8); g.stroke(); }
      g.save();
      g.translate(x + W / 2, y + H / 2);
      g.scale(1, aspect); // glyphs squashed along v so they read with true proportions on the limb
      g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.font = font.replace('$', String(Math.round((H * 0.62) / aspect)));
      g.fillText(text, 0, 2, W * 0.86);
      g.restore();
    }
  };
  g.fillStyle = '#232b36';
  g.fillRect(0, 0, n, n);
  const top = kind === 'arm' ? 0.17 : 0.0; // where the side stripe starts
  if (kind === 'arm') {
    knit(0.4, 0.6, 0.16, 0.44); // underarm
    knit(0.38, 0.62, 0.47, 0.6); // inside of the elbow
  } else {
    knit(0.4, 0.6, 0.42, 0.58); // behind the knee
    rect(0, 1, 0.94, 1, '#1b2129'); // ankle hem
    stitch([[0, 0.94], [1, 0.94]]);
  }
  // Side stripe in the livery's trim with white piping, and a thin trim line opposite. On the arm the patches take the
  // top (u ~ 0.22, facing the driver) and the stripe runs down the outer side; on the leg the stripe is on top.
  const su = kind === 'arm' ? 0.0 : 0.22;
  rect(su - 0.03, su + 0.03, top, 1, l.accent);
  rect(su - 0.042, su - 0.03, top, 1, '#e9ecef');
  rect(su + 0.03, su + 0.042, top, 1, '#e9ecef');
  rect(su + 0.555, su + 0.565, top, 1, l.accent);
  if (kind === 'arm') {
    // Shoulder yoke in the trim colour, with a curved white-piped edge that dips toward the outer side.
    const edge = (u: number) => 0.13 + 0.05 * Math.cos(u * Math.PI * 2);
    g.fillStyle = l.accent;
    g.beginPath(); g.moveTo(0, Y(0));
    for (let u = 0; u <= 1.0001; u += 0.01) g.lineTo(u * n, Y(edge(u)));
    g.lineTo(n, Y(0)); g.closePath(); g.fill();
    g.strokeStyle = '#e9ecef'; g.lineWidth = 9;
    g.beginPath(); for (let u = 0; u <= 1.0001; u += 0.01) (u ? g.lineTo(u * n, Y(edge(u) + 0.004)) : g.moveTo(0, Y(edge(0) + 0.004))); g.stroke();
    stitch(Array.from({ length: 101 }, (_, i) => [i / 100, edge(i / 100) + 0.014] as [number, number]));
    // A thin white swoosh from the yoke curving round under the patches.
    g.strokeStyle = '#e9ecef'; g.lineWidth = 6;
    g.beginPath(); g.moveTo(0.42 * n, Y(0.18)); g.bezierCurveTo(0.38 * n, Y(0.4), 0.12 * n, Y(0.48), 0.04 * n, Y(0.58)); g.stroke();
    // Sponsor patches on the top of the arm (u = 0 faces up, toward the driver's eyes).
    patch(0.22, 0.3, 0.3, '@builtbydimi', '#05070a', '#ffffff', '800 $px Arial, sans-serif');
    patch(0.22, 0.7, 0.3, '@builtbydimi', '#ffd23f', '#e1251b', 'italic 900 $px Arial Black, Arial, sans-serif');
  } else {
    patch(0.4, 0.22, 0.26, '@builtbydimi', '#05070a', l.glow, '900 $px Arial, sans-serif');
  }
  stitch([[su - 0.06, top], [su - 0.06, 1]]);
  stitch([[su + 0.06, top], [su + 0.06, 1]]);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.anisotropy = 8;
  t.channel = 1; // design UVs (uv1), not the tiled fabric UVs
  return t;
}

export interface Cockpit {
  /** Called when a downloaded part (hands, helmet) joins the model. */
  onPart: () => void;
  group: THREE.Group;
  helmetParts: THREE.Object3D[];
  update(s: CarState, steer: number): void;
  /** Redraws the suit artwork in another livery's colours. */
  repaint(l: Livery): void;
}

const LED_COLORS = [...Array(5).fill(0xf4f6ff), ...Array(6).fill(0xff2a1a), ...Array(4).fill(0x3a5bff)];

export function buildCockpit(FA: number, cgHeight: number, m: CarMaterials): Cockpit {
  const group = new THREE.Group();
  const X = (d: number) => FA - d;
  const H = (h: number) => h - cgHeight;

  // Steering wheel: root holds position and rake; spin turns about the column (local x, toward the nose).
  const root = new THREE.Group();
  root.position.set(X(WHEEL.d), H(WHEEL.h), 0);
  root.rotation.z = WHEEL.tilt;
  group.add(root);
  const spin = new THREE.Group();
  root.add(spin);
  const wadd = (geo: THREE.BufferGeometry, mat: THREE.Material | THREE.Material[], x = 0, y = 0, z = 0) => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    spin.add(mesh);
    return mesh;
  };

  // Body, measured from a 2026 wheel photo at 285 mm across the grips (about 5,600 px/m). YO puts the
  // display centre 22 mm above the column axis. Shape x = car z, shape y = car y.
  const YO = 0.022;
  const outline = new THREE.Shape();
  const half: [number, number][] = [
    [0, -0.115], [0.058, -0.114], [0.072, -0.106], [0.076, -0.08], [0.086, -0.07], [0.09, -0.058], [0.09, -0.006],
    [0.104, -0.003], [0.131, -0.006], [0.142, 0.01], [0.141, 0.03], [0.128, 0.041], [0.1, 0.045], [0.06, 0.0445],
  ];
  const loop: [number, number][] = [...half, ...half.slice(1, -1).reverse().map(([z, y]) => [-z, y] as [number, number])];
  outline.moveTo(loop[0][0], loop[0][1] + YO);
  outline.splineThru(loop.slice(1).concat([loop[0]]).map(([z, y]) => new THREE.Vector2(z, y + YO)));
  const slab = new THREE.ExtrudeGeometry(outline, { depth: 0.02, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.0035, bevelSegments: 4, curveSegments: 64 });
  slab.rotateY(-Math.PI / 2); // extrusion -> car -x, face toward the driver at x = -0.014
  slab.translate(0.01, 0, 0);
  wadd(slab, m.carbon);
  // Grips: chunky (about 37 mm wide, 45 mm deep), hanging from the ears and curving in slightly at the foot.
  for (const side of [-1, 1]) {
    const g = curve([[0.004, -0.004 + YO, side * 0.123], [0.0, -0.04 + YO, side * 0.124], [0.004, -0.09 + YO, side * 0.122], [0.016, -0.126 + YO, side * 0.116]]);
    wadd(sweep(g, (t) => [0.037 - 0.004 * t, 0.045 - 0.006 * t], 40, 24, new THREE.Vector3(1, 0, 0), 2.4), m.suede);
    // Bridge from the grip to the body below the finger gap, carrying the vertical digit roller.
    wadd(new RoundedBoxGeometry(0.024, 0.04, 0.03, 3, 0.006), m.plastic, -0.002, -0.052 + YO, side * 0.097);
    const vRoll = wadd(new THREE.CylinderGeometry(0.0065, 0.0065, 0.034, 18), m.white, -0.013, -0.052 + YO, side * 0.097);
    void vRoll;
    // Horizontal digit roller across the top of each grip.
    const hRoll = wadd(new THREE.CylinderGeometry(0.0062, 0.0062, 0.03, 18), m.white, -0.012, -0.004 + YO, side * 0.123);
    hRoll.rotation.x = Math.PI / 2;
  }
  // Display (98 x 55 mm) with a raised bezel and glass.
  const canvas = document.createElement('canvas');
  canvas.width = 384; canvas.height = 220;
  const ctx = canvas.getContext('2d')!;
  const screenTex = new THREE.CanvasTexture(canvas);
  screenTex.colorSpace = THREE.SRGBColorSpace;
  const screenMat = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xffffff, emissiveMap: screenTex, emissiveIntensity: 1.6, roughness: 0.12 });
  const SY = YO;
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.098, 0.056), screenMat);
  screen.rotation.y = -Math.PI / 2;
  screen.position.set(-0.0181, SY, 0); // in front of the bezel face (-0.0172), not coplanar with it
  spin.add(screen);
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(0.103, 0.061), new THREE.MeshPhysicalMaterial({ color: 0xffffff, transparent: true, opacity: 0.1, roughness: 0.02, clearcoat: 1, depthWrite: false }));
  glass.rotation.y = -Math.PI / 2;
  glass.position.set(-0.0189, SY, 0);
  spin.add(glass);
  wadd(new RoundedBoxGeometry(0.004, 0.066, 0.108, 2, 0.0015), m.plastic, -0.0152, SY, 0);
  // Shift lights: 15 in a strip above the display; four in a column each side of it.
  const leds: THREE.MeshStandardMaterial[] = [];
  wadd(new RoundedBoxGeometry(0.003, 0.008, 0.094, 2, 0.0012), m.plastic, -0.0152, 0.035 + YO, 0);
  LED_COLORS.forEach((c, i) => {
    const mat = new THREE.MeshStandardMaterial({ color: 0x0a0a0a, emissive: c, emissiveIntensity: 0, roughness: 0.25 });
    leds.push(mat);
    wadd(new THREE.CylinderGeometry(0.0024, 0.0024, 0.0016, 14), mat, -0.0168, 0.035 + YO, -0.0434 + i * 0.0062).rotation.z = Math.PI / 2;
  });
  const flags: THREE.MeshStandardMaterial[] = [];
  for (const side of [-1, 1]) {
    wadd(new RoundedBoxGeometry(0.003, 0.03, 0.007, 2, 0.0012), m.plastic, -0.0152, 0.018 + YO, side * 0.057);
    for (let k = 0; k < 4; k++) {
      const mat = new THREE.MeshStandardMaterial({ color: 0x0a0a0a, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.25 });
      flags.push(mat);
      wadd(new THREE.CylinderGeometry(0.0021, 0.0021, 0.0016, 14), mat, -0.0168, 0.0285 + YO - k * 0.0068, side * 0.057).rotation.z = Math.PI / 2;
    }
  }
  // Buttons at the photo's positions: low caps (about 2 mm proud) in clear bezels, labels printed on the caps.
  const btn = (z: number, y: number, color: number, label: string, r = 0.0068) => {
    const side = new THREE.MeshStandardMaterial({ color, roughness: 0.4 });
    const b = wadd(new THREE.CylinderGeometry(r, r * 1.03, 0.0024, 32), [side, new THREE.MeshStandardMaterial({ map: labelTexture(label, color), roughness: 0.3 }), side], -0.0158, y + YO, z);
    b.rotation.z = Math.PI / 2;
    const bezelRing = wadd(new THREE.TorusGeometry(r * 1.14, 0.0011, 8, 32), m.plastic, -0.0146, y + YO, z);
    bezelRing.rotation.y = Math.PI / 2;
  };
  btn(-0.1256, 0.0187, 0xb36ad8, 'BST');
  btn(-0.107, 0.0276, 0x2fb35a, 'N');
  btn(-0.088, 0.0196, 0x2b2d31, '', 0.0078);
  btn(-0.072, 0.0085, 0xf06a50, 'RAD');
  btn(-0.073, -0.0285, 0xeeeeee, '');
  btn(0.106, 0.0285, 0xd8402e, 'PIT');
  btn(0.123, 0.0196, 0xb36ad8, 'MODE');
  btn(0.0887, 0.0196, 0x6ab6e8, '+');
  btn(0.073, 0.0089, 0x6ab6e8, '-');
  btn(0.0757, -0.0276, 0xece6a0, '');
  // Small fixing screws around the face.
  for (const [z, y] of [[-0.064, 0.036], [0.059, 0.036], [-0.06, -0.033], [0.059, -0.033], [-0.053, -0.104], [0.057, -0.104]] as const) {
    const sc = wadd(new THREE.CylinderGeometry(0.0022, 0.0022, 0.0012, 12), m.aluminium, -0.0148, y + YO, z);
    sc.rotation.z = Math.PI / 2;
  }
  // Five rotaries: three across, two below, at the photo's positions and sizes.
  ([[-0.0365, -0.0606, 0.0165, 0x9be15d], [0.0009, -0.0615, 0.0158, 0xece070], [0.0406, -0.0623, 0.0142, 0x3ccf6a], [-0.016, -0.0953, 0.0168, 0xf08a3a], [0.023, -0.0917, 0.0158, 0xc04ad8]] as const)
    .forEach(([z, y, r, col], k) => {
      const face = wadd(new THREE.CircleGeometry(r, 48), new THREE.MeshStandardMaterial({ map: dialTexture(col, k), roughness: 0.45 }), -0.0149, y + YO, z);
      face.rotation.y = -Math.PI / 2;
      const knob = wadd(new RoundedBoxGeometry(0.008, 0.022, 0.01, 3, 0.003), m.plastic, -0.019, y + YO, z);
      knob.rotation.x = 0.45 * (k - 2);
      const index = new THREE.Mesh(new THREE.BoxGeometry(0.0008, 0.007, 0.003), new THREE.MeshStandardMaterial({ color: col, roughness: 0.4 }));
      index.position.set(-0.0041, 0.006, 0);
      knob.add(index);
      const boss = wadd(new THREE.CylinderGeometry(r * 0.48, r * 0.52, 0.004, 24), m.plastic, -0.0158, y + YO, z);
      boss.rotation.z = Math.PI / 2;
    });
  // Printed function labels on the carbon face.
  const decal = wadd(new THREE.PlaneGeometry(0.29, 0.17), new THREE.MeshStandardMaterial({ map: faceLabels(), transparent: true, roughness: 0.4, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 }), -0.0146, -0.035 + YO, 0);
  decal.rotation.y = -Math.PI / 2;
  decal.position.x = -0.0143;
  // Quick-release hub and column toward the nose (not spinning with the wheel).
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.026, 0.05, 20), m.aluminium);
  hub.rotation.z = Math.PI / 2;
  hub.position.set(0.05, 0, 0);
  root.add(hub);
  const column = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.35, 12), m.plastic);
  column.rotation.z = Math.PI / 2;
  column.position.set(0.24, 0, 0);
  root.add(column);

  // Gloved hands, built in wheel space so they turn with it. Each finger is three phalanges whose joints
  // sit on a path hugging the grip's cross-section, so the hand wraps the grip: knuckles on the outer
  // front, fingers round the back, tips on the inner face. The thumb presses on the wheel face.
  const hands: { cuff: THREE.Vector3; inside: THREE.Vector3; side: number }[] = [];
  const procHands: THREE.Object3D[] = [];
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  for (const side of [-1, 1]) {
    const s = side;
    const gz = s * 0.123;
    const xc = 0.003;
    const geos: THREE.BufferGeometry[] = [];
    const around = (phiDeg: number, y: number, r: number) => {
      const phi = (phiDeg * Math.PI) / 180;
      return V(xc + (0.0225 + r + 0.0008) * Math.sin(phi), y, gz + s * (0.0185 + r + 0.0008) * Math.cos(phi));
    };
    const fingers = [
      { y: 0.024, r: 0.0094, phis: [-44, 40, 112, 178] },
      { y: 0.004, r: 0.0098, phis: [-44, 42, 116, 186] },
      { y: -0.016, r: 0.0093, phis: [-42, 40, 112, 180] },
      { y: -0.034, r: 0.0082, phis: [-38, 36, 102, 162] },
    ];
    const knuckles: THREE.Vector3[] = [];
    for (const f of fingers) {
      const pts = f.phis.map((p, i) => around(p, f.y - i * 0.001, f.r));
      knuckles.push(pts[0]);
      const taper = [1, 0.93, 0.86, 0.8];
      for (let i = 0; i < 3; i++) geos.push(capsule(pts[i], pts[i + 1], f.r * taper[i], f.r * taper[i + 1], 14));
    }
    // Back of the hand: from the knuckle line down and back to the wrist, sitting on the outside of the grip.
    const kMid = knuckles[0].clone().add(knuckles[3]).multiplyScalar(0.5);
    const wrist = V(-0.078, -0.022, gz + s * 0.036); // back of the hand runs toward the driver, wrist a little low
    const out = V(-0.62, 0, 0.78 * s).normalize();
    const backPath = new THREE.CatmullRomCurve3([kMid.clone().addScaledVector(out, -0.002), V(-0.045, -0.008, gz + s * 0.046), wrist]);
    geos.push(sweep(backPath, (t) => [0.082 - 0.026 * t, 0.026 + 0.004 * t], 20, 20, out, 3.2));
    // Thumb: metacarpal from the base of the palm, two phalanges round the grip's front onto the wheel face.
    const tj = [V(-0.066, 0.004, gz + s * 0.024), V(-0.05, 0.02, gz + s * 0.012), V(-0.037, 0.03, gz - s * 0.002), V(-0.027, 0.037, gz - s * 0.014)];
    const tr = [0.0125, 0.0112, 0.0102, 0.0092];
    for (let i = 0; i < 3; i++) geos.push(capsule(tj[i], tj[i + 1], tr[i], tr[i + 1], 14));
    const glove = new THREE.Mesh(mergeGeometries(geos), m.glove);
    glove.position.y = HAND_DY;
    spin.add(glove);
    procHands.push(glove);
    // Knuckle pad and an accent strip on the back of the glove.
    const pad = new THREE.Mesh(sweep(new THREE.CatmullRomCurve3(knuckles.map((k) => k.clone().addScaledVector(out, 0.008))), () => [0.013, 0.006], 16, 12, out, 3), m.gloveGrip);
    pad.position.y = HAND_DY;
    spin.add(pad);
    procHands.push(pad);
    // Gauntlet with a strap around the wrist.
    const cuff = V(-0.15, -0.06, gz + s * 0.045);
    const gauntlet = new THREE.Mesh(capsule(wrist, cuff, 0.026, 0.031, 18), m.gloveGrip);
    gauntlet.position.y = HAND_DY;
    spin.add(gauntlet);
    procHands.push(gauntlet);
    const strapAt = wrist.clone().lerp(cuff, 0.35);
    const strap = new THREE.Mesh(new THREE.TorusGeometry(0.0285, 0.0045, 8, 28), m.helmetAccent);
    strap.position.copy(strapAt).setY(strapAt.y + HAND_DY);
    strap.quaternion.setFromUnitVectors(V(0, 0, 1), cuff.clone().sub(wrist).normalize());
    spin.add(strap);
    procHands.push(strap);
    cuff.y += HAND_DY;
    hands.push({ cuff, inside: cuff.clone(), side });
  }

  // Rigged hands posed round the grips (hands.ts); the simple shapes above stand in until they load.
  // Each glove carries its own gauntlet; the arm aims at the gauntlet's open end and the sleeve tucks inside it.
  const gauntletMat = gauntletMaterial(m.glove); gauntletMat.side = THREE.DoubleSide; // the open cuff shows its inside
  loadGripHands(spin, { centre: V(0.003, -0.022, 0.123), halfX: 0.0225, halfZ: 0.0185 }, m.glove, gauntletMat, (cuffs) => {
    rigged = true;
    for (const o of procHands) o.visible = false;
    hands[0].cuff.copy(cuffs[1].end); // hands[] runs left (side -1) then right
    hands[0].inside.copy(cuffs[1].inside);
    hands[1].cuff.copy(cuffs[0].end);
    hands[1].inside.copy(cuffs[0].inside);
    view.onPart();
  });


  // Suit sleeves: one continuous swept tube per arm (deltoid, bicep, elbow folds, forearm swell, wrist) in
  // fine aramid twill with the suit artwork.
  const sleeveMat = new THREE.MeshPhysicalMaterial({ map: suitDesign('arm', m.livery ?? LIVERIES[0]), normalMap: m.twillNormal, normalScale: new THREE.Vector2(1, 1), roughness: 0.88, sheen: 0.25, sheenRoughness: 0.7, sheenColor: new THREE.Color(0x52677d) });
  const armShape = {
    radius: radii([[0, 0.066, 0.062], [0.16, 0.06, 0.057], [0.32, 0.05, 0.054], [0.52, 0.043, 0.045], [0.64, 0.047, 0.044], [0.88, 0.036, 0.034], [1, 0.029, 0.028]]),
    joint: { t: (UPPER_ARM + 0.06) / (UPPER_ARM + FOREARM + 0.06 - GAUNTLET_LEN + 0.03), width: 0.09, depth: 0.05, count: 3 },
  };

  // Arms: one swept sleeve per arm, re-posed each frame by two-bone IK from the shoulder to the wrist.
  const arm = () => {
    const limb = new SuitLimb(armShape);
    const sleeveMesh = new THREE.Mesh(limb.geometry, sleeveMat);
    sleeveMesh.frustumCulled = false; // bounds change every frame
    group.add(sleeveMesh);
    return { limb, sleeveMesh };
  };
  const arms = hands.map(arm);
  let rigged = false;

  // Driver: torso and shoulders (mostly hidden in the tub), HANS, helmet.
  const torso = new THREE.Mesh(capsule(new THREE.Vector3(X(1.78), H(0.28), 0), new THREE.Vector3(X(1.58), H(0.62), 0), 0.17, 0.15, 20), m.suitBody);
  torso.scale.set(1, 1, 1.15);
  group.add(torso);
  const shoulders = new THREE.Mesh(capsule(new THREE.Vector3(X(SHOULDER.d), H(SHOULDER.h), -SHOULDER.z), new THREE.Vector3(X(SHOULDER.d), H(SHOULDER.h), SHOULDER.z), 0.07, 0.07, 16), m.suitBody);
  group.add(shoulders);
  // FIA-required shoulder epaulettes (rescue handles), in the knit-panel colour.
  for (const side of [-1, 1]) {
    const ep = new THREE.Mesh(new RoundedBoxGeometry(0.11, 0.008, 0.04, 2, 0.003), m.gloveGrip);
    ep.position.set(X(SHOULDER.d), H(SHOULDER.h + 0.066), side * (SHOULDER.z - 0.02));
    ep.rotation.y = Math.PI / 2;
    group.add(ep);
  }
  // Legs: swept suit legs from the seat up over the knees under the dash and down to the pedals, in the same
  // twill and design as the sleeves, with a rib-knit ankle cuff into lightweight racing boots.
  const legShape = {
    radius: radii([[0, 0.088, 0.078], [0.25, 0.078, 0.07], [0.48, 0.056, 0.06], [0.6, 0.055, 0.062], [0.8, 0.05, 0.054], [1, 0.04, 0.042]]),
    joint: { t: 0.5, width: 0.07, depth: 0.04, count: 3 },
  };
  const legMat = sleeveMat.clone();
  legMat.map = suitDesign('leg', m.livery ?? LIVERIES[0]);
  const ribMat = new THREE.MeshPhysicalMaterial({ color: 0x1c232c, normalMap: m.ribNormal, roughness: 0.9, sheen: 0.2, sheenColor: new THREE.Color(0x52677d) });
  const bootMat = new THREE.MeshPhysicalMaterial({ color: 0x1a1d22, roughness: 0.55, sheen: 0.3, sheenColor: new THREE.Color(0x667788), clearcoat: 0.3, clearcoatRoughness: 0.4 });
  const soleMat = new THREE.MeshStandardMaterial({ color: 0x08090a, roughness: 0.8 });
  for (const side of [-1, 1]) {
    const hip = new THREE.Vector3(X(1.7), H(0.2), side * 0.1), knee = new THREE.Vector3(X(0.92), H(0.42), side * 0.11);
    const ankle = new THREE.Vector3(X(0.45), H(0.3), side * 0.09);
    const leg = new SuitLimb(legShape, 64, 36);
    leg.update([hip, hip.clone().lerp(knee, 0.55).setY(hip.y + (knee.y - hip.y) * 0.62), knee, ankle], new THREE.Vector3(0, 0.4, side));
    group.add(new THREE.Mesh(leg.geometry, legMat));
    // Rib cuff at the ankle.
    const dir = ankle.clone().sub(knee).normalize();
    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.04, 0.035, 32, 1, true), ribMat);
    cuff.position.copy(ankle).addScaledVector(dir, -0.012);
    cuff.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    group.add(cuff);
    // Boot: heel under the ankle, the foot angled up onto the pedal toward the nose.
    const heel = ankle.clone().add(new THREE.Vector3(-0.04, -0.075, 0));
    const ball = ankle.clone().add(new THREE.Vector3(0.12, -0.02, 0));
    const toe = ankle.clone().add(new THREE.Vector3(0.2, 0.03, 0));
    const footCurve = new THREE.CatmullRomCurve3([heel, ankle.clone().add(new THREE.Vector3(0.03, -0.045, 0)), ball, toe], false, 'centripetal');
    const upper = sweep(footCurve, (t) => [0.085 - 0.03 * t, 0.1 - 0.065 * t], 40, 28, new THREE.Vector3(0, 0, side), 2.6);
    const shaft = new THREE.Mesh(capsule(ankle.clone().addScaledVector(dir, -0.04), heel.clone().add(new THREE.Vector3(0.03, 0.03, 0)), 0.043, 0.047, 28), bootMat);
    const sole = sweep(footCurve, (t) => [0.09 - 0.032 * t, 0.012], 40, 20, new THREE.Vector3(0, 0, side), 3);
    const soleMesh = new THREE.Mesh(sole, soleMat);
    soleMesh.position.y = -0.046;
    group.add(new THREE.Mesh(upper, bootMat), shaft, soleMesh);
  }
  const helmetC = new THREE.Vector3(X(EYE.d + 0.09), H(EYE.h + 0.02), 0);
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.135, 40, 28), m.helmet);
  helmet.scale.set(1.08, 1.0, 0.93);
  helmet.position.copy(helmetC);
  // Chin: the shell extends down and forward at the front.
  const chin = new THREE.Mesh(new THREE.SphereGeometry(0.1, 28, 18), m.helmet);
  chin.scale.set(1.15, 0.8, 1.05);
  chin.position.copy(helmetC).add(new THREE.Vector3(0.045, -0.07, 0));
  // Visor: a band across the face opening.
  const visor = new THREE.Mesh(new THREE.SphereGeometry(0.1375, 40, 12, -1.05, 2.1, 1.22, 0.42), m.visor);
  visor.scale.copy(helmet.scale);
  visor.rotation.y = Math.PI / 2;
  visor.position.copy(helmetC);
  const stripe = new THREE.Mesh(new THREE.TorusGeometry(0.136, 0.012, 8, 48, Math.PI * 1.1), m.helmetAccent);
  stripe.scale.set(1.08, 1.0, 0.93);
  stripe.rotation.set(Math.PI / 2, 0, -0.05 * Math.PI);
  stripe.rotation.order = 'YXZ';
  stripe.rotation.y = 0;
  stripe.position.copy(helmetC).add(new THREE.Vector3(0, 0.02, 0));
  const spoiler = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.012, 0.14), m.helmetAccent);
  spoiler.position.copy(helmetC).add(new THREE.Vector3(-0.115, 0.08, 0));
  spoiler.rotation.z = 0.5;
  const hans = new THREE.Mesh(loft([
    { x: X(EYE.d + 0.05), hwTop: 0.16, bottom: H(0.6), top: H(0.64), n: 3 } as Section,
    { x: X(EYE.d + 0.2), hwTop: 0.15, bottom: H(0.6), top: H(0.7), n: 3 } as Section,
    { x: X(EYE.d + 0.24), hwTop: 0.12, bottom: H(0.6), top: H(0.71), n: 3 } as Section,
  ], 28), m.carbon);
  const helmetGroup = new THREE.Group();
  helmetGroup.add(helmet, chin, visor, stripe, spoiler);
  group.add(helmetGroup, hans);
  // Scanned-quality helmet from Meshy (scripts/meshy-helmet.mjs); the procedural shell stands in until it loads.
  new RetryGLTFLoader().load(`${import.meta.env.BASE_URL}models/helmet.glb`, (gltf) => {
    const model = gltf.scene;
    const box = new THREE.Box3().setFromObject(model);
    const size = box.getSize(new THREE.Vector3());
    const k = 0.3 / size.z; // ~300 mm front to back
    model.scale.setScalar(k);
    model.rotation.y = Math.PI / 2; // model faces +z; the car faces +x
    const c = box.getCenter(new THREE.Vector3()).multiplyScalar(k);
    model.position.copy(helmetC).add(new THREE.Vector3(-c.z, -c.y + 0.01, c.x));
    model.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = mesh.receiveShadow = true;
      const mat = mesh.material as THREE.MeshStandardMaterial;
      mat.roughness = Math.min(mat.roughness ?? 1, 0.35); // glossy clear-coated shell
    });
    for (const o of [helmet, chin, visor, stripe, spoiler]) o.visible = false;
    helmetGroup.add(model);
    view.onPart();
  });

  group.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.receiveShadow = true; } });

  // Arm IK helpers.
  const tmpW = new THREE.Vector3(), tmpS = new THREE.Vector3(), tmpE = new THREE.Vector3(), tmpD = new THREE.Vector3(), pole = new THREE.Vector3();



  let lastDraw = -1;
  const draw = (s: CarState) => {
    const W = 384, H2 = 220;
    const kmh = Math.round(Math.hypot(s.vel.x, s.vel.y, s.vel.z) * 3.6);
    const soc = Math.max(0, Math.min(1, s.soc / 4e6));
    ctx.fillStyle = '#020305';
    ctx.fillRect(0, 0, W, H2);
    // Grid of cells like a race dash: gear in the middle, values around it.
    ctx.strokeStyle = '#3a4048';
    ctx.lineWidth = 2;
    for (const x of [128, 256]) { ctx.beginPath(); ctx.moveTo(x, 6); ctx.lineTo(x, 180); ctx.stroke(); }
    for (const y of [62, 124, 180]) { ctx.beginPath(); ctx.moveTo(6, y); ctx.lineTo(W - 6, y); ctx.stroke(); }
    const label = (t: string, x: number, y: number) => { ctx.fillStyle = '#9aa4ae'; ctx.font = '13px Arial, sans-serif'; ctx.textAlign = 'left'; ctx.fillText(t, x, y); };
    const value = (t: string, x: number, y: number, color: string, size = 42) => { ctx.fillStyle = color; ctx.font = `bold ${size}px "Arial Narrow", Arial, sans-serif`; ctx.textAlign = 'right'; ctx.fillText(t, x, y); };
    label('SPEED', 10, 20); value(String(kmh), 120, 56, '#f2f4f5');
    label('RPM', 138, 20); value(String(Math.round(s.rpm / 10) * 10), 248, 56, '#ff4a3d', 38);
    label('MGU-K kW', 266, 20); value(String(Math.round(s.mgukPower / 1000)), 374, 56, s.mgukPower < 0 ? '#5a8bff' : '#3ddc84', 38);
    label('SOC %', 10, 82); value(String(Math.round(soc * 100)), 120, 118, '#3ddc84');
    label('GEAR', 138, 82);
    ctx.fillStyle = '#ffffff'; ctx.font = 'bold 104px "Arial Narrow", Arial, sans-serif'; ctx.textAlign = 'center'; ctx.fillText(s.gear < 0 ? 'R' : String(s.gear), 192, 168);
    label('BBAL', 266, 82); value('57.0', 374, 118, '#f2f4f5', 34);
    label('AERO', 10, 144); value(s.aeroBlend > 0.5 ? 'X' : 'Z', 120, 174, s.aeroBlend > 0.5 ? '#ffc21a' : '#f2f4f5', 34);
    label('LAP MJ', 266, 144); value((s.lapRecharge / 1e6).toFixed(1), 374, 174, '#5a8bff', 34);
    // Energy bar along the bottom.
    ctx.fillStyle = '#16202a';
    ctx.fillRect(8, 190, W - 16, 24);
    for (let k = 0; k < 20; k++) {
      if (k / 20 >= soc) break;
      ctx.fillStyle = k < 4 ? '#ff4a3d' : k < 12 ? '#3ddc84' : '#a04aff';
      ctx.fillRect(10 + k * 18.3, 192, 16, 20);
    }
    screenTex.needsUpdate = true;
  };

  const view: Cockpit = {
    group,
    onPart: () => {},
    helmetParts: [helmetGroup],
    repaint(l: Livery) {
      for (const [mat, kind] of [[sleeveMat, 'arm'], [legMat, 'leg']] as const) {
        mat.map?.dispose();
        mat.map = suitDesign(kind, l);
      }
    },
    update(s: CarState, steer: number) {
      spin.rotation.x = -steer * STEER_RATIO;
      // Shift lights fill from 9,500 rpm to the upshift point, flashing blue at the limit.
      const frac = (s.rpm - 9500) / (11800 - 9500);
      const lit = Math.round(Math.max(0, Math.min(1, frac)) * LED_COLORS.length);
      const flash = frac >= 1 && Math.sin(s.time * 40) > 0;
      leds.forEach((mat, i) => { mat.emissiveIntensity = frac >= 1 ? (flash ? 6 : 0) : i < lit ? 5 : 0; });
      // Side lights show straight-line aero mode.
      for (const f of flags) f.emissiveIntensity = s.aeroBlend > 0.5 ? 4 : 0;
      if (s.time - lastDraw > 0.08 || s.time < lastDraw) { draw(s); lastDraw = s.time; }
      // Arms: shoulder (fixed) to the gauntlet cuff (moves with the wheel), elbow pushed out and down.
      group.updateMatrixWorld(true);
      const inv = group.matrixWorld.clone().invert();
      hands.forEach((h, i) => {
        tmpW.copy(h.cuff).applyMatrix4(spin.matrixWorld).applyMatrix4(inv);
        tmpS.set(X(SHOULDER.d), H(SHOULDER.h), h.side * SHOULDER.z);
        // With the rigged gloves the arm aims at the gauntlet's open end, so the forearm left to solve is shorter.
        const fore = rigged ? FOREARM - GAUNTLET_LEN : FOREARM;
        const dist = Math.min(tmpS.distanceTo(tmpW), UPPER_ARM + fore - 1e-3);
        const a = (UPPER_ARM * UPPER_ARM - fore * fore + dist * dist) / (2 * dist);
        const r = Math.sqrt(Math.max(0, UPPER_ARM * UPPER_ARM - a * a));
        tmpD.subVectors(tmpW, tmpS).normalize();
        pole.set(-0.25, -1, h.side * 0.45).normalize(); // elbows down and only a little out, inside the tub
        pole.addScaledVector(tmpD, -pole.dot(tmpD)).normalize();
        tmpE.copy(tmpS).addScaledVector(tmpD, a).addScaledVector(pole, r);
        // Sleeve: from inside the torso (no gap at the shoulder) over the elbow, finishing inside the gauntlet.
        const root = tmpS.clone().add(V(0.01, -0.01, -h.side * 0.06));
        const tip = rigged ? h.inside.clone().applyMatrix4(spin.matrixWorld).applyMatrix4(inv) : tmpW.clone().lerp(tmpE, 0.05 / FOREARM);
        arms[i].limb.update([root, tmpS.clone(), tmpE.clone(), tip], V(-0.2, 0.8, h.side));
      });
    },
  };
  return view;
}
