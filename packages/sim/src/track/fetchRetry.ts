// Asset downloads that survive slow, lossy links: a stalled request is cancelled and retried instead of hanging.

export interface RetryOptions {
  /** Waits before each retry, ms; one attempt more than its length. */
  delays?: number[];
  /** Cancel when no bytes arrive for this long, ms (headers or body). */
  idleMs?: number;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

/** A download that failed on every attempt; carries what analytics needs to say which file and how. */
export class LoadError extends Error {
  constructor(message: string, readonly url: string, readonly attempt: number, readonly status: number | null, readonly bytes: number) {
    super(message);
    this.name = 'LoadError';
  }
}

const DELAYS = [1000, 3000, 8000];
const IDLE_MS = 15_000;
// Worth another try: the server or a proxy on the way may answer next time.
const retryable = (status: number) => status === 408 || status === 429 || status >= 500;

/**
 * Downloads `url` whole. Network errors, stalls and 5xx are retried; any other answer (2xx, 404...) is final.
 * Resolves the status and body; throws a LoadError when every attempt failed.
 */
export async function fetchRetry(url: string, opts: RetryOptions = {}): Promise<{ status: number; ok: boolean; body: ArrayBuffer }> {
  const delays = opts.delays ?? DELAYS;
  const idleMs = opts.idleMs ?? IDLE_MS;
  const get = opts.fetch ?? fetch;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let last = new LoadError('not started', url, 0, null, 0);
  for (let attempt = 1; attempt <= delays.length + 1; attempt++) {
    if (attempt > 1) await sleep(delays[attempt - 2]);
    const ctl = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const kick = () => { clearTimeout(timer); timer = setTimeout(() => ctl.abort(), idleMs); };
    let status: number | null = null;
    let bytes = 0;
    try {
      kick();
      const res = await get(url, { signal: ctl.signal });
      status = res.status;
      if (retryable(status)) throw new Error(`HTTP ${status}`);
      const chunks: Uint8Array[] = [];
      if (res.body) {
        const reader = res.body.getReader();
        for (;;) {
          kick();
          const { value, done } = await reader.read();
          if (done) break;
          chunks.push(value);
          bytes += value.length;
        }
      } else {
        const buf = new Uint8Array(await res.arrayBuffer());
        chunks.push(buf);
        bytes = buf.length;
      }
      const body = new Uint8Array(bytes);
      chunks.reduce((at, c) => (body.set(c, at), at + c.length), 0);
      return { status, ok: res.ok, body: body.buffer as ArrayBuffer };
    } catch (e) {
      const why = ctl.signal.aborted ? `stalled ${idleMs / 1000} s` : e instanceof Error ? e.message : String(e);
      last = new LoadError(`${why} loading ${url}`, url, attempt, status, bytes);
    } finally {
      clearTimeout(timer);
    }
  }
  throw last;
}

/** The body of a file that must exist; a non-2xx answer is a LoadError too. */
export async function fetchBytes(url: string, opts?: RetryOptions): Promise<ArrayBuffer> {
  const r = await fetchRetry(url, opts);
  if (!r.ok) throw new LoadError(`HTTP ${r.status} loading ${url}`, url, 1, r.status, r.body.byteLength);
  return r.body;
}

export async function fetchJson<T>(url: string, opts?: RetryOptions): Promise<T> {
  return JSON.parse(new TextDecoder().decode(await fetchBytes(url, opts))) as T;
}
