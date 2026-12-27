// Geometry helpers for the procedural car. Units are metres; x forward, y up, z right.
import * as THREE from 'three';

export interface Section {
  x: number;
  hwTop: number; // half width of the upper half
  hwBot?: number; // half width of the lower half (default hwTop)
  bottom: number; // y of the lowest point
  top: number; // y of the highest point
  cz?: number; // section centre in z
  n?: number; // superellipse exponent: 2 = ellipse, higher = boxier
}

/** Lofts superellipse cross-sections (in x order) into a closed, smooth body. */
export function loft(sections: Section[], segs = 40, caps = true): THREE.BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  for (const s of sections) {
    const ex = 2 / (s.n ?? 2.6);
    const cy = (s.top + s.bottom) / 2;
    const hy = (s.top - s.bottom) / 2;
    for (let j = 0; j < segs; j++) {
      const t = (j / segs) * Math.PI * 2;
      const c = Math.cos(t), sn = Math.sin(t);
      const hw = sn >= 0 ? s.hwTop : (s.hwBot ?? s.hwTop);
      pos.push(s.x, cy + Math.sign(sn) * Math.abs(sn) ** ex * hy, (s.cz ?? 0) + Math.sign(c) * Math.abs(c) ** ex * hw);
    }
  }
  const flip = sections.length > 1 && sections[1].x > sections[0].x; // winding assumes front-to-back order
  for (let i = 0; i < sections.length - 1; i++) {
    for (let j = 0; j < segs; j++) {
      const a = i * segs + j, b = i * segs + ((j + 1) % segs), c = a + segs, d = b + segs;
      if (flip) idx.push(a, c, b, b, c, d); else idx.push(a, b, c, b, d, c);
    }
  }
  if (caps) {
    const cap = (ring: number, first: boolean) => {
      const start = pos.length / 3;
      let cx = 0, cy = 0, cz = 0;
      for (let j = 0; j < segs; j++) {
        const k = (ring * segs + j) * 3;
        pos.push(pos[k], pos[k + 1], pos[k + 2]);
        cx += pos[k]; cy += pos[k + 1]; cz += pos[k + 2];
      }
      pos.push(cx / segs, cy / segs, cz / segs);
      const center = start + segs;
      for (let j = 0; j < segs; j++) {
        const p = start + j, q = start + ((j + 1) % segs);
        if (first !== flip) idx.push(center, q, p); else idx.push(center, p, q);
      }
    };
    cap(0, true);
    cap(sections.length - 1, false);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/** Smoothly interpolated sections between keys (Catmull-Rom on every field), for long lofts. */
export function resample(keys: Section[], perSpan = 4): Section[] {
  const out: Section[] = [];
  const fields = ['x', 'hwTop', 'hwBot', 'bottom', 'top', 'cz', 'n'] as const;
  const get = (s: Section, f: (typeof fields)[number]) => (f === 'hwBot' ? (s.hwBot ?? s.hwTop) : f === 'cz' ? (s.cz ?? 0) : f === 'n' ? (s.n ?? 2.6) : s[f]);
  for (let i = 0; i < keys.length - 1; i++) {
    const p0 = keys[Math.max(0, i - 1)], p1 = keys[i], p2 = keys[i + 1], p3 = keys[Math.min(keys.length - 1, i + 2)];
    for (let k = 0; k < perSpan; k++) {
      const t = k / perSpan;
      const s = {} as Record<string, number>;
      for (const f of fields) {
        const a = get(p0, f), b = get(p1, f), c = get(p2, f), d = get(p3, f);
        s[f] = 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t * t * t);
      }
      out.push(s as unknown as Section);
    }
  }
  out.push(keys[keys.length - 1]);
  return out;
}

/** Cambered airfoil (inverted for downforce), leading edge at x = 0, chord toward -x, extruded along z. */
export function airfoil(chord: number, span: number, thickness = 0.12, camber = 0.07): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [];
  const n = 28;
  const yc = (x: number) => -(x < 0.4 ? (camber / 0.16) * (0.8 * x - x * x) : (camber / 0.36) * (0.2 + 0.8 * x - x * x));
  const yt = (x: number) => 5 * thickness * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4);
  for (let i = n; i >= 0; i--) { const x = (1 - Math.cos((i / n) * Math.PI)) / 2; pts.push(new THREE.Vector2(-x * chord, (yc(x) + yt(x)) * chord)); }
  for (let i = 1; i < n; i++) { const x = (1 - Math.cos((i / n) * Math.PI)) / 2; pts.push(new THREE.Vector2(-x * chord, (yc(x) - yt(x)) * chord)); }
  const geo = new THREE.ExtrudeGeometry(new THREE.Shape(pts), { depth: span, bevelEnabled: false, curveSegments: 1 });
  geo.translate(0, 0, -span / 2);
  geo.computeVertexNormals();
  return geo;
}

