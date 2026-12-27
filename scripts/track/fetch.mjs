// Downloads the raw public data for a circuit into scripts/.cache/<id> (gitignored).
// Run once: `TRACK=<id> npm run track:fetch`, then `TRACK=<id> npm run track:build`.
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { toUtm } from './geo.mjs';
import { CACHE, cfg } from './config.mjs';

const UA = { 'User-Agent': 'formula-sim-track-pipeline/0.1 (offline build script)' };
const force = process.argv.includes('--force');
mkdirSync(CACHE, { recursive: true });

async function download(url, file, init = {}, type = null) {
  const path = join(CACHE, file);
  if (existsSync(path) && !force) { console.log(`cached ${file}`); return path; }
  console.log(`GET ${url.slice(0, 160)}`);
  const res = await fetch(url, { headers: UA, ...init });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${url}`);
  // Map servers answer errors with 200 and an XML body: refuse anything but the expected type.
  const got = res.headers.get('content-type') ?? '';
  if (type && !got.startsWith(type)) throw new Error(`expected ${type}, got ${got}: ${(await res.text()).slice(0, 300)}`);
  writeFileSync(path, Buffer.from(await res.arrayBuffer()));
  console.log(`wrote ${file}`);
  return path;
}

const B = cfg.bbox;
await download(`https://api.openstreetmap.org/api/0.6/relation/${cfg.relation}/full`, 'circuit.osm');
// Overpass returns the same OSM XML; the main API caps a bbox at 50,000 nodes, too few around a city circuit.
const areaQuery = `[out:xml][timeout:150];(nwr(${B.s},${B.w},${B.n},${B.e}););(._;>;);out body;`;
for (const host of ['https://overpass-api.de', 'https://maps.mail.ru/osm/tools/overpass']) {
  try {
    await download(`${host}/api/interpreter`, 'area.osm', { method: 'POST', body: new URLSearchParams({ data: areaQuery }) });
    break;
  } catch (e) { console.warn(String(e).slice(0, 120)); } // busy mirror: try the next one
}
if (!existsSync(join(CACHE, 'area.osm'))) throw new Error('area.osm: every Overpass mirror failed, try again later');

// UTM extent of the bbox, snapped outward to `cell`.
function utmExtent(cell) {
  const pts = [[B.s, B.w], [B.s, B.e], [B.n, B.w], [B.n, B.e]].map(([lat, lon]) => toUtm(lat, lon));
  const snap = (v, f) => f(v / cell) * cell;
  return {
    xmin: snap(Math.min(...pts.map((p) => p[0])), Math.floor), xmax: snap(Math.max(...pts.map((p) => p[0])), Math.ceil),
    ymin: snap(Math.min(...pts.map((p) => p[1])), Math.floor), ymax: snap(Math.max(...pts.map((p) => p[1])), Math.ceil),
  };
}

if (cfg.terrain === 'lombardy-dtm5') {
  // Lombardy DTM 5x5 (ed. 2015, CC BY 4.0), ArcGIS ImageServer in EPSG:32632, at its native 5 m grid.
  const DTM = 'https://www.cartografia.servizirl.it/arcgis2/rest/services/BaseMap/DTM5_RL_img/ImageServer/exportImage';
  const [x0, y0] = toUtm(B.s, B.w);
  const [x1, y1] = toUtm(B.n, B.e);
  const snap = (v) => Math.round((v - 1.8694) / 5) * 5 + 1.8694;
  const ext = { xmin: snap(Math.min(x0, toUtm(B.n, B.w)[0])), ymin: snap(y0), xmax: snap(Math.max(x1, toUtm(B.s, B.e)[0])), ymax: snap(y1) };
  const w = Math.round((ext.xmax - ext.xmin) / 5), h = Math.round((ext.ymax - ext.ymin) / 5);
  const q = new URLSearchParams({
    bbox: `${ext.xmin},${ext.ymin},${ext.xmax},${ext.ymax}`, bboxSR: '32632', imageSR: '32632',
    size: `${w},${h}`, format: 'tiff', pixelType: 'F32', interpolation: 'RSP_NearestNeighbor', f: 'image',
  });
  await download(`${DTM}?${q}`, 'dtm5.tif');
  writeFileSync(join(CACHE, 'dtm5.json'), JSON.stringify({ ...ext, width: w, height: h, cell: 5, crs: 'EPSG:32632' }, null, 2));
}

if (cfg.terrain === 'geosampa-contours') {
  // 1:1000 contour lines (master and intermediate), GeoSampa WFS in EPSG:31983, rasterised to a 5 m grid.
  const ext = utmExtent(5);
  for (const layer of ['curva_mestra', 'curva_intermediaria']) {
    const q = new URLSearchParams({
      service: 'WFS', version: '1.1.0', request: 'GetFeature', typeName: `geoportal:${layer}`, outputFormat: 'application/json',
      srsName: 'EPSG:31983', bbox: `${ext.xmin},${ext.ymin},${ext.xmax},${ext.ymax},EPSG:31983`,
    });
    await download(`http://wms.geosampa.prefeitura.sp.gov.br/geoserver/geoportal/ows?${q}`, `${layer}.json`);
  }
  if (!existsSync(join(CACHE, 'dtm5.bin')) || force) {
    // Contour vertices every 2.5 m, then inverse-distance weighting of the nearest points per cell.
    const pts = [];
    for (const layer of ['curva_mestra', 'curva_intermediaria']) {
      for (const f of JSON.parse(readFileSync(join(CACHE, `${layer}.json`), 'utf8')).features) {
        const h = f.properties.cd_numero_isovalor;
        const lines = f.geometry.type === 'MultiLineString' ? f.geometry.coordinates : [f.geometry.coordinates];
        for (const l of lines) for (let k = 1; k < l.length; k++) {
          const [ax, ay] = l[k - 1], [bx, by] = l[k], n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 2.5));
          for (let j = 0; j < n; j++) pts.push(ax + ((bx - ax) * j) / n, ay + ((by - ay) * j) / n, h);
        }
      }
    }
    const W = Math.round((ext.xmax - ext.xmin) / 5), H = Math.round((ext.ymax - ext.ymin) / 5);
    const BIN = 25, bw = Math.ceil(W * 5 / BIN) + 1, bh = Math.ceil(H * 5 / BIN) + 1;
    const bins = Array.from({ length: bw * bh }, () => []);
    for (let i = 0; i < pts.length; i += 3) {
      const bx = Math.floor((pts[i] - ext.xmin) / BIN), by = Math.floor((ext.ymax - pts[i + 1]) / BIN);
      if (bx >= 0 && by >= 0 && bx < bw && by < bh) bins[by * bw + bx].push(i);
    }
    const grid = new Float32Array(W * H);
    for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
      const x = ext.xmin + (c + 0.5) * 5, y = ext.ymax - (r + 0.5) * 5;
      const bx = Math.floor((x - ext.xmin) / BIN), by = Math.floor((ext.ymax - y) / BIN);
      let found = [];
      for (let ring = 1; ring < 12 && found.length < 16; ring++) {
        found = [];
        for (let dy = -ring; dy <= ring; dy++) for (let dx = -ring; dx <= ring; dx++) {
          const xx = bx + dx, yy = by + dy;
          if (xx < 0 || yy < 0 || xx >= bw || yy >= bh) continue;
          for (const i of bins[yy * bw + xx]) found.push(i);
        }
      }
      let ws = 0, hs = 0;
      for (const i of found) { const w = 1 / ((pts[i] - x) ** 2 + (pts[i + 1] - y) ** 2 + 4); ws += w; hs += w * pts[i + 2]; }
      grid[r * W + c] = ws ? hs / ws : NaN;
    }
    const holes = grid.reduce((n, v) => n + (Number.isFinite(v) ? 0 : 1), 0);
    if (holes) throw new Error(`dtm5: ${holes} cells have no contour within 275 m; widen the bbox or the search`);
    writeFileSync(join(CACHE, 'dtm5.bin'), Buffer.from(grid.buffer));
    writeFileSync(join(CACHE, 'dtm5.json'), JSON.stringify({ ...ext, width: W, height: H, cell: 5, crs: 'EPSG:31983' }, null, 2));
    console.log(`dtm5.bin ${W}x${H} from ${pts.length / 3} contour points`);
  }
}

