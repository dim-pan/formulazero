// The part of the frame running now (game loop and render hooks), so a frame error report says where it happened.
export const frameStage = { now: 'start' };

let report: ((e: unknown) => void) | null = null;
/** Where a guarded part's error goes (set once by the game). */
export const onGuardedError = (f: (e: unknown) => void) => { report = f; };

/** Runs a cosmetic part of the frame: an error in it is reported and that part skipped, not the whole frame. */
export function guarded(stage: string, fn: () => void): void {
  const outer = frameStage.now;
  frameStage.now = stage;
  try { fn(); } catch (e) { report?.(e); } finally { frameStage.now = outer; }
}

declare const __BUILD_ID__: string;
/** The commit this build came from ('dev' under the dev server). */
export const BUILD_ID: string = typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : 'unknown';