export interface WingShape {
  span: number; // m, along z, centred on 0
  chord: (u: number) => number; // u = |z| / half-span, 0 at the centre, 1 at the tip
  rise?: (u: number) => number; // m, height offset (tip upsweep, spoon)
  sweep?: (u: number) => number; // m, x offset of the leading edge (positive = forward)
  twist?: (u: number) => number; // rad, extra angle of attack (trailing edge up)
  thickness?: number;
  camber?: number;
}

/**
 * Lofted wing element: the airfoil from `airfoil()` swept along the span with varying chord, height, sweep and
 * twist, so tips can curl up into endplates. Leading edge at x = 0 at the centre, trailing edge toward -x.
 */
export function wingLoft(w: WingShape, spanSegs = 48, n = 22): THREE.BufferGeometry {
  const t = w.thickness ?? 0.1, cam = w.camber ?? 0.06;
  const yc = (x: number) => -(x < 0.4 ? (cam / 0.16) * (0.8 * x - x * x) : (cam / 0.36) * (0.2 + 0.8 * x - x * x));
  const yt = (x: number) => 5 * t * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4);
  // Unit profile, closed loop: upper surface TE to LE, then lower surface LE to TE.
  const prof: [number, number][] = [];
  for (let i = n; i >= 0; i--) { const x = (1 - Math.cos((i / n) * Math.PI)) / 2; prof.push([x, yc(x) + yt(x)]); }
  for (let i = 1; i < n; i++) { const x = (1 - Math.cos((i / n) * Math.PI)) / 2; prof.push([x, yc(x) - yt(x)]); }
  const m = prof.length;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= spanSegs; j++) {
    const z = (j / spanSegs - 0.5) * w.span;
    const u = Math.abs(z) / (w.span / 2);
    const c = w.chord(u), dy = w.rise?.(u) ?? 0, dx = w.sweep?.(u) ?? 0, tw = w.twist?.(u) ?? 0;
    const cs = Math.cos(tw), sn = Math.sin(tw);
    for (const [px, py] of prof) {
      const lx = -px * c, ly = py * c; // chordwise local, TE at -c
      pos.push(dx + lx * cs + ly * sn, dy - lx * sn + ly * cs, z); // positive twist lifts the trailing edge (lx < 0)
    }
  }
  for (let j = 0; j < spanSegs; j++) {
    for (let i = 0; i < m; i++) {
      const a = j * m + i, b = j * m + ((i + 1) % m), c2 = (j + 1) * m + i, d = (j + 1) * m + ((i + 1) % m);
      idx.push(a, c2, b, b, c2, d);
    }
  }
  // End caps (fans from the first profile point).
  for (const j of [0, spanSegs]) {
    const base = j * m;
    for (let i = 1; i < m - 1; i++) {
      if (j === 0) idx.push(base, base + i, base + i + 1); else idx.push(base, base + i + 1, base + i);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Thin panel from an outline in the (x, y) plane, meshed as a fine grid of horizontal rows (not a few long cap
 * triangles), so it can be bent smoothly afterwards. Each row spans the outline's extent at that height, which suits
 * shapes that are one piece per row, like endplates. Thickness along z.
 */
export function panel(outline: [number, number][], thickness: number, rows = 64, cols = 24): THREE.BufferGeometry {
  const ys = outline.map((p) => p[1]);
  const y0 = Math.min(...ys) + 1e-4, y1 = Math.max(...ys) - 1e-4;
  const span = (y: number): [number, number] => {
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < outline.length; i++) {
      const [ax, ay] = outline[i], [bx, by] = outline[(i + 1) % outline.length];
      if ((ay - y) * (by - y) > 0 || ay === by) continue;
      const x = ax + ((y - ay) / (by - ay)) * (bx - ax);
      lo = Math.min(lo, x); hi = Math.max(hi, x);
    }
    return [lo, hi];
  };
  const pos: number[] = [];
  const idx: number[] = [];
  const h = thickness / 2;
  for (const z of [h, -h]) {
    for (let r = 0; r <= rows; r++) {
      const y = y0 + ((y1 - y0) * r) / rows;
      const [lo, hi] = span(y);
      for (let c = 0; c <= cols; c++) pos.push(lo + ((hi - lo) * c) / cols, y, z);
    }
  }
  const W = cols + 1, face = (rows + 1) * W;
  const at = (side: number, r: number, c: number) => side * face + r * W + c;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      idx.push(at(0, r, c), at(0, r, c + 1), at(0, r + 1, c), at(0, r + 1, c), at(0, r, c + 1), at(0, r + 1, c + 1));
      idx.push(at(1, r, c), at(1, r + 1, c), at(1, r, c + 1), at(1, r + 1, c), at(1, r + 1, c + 1), at(1, r, c + 1));
    }
  }
  // Walls round the edge: left and right columns, bottom and top rows.
  const wall = (a0: number, a1: number, b0: number, b1: number) => idx.push(a0, b0, a1, a1, b0, b1);
  for (let r = 0; r < rows; r++) {
    wall(at(0, r + 1, 0), at(0, r, 0), at(1, r + 1, 0), at(1, r, 0));
    wall(at(0, r, cols), at(0, r + 1, cols), at(1, r, cols), at(1, r + 1, cols));
  }
  for (let c = 0; c < cols; c++) {
    wall(at(0, 0, c), at(0, 0, c + 1), at(1, 0, c), at(1, 0, c + 1));
    wall(at(0, rows, c + 1), at(0, rows, c), at(1, rows, c + 1), at(1, rows, c));
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/** Flat plate from an outline in the (x, y) plane, thickness along z, with softened edges. */
export function plate(outline: [number, number][], thickness: number, bevel = 0.004): THREE.BufferGeometry {
  const geo = new THREE.ExtrudeGeometry(new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y))), {
    depth: thickness, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 8,
  });
  geo.translate(0, 0, -thickness / 2);
  geo.computeVertexNormals();
  return geo;
}