// UTM 5 m grid over the bbox (pixel centres), with the lat/lon of each cell from a local affine fitted on the bbox corners.
function utmGrid() {
  const ext = utmExtent(5), W = Math.round((ext.xmax - ext.xmin) / 5), H = Math.round((ext.ymax - ext.ymin) / 5);
  const p00 = toUtm(B.s, B.w), p10 = toUtm(B.s, B.e), p01 = toUtm(B.n, B.w);
  const a = [(p10[0] - p00[0]) / (B.e - B.w), (p01[0] - p00[0]) / (B.n - B.s)], b = [(p10[1] - p00[1]) / (B.e - B.w), (p01[1] - p00[1]) / (B.n - B.s)];
  const det = a[0] * b[1] - a[1] * b[0];
  const latlon = (r, c) => {
    const dx = ext.xmin + (c + 0.5) * 5 - p00[0], dy = ext.ymax - (r + 0.5) * 5 - p00[1];
    return [B.s + (-b[0] * dx + a[0] * dy) / det, B.w + (b[1] * dx - a[1] * dy) / det];
  };
  return { ext, W, H, latlon };
}

/** Samples `heightAt(lat, lon)` (NaN where the source has no data) onto the UTM grid, fills gaps, writes dtm5.bin. */
function writeDtm(heightAt, source, post = (g) => g) {
  const { ext, W, H, latlon } = utmGrid();
  let grid = new Float32Array(W * H);
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) grid[r * W + c] = heightAt(...latlon(r, c));
  // No-data cells (water, edges) take the mean of their valid neighbours, repeated until none are left.
  let left = 1;
  for (let pass = 0; left && pass < 200; pass++) {
    left = 0;
    const next = grid.slice();
    for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
      if (!Number.isNaN(grid[r * W + c])) continue;
      let sum = 0, n = 0;
      for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const rr = r + dr, cc = c + dc;
        if (rr >= 0 && rr < H && cc >= 0 && cc < W && !Number.isNaN(grid[rr * W + cc])) { sum += grid[rr * W + cc]; n++; }
      }
      if (n) next[r * W + c] = sum / n; else left++;
    }
    grid = next;
  }
  if (left) throw new Error(`${source}: ${left} cells still without height after filling 1 km in from the data (bbox past the source?)`);
  grid = post(grid, W, H);
  writeFileSync(join(CACHE, 'dtm5.bin'), Buffer.from(grid.buffer));
  writeFileSync(join(CACHE, 'dtm5.json'), JSON.stringify({ ...ext, width: W, height: H, cell: 5, crs: `UTM ${cfg.utm.zone}` }, null, 2));
  console.log(`dtm5.bin ${W}x${H} from ${source}`);
}

