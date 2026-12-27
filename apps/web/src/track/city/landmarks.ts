// Hand-modelled landmark fronts, placed by city.json: the palace of games on the main square.
import type { RGB, V3 } from '../dressing/geo';
import { rgb } from '../dressing/barriers';
import type { Landmark } from './data';
import type { Layer } from './buildings';
import type { Mesher } from './mesher';

const STONE: RGB = rgb(0xe6d9bd), DARK: RGB = rgb(0xb9aa8c), GREEN: RGB = rgb(0x567d6e), IRON: RGB = rgb(0x22302b), GOLD: RGB = rgb(0xc79a3c), GLASS: RGB = rgb(0x9db4b4);

/** Twin domed towers, an arcaded centre with a clock, and an iron and glass canopy over the steps. Sizes estimated from photos. */
export function palaceFront(layer: (n: Layer) => Mesher, L: Landmark, y0: number): void {
  const plain = layer('plain'), ornate = layer('ornate'), ux = Math.cos(L.yaw), uz = Math.sin(L.yaw), nx = uz, nz = -ux; // u along the front, n toward the square
  const P = (u: number, o: number, h: number): V3 => [L.x + ux * u + nx * o, y0 + h, L.z + uz * u + nz * o];
  const N: V3 = [nx, 0, nz];
  const box = (u: number, o: number, hu: number, ho: number, a: number, b: number, c: RGB) => { const p = P(u, o, 0); plain.box(p[0], p[2], ux, uz, hu, ho, y0 + a, y0 + b, c, true); };
  const front = (u0: number, u1: number, o: number, a: number, b: number, bays: number, v0: number, v1: number, n: V3 = N, d?: [V3, V3]) => {
    const [p, q] = d ?? [P(u0, o, a), P(u1, o, a)];
    ornate.quad([p, q, [q[0], q[1] + b - a, q[2]], [p[0], p[1] + b - a, p[2]]], n, [[0, v0], [bays / 4, v0], [bays / 4, v1], [0, v1]], [1, 0.97, 0.9]);
  };
  // Centre: tall arcade under an attic, on three steps.
  for (let k = 0; k < 4; k++) box(0, 3.6 - k * 0.45, 12 - k * 0.3, 2.4, -1 + k * 0.16, 0.1 + k * 0.16, STONE);
  front(-11, 11, 2.2, 0.5, 11.2, 5, 0, 0.5);
  for (const s of [-1, 1]) front(0, 0, 0, 0.5, 11.2, 0.6, 0, 0.5, [ux * s, 0, uz * s], [P(11 * s, -1, 0.5), P(11 * s, 2.2, 0.5)]);
  for (let k = -5; k <= 5; k += 2) { box(k * 2.2, 2.45, 0.42, 0.42, 0.5, 9.9, STONE); box(k * 2.2, 2.5, 0.62, 0.62, 9.6, 10.2, STONE); }
  box(0, 1.4, 11.6, 1.6, 10.6, 11.4, STONE); box(0, 1.2, 11.2, 1.2, 11.4, 13.4, DARK); box(0, 1.3, 11.6, 1.5, 13.4, 13.9, STONE);
  for (let u = -11; u <= 11; u += 0.55) if (Math.abs(u) > 4) box(u, 2.4, 0.11, 0.11, 13.9, 14.8, STONE); // balustrade
  for (const s of [-1, 1]) box(7.6 * s, 2.4, 3.6, 0.2, 14.8, 15, STONE);
  // Clock pediment.
  box(0, 1.6, 3.8, 0.9, 13.9, 17.4, STONE); box(0, 1.6, 4.3, 1.1, 17.4, 17.9, STONE); box(0, 1.6, 2.4, 0.8, 17.9, 19, STONE); box(0, 1.6, 1.1, 0.7, 19, 19.8, STONE);
  const disc = (r: number, o: number, c: RGB) => { for (let k = 0; k < 24; k++) { const a = (k / 24) * 6.2832, b = ((k + 1) / 24) * 6.2832; plain.tri([P(0, o, 15.8), P(Math.cos(a) * r, o, 15.8 + Math.sin(a) * r), P(Math.cos(b) * r, o, 15.8 + Math.sin(b) * r)], N, [[0, 0], [1, 0], [1, 1]], c); } };
  disc(1.45, 2.56, GOLD); disc(1.22, 2.6, rgb(0xf4efe0));
  const hand = (a: number, l: number) => plain.quad([P(-0.05 * Math.sin(a), 2.64, 15.8 - 0.05 * Math.cos(a)), P(0.05 * Math.sin(a), 2.64, 15.8 + 0.05 * Math.cos(a)), P(Math.cos(a) * l + 0.05 * Math.sin(a), 2.64, 15.8 + Math.sin(a) * l + 0.05 * Math.cos(a)), P(Math.cos(a) * l - 0.05 * Math.sin(a), 2.64, 15.8 + Math.sin(a) * l - 0.05 * Math.cos(a))], N, [[0, 0], [1, 0], [1, 1], [0, 1]], IRON);
  hand(1.1, 0.95); hand(2.6, 0.7);
  // Mansard behind the attic.
  const roof = (u0: number, u1: number, o0: number, o1: number, a: number, b: number, inset: number) => {
    const A = [P(u0, o1, a), P(u1, o1, a), P(u1, o0, a), P(u0, o0, a)], B = [P(u0 + inset, o1 - inset, b), P(u1 - inset, o1 - inset, b), P(u1 - inset, o0 + inset, b), P(u0 + inset, o0 + inset, b)];
    const ns: V3[] = [[nx, 0.5, nz], [ux, 0.5, uz], [-nx, 0.5, -nz], [-ux, 0.5, -uz]];
    for (let k = 0; k < 4; k++) plain.quad([A[k], A[(k + 1) % 4], B[(k + 1) % 4], B[k]], ns[k], [[0, 0], [1, 0], [1, 1], [0, 1]], GREEN);
    plain.quad([B[0], B[1], B[2], B[3]], [0, 1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]], GREEN);
  };
  roof(-10.5, 10.5, -14, 0.2, 13.6, 18.4, 3);
  // Glass canopy on iron columns, lit from below.
  for (let u = -7; u <= 7; u += 3.5) { box(u, 7.6, 0.09, 0.09, 0, 5, IRON); box(u, 5, 0.07, 2.8, 5, 5.2, IRON); }
  box(0, 7.8, 7.6, 0.12, 4.9, 5.35, IRON); box(0, 5, 7.5, 2.7, 5.22, 5.27, GLASS);
  for (let u = -6; u <= 6; u += 1.5) box(u, 5, 0.05, 2.75, 5.28, 5.36, IRON);
  // Towers.
  for (const s of [-1, 1]) {
    const c = 14.6 * s, r = 3.3, o = 0.4;
    for (const [a, b, v0, v1] of [[0.2, 9.9, 0, 0.5], [9.9, 18.6, 0.5, 1]] as const) {
      front(0, 0, 0, a, b, 1.5, v0, v1, N, [P(c - r, o + r, a), P(c + r, o + r, a)]); front(0, 0, 0, a, b, 1.5, v0, v1, [-nx, 0, -nz], [P(c - r, o - r, a), P(c + r, o - r, a)]);
      front(0, 0, 0, a, b, 1.5, v0, v1, [ux, 0, uz], [P(c + r, o - r, a), P(c + r, o + r, a)]); front(0, 0, 0, a, b, 1.5, v0, v1, [-ux, 0, -uz], [P(c - r, o - r, a), P(c - r, o + r, a)]);
    }
    box(c, o, 3.6, 3.6, 9.6, 10.2, STONE); box(c, o, 3.8, 3.8, 18.4, 19.2, STONE);
    for (const i of [-1, 1]) for (const j of [-1, 1]) { box(c + i * 2.5, o + j * 2.5, 0.75, 0.75, 19.2, 23.4, STONE); box(c + i * 3.1, o + j * 3.1, 0.35, 0.35, 19.2, 20.8, STONE); }
    box(c, o, 1.2, 1.2, 19.2, 23.4, DARK); box(c, o, 3.6, 3.6, 23.4, 24.1, STONE);
    // Bulbous copper dome, turned from its outline, with a lantern and gilded spire.
    const prof: [number, number][] = [[3.1, 24.1], [3.35, 25], [3.15, 26.2], [2.5, 27.4], [1.55, 28.3], [0.95, 28.8], [0.95, 30.1], [1.15, 30.3], [0.6, 31], [0.12, 31.6], [0.06, 34]];
    for (let k = 0; k < prof.length - 1; k++) for (let q = 0; q < 16; q++) {
      const [ra, ya] = prof[k], [rb, yb] = prof[k + 1], a = (q / 16) * 6.2832, b = ((q + 1) / 16) * 6.2832, m = (a + b) / 2, sl = (ra - rb) / (Math.abs(yb - ya) + 0.01);
      const at = (g: number, rr: number, y: number) => P(c + Math.cos(g) * rr, o + Math.sin(g) * rr, y);
      plain.quad([at(a, ra, ya), at(b, ra, ya), at(b, rb, yb), at(a, rb, yb)], [ux * Math.cos(m) + nx * Math.sin(m), sl, uz * Math.cos(m) + nz * Math.sin(m)], [[0, 0], [1, 0], [1, 1], [0, 1]], k > 8 ? GOLD : k >= 5 && k < 7 ? STONE : q % 2 ? GREEN : [GREEN[0] * 0.86, GREEN[1] * 0.86, GREEN[2] * 0.86]);
    }
  }
}