/** Sweeps an elliptical (or rounded-rectangle) profile along a curve; size(t) gives [width, height]. */
export function sweep(
  curve: THREE.Curve<THREE.Vector3>, size: (t: number) => [number, number], segs = 64, radial = 16,
  up = new THREE.Vector3(0, 1, 0), n = 2,
): THREE.BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  const ex = 2 / n;
  const T = new THREE.Vector3(), S = new THREE.Vector3(), N = new THREE.Vector3(), P = new THREE.Vector3();
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    curve.getPointAt(t, P);
    curve.getTangentAt(t, T);
    S.crossVectors(T, up);
    if (S.lengthSq() < 1e-6) S.set(0, 0, 1);
    S.normalize();
    N.crossVectors(S, T).normalize();
    const [w, h] = size(t);
    for (let j = 0; j < radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      const c = Math.cos(a), s = Math.sin(a);
      const u = Math.sign(c) * Math.abs(c) ** ex * w / 2, v = Math.sign(s) * Math.abs(s) ** ex * h / 2;
      pos.push(P.x + S.x * u + N.x * v, P.y + S.y * u + N.y * v, P.z + S.z * u + N.z * v);
    }
  }
  for (let i = 0; i < segs; i++) for (let j = 0; j < radial; j++) {
    const a = i * radial + j, b = i * radial + ((j + 1) % radial), c = a + radial, d = b + radial;
    idx.push(a, c, b, b, c, d);
  }
  // Round-ish end caps.
  for (const [ring, first] of [[0, true], [segs, false]] as const) {
    const start = pos.length / 3;
    let cx = 0, cy = 0, cz = 0;
    for (let j = 0; j < radial; j++) { const k = (ring * radial + j) * 3; cx += pos[k]; cy += pos[k + 1]; cz += pos[k + 2]; }
    pos.push(cx / radial, cy / radial, cz / radial);
    for (let j = 0; j < radial; j++) {
      const p = ring * radial + j, q = ring * radial + ((j + 1) % radial);
      if (first) idx.push(start, p, q); else idx.push(start, q, p);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

export const curve = (pts: [number, number, number][], closed = false) =>
  new THREE.CatmullRomCurve3(pts.map(([x, y, z]) => new THREE.Vector3(x, y, z)), closed, 'centripetal');

/** Capsule between two points (fingers, rods, limbs). */
export function capsule(a: THREE.Vector3, b: THREE.Vector3, r: number, r2 = r, radial = 12): THREE.BufferGeometry {
  const len = a.distanceTo(b);
  const geo = new THREE.CylinderGeometry(r2, r, len, radial, 1, true);
  const capA = new THREE.SphereGeometry(r, radial, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2);
  capA.translate(0, -len / 2, 0);
  const capB = new THREE.SphereGeometry(r2, radial, 8, 0, Math.PI * 2, 0, Math.PI / 2);
  capB.translate(0, len / 2, 0);
  const merged = mergeGeometries([geo, capA, capB]);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3().subVectors(b, a).normalize());
  merged.applyQuaternion(q);
  merged.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  return merged;
}

/** Merge non-indexed or indexed geometries with position + normal only. */
export function mergeGeometries(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], idx: number[] = [];
  let off = 0;
  for (const g0 of geos) {
    const g = g0.index ? g0 : g0.toNonIndexed();
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    const p = g.getAttribute('position'), n = g.getAttribute('normal');
    for (let i = 0; i < p.count; i++) { pos.push(p.getX(i), p.getY(i), p.getZ(i)); nor.push(n.getX(i), n.getY(i), n.getZ(i)); }
    if (g.index) for (let i = 0; i < g.index.count; i++) idx.push(g.index.getX(i) + off);
    else for (let i = 0; i < p.count; i++) idx.push(i + off);
    off += p.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setIndex(idx);
  return out;
}

const Y = new THREE.Vector3(0, 1, 0);
export const unitRod = new THREE.CylinderGeometry(1, 1, 1, 8);
/** Position a unit rod (radius 1, length 1 along y) between a and b with radius r. */
export function placeRod(m: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3, r: number) {
  const d = new THREE.Vector3().subVectors(b, a);
  m.position.copy(a).addScaledVector(d, 0.5);
  m.quaternion.setFromUnitVectors(Y, d.clone().normalize());
  m.scale.set(r, d.length(), r);
}
