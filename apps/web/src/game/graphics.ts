import { isTouchDevice } from './touch';

const phone = () => { try { return isTouchDevice(); } catch { return false; } };

// Graphics options, saved per browser. URL switches override for benchmarks: ?msaa=0|2|4, ?dpr=1.5, ?ground=0|1, ?stands=0|1 (dev: ?gpu=).
export type AAMode = 'smaa' | 'msaa2' | 'msaa4';
// auto: picked by the frame-rate check, not the player, so it may keep stepping down.
export interface GraphicsOpts {
  aa: AAMode; scale: number | null; groundDetail: boolean;
  /** Bloom and lens flare passes. */ effects: boolean;
  /** Shadow map size per cascade. */ shadowRes: number;
  /** Grandstands, buildings and crowd. */ stands: boolean;
  auto: boolean;
}
const GFX_KEY = 'fs.graphics.v1';
const q = new URLSearchParams(globalThis.location?.search ?? '');
const saved: Partial<GraphicsOpts> = (() => { try { return JSON.parse(localStorage.getItem(GFX_KEY) ?? '{}'); } catch { return {}; } })();
export const graphics: GraphicsOpts = {
  aa: q.has('msaa') ? (q.get('msaa') === '0' ? 'smaa' : `msaa${q.get('msaa')}` as AAMode) : saved.aa ?? (phone() ? 'smaa' : 'msaa4'), // phones keep the cheaper post filter
  scale: q.has('dpr') ? Number(q.get('dpr')) : saved.scale ?? null,
  // 3D grass and loose stones near the camera (?ground=0 turns them off for benchmarks).
  groundDetail: q.has('ground') ? q.get('ground') !== '0' : saved.groundDetail ?? !phone(),
  effects: saved.effects ?? !phone(),
  shadowRes: saved.shadowRes ?? (phone() ? 1024 : 2048),
  stands: q.has('stands') ? q.get('stands') !== '0' : saved.stands ?? !phone(),
  // Anything set by hand (or in the URL) stays put; older saves predate the flag and were all by hand.
  auto: !['msaa', 'dpr', 'ground', 'stands'].some((k) => q.has(k)) && (saved.aa === undefined || saved.auto === true),
};
/** Settings the frame-rate check picked on an earlier visit. */
const savedAuto = saved.aa !== undefined && saved.auto === true;
/** Set once the renderer exists: MSAA breaks the depth read behind aerial perspective under Direct3D. */
export const gpu = { msaaBroken: false, d3d: false, name: '', cls: 'other' as GpuClass, startTier: null as number | null, source: 'manual' as TierSource };
/** Direct3D (ANGLE on Windows): its MSAA depth resolve comes back wrong and the lit world renders black. */
export function checkGpu(gl: WebGLRenderingContext | WebGL2RenderingContext) {
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  // Dev only: ?gpu=<renderer name> pretends to be another GPU, to test auto graphics.
  const name = (import.meta.env?.DEV && q.get('gpu')) || String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  gpu.name = name;
  gpu.d3d = /Direct3D|D3D1\d/i.test(name);
  gpu.msaaBroken = /Direct3D|D3D1\d/i.test(name) && !q.has('msaa');
  if (gpu.msaaBroken && graphics.aa !== 'smaa') graphics.aa = 'smaa';
}
export const saveGraphics = () => { try { localStorage.setItem(GFX_KEY, JSON.stringify(graphics)); } catch { /* storage unavailable */ } };
export const msaaSamples = (aa: AAMode) => (aa === 'msaa4' ? 4 : aa === 'msaa2' ? 2 : 0);

export const TIERS = ['Super low', 'Low', 'Medium', 'High', 'Max'] as const;
/** Overall quality for the HUD, 0 (super low) to 4 (max): the lowest of what is switched on. */
export function graphicsTier(g: Pick<GraphicsOpts, 'aa' | 'groundDetail' | 'effects' | 'shadowRes'>, scale: number, fullScale: number, msaaBroken = false): number {
  if (scale < 1) return 0;
  if (g.shadowRes < 2048 || !g.effects) return 1;
  if (!g.groundDetail) return 2;
  if ((g.aa !== 'msaa4' && !msaaBroken) || scale < fullScale) return 3;
  return 4;
}

/** Full resolution for this device: desktops cap at 2x, phones at 3x. */
export const fullScale = () => Math.min(globalThis.devicePixelRatio ?? 1, phone() ? 3 : 2);

