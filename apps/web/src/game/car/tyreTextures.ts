// Procedural tyre and wheel-cover detail, drawn once on canvases at load: no extra draws, a few texture
// fetches on the wheel pixels only. Tread maps use u around the tyre and v as lateral arc length (see tyreUv).
import * as THREE from 'three';

let seed = 91;
const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d', { willReadFrequently: true })!];
}

function texture(c: HTMLCanvasElement, srgb: boolean, wrapU: boolean): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = wrapU ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.wrapT = THREE.ClampToEdgeWrapping;
  t.anisotropy = 8;
  return t;
}

/** Normal map from a greyscale height canvas (red channel), wrapping in x if asked. */
function normalFromHeight(src: CanvasRenderingContext2D, w: number, h: number, strength: number, wrapX: boolean): HTMLCanvasElement {
  const H = src.getImageData(0, 0, w, h).data;
  const [c, g] = canvas(w, h);
  const img = g.createImageData(w, h);
  const at = (x: number, y: number) => {
    x = wrapX ? (x + w) % w : Math.min(w - 1, Math.max(0, x));
    y = Math.min(h - 1, Math.max(0, y));
    return H[(y * w + x) * 4] / 255;
  };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const dx = (at(x + 1, y) - at(x - 1, y)) * strength, dy = (at(x, y + 1) - at(x, y - 1)) * strength;
    const l = Math.hypot(dx, dy, 1), i = (y * w + x) * 4;
    // Canvas y runs down, texture v up: flip the y slope.
    img.data[i] = 128 + (-dx / l) * 127; img.data[i + 1] = 128 + (dy / l) * 127; img.data[i + 2] = 128 + (1 / l) * 127; img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return c;
}