/** Bilinear sampler over a north-up raster: origin (x0, y0) is the top-left corner, res > 0, toXY maps lat/lon into its CRS. */
function rasterSampler(src, GW, GH, x0, y0, rx, ry, toXY, valid = (v) => v > -1000) {
  return (lat, lon) => {
    const [x, y] = toXY(lat, lon);
    const fx = (x - x0) / rx - 0.5, fy = (y0 - y) / ry - 0.5;
    if (fx < 0 || fy < 0 || fx > GW - 1.001 || fy > GH - 1.001) return NaN;
    const ci = Math.floor(fx), ri = Math.floor(fy), u = fx - ci, v = fy - ri, at = (rr, cc) => src[rr * GW + cc];
    const q = [at(ri, ci), at(ri, ci + 1), at(ri + 1, ci), at(ri + 1, ci + 1)];
    if (!q.every(valid)) return NaN;
    return (q[0] * (1 - u) + q[1] * u) * (1 - v) + (q[2] * (1 - u) + q[3] * u) * v;
  };
}
const dtmCached = () => existsSync(join(CACHE, 'dtm5.bin')) && !force;
const pad = 0.004; // degrees of margin around the bbox for the source window

if (cfg.terrain === 'copernicus-glo30') {
  // Copernicus DEM GLO-30 (1 arcsec, EGM2008 heights; a surface model, so buildings are filtered out below), resampled to 5 m UTM.
  const tiles = new Set();
  for (const lat of [B.s, B.n]) for (const lon of [B.w, B.e]) tiles.add(`${Math.floor(lat)},${Math.floor(lon)}`);
  if (tiles.size !== 1) throw new Error('copernicus-glo30: bbox spans several 1-degree tiles');
  const [la, lo] = [...tiles][0].split(',').map(Number);
  const name = `Copernicus_DSM_COG_10_${la >= 0 ? 'N' : 'S'}${String(Math.abs(la)).padStart(2, '0')}_00_${lo >= 0 ? 'E' : 'W'}${String(Math.abs(lo)).padStart(3, '0')}_00_DEM`;
  const file = await download(`https://copernicus-dem-30m.s3.amazonaws.com/${name}/${name}.tif`, 'glo30.tif');
  if (!dtmCached()) {
    const { fromFile } = await import('geotiff');
    const img = await (await fromFile(file)).getImage();
    const [lon0, lat0] = img.getOrigin(), [rx, ry] = img.getResolution();
    const src = (await img.readRasters())[0];
    // Bare-earth estimate: a 60 m opening (min then max filter) removes stands, buildings and the bridge over the track.
    const opening = (g, W, H) => {
      const filt = (g, R, f) => {
        const t = new Float32Array(W * H), o = new Float32Array(W * H);
        for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) { let m = g[r * W + c]; for (let k = -R; k <= R; k++) { const cc = c + k; if (cc >= 0 && cc < W) m = f(m, g[r * W + cc]); } t[r * W + c] = m; }
        for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) { let m = t[r * W + c]; for (let k = -R; k <= R; k++) { const rr = r + k; if (rr >= 0 && rr < H) m = f(m, t[rr * W + c]); } o[r * W + c] = m; }
        return o;
      };
      return filt(filt(g, 6, Math.min), 6, Math.max);
    };
    writeDtm(rasterSampler(src, img.getWidth(), img.getHeight(), lon0, lat0, rx, -ry, (lat, lon) => [lon, lat]), `Copernicus GLO-30 ${name}`, opening);
  }
}

