// Loading screen: the markup is inline in index.html so it shows before the game code arrives. It tracks every
// texture and model through three's default loading manager (plus the plain fetches we register), and stays up
// until all of them have loaded and the shaders are compiled, so the game never appears with black textures.
import * as THREE from 'three';

const MAX_WAIT_MS = 90_000; // never trap the player: reveal the game after this even if something is still loading
const EXPECTED_ITEMS = 47; // items a full circuit load registers (measured), so the bar fills evenly from the start

// While loading, each loaded texture goes to the GPU in a task of its own, so they do not pile up into one long
// frame. finish() re-uploads any whose settings changed after that (e.g. colorSpace set after other awaits).
let uploader: THREE.WebGLRenderer | null = null;
const early: THREE.Texture[] = []; // loaded before the renderer existed (e.g. behind the home screen)
const uploadedAs = new WeakMap<THREE.Texture, string>();
const settings = (t: THREE.Texture) => [t.colorSpace, t.anisotropy, t.wrapS, t.wrapT, t.minFilter, t.magFilter, t.flipY,
  t.generateMipmaps, t.format, t.type, t.premultiplyAlpha, t.unpackAlignment].join();
const upload = (tex: THREE.Texture) => {
  if (!uploader) return;
  try { uploader.initTexture(tex); uploadedAs.set(tex, settings(tex)); } catch { /* uploaded on first draw instead */ }
};
const textureLoad = THREE.TextureLoader.prototype.load;
THREE.TextureLoader.prototype.load = function (url, onLoad, onProgress, onError) {
  return textureLoad.call(this, url, (tex) => {
    onLoad?.(tex);
    if (!loading.active) return; // after loading, three uploads on first draw as usual
    if (uploader) setTimeout(() => upload(tex), 0); else early.push(tex);
  }, onProgress, onError);
};
/** Yields to pending input and rendering without the 4 ms clamp nested timers get. */
const yieldTask = (): Promise<void> => {
  const s = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
  if (s?.yield) return s.yield();
  return new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0); });
};

const manager = THREE.DefaultLoadingManager;
const root = document.getElementById('loader');
const bar = root?.querySelector<HTMLElement>('.ld-fill');
const status = root?.querySelector<HTMLElement>('.ld-status');
let loaded = 0;
let total = 0;
let shown = 0;
let label = 'Loading';
let errorShown = false;

/** Every texture the scene's materials use, including shader uniforms. */
function sceneTextures(scene: THREE.Scene): Set<THREE.Texture> {
  const out = new Set<THREE.Texture>();
  const add = (v: unknown) => { if (v instanceof THREE.Texture && !(v instanceof THREE.FramebufferTexture) && !(v as { isRenderTargetTexture?: boolean }).isRenderTargetTexture) out.add(v); };
  scene.traverse((o) => {
    const m = (o as THREE.Mesh).material;
    for (const mat of Array.isArray(m) ? m : m ? [m] : []) {
      for (const v of Object.values(mat)) add(v);
      const u = (mat as THREE.ShaderMaterial).uniforms;
      if (u) for (const x of Object.values(u)) add(x?.value);
    }
  });
  return out;
}

function paint() {
  if (errorShown) return; // keep the failure message on screen
  // Items keep arriving as the scene builds, so the raw ratio can dip; the bar only ever moves forward.
  const frac = loaded / Math.max(total, EXPECTED_ITEMS);
  shown = Math.max(shown, Math.min(0.95, frac * 0.95));
  if (bar) bar.style.transform = `scaleX(${shown.toFixed(3)})`;
  if (status) status.textContent = `${label} · ${Math.round(shown * 100)}%`;
}

manager.onStart = (_url, l, t) => { loaded = l; total = t; paint(); };
manager.onProgress = (_url, l, t) => { loaded = l; total = t; paint(); };
manager.onError = (url) => console.warn('failed to load', url);

const idle = () => loaded >= total;

export const loading = {
  /** Textures loaded from now on are uploaded as they arrive (see TextureLoader above). */
  uploadWith(renderer: THREE.WebGLRenderer) {
    uploader = renderer;
    const next = () => { const tex = early.shift(); if (!tex) return; upload(tex); setTimeout(next, 0); };
    setTimeout(next, 0);
  },

  active: true,

  /** Share of the load done, 0-1 (as on the bar). */
  get progress() { return shown; },

  /** The step on screen now, e.g. 'Loading the circuit'. */
  get label() { return label; },

  step(text: string) { label = text; paint(); },

  /** Swaps the progress bar for a message, for when the game cannot start (see startupFailure.ts). */
  showError(text: string) {
    errorShown = true;
    root?.classList.add('ld-failed');
    root?.setAttribute('role', 'alert');
    if (status) status.textContent = text;
  },

  /** Counts a plain fetch or async step as a loading item, so the screen waits for it too. */
  track<T>(p: Promise<T>, id: string): Promise<T> {
    manager.itemStart(id);
    return p.finally(() => manager.itemEnd(id));
  },

  /**
   * Waits for every pending asset, compiles shaders, then renders warm-up frames (shadows, sky light and
   * near-ground detail settle) before fading the screen out, so the game never appears half-lit. warmUp runs
   * last, behind the screen (the graphics test).
   */
  async finish(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, render: () => void, prepare?: () => void,
    warmUp?: () => Promise<void>) {
    const start = performance.now();
    this.step('Loading textures');
    // Idle twice in a row, a moment apart, so assets requested by just-finished loads are counted too.
    for (let quiet = 0; quiet < 2 && performance.now() - start < MAX_WAIT_MS;) {
      await new Promise((r) => setTimeout(r, 150));
      quiet = idle() ? quiet + 1 : 0;
    }
    this.step('Preparing the track');
    prepare?.(); // build anything drawn on demand (e.g. ground detail) so its shaders compile below too
    try {
      await Promise.race([renderer.compileAsync(scene, camera), new Promise((r) => setTimeout(r, 20_000))]);
    } catch (e) { console.warn('shader precompile failed', e); }
    // GPU texture uploads one task at a time, so a key press never waits for all of them in a single frame.
    for (const tex of sceneTextures(scene)) {
      const was = uploadedAs.get(tex);
      if (was !== undefined && was !== settings(tex)) tex.needsUpdate = true; // settings changed after the early upload
      if (tex.version === 0 || (renderer.properties.get(tex) as { __version?: number }).__version === tex.version) continue; // no image yet, or up to date
      try { renderer.initTexture(tex); } catch { /* uploaded on first draw instead */ }
      await yieldTask();
    }
    // A few real frames behind the screen: the game loop keeps rendering, this just waits for them.
    for (let k = 0; k < 8; k++) await new Promise((r) => requestAnimationFrame(r));
    if (warmUp) {
      this.step('Matching graphics to your computer');
      try { await warmUp(); } catch (e) { console.warn('graphics warm-up failed', e); }
    }
    render();
    shown = 1;
    if (bar) bar.style.transform = 'scaleX(1)';
    if (status) status.textContent = 'Ready';
    this.active = false;
    root?.classList.add('ld-done');
    setTimeout(() => root?.remove(), 700);
  },
};