/** Text along an arc, letter tops pointing outward, reading clockwise, centred on angle a (rad, canvas frame). */
function arcText(g: CanvasRenderingContext2D, text: string, r: number, a: number, px: number, weight = 700, spacing = 1.08) {
  g.save();
  g.font = `${weight} ${px}px "Arial Black", Arial, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const widths = [...text].map((ch) => g.measureText(ch).width * spacing);
  const total = widths.reduce((s, x) => s + x, 0);
  let ang = a - total / r / 2;
  [...text].forEach((ch, k) => {
    const da = widths[k] / r;
    g.save();
    g.rotate(ang + da / 2);
    g.translate(0, -r);
    g.fillText(ch, 0, 0);
    g.restore();
    ang += da;
  });
  g.restore();
}

/** Sidewall disc (RingGeometry UVs): compound graphics, moulded lettering, bead ribs, dust and rubber pickup. */
export function sidewallMaterial(compound: number, outer: number, inner: number): THREE.MeshStandardMaterial {
  const n = 1024, R = n / 2;
  const px = (m: number) => (R * m) / outer;
  const col = `#${compound.toString(16).padStart(6, '0')}`;
  // Three layers in the same polar frame: colour, height (moulding) and roughness.
  const [cc, gc] = canvas(n, n), [, gh] = canvas(n, n), [rc, gr] = canvas(n, n);
  for (const [g, fill] of [[gc, '#161617'], [gh, '#404040'], [gr, '#8a8a8a']] as const) {
    g.fillStyle = fill; g.fillRect(0, 0, n, n); g.translate(R, R);
  }
  const ring = (g: CanvasRenderingContext2D, r0: number, r1: number, style: string) => {
    g.beginPath(); g.arc(0, 0, px(r1), 0, Math.PI * 2); g.arc(0, 0, px(r0), 0, Math.PI * 2, true); g.fillStyle = style; g.fill();
  };
  // Bead and rim protector: concentric moulded ribs.
  for (let k = 0; k < 7; k++) {
    const r = inner + 0.002 + k * 0.0016;
    ring(gh, r, r + 0.0007, k % 2 ? '#585858' : '#4c4c4c');
  }
  ring(gh, inner + 0.014, inner + 0.017, '#6a6a6a'); // raised rim line
  ring(gr, inner, inner + 0.016, '#6e6e6e'); // smoother, shinier bead
  // Fine radial striations (the mould's velvet finish).
  gh.globalAlpha = 0.18;
  for (let k = 0; k < 720; k++) {
    const a = (k / 720) * Math.PI * 2;
    gh.strokeStyle = k % 2 ? '#4a4a4a' : '#363636';
    gh.lineWidth = 1;
    gh.beginPath(); gh.moveTo(Math.cos(a) * px(inner + 0.02), Math.sin(a) * px(inner + 0.02)); gh.lineTo(Math.cos(a) * px(outer - 0.004), Math.sin(a) * px(outer - 0.004)); gh.stroke();
  }
  gh.globalAlpha = 1;

  // Compound graphics: chequered blocks and dashed arcs, painted (smooth, slightly raised ink).
  const paint = (draw: (g: CanvasRenderingContext2D) => void) => {
    gc.fillStyle = gc.strokeStyle = col; draw(gc);
    gr.fillStyle = gr.strokeStyle = '#5a5a5a'; draw(gr);
    gh.fillStyle = gh.strokeStyle = '#484848'; draw(gh);
  };
  for (const start of [0.35, 0.35 + Math.PI]) {
    for (let k = 0; k < 7; k++) for (let row = 0; row < 2; row++) {
      if ((k + row) % 2) continue;
      const a0 = start + k * 0.055, r0 = px(0.268 + row * 0.018);
      paint((g) => { g.beginPath(); g.arc(0, 0, r0, a0, a0 + 0.05); g.arc(0, 0, r0 + px(0.016), a0 + 0.05, a0, true); g.closePath(); g.fill(); });
    }
  }
  for (const start of [0.95, 0.95 + Math.PI]) {
    for (let k = 0; k < 14; k++) {
      paint((g) => { g.lineWidth = px(0.008); g.beginPath(); g.arc(0, 0, px(0.283), start + k * 0.12, start + k * 0.12 + (k % 3 === 0 ? 0.03 : 0.08)); g.stroke(); });
    }
  }
  paint((g) => { g.lineWidth = px(0.003); g.beginPath(); g.arc(0, 0, px(0.257), 0, Math.PI * 2); g.stroke(); });

  // Moulded lettering (generic, unbranded): raised in the height map, glossier than the matte sidewall.
  const word = (text: string, r: number, a: number, size: number, painted: boolean) => {
    gh.fillStyle = '#9a9a9a'; gh.shadowColor = '#9a9a9a'; gh.shadowBlur = 2; arcText(gh, text, px(r), a, px(size)); gh.shadowBlur = 0;
    gr.fillStyle = '#4c4c4c'; arcText(gr, text, px(r), a, px(size));
    gc.fillStyle = painted ? '#8e8e8a' : '#1b1b1c'; arcText(gc, text, px(r), a, px(size));
  };
  for (const a of [0, Math.PI]) {
    word('SLICK', 0.318, a - Math.PI / 2, 0.02, true);
    word('RACING ONLY', 0.323, a, 0.0085, false);
    word('305/720 R18', 0.323, a + 0.5, 0.0085, false);
    word('ROTATION >', 0.3, a + Math.PI / 2 + 0.25, 0.008, false);
    word('NOT FOR HIGHWAY USE', 0.323, a - 0.62, 0.0065, false);
  }
  word('DOT 4526 MX7', 0.3, 2.6, 0.0065, false);
  word('TWI', 0.33, 1.2, 0.006, false);

  // Wear: rubber pickup flung on the outer sidewall, brake dust toward the bead, scuffs.
  seed = 17;
  for (let k = 0; k < 260; k++) {
    const a = rand() * Math.PI * 2, r = outer - 0.002 - Math.pow(rand(), 2.6) * 0.03, s = px(0.0003 + rand() * rand() * 0.0009);
    const x = Math.cos(a) * px(r), y = Math.sin(a) * px(r);
    gc.fillStyle = `rgba(8,8,8,${0.5 + rand() * 0.5})`; gc.beginPath(); gc.arc(x, y, s, 0, 7); gc.fill();
    gh.fillStyle = 'rgba(110,110,110,0.7)'; gh.beginPath(); gh.arc(x, y, s, 0, 7); gh.fill();
    gr.fillStyle = '#d0d0d0'; gr.beginPath(); gr.arc(x, y, s, 0, 7); gr.fill();
  }
  const dust = gc.createRadialGradient(0, 0, px(inner), 0, 0, px(inner + 0.045));
  dust.addColorStop(0, 'rgba(70,58,46,0.55)'); dust.addColorStop(1, 'rgba(70,58,46,0)');
  gc.fillStyle = dust; gc.fillRect(-R, -R, n, n);
  for (let k = 0; k < 60; k++) {
    const a = rand() * Math.PI * 2, r = inner + 0.02 + rand() * 0.08, len = 0.01 + rand() * 0.04;
    gc.strokeStyle = `rgba(60,60,58,${0.15 + rand() * 0.2})`; gc.lineWidth = px(0.0015 + rand() * 0.003);
    gc.beginPath(); gc.arc(0, 0, px(r), a, a + len / r); gc.stroke();
    gr.strokeStyle = '#b0b0b0'; gr.lineWidth = gc.lineWidth; gr.beginPath(); gr.arc(0, 0, px(r), a, a + len / r); gr.stroke();
  }

  return new THREE.MeshStandardMaterial({
    map: texture(cc, true, false),
    normalMap: texture(normalFromHeight(gh, n, n, 4, false), false, false),
    normalScale: new THREE.Vector2(1, 1),
    roughnessMap: texture(rc, false, false),
    roughness: 1,
    polygonOffset: true, polygonOffsetFactor: -2,
  });
}