if (cfg.terrain === 'ea-lidar-dtm1') {
  // Environment Agency LiDAR Composite DTM 1 m (England, Open Government Licence v3), WCS 2.0 in EPSG:4326 at about 4 m.
  const cov = '13787b9a-26a4-4775-8523-806d13af58fc__Lidar_Composite_Elevation_DTM_1m';
  const q = `service=WCS&version=2.0.1&request=GetCoverage&CoverageId=${cov}&format=image/tiff`
    + `&subset=Lat(${B.s - pad},${B.n + pad})&subset=Long(${B.w - pad},${B.e + pad})`
    + '&SUBSETTINGCRS=http://www.opengis.net/def/crs/EPSG/0/4326&OUTPUTCRS=http://www.opengis.net/def/crs/EPSG/0/4326&SCALEFACTOR=0.25';
  const file = await download(`https://environment.data.gov.uk/spatialdata/lidar-composite-digital-terrain-model-dtm-1m/wcs?${q}`, 'ea-dtm.tif', {}, 'image/tiff');
  if (!dtmCached()) {
    const { fromFile } = await import('geotiff');
    const img = await (await fromFile(file)).getImage();
    const [lon0, lat0] = img.getOrigin(), [rx, ry] = img.getResolution();
    writeDtm(rasterSampler((await img.readRasters())[0], img.getWidth(), img.getHeight(), lon0, lat0, rx, Math.abs(ry), (lat, lon) => [lon, lat]), 'EA LiDAR Composite DTM 1 m');
  }
}

