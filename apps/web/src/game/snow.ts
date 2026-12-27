// Snow on the home screen in the winter holidays: it falls behind the menu and piles up along its top.
const COL = 3; // px per pile column
/** The menu pieces snow settles on; the highest one at each x catches it. */
const LEDGES = '.home-tab, .home-drivers, .home-live, .home-signin, .home-me, .home-github, .home-langdd', PHONE_LEDGES = '.home-tab';

/** Starts the snow in `host`; returns a function that stops and removes it. Nothing for people who ask for less motion. */
export function startSnow(host: HTMLElement): () => void {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return () => {};
  const canvas = document.createElement('canvas');
  canvas.className = 'home-snow';
  canvas.setAttribute('aria-hidden', 'true');
  const c = canvas.getContext('2d');
  if (!c) return () => {};
  host.append(canvas);
  let w = 0, h = 0, raf = 0, last = performance.now(), measured = 0;
  // z 0..1: near flakes are bigger, faster and brighter. Those behind fall past the menu, the rest land on it.
  let flakes: { x: number; y: number; z: number; sway: number; behind: boolean }[] = [];
  let ledge = new Float32Array(0), pile = new Float32Array(0), cap = new Float32Array(0); // per column: top edge (0 = none), depth, deepest

  const measure = () => {
    ledge.fill(0);
    for (const e of host.querySelectorAll<HTMLElement>(w <= 640 ? PHONE_LEDGES : LEDGES)) {
      const r = e.getBoundingClientRect();
      if (!r.width) continue;
      // Two columns wider, so the small gaps between pieces are bridged.
      for (let i = Math.max(0, Math.floor(r.left / COL) - 1); i <= Math.min(ledge.length - 1, Math.ceil(r.right / COL)); i++) {
        if (!ledge[i] || r.top < ledge[i]) ledge[i] = r.top;
      }
    }
  };
  const fit = () => {
    const dpr = Math.min(2, devicePixelRatio || 1);
    w = innerWidth;
    h = innerHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    flakes = Array.from({ length: Math.min(170, Math.round((w * h) / 7000)) },
      () => ({ x: Math.random() * w, y: Math.random() * h, z: Math.random() ** 2, sway: Math.random() * 6.28, behind: Math.random() < 0.4 }));
    const n = Math.ceil(w / COL) + 1, deep = w < 640 ? 7 : 15;
    if (n !== pile.length) {
      ledge = new Float32Array(n);
      pile = new Float32Array(n).fill(1.5);
      cap = Float32Array.from({ length: n }, (_, i) => deep * (0.75 + 0.2 * Math.sin(i * 0.05) + 0.12 * Math.sin(i * 0.13 + 2)));
    }
    measure();
  };
  const land = (col: number, size: number) => {
    for (let d = -5; d <= 5; d++) {
      const i = col + d;
      if (ledge[i] && Math.abs(ledge[i] - ledge[col]) < 2) pile[i] += size * Math.exp((-d * d) / 7) * Math.max(0, 1 - pile[i] / cap[i]);
    }
  };
  const drawPile = () => {
    c.globalAlpha = 1;
    for (let a = 0; a < ledge.length; a++) {
      if (!ledge[a]) continue;
      let b = a;
      while (b + 1 < ledge.length && ledge[b + 1] && Math.abs(ledge[b + 1] - ledge[a]) < 2) b++;
      const y = ledge[a] + 1.5;
      const top = (i: number) => y - pile[i] * Math.min(1, Math.sqrt((Math.min(i - a, b - i) + 0.3) / 5)); // rounded ends
      const g = c.createLinearGradient(0, y - 16, 0, y);
      g.addColorStop(0, '#ffffff');
      g.addColorStop(1, '#c9d9ea');
      c.fillStyle = g;
      c.beginPath();
      c.moveTo(a * COL, y);
      for (let i = a; i < b; i++) c.quadraticCurveTo(i * COL, top(i), (i + 0.5) * COL, (top(i) + top(i + 1)) / 2);
      c.lineTo(b * COL, y);
      c.fill();
      a = b;
    }
  };
  const draw = (now: number) => {
    raf = requestAnimationFrame(draw);
    const dt = Math.min(0.05, (now - last) / 1000); // a hidden tab resumes without a jump
    last = now;
    if (now - measured > 300) { measured = now; measure(); } // the row changes width as counts load
    c.clearRect(0, 0, w, h);
    c.fillStyle = '#fff';
    for (const f of flakes) {
      const was = f.y;
      f.y += (26 + 64 * f.z) * dt;
      f.x += (Math.sin(now / 1600 + f.sway) * 12 + 8 * f.z) * dt;
      if (f.x > w + 4) f.x = -4;
      const col = Math.round(f.x / COL);
      const at = f.behind || !ledge[col] ? Infinity : ledge[col] - pile[col];
      if (was < at && f.y >= at) { land(col, 0.9 + 1.6 * f.z); f.y = h + 9; }
      if (f.y > h + 4) { f.y = -4 - Math.random() * 20; f.x = Math.random() * w; continue; }
      c.globalAlpha = 0.3 + 0.55 * f.z;
      c.beginPath();
      c.arc(f.x, f.y, 0.9 + 2 * f.z, 0, 6.283);
      c.fill();
    }
    // Slumps slowly into smooth drifts.
    for (let i = 1; i < pile.length - 1; i++) if (ledge[i - 1] && ledge[i + 1]) pile[i] += (pile[i - 1] + pile[i + 1] - 2 * pile[i]) * Math.min(0.2, dt * 1.2);
    drawPile();
  };
  fit();
  window.addEventListener('resize', fit);
  host.addEventListener('scroll', measure, { passive: true });
  raf = requestAnimationFrame(draw);
  return () => {
    cancelAnimationFrame(raf);
    window.removeEventListener('resize', fit);
    host.removeEventListener('scroll', measure);
    canvas.remove();
  };
}
