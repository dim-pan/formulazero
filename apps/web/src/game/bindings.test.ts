import { describe, expect, it } from 'vitest';
import { Bindings, DEFAULT_KEYS, DEFAULT_PAD, keyLabel, padLabel } from './bindings';

describe('bindings', () => {
  it('starts on the default layout', () => {
    const b = new Bindings();
    expect(b.kb).toEqual(DEFAULT_KEYS);
    expect(b.pad).toEqual(DEFAULT_PAD);
    expect(b.forCode('KeyR')).toEqual(['reset']);
    expect(b.custom).toBe(false);
  });

  it('a key taken from another binding swaps: that binding gets the old key', () => {
    const b = new Bindings();
    b.setKey('reset', 0, 'KeyC');
    expect(b.kb.reset).toEqual(['KeyC']);
    expect(b.kb.camera).toEqual(['KeyR']);
    expect(b.forCode('KeyC')).toEqual(['reset']);
  });

  it('moving a key to the other slot of the same binding swaps the slots', () => {
    const b = new Bindings();
    b.setKey('throttle', 0, 'ArrowUp');
    expect(b.kb.throttle).toEqual(['ArrowUp', 'KeyW']);
  });

  it('clears a slot, adds a second key, and keeps Esc for pause', () => {
    const b = new Bindings();
    b.setKey('lookBack', 1, null);
    expect(b.kb.lookBack).toEqual(['KeyB']);
    b.setKey('boost', 1, 'KeyQ');
    expect(b.kb.boost).toEqual(['KeyM', 'KeyQ']);
    expect(b.setKey('boost', 0, 'Escape')).toBe(false);
    expect(b.setKey('pause', 0, 'KeyP')).toBe(false);
    expect(b.kb.pause).toEqual(['Escape']);
  });

  it('a controller button taken from another binding swaps', () => {
    const b = new Bindings();
    b.setPad('boost', 3);
    expect(b.pad.boost).toBe(3);
    expect(b.pad.camera).toBe(0);
    b.setPad('board', 12);
    expect(b.padLabels('board')).toEqual(['D-pad ↑']);
  });

  it('saves only changes, and loads them back ignoring junk', () => {
    const b = new Bindings();
    b.setKey('reset', 0, 'KeyP');
    b.setPad('aero', null);
    const saved = b.diff();
    expect(saved).toEqual({ kb: { reset: ['KeyP'] }, pad: { aero: null } });
    const back = new Bindings({ ...saved, kb: { ...saved.kb, boost: [1], pause: ['KeyQ'], nope: ['KeyZ'] } } as never);
    expect(back.kb.reset).toEqual(['KeyP']);
    expect(back.kb.boost).toEqual(DEFAULT_KEYS.boost);
    expect(back.kb.pause).toEqual(['Escape']);
    expect(back.pad.aero).toBeNull();
    back.reset();
    expect(back.custom).toBe(false);
  });

  it('labels keys and buttons', () => {
    expect(['KeyW', 'ArrowUp', 'Space', 'ShiftLeft', 'Digit3', 'Numpad5', 'Escape'].map((c) => keyLabel(c))).toEqual(['W', '↑', 'Space', 'Shift', '3', 'Num 5', 'Esc']);
    expect(keyLabel('ShiftRight', true)).toBe('R Shift');
    expect(new Bindings().keyLabels('shiftDown')).toEqual(['Shift']);
    expect([0, 7, 9, 15, 20].map(padLabel)).toEqual(['A', 'RT', 'Start', 'D-pad →', 'Button 20']);
  });

  it('refuses keys the browser or OS owns', () => {
    const b = new Bindings();
    for (const c of ['MetaLeft', 'F5', 'Tab', '']) expect(b.setKey('boost', 1, c)).toBe(false);
    expect(b.kb.boost).toEqual(DEFAULT_KEYS.boost);
  });

  it('saved choices win over defaults that use the same key or button', () => {
    const b = new Bindings({ kb: { camera: ['KeyE'], hud: ['F5'] }, pad: { aero: 0 } });
    expect(b.kb.camera).toEqual(['KeyE']);
    expect(b.kb.boost).toEqual(['KeyM']);
    expect(b.forCode('KeyE')).toEqual(['camera']);
    expect(b.kb.hud).toEqual(DEFAULT_KEYS.hud);
    expect(b.pad.aero).toBe(0);
    expect(b.pad.boost).toBe(null);
  });

  it('steers with the right stick when chosen: saved, restored and reset', () => {
    const b = new Bindings();
    b.setStick('right');
    expect(b.lookStick).toBe('left');
    expect(b.custom).toBe(true);
    const back = new Bindings(b.diff());
    expect(back.steerStick).toBe('right');
    back.reset();
    expect(back.steerStick).toBe('left');
    expect(back.custom).toBe(false);
    expect(new Bindings({ stick: 'up' }).steerStick).toBe('left');
  });
});