if (cfg.terrain === 'icgc-met5') {
  // ICGC terrain model 5 m (Catalonia, CC BY 4.0), WCS 1.0 in EPSG:25831 (ETRS89 UTM 31N, the track's grid); the
  // service's proxy appends the 5 to the coverage name, hence "icc:met".
  const ext = utmExtent(5), m = 200;
  const q = new URLSearchParams({ SERVICE: 'WCS', VERSION: '1.0.0', REQUEST: 'GetCoverage', COVERAGE: 'icc:met', CRS: 'EPSG:25831', FORMAT: 'ArcGrid',
    BBOX: `${ext.xmin - m},${ext.ymin - m},${ext.xmax + m},${ext.ymax + m}`, RESX: '5', RESY: '5' });
  const file = await download(`https://geoserveis.icgc.cat/icc_mdt/wcs/service?${q}`, 'icgc-met5.asc');
  if (!dtmCached()) {
    // ArcGrid: key-value header lines until the first numeric one (NODATA_VALUE is optional; corners or centres).
    const lines = readFileSync(file, 'utf8').split('\n');
    const head = {};
    let k = 0;
    for (; k < lines.length && /^[a-z]/i.test(lines[k].trim()); k++) { const [key, v] = lines[k].trim().split(/\s+/); head[key.toUpperCase()] = +v; }
    const src = Float32Array.from(lines.slice(k).join(' ').trim().split(/\s+/).map(Number));
    const GW = head.NCOLS, GH = head.NROWS, cell = head.CELLSIZE;
    const x0 = head.XLLCORNER ?? head.XLLCENTER - cell / 2, y0 = head.YLLCORNER ?? head.YLLCENTER - cell / 2;
    if (![GW, GH, cell, x0, y0].every(Number.isFinite) || src.length !== GW * GH) throw new Error(`icgc-met5: unexpected ArcGrid header ${JSON.stringify(head)}`);
    const nodata = head.NODATA_VALUE;
    writeDtm(rasterSampler(src, GW, GH, x0, y0 + GH * cell, cell, cell, (lat, lon) => toUtm(lat, lon, 31, false), (v) => v !== nodata && v > -1000), 'ICGC MET 5 m');
  }
}

if (cfg.terrain === 'bev-als-dtm1') {
  // BEV ALS DTM 1 m (Austria, CC BY 4.0): a 50 km cloud-optimised GeoTIFF in EPSG:3035; only the window is read, from the 4 m overview.
  if (!dtmCached()) {
    const { laea } = await import('./geo.mjs');
    const pts = [[B.s - pad, B.w - pad], [B.s - pad, B.e + pad], [B.n + pad, B.w - pad], [B.n + pad, B.e + pad]].map(([la, lo]) => laea(la, lo));
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const E = Math.floor(Math.min(...xs) / 50000) * 50000, N = Math.floor(Math.min(...ys) / 50000) * 50000;
    if (Math.floor(Math.max(...xs) / 50000) * 50000 !== E || Math.floor(Math.max(...ys) / 50000) * 50000 !== N) throw new Error('bev-als-dtm1: bbox spans several tiles');
    const { fromUrl } = await import('geotiff');
    const tif = await fromUrl(`https://data.bev.gv.at/download/ALS/DTM/20220915/ALS_DTM_CRS3035RES50000mN${N}E${E}.tif`);
    const full = await tif.getImage(0), [ox, oy] = full.getOrigin();
    const ov = await tif.getImage(2), sc = full.getWidth() / ov.getWidth();
    const win = [Math.floor((Math.min(...xs) - ox) / sc), Math.floor((oy - Math.max(...ys)) / sc), Math.ceil((Math.max(...xs) - ox) / sc), Math.ceil((oy - Math.min(...ys)) / sc)];
    const src = (await ov.readRasters({ window: win }))[0];
    writeDtm(rasterSampler(src, win[2] - win[0], win[3] - win[1], ox + win[0] * sc, oy - win[1] * sc, sc, sc, laea), 'BEV ALS DTM 1 m (4 m overview)');
  }
}

