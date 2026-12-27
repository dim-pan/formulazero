// What happens when the game cannot start. Without this, a browser that cannot create a WebGL context (old GPU,
// hardware acceleration off, blocklisted driver, headless browser) sat on "Loading the circuit · 75%" forever and
// nothing reached analytics, so failed loads looked exactly like visitors who got bored and left.
import { loading } from './loading';
import { track } from './analytics';
import { LoadError } from '@fz/sim/track/fetchRetry';

/** Which file a download error was for and how far it got, for analytics; {} for other errors. */
export function loadErrorProps(err: unknown): Record<string, unknown> {
  return err instanceof LoadError
    ? { url: err.url.replace(location.origin, ''), attempt: err.attempt, http_status: err.status, bytes_received: err.bytes }
    : {};
}

export interface WebGLProbe {
  webgl2: boolean;
  webgl1: boolean;
  /** GPU string from whichever context could be made, '' if none. */
  gpu: string;
  /** The browser's reason for refusing a context (webglcontextcreationerror), '' if it gave none. */
  reason: string;
}

/** Tries a throwaway WebGL2 then WebGL1 context, the way three does, and reports what the browser allowed. */
export function probeWebGL(): WebGLProbe {
  const out: WebGLProbe = { webgl2: false, webgl1: false, gpu: '', reason: '' };
  const tryContext = (type: 'webgl2' | 'webgl') => {
    const canvas = document.createElement('canvas');
    canvas.addEventListener('webglcontextcreationerror', (e) => {
      out.reason ||= (e as WebGLContextEvent).statusMessage ?? '';
    }, { once: true });
    let gl: WebGLRenderingContext | null = null;
    try { gl = canvas.getContext(type) as WebGLRenderingContext | null; } catch { /* treated as unavailable */ }
    if (gl && !out.gpu) {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      try { out.gpu = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER)); } catch { /* no name */ }
    }
    gl?.getExtension('WEBGL_lose_context')?.loseContext(); // give the context back; browsers cap how many exist
    return !!gl;
  };
  out.webgl2 = tryContext('webgl2');
  out.webgl1 = tryContext('webgl');
  return out;
}

const NO_3D = "Your browser can't run 3D graphics. Try Chrome on a laptop or Mac, with hardware acceleration on.";
const BROKEN = 'Something went wrong loading the game. Reload the page to try again.';

let failed = false;

/**
 * Reports a failed start once per page view and replaces the progress bar with a message. 'webgl_failed' stops
 * the game for good; 'load_failed' (any uncaught error while loading) may not be fatal, and if loading finishes
 * anyway the loading screen fades out over the message as usual.
 */
export function failStartup(event: 'webgl_failed' | 'load_failed', err: unknown, extra: Record<string, unknown> = {}) {
  if (failed) return;
  failed = true;
  const message = err instanceof Error ? err.message : String(err ?? '');
  const nav = navigator as Navigator & { deviceMemory?: number };
  track(event, {
    message: message.slice(0, 500),
    stage: loading.label,
    ms: Math.round(performance.now()),
    cores: nav.hardwareConcurrency,
    memory_gb: nav.deviceMemory,
    dpr: devicePixelRatio,
    ...(event === 'load_failed' ? probeWebGL() : {}),
    ...loadErrorProps(err),
    ...extra,
  });
  loading.showError(event === 'webgl_failed' ? NO_3D : BROKEN);
}

/** Uncaught errors and rejections while the loading screen is up count as failed loads. */
export function watchStartup() {
  let opaqueSent = false;
  const onError = (e: ErrorEvent) => {
    if (!loading.active) return;
    // Another origin's script (often one the browser injects): no details and not ours to stop the load over.
    if (!e.filename && e.message === 'Script error.') {
      if (!opaqueSent) track('load_failed', { message: e.message, stage: loading.label, ms: Math.round(performance.now()), opaque: true });
      opaqueSent = true;
      return;
    }
    failStartup('load_failed', e.error ?? e.message, { source: `${e.filename}:${e.lineno}` });
  };
  const onRejection = (e: PromiseRejectionEvent) => {
    if (loading.active) failStartup('load_failed', e.reason);
  };
  addEventListener('error', onError);
  addEventListener('unhandledrejection', onRejection);
}
