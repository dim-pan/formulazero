// Keyboard and controller bindings, shown by the in-game help screen and the home screen's Controls card.
import { BIND_GROUPS, BIND_LABEL, binds, stickLabel, type BindId } from './bindings';

/** A help line: the bindings it shows, plus fixed inputs that can't be rebound (the mouse, the sticks). */
export interface HelpRow { label: string; ids: BindId[]; kb?: string[]; pad?: string[] }

/** Longer labels than the rebinding screen's. */
const LABEL: Partial<Record<BindId, string>> = {
  brake: 'Brake · hold when stopped to reverse', steerLeft: 'Steer', reset: 'Restart · reset to the grid',
  rewind: 'Rewind 3 s (invalidates the lap)', aero: 'Aero mode: auto, straight, corner', lookLeft: 'Look left / right',
  slipstream: 'Stay in the slipstream down a straight, and go past on the throttle (races against the computer): you do the pedals and the turns',
  telemetry: 'Download telemetry CSV', hud: 'Hide / show the HUD', help: 'This screen',
};
/** Bindings shown on one line with their partner. */
const PAIR: Partial<Record<BindId, BindId>> = { steerLeft: 'steerRight', lookLeft: 'lookRight' };
const PAIRED = new Set(Object.values(PAIR));
/** Fixed inputs: on a binding's line, or a line of their own just before it. */
const STEER_STICK = '@steer', LOOK_STICK = '@look'; // the sticks follow the player's choice (rowKeys)
const FIXED_PAD: Partial<Record<BindId, string[]>> = { steerLeft: [STEER_STICK] };
const BEFORE: Partial<Record<BindId, HelpRow>> = { lookBack: { label: 'Look around', ids: [], kb: ['Mouse'], pad: [LOOK_STICK] } };

/** The help screens' rows, in the rebinding screen's groups and order. */
export const HELP: { title: string; rows: HelpRow[] }[] = BIND_GROUPS.map((g) => ({
  title: g.title,
  rows: g.ids.filter((id) => !PAIRED.has(id)).flatMap((id) => {
    const pair = PAIR[id];
    const row: HelpRow = { label: LABEL[id] ?? BIND_LABEL[id], ids: pair ? [id, pair] : [id], pad: FIXED_PAD[id] };
    return BEFORE[id] ? [BEFORE[id], row] : [row];
  }),
}));

/** A row's current keys and controller buttons (null: nothing on the controller). */
export function rowKeys(r: HelpRow): { kb: string[]; pad: string[] | null } {
  const fixed = (r.pad ?? []).map((l) => (l === STEER_STICK ? stickLabel(binds.steerStick) : l === LOOK_STICK ? stickLabel(binds.lookStick) : l));
  const pad = [...fixed, ...binds.padLabels(...r.ids)];
  return { kb: [...(r.kb ?? []), ...binds.keyLabels(...r.ids)], pad: pad.length ? pad : null };
}

/** On-screen touch controls when playing on a phone (touch.ts). */
export const HELP_TOUCH: [control: string, label: string][] = [
  ['STEER', 'Slide your thumb left and right on the steering pad'],
  ['TILT', 'Or turn the phone like a wheel to steer'],
  ['CENTRE', 'Make the current tilt straight ahead'],
  ['BRAKE', 'Left pedal'],
  ['THROTTLE', 'Right pedal · swipe up for overtake boost'],
  ['CAM', 'Next camera'],
  ['REWIND', 'Rewind 3 s (invalidates the lap)'],
  ['RESTART', 'Back to the grid'],
  ['LEADERBOARD', 'Show or hide the leaderboard'],
];