if (cfg.terrain === 'wallonia-profile') {
  // Wallonia 1 m LiDAR terrain model (SPW), sampled through its elevation-profile service along east-west lines 5 m apart.
  if (!dtmCached()) {
    const lat0 = B.s - pad, lat1 = B.n + pad, lon0 = B.w - pad, lon1 = B.e + pad;
    const dLat = 5 / 111320, dLon = 5 / (111320 * Math.cos(((lat0 + lat1) / 2) * Math.PI / 180));
    const GH = Math.ceil((lat1 - lat0) / dLat), GW = Math.ceil((lon1 - lon0) / dLon);
    const src = new Float32Array(GW * GH).fill(NaN), ROWS = 12;
    const url = 'https://geoservices.wallonie.be/arcgis/rest/services/GEOTRAITEMENT/Profil/GPServer/Profil/execute';
    for (let r0 = 0; r0 < GH; r0 += ROWS) {
      const rows = [];
      for (let r = r0; r < Math.min(GH, r0 + ROWS); r++) rows.push(r);
      // Keyed by the row's latitude and span, so a changed bbox never reuses rows from another grid.
      const cache = join(CACHE, `wal-${(lat1 - (r0 + 0.5) * dLat).toFixed(6)}-${lon0.toFixed(5)}-${lon1.toFixed(5)}-${ROWS}.json`);
      let out;
      if (existsSync(cache) && !force) out = JSON.parse(readFileSync(cache, 'utf8'));
      else {
        const lat = (r) => lat1 - (r + 0.5) * dLat;
        const fs = { geometryType: 'esriGeometryPolyline', spatialReference: { wkid: 4326 }, fields: [{ name: 'OID', type: 'esriFieldTypeOID' }, { name: 'PID', type: 'esriFieldTypeString' }],
          features: rows.map((r) => ({ attributes: { OID: r + 1, PID: String(r) }, geometry: { paths: [[[lon0, lat(r)], [lon1, lat(r)]]], spatialReference: { wkid: 4326 } } })) };
        const body = new URLSearchParams({ InputLineFeatures: JSON.stringify(fs), ProfileIDField: 'PID', DEMResolution: '1m', MaximumSampleDistance: '5', MaximumSampleDistanceUnits: 'Meters', returnZ: 'true', f: 'json' });
        const res = await fetch(url, { method: 'POST', body, headers: UA });
        out = (await res.json()).results?.[0]?.value;
        if (!out?.features?.length) throw new Error(`wallonia-profile: no result for rows ${r0}..`);
        writeFileSync(cache, JSON.stringify(out));
        console.log(`profile rows ${r0}-${r0 + rows.length - 1} of ${GH}`);
      }
      for (const f of out.features) {
        const r = +f.attributes.PID, pts = f.geometry.paths[0];
        // Resample each profile onto the fixed longitude grid.
        for (let c = 0, k = 0; c < GW; c++) {
          const lon = lon0 + (c + 0.5) * dLon;
          while (k < pts.length - 2 && pts[k + 1][0] < lon) k++;
          const [xa, , za] = pts[k], [xb, , zb] = pts[k + 1];
          if (za == null || zb == null) continue;
          const t = Math.min(1, Math.max(0, (lon - xa) / (xb - xa || 1)));
          src[r * GW + c] = za + (zb - za) * t;
        }
      }
    }
    writeDtm(rasterSampler(src, GW, GH, lon0, lat1, dLon, dLat, (lat, lon) => [lon, lat], Number.isFinite), 'Wallonia LiDAR DTM 1 m (SPW profile service)');
  }
}

