import { describe, expect, it } from 'vitest';
import { RemoteFeed } from './feed';

describe('direct-link clock mapping', () => {
  it('puts a sender whose clock is 300 ms off onto our clock, by the fastest arrival', () => {
    const f = new RemoteFeed();
    const mapped: number[] = [];
    for (let i = 0; i < 120; i++) {
      const event = 10_000 + i * 16.7; // when the car was at that position, on our clock
      const arrival = event + 15 + (i % 7) * 4; // 15 ms path plus jitter
      mapped.push(f.mapDirect(event + 300, arrival) - event); // stamped by a clock 300 ms fast
    }
    const late = mapped.slice(60);
    expect(Math.max(...late)).toBeLessThan(25); // within the path delay, not 300 ms out
    expect(Math.min(...late)).toBeGreaterThan(5);
    // Frame-to-frame timing is kept: consecutive mapped stamps stay 16.7 ms apart (no jitter added).
    expect(Math.abs((late[10] - late[9]))).toBeLessThan(1.5);
  });
});

describe('path choice', () => {
  const snap = (t: number) => ({
    t, pos: { x: t * 0.08, y: 0, z: 0 }, rot: { x: 0, y: 0, z: 0, w: 1 }, vel: { x: 80, y: 0, z: 0 }, steer: 0, throttle: 1, brake: 0,
    rpm: 0, gear: 7, s: 0, lap: 0, wheels: [], aeroBlend: 0, flags: 0, acc: { x: 0, y: 0, z: 0 }, angVel: { x: 0, y: 0, z: 0 },
  });

  it('stays on the direct link through a short hiccup instead of falling back to the stale server copy', async () => {
    const f = new RemoteFeed();
    for (let t = 0; t < 1000; t += 16) f.take('server', snap(t)); // server relayed until the link came up
    for (let t = 1000; t < 2000; t += 16) f.take('direct', snap(t)); // then direct only
    expect(f.source).toBe('direct');
    await new Promise((r) => setTimeout(r, 400)); // a 400 ms hiccup on the direct link
    expect(f.source).toBe('direct'); // its data is still far newer than the server copy
    expect(f.switches).toBe(1); // server -> direct once, never back
  });

  it('keeps a long outage on the last direct update until the server copy is actually newer', () => {
    const f = new RemoteFeed(() => 0);
    for (let t = 0; t < 1000; t += 16) f.take('server', snap(t));
    for (let t = 1000; t < 2000; t += 16) f.take('direct', snap(t));
    expect(f.source).toBe('direct'); // the link is now silent; no clock passes in this feed
    f.take('server', snap(1500)); // the server resumes relaying, but with older data
    expect(f.source).toBe('direct');
    f.take('server', snap(2100)); // newer than anything direct sent
    expect(f.source).toBe('server');
    expect(f.switches).toBe(2);
  });
});
