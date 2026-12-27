import type { EnergyMode } from '@fz/sim/strategy';

/** Energy strategy choices in the tuning panel; null deploys whenever charged. */
export const ENERGY_MODES = { 'Qualifying lap': 'qualifying', 'Race (sustainable)': 'race', 'Deploy whenever charged': null } as const satisfies Record<string, EnergyMode | null>;
export type EnergyChoice = keyof typeof ENERGY_MODES;
export const ENERGY_CHOICES = Object.keys(ENERGY_MODES) as EnergyChoice[];

/** Multiplayer races run on the sustainable plan; time trial on the qualifying lap. */
export const defaultEnergy = (racing: boolean): EnergyChoice => (racing ? 'Race (sustainable)' : 'Qualifying lap');
