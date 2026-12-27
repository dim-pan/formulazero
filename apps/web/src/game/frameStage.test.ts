import { describe, expect, it } from 'vitest';
import { frameStage, guarded, onGuardedError } from './frameStage';

describe('guarded frame parts', () => {
  it('reports an error with the stage it happened in, and lets the frame go on', () => {
    const seen: [string, string][] = [];
    onGuardedError((e) => seen.push([frameStage.now, String(e)]));
    let after = false;
    guarded('render:trees', () => { throw new TypeError("Cannot read properties of undefined (reading 'x')"); });
    frameStage.now = 'render';
    guarded('hud', () => { after = true; });
    expect(seen).toEqual([['render:trees', "TypeError: Cannot read properties of undefined (reading 'x')"]]);
    expect(after).toBe(true);
    expect(frameStage.now).toBe('render'); // back to the part that called it
  });
});
