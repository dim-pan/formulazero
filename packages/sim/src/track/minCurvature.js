// Minimum-curvature line inside the road: least squares on the line's second derivative with bounds on the offset,
// solved to convergence (projected Newton on a banded system), so no source line or seed is needed.

/** x, z: closed centreline; lim: largest offset per sample, m. Returns signed offsets (m, + right). */
export function minCurvature(x, z, lim, rounds = 12) {
  const n = x.length, w = (i) => ((i % n) + n) % n;
  const nx = new Float64Array(n), nz = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const tx = x[w(i + 1)] - x[w(i - 1)], tz = z[w(i + 1)] - z[w(i - 1)], l = Math.hypot(tx, tz);
    nx[i] = -tz / l; nz[i] = tx / l;
  }
  let o = new Float64Array(n);
  const px = (i) => x[i] + nx[i] * o[i], pz = (i) => z[i] + nz[i] * o[i];
  for (let round = 0; round < rounds; round++) {
    // Second derivative at i with the line's own point spacing: a P(i-1) - (a + b) P(i) + b P(i+1).
    const a = new Float64Array(n), b = new Float64Array(n), c = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const h0 = Math.hypot(px(i) - px(w(i - 1)), pz(i) - pz(w(i - 1))), h1 = Math.hypot(px(w(i + 1)) - px(i), pz(w(i + 1)) - pz(i));
      const s = Math.sqrt((h0 + h1) / 2); // integrates over distance
      a[i] = (2 / (h0 * (h0 + h1))) * s; b[i] = (2 / (h1 * (h0 + h1))) * s; c[i] = -(a[i] + b[i]);
    }
    const next = solve(n, w, x, z, nx, nz, lim, a, b, c, o);
    let move = 0;
    for (let i = 0; i < n; i++) { const v = o[i] + 0.7 * (next[i] - o[i]); move = Math.max(move, Math.abs(v - o[i])); o[i] = v; }
    if (move < 0.01) break;
  }
  return o;
}

/** One bounded least-squares solve: active set on the bounds, banded Cholesky on a lap unrolled with overlap. */
function solve(n, w, x, z, nx, nz, lim, a, b, c, start) {
  const pad = Math.min(300, n >> 1), m = n + 2 * pad, id = (k) => w(k - pad);
  const H = [new Float64Array(m), new Float64Array(m), new Float64Array(m)], g = new Float64Array(m);
  for (let k = 1; k < m - 1; k++) {
    const i = id(k), q = [w(i - 1), i, w(i + 1)], f = [a[i], c[i], b[i]];
    const rx = f[0] * x[q[0]] + f[1] * x[q[1]] + f[2] * x[q[2]], rz = f[0] * z[q[0]] + f[1] * z[q[1]] + f[2] * z[q[2]];
    for (let u = 0; u < 3; u++) {
      g[k - 1 + u] -= f[u] * (nx[q[u]] * rx + nz[q[u]] * rz);
      for (let v = 0; v <= u; v++) H[u - v][k - 1 + u] += f[u] * f[v] * (nx[q[u]] * nx[q[v]] + nz[q[u]] * nz[q[v]]);
    }
  }
  const fixed = new Int8Array(m), val = Float64Array.from({ length: m }, (_, k) => start[id(k)]);
  for (let it = 0; it < 200; it++) {
    // Fixed samples sit on their bound: move them to the right-hand side.
    const D = Float64Array.from(H[0], (v) => v + 1e-9), L1 = H[1].slice(), L2 = H[2].slice(), r = g.slice();
    for (let k = 0; k < m; k++) if (fixed[k]) val[k] = fixed[k] * lim[id(k)];
    for (let k = 0; k < m; k++) {
      if (!fixed[k]) continue;
      if (k > 0) r[k - 1] -= H[1][k] * val[k];
      if (k > 1) r[k - 2] -= H[2][k] * val[k];
      if (k + 1 < m) r[k + 1] -= H[1][k + 1] * val[k];
      if (k + 2 < m) r[k + 2] -= H[2][k + 2] * val[k];
    }
    for (let k = 0; k < m; k++) if (fixed[k]) { D[k] = 1; L1[k] = 0; L2[k] = 0; if (k + 1 < m) L1[k + 1] = 0; if (k + 2 < m) L2[k + 2] = 0; r[k] = val[k]; }
    const d = new Float64Array(m), l1 = new Float64Array(m), l2 = new Float64Array(m), y = new Float64Array(m);
    for (let k = 0; k < m; k++) {
      l2[k] = k > 1 ? L2[k] / d[k - 2] : 0;
      l1[k] = k > 0 ? (L1[k] - (k > 1 ? l2[k] * d[k - 2] * l1[k - 1] : 0)) / d[k - 1] : 0;
      d[k] = D[k] - (k > 0 ? l1[k] ** 2 * d[k - 1] : 0) - (k > 1 ? l2[k] ** 2 * d[k - 2] : 0);
      y[k] = r[k] - (k > 0 ? l1[k] * y[k - 1] : 0) - (k > 1 ? l2[k] * y[k - 2] : 0);
    }
    for (let k = m - 1; k >= 0; k--) val[k] = y[k] / d[k] - (k + 1 < m ? l1[k + 1] * val[k + 1] : 0) - (k + 2 < m ? l2[k + 2] * val[k + 2] : 0);
    let changed = 0;
    for (let k = 0; k < m; k++) {
      const L = lim[id(k)];
      if (!fixed[k]) { if (val[k] > L + 1e-6) { fixed[k] = 1; changed++; } else if (val[k] < -L - 1e-6) { fixed[k] = -1; changed++; } continue; }
      // Release a bound the solution pulls away from.
      let grad = H[0][k] * val[k] - g[k];
      if (k > 0) grad += H[1][k] * val[k - 1];
      if (k > 1) grad += H[2][k] * val[k - 2];
      if (k + 1 < m) grad += H[1][k + 1] * val[k + 1];
      if (k + 2 < m) grad += H[2][k + 2] * val[k + 2];
      if (grad * fixed[k] > 1e-9) { fixed[k] = 0; changed++; }
    }
    if (!changed) break;
  }
  return Float64Array.from({ length: n }, (_, i) => Math.max(-lim[i], Math.min(lim[i], val[i + pad])));
}