if (cfg.imagery === 'skysat') {
  // SkySat image of the circuit, Planet Labs, 2018, CC BY-SA 4.0 (Wikimedia Commons). Not georeferenced:
  // scripts/track/georef.mjs aligns it to the OSM centreline.
  await download(cfg.skysatUrl ?? 'https://upload.wikimedia.org/wikipedia/commons/d/da/Autodromo_Nazionale_Monza%2C_April_22%2C_2018_SkySat.jpg', 'skysat-2018.jpg');
}

if (cfg.imagery === 'geosampa-orto-2020') {
  // 2020 orthophotos from the GeoSampa WMS in EPSG:31983, tiled and mosaicked at imageryCell m per pixel.
  const cell = cfg.photoCell, ext = utmExtent(cell), TILE = 2000;
  const W = Math.round((ext.xmax - ext.xmin) / cell), H = Math.round((ext.ymax - ext.ymin) / cell);
  if (!existsSync(join(CACHE, 'orto.jpg')) || force) {
    const parts = [];
    for (let ty = 0; ty < H; ty += TILE) for (let tx = 0; tx < W; tx += TILE) {
      const w = Math.min(TILE, W - tx), h = Math.min(TILE, H - ty);
      const x0 = ext.xmin + tx * cell, y1 = ext.ymax - ty * cell;
      const q = new URLSearchParams({
        service: 'WMS', version: '1.3.0', request: 'GetMap', layers: 'geoportal:ORTO_RGB_2020', styles: '', crs: 'EPSG:31983',
        bbox: `${x0},${y1 - h * cell},${x0 + w * cell},${y1}`, width: String(w), height: String(h), format: 'image/jpeg',
      });
      const file = await download(`https://raster.geosampa.prefeitura.sp.gov.br/geoserver/ows?${q}`, `orto-${tx}-${ty}.jpg`, {}, 'image/');
      parts.push({ input: file, left: tx, top: ty });
    }
    await sharp({ create: { width: W, height: H, channels: 3, background: { r: 78, g: 98, b: 60 } } })
      .composite(parts).jpeg({ quality: 92 }).toFile(join(CACHE, 'orto.jpg'));
  }
  writeFileSync(join(CACHE, 'orto.json'), JSON.stringify({ xmin: ext.xmin, ymax: ext.ymax, width: W, height: H, cell, crs: 'EPSG:31983' }, null, 2));
}
if (cfg.terrain === 'ign-lidar-hd') {
  // IGN LiDAR HD (France and Monaco, Licence Ouverte 2.0): bare ground and height above ground, 1 m raw float grids in UTM.
  const ext = utmExtent(1), W = ext.xmax - ext.xmin, H = ext.ymax - ext.ymin, TILE = 1000;
  for (const [layer, file] of [['MNT', 'ground1.bin'], ['MNH', 'above1.bin']]) {
    if (existsSync(join(CACHE, file)) && !force) continue;
    const grid = new Float32Array(W * H);
    for (let ty = 0; ty < H; ty += TILE) for (let tx = 0; tx < W; tx += TILE) {
      const w = Math.min(TILE, W - tx), h = Math.min(TILE, H - ty), x0 = ext.xmin + tx, y1 = ext.ymax - ty;
      const q = new URLSearchParams({
        SERVICE: 'WMS', VERSION: '1.3.0', REQUEST: 'GetMap', LAYERS: `IGNF_LIDAR-HD_${layer}_ELEVATION.ELEVATIONGRIDCOVERAGE.LAMB93`, STYLES: '',
        CRS: 'EPSG:32632', BBOX: `${x0},${y1 - h},${x0 + w},${y1}`, WIDTH: String(w), HEIGHT: String(h), FORMAT: 'image/x-bil;bits=32',
      });
      const buf = readFileSync(await download(`https://data.geopf.fr/wms-r?${q}`, `${layer}-${tx}-${ty}.bil`, {}, 'image/'));
      if (buf.length !== w * h * 4) throw new Error(`${layer}: expected ${w * h * 4} bytes, got ${buf.length}`);
      for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) grid[(ty + r) * W + tx + c] = buf.readFloatLE((r * w + c) * 4);
    }
    writeFileSync(join(CACHE, file), Buffer.from(grid.buffer));
  }
  writeFileSync(join(CACHE, 'lidar.json'), JSON.stringify({ ...ext, width: W, height: H, cell: 1 }));
}