/** Rewrites a lathe tyre's v to lateral arc length: v = 0.5 + s / span, s from the tread centre (m). */
export function tyreUv(geo: THREE.BufferGeometry, profile: THREE.Vector2[], segments: number, span: number) {
  const arc = [0];
  for (let k = 1; k < profile.length; k++) arc.push(arc[k - 1] + profile[k].distanceTo(profile[k - 1]));
  const mid = (arc[0] + arc[arc.length - 1]) / 2;
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i <= segments; i++) for (let k = 0; k < profile.length; k++) {
    const idx = i * profile.length + k;
    uv.setXY(idx, i / segments, 0.5 + (arc[k] - mid) / span);
  }
  uv.needsUpdate = true;
}

/**
 * Used slick: scrubbed matte tread, graining ridges across the inner half, marbles and pickup on the shoulders,
 * glossier shoulders. halfTread is the flat tread's half-width (m); span the v range in metres.
 */
export function treadMaterial(halfTread: number, span: number, circumference: number): THREE.MeshStandardMaterial {
  const W = 2048, H = 512;
  const [cc, gc] = canvas(W, H), [, gh] = canvas(W, H), [rc, gr] = canvas(W, H);
  const yOf = (s: number) => (0.5 - s / span) * H; // canvas y for lateral position s (m)
  const xOf = (m: number) => (m / circumference) * W;
  const band = (g: CanvasRenderingContext2D, s0: number, s1: number, style: string | CanvasGradient) => {
    g.fillStyle = style; g.fillRect(0, Math.min(yOf(s0), yOf(s1)), W, Math.abs(yOf(s1) - yOf(s0)));
  };
  gc.fillStyle = '#121213'; gc.fillRect(0, 0, W, H);
  gh.fillStyle = '#808080'; gh.fillRect(0, 0, W, H);
  gr.fillStyle = '#7a7a7a'; gr.fillRect(0, 0, W, H);
  // Tread: lighter, greyer, rougher where it has been scrubbed; darker toward the shoulders.
  const g0 = gc.createLinearGradient(0, yOf(-halfTread), 0, yOf(halfTread));
  g0.addColorStop(0, '#141415'); g0.addColorStop(0.15, '#1c1c1d'); g0.addColorStop(0.55, '#202020'); g0.addColorStop(0.85, '#1b1b1c'); g0.addColorStop(1, '#141415');
  band(gc, -halfTread, halfTread, g0);
  band(gr, -halfTread, halfTread, '#c4c4c4');
  // Fine speckle and short circumferential scrub streaks.
  seed = 5;
  for (let k = 0; k < 14000; k++) {
    const x = rand() * W, s = (rand() * 2 - 1) * halfTread, y = yOf(s), l = 1 + rand() * 10;
    const v = 24 + rand() * 16;
    gc.fillStyle = `rgba(${v},${v},${v},0.3)`; gc.fillRect(x, y, l, 1);
  }
  // Fine rubber grain everywhere in the height map.
  for (let k = 0; k < 60000; k++) { const v = rand() < 0.5 ? 100 : 160; gh.fillStyle = `rgba(${v},${v},${v},0.25)`; gh.fillRect(rand() * W, rand() * H, 1, 1); }
  // Graining: short ridges across the tread (perpendicular to rolling), in patches on the inner half.
  for (let p = 0; p < 14; p++) {
    const cx = rand() * W, cs = -halfTread * (0.1 + rand() * 0.75), len = xOf(0.02 + rand() * 0.06);
    for (let k = 0; k < len / 3; k++) {
      // Ragged ridges: each a few short torn segments rather than one clean bar.
      const x = cx + k * 3 + rand() * 2, wid = halfTread * (0.1 + rand() * 0.3), c = cs + (rand() - 0.5) * 0.02;
      for (let q = 0; q < 3; q++) {
        if (rand() < 0.35) continue;
        const a = c - wid / 2 + (q / 3) * wid, b = a + (wid / 3) * (0.5 + rand() * 0.5);
        const y0 = yOf(b), y1 = yOf(a), xx = (x + (rand() - 0.5) * 2) % W;
        gh.fillStyle = 'rgba(150,150,150,0.3)'; gh.fillRect(xx, y0, 1, y1 - y0);
        gc.fillStyle = 'rgba(36,36,36,0.18)'; gc.fillRect(xx, y0, 1, y1 - y0);
        gr.fillStyle = 'rgba(235,235,235,0.35)'; gr.fillRect(xx, y0, 1, y1 - y0);
      }
    }
  }
  // Marbles and pickup: blobs on and just past both tread edges, denser outside.
  const blob = (x: number, y: number, r: number) => {
    for (const xx of [x, x - W, x + W]) {
      gc.fillStyle = `rgba(10,10,10,${0.7 + rand() * 0.3})`; gc.beginPath(); gc.ellipse(xx, y, r * 1.4, r, 0, 0, 7); gc.fill();
      gh.fillStyle = 'rgba(165,165,165,0.6)'; gh.beginPath(); gh.ellipse(xx, y, r * 1.4, r, 0, 0, 7); gh.fill();
      gr.fillStyle = '#f0f0f0'; gr.beginPath(); gr.ellipse(xx, y, r * 1.4, r, 0, 0, 7); gr.fill();
    }
  };
  for (const side of [-1, 1]) {
    for (let k = 0; k < 700; k++) {
      const s = side * (halfTread - 0.01 + Math.pow(rand(), 1.6) * 0.05);
      blob(rand() * W, yOf(s), 0.4 + rand() * rand() * 1.3);
    }
  }
  const normal = normalFromHeight(gh, W, H, 2, true);
  const map = texture(cc, true, true);
  // Standard, not physical: the roughness map carries the sheen, and the clearcoat lobe cost more than it showed.
  return new THREE.MeshStandardMaterial({
    color: 0xffffff, map, roughnessMap: texture(rc, false, true), roughness: 0.95, metalness: 0,
    normalMap: texture(normal, false, true), normalScale: new THREE.Vector2(0.9, 0.9),
  });
}

