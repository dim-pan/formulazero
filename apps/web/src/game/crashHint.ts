// Banner after a crash or spin: how to rewind (or get back on track in a race) on this device.
import { binds } from './bindings';
import type { Banners } from './banners';

/** Speeds, m/s, and times, s: a crash is a sudden stop from racing speed, sitting the wrong way round, or stopped off the track. */
const STOPPED = 4, WAS_FAST = 20, FAST_WINDOW = 6, STOP_FOR = 1.2, WRONG_WAY_FOR = 1.5, WRONG_WAY_SLOW = 15, MOVING_ON = 12, OFF_STOP_FOR = 2;

/** Decides when the hint shows (no DOM, so it can be tested). */
export class CrashWatch {
  private sinceFast = Infinity;
  private stoppedFor = 0;
  private wrongFor = 0;
  shown = false;

  /** Each frame while driving. `facing`: cosine between the car and the lap direction (-1: backwards); `off`: on grass or gravel. */
  update(dt: number, speed: number, facing: number, off = false): boolean {
    this.sinceFast = speed > WAS_FAST ? 0 : this.sinceFast + dt;
    this.stoppedFor = speed < STOPPED ? this.stoppedFor + dt : 0;
    const wrong = facing < -0.3 && speed < WRONG_WAY_SLOW;
    this.wrongFor = wrong ? this.wrongFor + dt : 0;
    if (!this.shown) this.shown = (this.stoppedFor > STOP_FOR && this.sinceFast < FAST_WINDOW + STOP_FOR) || this.wrongFor > WRONG_WAY_FOR || (off && this.stoppedFor > OFF_STOP_FOR);
    else if (speed > MOVING_ON && facing > 0) this.shown = false; // driving away on its own
    return this.shown;
  }

  /** The player rewound or reset: hide until the next crash. */
  clear(): void { this.shown = false; this.stoppedFor = this.wrongFor = 0; this.sinceFast = Infinity; }
}

export type HintDevice = 'keyboard' | 'gamepad' | 'wheel' | 'touch' | 'phone' | string;
/** What gets the car going again: in races it rewinds onto the track; in time trial it restarts the lap. */
export type HintAction = 'rewind' | 'reset';

// Turned off per mode: closing it in a time trial still shows it in races. The old shared key counts as time trial.
const OFF_KEYS: Record<HintAction, string> = { reset: 'fz.crashHint.off', rewind: 'fz.crashHint.off.race' };
const ID = 'crash';
const storedOff = (a: HintAction): boolean => { try { return localStorage.getItem(OFF_KEYS[a]) === '1'; } catch { return false; } };

/** The key for this device, as bound (R and Start by default): it restarts a time trial and rewinds onto the track in a race. */
function keyFor(device: HintDevice): string | undefined {
  return (device === 'gamepad' ? binds.padLabels('reset') : binds.keyLabels('reset'))[0];
}

export class CrashHint {
  readonly watch = new CrashWatch();
  /** Closed for good, per mode (saved in this browser). */
  private off: Record<HintAction, boolean> = { reset: storedOff('reset'), rewind: storedOff('rewind') };

  /** `act` runs the banner's button (a tap on phones, a click elsewhere). */
  constructor(private banners: Banners, private act: (a: HintAction) => void) {}

  /** Each frame; `active` is false whenever the car is not being driven (menus, pause, grid, autopilot). */
  update(dt: number, active: boolean, speed: number, facing: number, off: boolean, device: HintDevice, race: boolean): void {
    const mode: HintAction = race ? 'rewind' : 'reset';
    const on = !this.off[mode] && active && this.watch.update(dt, speed, facing, off);
    if (!on) { if (this.banners.has(ID)) this.banners.hide(ID); return; }
    this.banners.show({
      id: ID, title: 'Stuck?', tone: 'warn',
      actions: [{ label: race ? 'Rewind' : 'Restart', key: device === 'touch' || device === 'phone' || device === 'wheel' ? undefined : keyFor(device), run: () => { this.act(mode); this.clear(); } }],
      close: () => {
        this.off[mode] = true;
        try { localStorage.setItem(OFF_KEYS[mode], '1'); } catch { /* private mode: hidden for this visit only */ }
        this.clear();
      },
    });
  }

  clear(): void { this.watch.clear(); this.banners.hide(ID); }
}
