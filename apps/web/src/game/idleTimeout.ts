// The atmosphere library runs its one-off sky precompute in requestIdleCallback steps with no timeout. A game
// loop that uses the whole frame leaves no idle time, so the steps can starve and the scene stays unlit (black
// shading, sky still drawn). Give every idle callback a deadline. Imported first, before the library captures
// window.requestIdleCallback.
const native = typeof window !== 'undefined' ? window.requestIdleCallback?.bind(window) : undefined;
if (native) {
  window.requestIdleCallback = (cb: IdleRequestCallback, opts?: IdleRequestOptions) => native(cb, { timeout: 50, ...opts });
}
export {};
