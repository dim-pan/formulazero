// Driver rating wording, shared by the home screen and the race screens so every place explains it the same way.

import { GUEST_NUDGE_RACES, PLACEMENT_RACES } from '@fz/sim/rules';

/** Rated races before a rating shows. */
export const PLACEMENT = PLACEMENT_RACES;
/** A guest past this many rated races is nudged to sign in (in the race room). */
export const GUEST_NUDGE = GUEST_NUDGE_RACES;

/** The three steps to the global rankings; `done` ticks off what this player has already done. */
export function rateSteps(done: { signedIn: boolean; races: number }): string {
  const rated = done.races >= PLACEMENT;
  const steps: [boolean, string, string][] = [
    [rated, 'Race a public race', rated ? 'Rated' : 'Your rating starts at once'],
    [done.signedIn, 'Sign in', 'Saves it and puts you on the rankings'],
    [done.signedIn && rated, 'Climb the rankings', 'Signed-in, named drivers'],
  ];
  return `<ol class="rate-steps">${steps.map(([ok, title, sub], i) =>
    `<li class="${ok ? 'ok' : ''}"><i>${ok ? '&#10003;' : i + 1}</i><b>${title}</b><span>${sub}</span></li>`).join('')}</ol>`;
}

/** The rules in plain words. */
export const RATE_RULES = `
  <ul class="rate-rules">
    <li><b>Only public races count.</b> Private races never do.</li>
    <li><b>Finish ahead, gain points.</b> More for beating higher-rated drivers.</li>
    <li><b>Quitting counts as last.</b></li>
    <li><b>Guests</b> are rated but not on the rankings: sign in to appear on them.</li>
  </ul>`;
