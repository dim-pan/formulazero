import { describe, expect, it } from 'vitest';
import { ENERGY_MODES, defaultEnergy } from './energyModes';

describe('default energy strategy', () => {
  it('races on the sustainable plan', () => {
    expect(ENERGY_MODES[defaultEnergy(true)]).toBe('race');
  });
  it('time trial runs the qualifying lap', () => {
    expect(ENERGY_MODES[defaultEnergy(false)]).toBe('qualifying');
  });
});
