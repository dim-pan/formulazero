import { describe, expect, it } from 'vitest';
import { fetchBytes, fetchRetry, LoadError } from './fetchRetry';

const noWait = { sleep: async () => {} };
const ok = (text: string, status = 200) => new Response(text, { status });

describe('asset downloads with retry', () => {
  it('retries network errors and 5xx, then succeeds', async () => {
    const answers: (() => Promise<Response>)[] = [
      () => Promise.reject(new TypeError('Failed to fetch')),
      () => Promise.resolve(ok('busy', 503)),
      () => Promise.resolve(ok('hello')),
    ];
    let calls = 0;
    const r = await fetchRetry('/a', { ...noWait, fetch: () => answers[calls++]() });
    expect(calls).toBe(3);
    expect(new TextDecoder().decode(r.body)).toBe('hello');
  });

  it('takes a 404 as final and fetchBytes refuses it', async () => {
    let calls = 0;
    const get = async () => { calls++; return ok('nope', 404); };
    expect((await fetchRetry('/a', { ...noWait, fetch: get })).status).toBe(404);
    expect(calls).toBe(1);
    await expect(fetchBytes('/a', { ...noWait, fetch: get })).rejects.toMatchObject({ status: 404, url: '/a' });
  });

  it('cancels a stalled body and reports the last attempt', async () => {
    let calls = 0;
    const stall = async (_u: string | URL | Request, init?: RequestInit) => {
      calls++;
      const body = new ReadableStream<Uint8Array>({
        start(c) { c.enqueue(new Uint8Array(5)); init!.signal!.addEventListener('abort', () => c.error(new Error('aborted'))); },
      });
      return new Response(body, { status: 200 });
    };
    const err = await fetchRetry('/big', { ...noWait, delays: [0, 0], idleMs: 20, fetch: stall }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LoadError);
    expect(err).toMatchObject({ url: '/big', attempt: 3, status: 200, bytes: 5 });
    expect((err as Error).message).toMatch(/stalled/);
    expect(calls).toBe(3);
  });
});
