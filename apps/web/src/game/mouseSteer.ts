// Mouse steering (as in classic PC sims): the cursor's sideways travel sets the steering angle directly.
const KEY = 'fz.mouseSteer';

export const mouseSteer = { on: false, range: 600 }; // range: cursor travel in px from centre to full lock
export const RANGE_PX = [150, 1500] as const; // allowed range

try {
  const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<typeof mouseSteer>;
  if (typeof saved.on === 'boolean') mouseSteer.on = saved.on;
  if (typeof saved.range === 'number' && saved.range >= RANGE_PX[0] && saved.range <= RANGE_PX[1]) mouseSteer.range = saved.range;
} catch { /* storage unavailable */ }

export const saveMouseSteer = () => { try { localStorage.setItem(KEY, JSON.stringify(mouseSteer)); } catch { /* storage unavailable */ } };

/** The on-screen steering bar while the mouse steers, and a hint to click the game to start. */
export function mouseSteerHud(parent: HTMLElement) {
  const el = document.createElement('div');
  el.className = 'msteer hidden';
  el.innerHTML = '<div class="msteer-bar"><i class="msteer-mid"></i><i class="msteer-pos"></i></div><div class="msteer-hint"></div>';
  parent.prepend(el);
  const pos = el.querySelector<HTMLElement>('.msteer-pos')!;
  const hintEl = el.querySelector<HTMLElement>('.msteer-hint')!;
  let shown = '';
  return {
    /** steer: the mouse steering position, or null when the mouse isn't steering; hint: show the click prompt; refused: the last click was turned down. */
    update(steer: number | null, hint: boolean, refused = false) {
      const state = steer !== null ? 'bar' : hint ? (refused ? 'refused' : 'hint') : '';
      if (state !== shown) {
        shown = state;
        el.className = `msteer${state ? ` is-${state === 'refused' ? 'hint' : state}` : ' hidden'}`;
        hintEl.textContent = state === 'refused' ? 'Browser said wait · click again in a moment' : 'Click the game to steer with the mouse · Esc lets go';
      }
      if (steer !== null) pos.style.left = `${50 - steer * 50}%`;
    },
  };
}
