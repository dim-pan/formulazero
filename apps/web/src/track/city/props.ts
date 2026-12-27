// Instanced props of the harbour city: motor yachts, sailing boats, palms and lamp posts.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Geo, type RGB, type V3 } from '../dressing/geo';
import { rgb } from '../dressing/barriers';

const WHITE = rgb(0xf2f2ef), GLASS = rgb(0x11161c), TEAK = rgb(0x9a7650), NAVY = rgb(0x16233a), STEEL = rgb(0xa9adb0);

/** Hull lofted from half-beam and sheer lines; x forward -0.5..0.5, beam and height 1. */
function hull(g: Geo, c: RGB, deck: RGB): void {
  const xs = [-0.5, -0.3, -0.05, 0.15, 0.3, 0.42, 0.5], half = [0.42, 0.48, 0.5, 0.46, 0.34, 0.16, 0.01], top = [0.2, 0.2, 0.22, 0.26, 0.3, 0.34, 0.37], low = [0.38, 0.42, 0.42, 0.34, 0.2, 0.06, 0];
  for (let i = 0; i < xs.length - 1; i++) for (const s of [-1, 1]) {
    const nx = half[i] - half[i + 1], l = Math.hypot(nx, 0.4) || 1;
    g.face([[xs[i], -0.12, low[i] * s], [xs[i + 1], -0.12, low[i + 1] * s], [xs[i + 1], top[i + 1], half[i + 1] * s], [xs[i], top[i], half[i] * s]], [nx / l, 0, s], c);
    g.face([[xs[i], top[i] - 0.03, 0], [xs[i + 1], top[i + 1] - 0.03, 0], [xs[i + 1], top[i + 1] - 0.03, half[i + 1] * s], [xs[i], top[i] - 0.03, half[i] * s]], [0, 1, 0], deck);
  }
  g.face([[-0.5, -0.12, -low[0]], [-0.5, -0.12, low[0]], [-0.5, top[0], half[0]], [-0.5, top[0], -half[0]]], [-1, 0, 0], c);
}

