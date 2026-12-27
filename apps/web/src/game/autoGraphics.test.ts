import { describe, expect, it } from 'vitest';
import { TierGovernor, judgeFrames } from './autoGraphics';
import { gpuClass, graphicsTier, presetFor, strongGpu, tierAbove, tierBelow, type AAMode, type GpuClass } from './graphics';

const top = { aa: 'msaa4' as AAMode, groundDetail: true, effects: true, shadowRes: 2048, stands: true, scale: 2 };

describe('GPU classes', () => {
  const cases: [string, GpuClass, boolean][] = [
    ['ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Max, Unspecified Version)', 'apple_pro', true],
    ['ANGLE (Apple, ANGLE Metal Renderer: Apple M2 Pro, Unspecified Version)', 'apple_pro', true],
    ['ANGLE (Apple, ANGLE Metal Renderer: Apple M1 Ultra, Unspecified Version)', 'apple_pro', true],
    ['ANGLE (Apple, ANGLE Metal Renderer: Apple M4, Unspecified Version)', 'apple_base', false],
    ['Apple GPU', 'apple_masked', false],
    ['ANGLE (NVIDIA, NVIDIA GeForce RTX 3070 (0x00002484) Direct3D11 vs_5_0 ps_5_0, D3D11)', 'nvidia_rtx', true],
    ['ANGLE (NVIDIA, NVIDIA GeForce GTX 1660 SUPER Direct3D11 vs_5_0 ps_5_0, D3D11)', 'nvidia_gtx16', true],
    ['ANGLE (NVIDIA, NVIDIA GeForce GTX 1060 6GB Direct3D11 vs_5_0 ps_5_0, D3D11)', 'nvidia_older', false],
    ['ANGLE (AMD, AMD Radeon RX 6700 XT Direct3D11 vs_5_0 ps_5_0, D3D11)', 'amd_discrete', true],
    ['AMD Radeon Pro 5500M OpenGL Engine', 'amd_discrete', true],
    ['ANGLE (AMD, AMD Radeon(TM) Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)', 'amd_integrated', false],
    ['ANGLE (AMD, AMD Radeon(TM) RX Vega 10 Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)', 'amd_integrated', false],
    ['ANGLE (AMD, Radeon RX Vega 56 Direct3D11 vs_5_0 ps_5_0, D3D11)', 'amd_discrete', true],
    ['ANGLE (Intel, Intel(R) Arc(TM) A770 Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)', 'intel_arc', true],
    ['ANGLE (Intel, Intel(R) Arc(TM) Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)', 'intel_integrated', false],
    ['ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0, D3D11)', 'intel_integrated', false],
    ['ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11 vs_5_0 ps_5_0, D3D11)', 'software', false],
    ['ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)', 'software', false],
    ['llvmpipe (LLVM 15.0.7, 256 bits)', 'software', false],
    ['WebKit WebGL', 'other', false],
  ];
  it.each(cases)('%s', (name, cls, strong) => {
    expect(gpuClass(name)).toBe(cls);
    expect(strongGpu(cls)).toBe(strong);
  });
});

describe('loading test', () => {
  const frames = (ms: number, n: number) => Array(n).fill(ms) as number[];
  it('passes a steady 30+ fps and fails below it', () => {
    expect(judgeFrames(frames(30, 33)).pass).toBe(true); // ~33 fps
    expect(judgeFrames(frames(36, 28)).pass).toBe(false); // ~28 fps
  });
  it('fails a good average with too many slow frames', () => {
    const r = judgeFrames([...frames(16, 40), ...frames(60, 6)]); // ~37 fps, 13% over 40 ms
    expect(r.fps).toBeGreaterThan(30);
    expect(r.pass).toBe(false);
    expect(judgeFrames([...frames(20, 40), ...frames(45, 3)]).pass).toBe(true); // 7% slow frames is fine
  });
  it('fails an empty run', () => { expect(judgeFrames([]).pass).toBe(false); });
});

describe('tier steps', () => {
  it('skips High on Direct3D, where it matches Max', () => {
    expect(tierBelow(4)).toBe(3);
    expect(tierBelow(4, true)).toBe(2);
    expect(tierAbove(2, true)).toBe(4);
    expect(tierBelow(0)).toBe(0);
    expect(tierAbove(4)).toBe(4);
  });
});

describe('tier governor', () => {
  const run = (g: TierGovernor, fps: number, n: number) => { const out = []; for (let i = 0; i < n; i++) out.push(g.sample(fps)); return out.filter(Boolean); };
  it('steps down after 3 s under 24, and never up again that session', () => {
    const g = new TierGovernor(4);
    expect(run(g, 26, 10)).toEqual([]); // under the 30 pass bar but above the floor: holds
    expect(run(g, 20, 3)).toEqual([{ tier: 3, from: 4 }]);
    expect(g.lowered).toBe(true);
    expect(run(g, 120, 60)).toEqual([]);
  });
  it('steps down past High on Direct3D', () => {
    expect(run(new TierGovernor(4, true), 20, 3)).toEqual([{ tier: 2, from: 4 }]);
  });
  it('steps up once, after 20 s at 55+', () => {
    const g = new TierGovernor(2);
    expect(run(g, 60, 19)).toEqual([]);
    expect(g.sample(60)).toEqual({ tier: 3, from: 2 });
    expect(run(g, 60, 60)).toEqual([]);
  });
  it('a single slow second is not enough', () => {
    const g = new TierGovernor(3);
    for (let i = 0; i < 10; i++) { expect(g.sample(20)).toBeNull(); expect(g.sample(20)).toBeNull(); expect(g.sample(35)).toBeNull(); }
  });
  it('idle time resets the counts, including the hopeless one', () => {
    const g = new TierGovernor(2);
    g.sample(20); g.sample(20); g.idle();
    expect(g.sample(20)).toBeNull();
    const z = new TierGovernor(0);
    run(z, 10, 4); z.idle();
    expect(z.sample(10)).toBeNull();
  });
  it('at Super low and under 15 fps for 5 s it gives up once, with tips', () => {
    const g = new TierGovernor(1);
    expect(run(g, 10, 3)).toEqual([{ tier: 0, from: 1 }]);
    expect(run(g, 10, 7)).toEqual(['hopeless']);
    expect(run(g, 10, 30)).toEqual([]);
  });
});

describe('graphics tiers', () => {
  it('labels tiers by the lowest thing switched on', () => {
    expect(graphicsTier(top, 2, 2)).toBe(4);
    expect(graphicsTier({ ...top, aa: 'smaa' }, 2, 2)).toBe(3);
    expect(graphicsTier({ ...top, groundDetail: false }, 2, 2)).toBe(2);
    expect(graphicsTier({ ...top, effects: false }, 2, 2)).toBe(1);
    expect(graphicsTier(top, 0.75, 2)).toBe(0);
  });
  it('each preset lands on its own tier', () => {
    for (const full of [1, 1.25, 2]) for (let t = 0; t < 5; t++) {
      const p = presetFor(t, full);
      // On a 1x screen High and Max differ only by MSAA, Medium by grass.
      expect(graphicsTier(p, p.scale, full)).toBe(t);
    }
    const max = presetFor(4, 1, true);
    expect(max.aa).toBe('smaa');
    expect(graphicsTier(max, max.scale, 1, true)).toBe(4);
  });
});