if (cfg.imagery === 'ign-ortho') {
  // BD ORTHO (IGN, Licence Ouverte 2.0), mosaicked at photoCell m per pixel.
  const cell = cfg.photoCell, ext = utmExtent(1), TILE = 2000;
  const W = Math.round((ext.xmax - ext.xmin) / cell), H = Math.round((ext.ymax - ext.ymin) / cell);
  if (!existsSync(join(CACHE, 'orto.jpg')) || force) {
    const parts = [];
    for (let ty = 0; ty < H; ty += TILE) for (let tx = 0; tx < W; tx += TILE) {
      const w = Math.min(TILE, W - tx), h = Math.min(TILE, H - ty), x0 = ext.xmin + tx * cell, y1 = ext.ymax - ty * cell;
      const q = new URLSearchParams({
        SERVICE: 'WMS', VERSION: '1.3.0', REQUEST: 'GetMap', LAYERS: 'ORTHOIMAGERY.ORTHOPHOTOS.BDORTHO', STYLES: '', CRS: 'EPSG:32632',
        BBOX: `${x0},${y1 - h * cell},${x0 + w * cell},${y1}`, WIDTH: String(w), HEIGHT: String(h), FORMAT: 'image/jpeg',
      });
      parts.push({ input: await download(`https://data.geopf.fr/wms-r?${q}`, `orto-${tx}-${ty}.jpg`, {}, 'image/'), left: tx, top: ty });
    }
    await sharp({ create: { width: W, height: H, channels: 3, background: { r: 20, g: 40, b: 60 } } }).composite(parts).jpeg({ quality: 92 }).toFile(join(CACHE, 'orto.jpg'));
  }
  writeFileSync(join(CACHE, 'orto.json'), JSON.stringify({ xmin: ext.xmin, ymax: ext.ymax, width: W, height: H, cell }));
}
if (cfg.backdrop) {
  // Mountains round the city, coarse: IGN RGE ALTI heights and the aerial photo over a wide square.
  const { size, cell, photo } = cfg.backdrop, n = Math.round(size / cell), [ce, cn] = toUtm((cfg.bbox.s + cfg.bbox.n) / 2, (cfg.bbox.w + cfg.bbox.e) / 2).map(Math.round);
  const wms = (layer, format, px, extra = '') => `https://data.geopf.fr/wms-r?${new URLSearchParams({ SERVICE: 'WMS', VERSION: '1.3.0', REQUEST: 'GetMap', LAYERS: layer, STYLES: '', CRS: 'EPSG:32632', BBOX: [ce - size / 2, cn - size / 2, ce + size / 2, cn + size / 2].join(), WIDTH: String(px), HEIGHT: String(px), FORMAT: format })}${extra}`;
  await download(wms('ELEVATION.ELEVATIONGRIDCOVERAGE.HIGHRES', 'image/x-bil;bits=32', n), 'hills.bil', {}, 'image/');
  await download(wms('ORTHOIMAGERY.ORTHOPHOTOS.BDORTHO', 'image/jpeg', photo), 'hills.jpg', {}, 'image/');
  writeFileSync(join(CACHE, 'hills.json'), JSON.stringify({ xmin: ce - size / 2, ymax: cn + size / 2, size, cell, n }));
}
console.log('done');