/** A tier of superstructure: raked front, dark window band. */
function tier(g: Geo, x0: number, x1: number, w: number, y0: number, y1: number, c: RGB): void {
  const rake = (y1 - y0) * 0.5, a = y0 + (y1 - y0) * 0.35, b = y0 + (y1 - y0) * 0.8;
  const ring = (ya: number, yb: number, col: RGB, o: number) => {
    const xa = x1 - rake * ((ya - y0) / (y1 - y0)) + o, xb = x1 - rake * ((yb - y0) / (y1 - y0)) + o, h = w / 2 + o * 0.6;
    for (const s of [-1, 1]) g.face([[x0, ya, h * s], [xa, ya, h * s], [xb, yb, h * s], [x0, yb, h * s]], [0, 0, s], col);
    g.face([[xa, ya, -h], [xa, ya, h], [xb, yb, h], [xb, yb, -h]], [0.95, 0.3, 0], col);
    g.face([[x0, ya, -h], [x0, ya, h], [x0, yb, h], [x0, yb, -h]], [-1, 0, 0], col);
  };
  ring(y0, a, c, 0); ring(a, b, GLASS, -0.004); ring(b, y1, c, 0);
  g.box([(x0 + x1 - rake) / 2 - 0.01, y1, 0], [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [(x1 - x0) / 2 + 0.005, 0.012, w / 2 + 0.03], c);
}

function yacht(dark: boolean): THREE.BufferGeometry {
  const g = new Geo();
  hull(g, dark ? NAVY : WHITE, TEAK);
  tier(g, -0.36, 0.2, 0.78, 0.2, 0.42, WHITE); tier(g, -0.27, 0.08, 0.62, 0.43, 0.61, WHITE); tier(g, -0.17, -0.01, 0.42, 0.62, 0.73, WHITE);
  g.beam([-0.1, 0.73, 0], [-0.13, 0.98, 0], 0.016, WHITE); g.box([-0.115, 0.87, 0], [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [0.012, 0.01, 0.2], WHITE);
  // A dark line of hull windows.
  for (const s of [-1, 1]) g.face([[-0.3, 0.08, 0.472 * s], [0.1, 0.08, 0.482 * s], [0.1, 0.12, 0.49 * s], [-0.3, 0.12, 0.478 * s]], [0, 0, s], GLASS);
  return g.build();
}

function sailboat(): THREE.BufferGeometry {
  const g = new Geo();
  hull(g, WHITE, TEAK);
  g.box([-0.02, 0.28, 0], [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [0.16, 0.07, 0.24], WHITE); g.box([-0.02, 0.29, 0], [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [0.12, 0.025, 0.245], GLASS);
  g.beam([0.06, 0.2, 0], [0.06, 4.6, 0], 0.03, STEEL); g.beam([0.05, 0.6, 0], [-0.34, 0.6, 0], 0.07, NAVY);
  g.beam([0.06, 4.5, 0], [0.49, 0.36, 0], 0.006, STEEL); g.beam([0.06, 4.5, 0], [-0.49, 0.25, 0], 0.006, STEEL);
  return g.build();
}

export function boats(list: number[], sea: number): THREE.Group {
  const group = new THREE.Group(), mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, side: THREE.DoubleSide });
  const kinds = [yacht(false), yacht(true), sailboat()], sets: number[][] = [[], [], []];
  for (let i = 0; i < list.length; i += 5) { const l = list[i + 3]; sets[l < 15 && i % 3 ? 2 : i % 35 === 0 ? 1 : 0].push(i); }
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  sets.forEach((ids, k) => {
    if (!ids.length) return;
    const inst = new THREE.InstancedMesh(kinds[k], mat, ids.length);
    ids.forEach((i, j) => {
      const [x, z, yaw, l, w] = list.slice(i, i + 5);
      m.compose(new THREE.Vector3(x, sea + 0.05, z), q.setFromAxisAngle(up, -yaw), new THREE.Vector3(l, k === 2 ? l * 0.3 : Math.min(l * 0.26, 3 + l * 0.17), Math.max(w, l * 0.17)));
      inst.setMatrixAt(j, m);
    });
    inst.castShadow = inst.receiveShadow = true; inst.computeBoundingSphere(); group.add(inst);
  });
  return group;
}

/** One feather-shaped frond, drawn once: leaflets off a midrib. */
function frondTexture(): THREE.Texture {
  const c = document.createElement('canvas'); c.width = 256; c.height = 128;
  const g = c.getContext('2d')!; g.lineCap = 'round';
  for (let k = 0; k < 46; k++) for (const s of [-1, 1]) {
    const x = 8 + k * 5.2, l = 58 * Math.sin(Math.min(1, 0.25 + k / 14) * Math.PI / 2) * Math.sqrt(1 - (k / 47) ** 2);
    g.strokeStyle = `hsl(${88 - (k % 5) * 3}, 38%, ${22 + (k % 4) * 4}%)`; g.lineWidth = 3.4;
    g.beginPath(); g.moveTo(x, 64); g.quadraticCurveTo(x + 10, 64 + s * l * 0.5, x + 22, 64 + s * l); g.stroke();
  }
  g.strokeStyle = '#7d8250'; g.lineWidth = 4; g.beginPath(); g.moveTo(0, 64); g.lineTo(250, 64); g.stroke();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}

export function palms(list: number[], heightAt: (x: number, z: number) => number): THREE.Group {
  const group = new THREE.Group(), n = list.length / 3; if (!n) return group;
  const trunk = new THREE.CylinderGeometry(0.17, 0.28, 1, 9, 6); trunk.translate(0, 0.5, 0);
  const F = 30, SEG = 5, pos: number[] = [], uv: number[] = [], idx: number[] = [], nor: number[] = [];
  for (let f = 0; f < F; f++) {
    const a = f * 2.39996, up = 0.95 - (f / F) * 1.35, len = 3.3 - 0.5 * (f % 3) * 0.4, ca = Math.cos(a), sa = Math.sin(a);
    let r = 0.1, y = 0, ang = up; const base = pos.length / 3;
    for (let s = 0; s <= SEG; s++) {
      for (const w of [-1, 1]) { pos.push(ca * r - sa * w * 0.62, y - 0.1 * (s / SEG), sa * r + ca * w * 0.62); uv.push(s / SEG, w * 0.5 + 0.5); nor.push(ca * 0.25, 0.95, sa * 0.25); }
      r += Math.cos(ang) * len / SEG; y += Math.sin(ang) * len / SEG; ang -= 0.36;
    }
    for (let s = 0; s < SEG; s++) { const b = base + s * 2; idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2); }
  }
  const crown = new THREE.BufferGeometry();
  crown.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); crown.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); crown.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); crown.setIndex(idx);
  const T = new THREE.InstancedMesh(trunk, new THREE.MeshStandardMaterial({ color: 0x6d5a45, roughness: 0.95 }), n);
  const C = new THREE.InstancedMesh(crown, new THREE.MeshStandardMaterial({ map: frondTexture(), alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.7 }), n);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < n; i++) {
    const x = list[i * 3], z = list[i * 3 + 1], h = Math.max(4.5, list[i * 3 + 2] - 1.2), y = heightAt(x, z), k = 0.9 + 0.25 * ((i * 7) % 5) / 5;
    q.setFromAxisAngle(up, i * 1.7);
    T.setMatrixAt(i, m.compose(new THREE.Vector3(x, y - 0.3, z), q, new THREE.Vector3(1, h + 0.3, 1)));
    C.setMatrixAt(i, m.compose(new THREE.Vector3(x, y + h, z), q, new THREE.Vector3(k, k, k)));
  }
  for (const o of [T, C]) { o.castShadow = true; o.receiveShadow = true; o.computeBoundingSphere(); group.add(o); }
  return group;
}

export function lampPosts(spots: [number, number, number][]): THREE.Group {
  const g = new Geo(), iron = rgb(0x1d2b25), I: [V3, V3, V3] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  g.box([0, 0.35, 0], I, [0.16, 0.35, 0.16], iron); g.beam([0, 0.7, 0], [0, 4.6, 0], 0.11, iron); g.beam([-0.55, 4.5, 0], [0.55, 4.5, 0], 0.06, iron);
  const globes = mergeGeometries([[-0.55, 4.74, 0.19], [0.55, 4.74, 0.19], [0, 4.92, 0.23]].map(([x, y, r]) => new THREE.SphereGeometry(r, 14, 10).translate(x, y, 0)))!;
  const group = new THREE.Group(), m = new THREE.Matrix4();
  for (const [geo, mat] of [[g.build(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5 })], [globes, new THREE.MeshStandardMaterial({ color: 0xe9e4d4, roughness: 0.25 })]] as const) {
    const o = new THREE.InstancedMesh(geo, mat, spots.length);
    spots.forEach((p, i) => o.setMatrixAt(i, m.makeTranslation(...p)));
    o.castShadow = true; o.computeBoundingSphere(); group.add(o);
  }
  return group;
}
