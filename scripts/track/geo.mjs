// WGS84 lat/lon to UTM in the track's zone (config.mjs), Snyder's transverse Mercator series.
import { cfg } from './config.mjs';
const A = 6378137;
const F = 1 / 298.257223563;
const E2 = F * (2 - F);
const EP2 = E2 / (1 - E2);
const K0 = 0.9996;

/** @returns {[number, number]} [easting, northing] in metres */
export function toUtm(lat, lon, zone = cfg.utm.zone, south = cfg.utm.south) {
  const phi = (lat * Math.PI) / 180;
  const lam = (lon * Math.PI) / 180;
  const lam0 = (((zone - 1) * 6 - 180 + 3) * Math.PI) / 180;
  const sin = Math.sin(phi), cos = Math.cos(phi), tan = Math.tan(phi);
  const N = A / Math.sqrt(1 - E2 * sin * sin);
  const T = tan * tan;
  const C = EP2 * cos * cos;
  const Aa = cos * (lam - lam0);
  const M = A * ((1 - E2 / 4 - (3 * E2 ** 2) / 64 - (5 * E2 ** 3) / 256) * phi
    - ((3 * E2) / 8 + (3 * E2 ** 2) / 32 + (45 * E2 ** 3) / 1024) * Math.sin(2 * phi)
    + ((15 * E2 ** 2) / 256 + (45 * E2 ** 3) / 1024) * Math.sin(4 * phi)
    - ((35 * E2 ** 3) / 3072) * Math.sin(6 * phi));
  const x = K0 * N * (Aa + ((1 - T + C) * Aa ** 3) / 6 + ((5 - 18 * T + T * T + 72 * C - 58 * EP2) * Aa ** 5) / 120);
  const y = K0 * (M + N * tan * (Aa ** 2 / 2 + ((5 - T + 9 * C + 4 * C * C) * Aa ** 4) / 24
    + ((61 - 58 * T + T * T + 600 * C - 330 * EP2) * Aa ** 6) / 720));
  return [x + 500000, south ? y + 10000000 : y];
}

/** WGS84 (as ETRS89) lat/lon to EPSG:3035, ETRS89 Lambert azimuthal equal-area Europe (Snyder, ellipsoidal). */
export function laea(lat, lon) {
  const a = 6378137, f = 1 / 298.257222101, e2 = f * (2 - f), e = Math.sqrt(e2), r = Math.PI / 180;
  const phi = lat * r, lam = lon * r, phi0 = 52 * r, lam0 = 10 * r;
  const q = (p) => (1 - e2) * (Math.sin(p) / (1 - e2 * Math.sin(p) ** 2) - (1 / (2 * e)) * Math.log((1 - e * Math.sin(p)) / (1 + e * Math.sin(p))));
  const qp = q(Math.PI / 2), Rq = a * Math.sqrt(qp / 2);
  const beta = Math.asin(q(phi) / qp), beta0 = Math.asin(q(phi0) / qp);
  const D = (a * Math.cos(phi0)) / Math.sqrt(1 - e2 * Math.sin(phi0) ** 2) / (Rq * Math.cos(beta0));
  const Bk = Rq * Math.sqrt(2 / (1 + Math.sin(beta0) * Math.sin(beta) + Math.cos(beta0) * Math.cos(beta) * Math.cos(lam - lam0)));
  return [4321000 + Bk * D * Math.cos(beta) * Math.sin(lam - lam0), 3210000 + (Bk / D) * (Math.cos(beta0) * Math.sin(beta) - Math.sin(beta0) * Math.cos(beta) * Math.cos(lam - lam0))];
}