/** Wheel cover face (lathe, v rewritten to radius / rimR): satin carbon, machined lip, fasteners, brake dust. */
export function coverMaterial(rimR: number): THREE.MeshPhysicalMaterial {
  const W = 1024, H = 256; // x around, y radius (top = rim edge after the flip)
  const [cc, gc] = canvas(W, H), [, gh] = canvas(W, H), [mc, gm] = canvas(W, H);
  const yOf = (r: number) => (1 - r / rimR) * H;
  gc.fillStyle = '#0d0e10'; gc.fillRect(0, 0, W, H);
  gh.fillStyle = '#808080'; gh.fillRect(0, 0, W, H);
  // Roughness in green, metalness in blue (one texture for both maps).
  gm.fillStyle = 'rgb(0,70,60)'; gm.fillRect(0, 0, W, H);
  const band = (g: CanvasRenderingContext2D, r0: number, r1: number, style: string) => { g.fillStyle = style; g.fillRect(0, yOf(r1), W, yOf(r0) - yOf(r1)); };
  // Machined outer lip in bare aluminium with lathe grooves.
  band(gc, rimR - 0.014, rimR, '#6d7076');
  band(gm, rimR - 0.014, rimR, 'rgb(0,90,255)');
  for (let r = rimR - 0.014; r < rimR; r += 0.0009) band(gh, r, r + 0.00045, '#8c8c8c');
  band(gh, rimR - 0.0155, rimR - 0.014, '#5a5a5a'); // groove between cover and lip
  // Two moulded rings on the dish.
  for (const r of [0.13, 0.175]) { band(gh, r, r + 0.003, '#9a9a9a'); band(gm, r, r + 0.003, 'rgb(0,45,90)'); }
  // Fasteners around the outer edge: hex-ish heads.
  for (let k = 0; k < 12; k++) {
    const x = ((k + 0.5) / 12) * W, y = yOf(rimR - 0.024), s = 5;
    gc.fillStyle = '#4a4d52'; gc.beginPath(); gc.arc(x, y, s, 0, 7); gc.fill();
    gh.fillStyle = '#c0c0c0'; gh.beginPath(); gh.arc(x, y, s, 0, 7); gh.fill();
    gh.fillStyle = '#707070'; gh.fillRect(x - 2, y - 1, 4, 2);
    gm.fillStyle = 'rgb(0,80,255)'; gm.beginPath(); gm.arc(x, y, s, 0, 7); gm.fill();
  }
  // Valve near the lip.
  gc.fillStyle = '#8a8d92'; gc.fillRect(W * 0.31, yOf(rimR - 0.03), 6, 10);
  gm.fillStyle = 'rgb(0,60,255)'; gm.fillRect(W * 0.31, yOf(rimR - 0.03), 6, 10);
  // Brake dust: browner and rougher toward the rim, in uneven streaks around.
  seed = 3;
  for (let k = 0; k < 400; k++) {
    const x = rand() * W, r = rimR - 0.002 - Math.pow(rand(), 1.5) * 0.09, l = 6 + rand() * 60;
    gc.fillStyle = `rgba(78,64,50,${0.04 + rand() * 0.08})`; gc.fillRect(x, yOf(r), l, 2 + rand() * 4);
    gm.fillStyle = 'rgba(0,140,0,0.15)'; gm.fillRect(x, yOf(r), l, 2 + rand() * 4);
  }
  const rm = texture(mc, false, true);
  return new THREE.MeshPhysicalMaterial({
    color: 0xffffff, map: texture(cc, true, true), roughness: 1, metalness: 1, roughnessMap: rm, metalnessMap: rm,
    normalMap: texture(normalFromHeight(gh, W, H, 3, true), false, true),
    clearcoat: 1, clearcoatRoughness: 0.08, side: THREE.DoubleSide,
  });
}

/** Lathe v = radius / rimR for the cover. */
export function coverUv(geo: THREE.BufferGeometry, profile: THREE.Vector2[], segments: number, rimR: number) {
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i <= segments; i++) for (let k = 0; k < profile.length; k++) uv.setXY(i * profile.length + k, i / segments, profile[k].x / rimR);
  uv.needsUpdate = true;
}