export type Preset = Pick<GraphicsOpts, 'aa' | 'groundDetail' | 'effects' | 'shadowRes' | 'stands'> & { scale: number };
/** Settings for a tier (index into TIERS); graphicsTier of the result is that tier. */
export function presetFor(tier: number, full: number, msaaBroken = false): Preset {
  const msaa = (aa: AAMode): AAMode => (msaaBroken ? 'smaa' : aa);
  return [
    { aa: 'smaa', groundDetail: false, effects: false, shadowRes: 1024, stands: false, scale: 0.75 },
    { aa: 'smaa', groundDetail: false, effects: false, shadowRes: 1024, stands: false, scale: Math.min(full, 1) },
    { aa: 'smaa', groundDetail: false, effects: true, shadowRes: 2048, stands: true, scale: Math.min(full, 1.5) },
    { aa: msaa('msaa2'), groundDetail: true, effects: true, shadowRes: 2048, stands: true, scale: full },
    { aa: msaa('msaa4'), groundDetail: true, effects: true, shadowRes: 2048, stands: true, scale: full },
  ][tier] as Preset;
}

/** One tier down or up; on Direct3D High and Max are the same settings, so it skips High. */
export const tierBelow = (t: number, msaaBroken = false) => Math.max(0, t - (msaaBroken && t === 4 ? 2 : 1));
export const tierAbove = (t: number, msaaBroken = false) => Math.min(4, t + (msaaBroken && t === 2 ? 2 : 1));

/** GPU family from the WebGL renderer string, for the start tier and analytics. */
export type GpuClass =
  | 'software' | 'apple_pro' | 'apple_base' | 'apple_masked' | 'nvidia_rtx' | 'nvidia_gtx16' | 'nvidia_older'
  | 'amd_discrete' | 'amd_integrated' | 'intel_arc' | 'intel_integrated' | 'other';
export function gpuClass(name: string): GpuClass {
  if (/SwiftShader|llvmpipe|softpipe|Basic Render Driver/i.test(name)) return 'software';
  if (/Apple M\d+ (Pro|Max|Ultra)/i.test(name)) return 'apple_pro';
  if (/Apple M\d+/i.test(name)) return 'apple_base';
  if (/Apple GPU/i.test(name)) return 'apple_masked'; // Safari hides the chip
  if (/RTX/.test(name)) return 'nvidia_rtx';
  if (/GTX 16\d\d/.test(name)) return 'nvidia_gtx16';
  if (/NVIDIA|GeForce|Quadro/i.test(name)) return 'nvidia_older';
  if (/Vega \d{1,2} Graphics/i.test(name)) return 'amd_integrated'; // Ryzen APUs, despite "RX"
  if (/Radeon(\(TM\))? (RX|Pro)\b/i.test(name)) return 'amd_discrete';
  if (/AMD|Radeon/i.test(name)) return 'amd_integrated';
  if (/Intel.*\bArc\b(\(TM\))? [AB]\d{3}/i.test(name)) return 'intel_arc'; // model number: a discrete card
  if (/Intel/i.test(name)) return 'intel_integrated';
  return 'other'; // includes names masked by the browser, e.g. Brave
}
/** Strong discrete GPUs start at Max with no loading test; the driving check catches the rare miss. */
export const strongGpu = (cls: GpuClass) => ['apple_pro', 'nvidia_rtx', 'nvidia_gtx16', 'amd_discrete', 'intel_arc'].includes(cls);

export type TierSource = 'manual' | 'software' | 'saved' | 'strong' | 'test';
const AUTO_FOR_KEY = 'fs.graphics.autoFor';
/** The GPU and screen an auto tier was picked on; a saved tier only counts on the same pair. */
const deviceKey = () => `${gpu.name}|${globalThis.screen?.width}x${globalThis.screen?.height}@${fullScale()}`;
export const saveAutoTier = () => { saveGraphics(); try { localStorage.setItem(AUTO_FOR_KEY, deviceKey()); } catch { /* storage unavailable */ } };

/**
 * Desktop auto graphics: the saved tier on a return visit, Super low for software rendering, otherwise Max
 * (tested down while loading unless the GPU is strong). Call once checkGpu has run, before settings are read.
 */
export function pickStartTier(phone: boolean): TierSource {
  gpu.cls = gpuClass(gpu.name);
  if (phone || !graphics.auto) return (gpu.source = 'manual');
  const full = fullScale();
  let savedFor: string | null = null;
  try { savedFor = localStorage.getItem(AUTO_FOR_KEY); } catch { /* storage unavailable */ }
  const source: TierSource = gpu.cls === 'software' ? 'software'
    : savedAuto && savedFor === deviceKey() ? 'saved' : strongGpu(gpu.cls) ? 'strong' : 'test';
  const tier = source === 'software' ? 0 : source === 'saved' ? graphicsTier(graphics, graphics.scale ?? full, full, gpu.msaaBroken) : 4;
  Object.assign(graphics, presetFor(tier, full, gpu.msaaBroken));
  gpu.startTier = tier;
  return (gpu.source = source);
}
