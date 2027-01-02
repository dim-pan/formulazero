// How hard the computer-ridden rivals are. Every rival has the player's own machine and physics: a level only changes how fast
// it is ridden, how long it waits for the player and how often its driver gets it wrong. All values are game balance, tuned on
// botRace.test.ts.
export const LEVELS = ['easy', 'medium', 'hard'] as const;
export type Level = (typeof LEVELS)[number];
export const RIVAL_COUNTS = [2, 4] as const;
export type RivalCount = (typeof RIVAL_COUNTS)[number];

export interface LevelSpec {
  /** Slowest and quickest the rivals ride, as RaceDriver paces (1: all that practice has shown the corners will take). On lap times easy tops out
   *  near our median player and medium near the quickest quarter; hard rides its own race, near the quickest tenth, and hardly waits. */
  pace: readonly [number, number];
  /** They race for themselves, flat out: no places around the player to keep, and no easing off to be caught. */
  own?: boolean;
  /** Their pace until they have seen how quick the player is. */
  start: number;
  /** Seconds ahead of the player where a rival starts to wait, where it waits most, and its share of full speed then. */
  wait: readonly [number, number, number];
  /** Seconds ahead of the player they aim to be at the flag (negative: behind). */
  finish: number;
  /** Chance that a rival close to a player who crashes gets caught up in it and spins. */
  join: number;
  /** Mistakes per minute and driver, and the share of them that end in a spin. */
  slips: number;
  slipFalls: number;
  /** Reaction to the lights, s. */
  reaction: readonly [number, number];
  /** How well a rival defends: chance it covers a corner, how much of the way it moves over, how far behind it spots a
   *  threat, s, and the extra pace it finds under one. */
  defence: { often: number; full: number; sight: number; push: number };
  /** How keen they are to attack the player from the slipstream: chance that a rival which has closed up goes for it, and s of rest
   *  after a try. With this much more charge than the player (share of a full battery) it goes at once, on the next straight. */
  hunt: { dares: number; rest: readonly [number, number]; edge: number };
  /** Next to the player where the braking starts: chance that a car keeps its nose in and takes the corner side by side, rather than back off,
   *  and how far behind them, m, it still goes down the inside. */
  nerve: { commits: number; late: number };
  /** How a rival spends its car's battery (battery.ts), as shares of a full one: what it saves up for an attack behind the player, how
   *  empty that leaves it, what it holds back when it defends, and how much it puts aside again per second. */
  battery: { saves: number; least: number; guards: number; recovers: number };
}

export const LEVEL: Record<Level, LevelSpec> = {
  easy: { pace: [0.5, 0.74], start: 0.62, wait: [2.5, 7, 0.42], finish: -0.7, join: 0.55, slips: 0.6, slipFalls: 0.25, reaction: [0.35, 0.7], defence: { often: 0.4, full: 0.55, sight: 0.35, push: 0 }, hunt: { dares: 0.45, rest: [7, 13], edge: 0.3 }, nerve: { commits: 0.4, late: 1 }, battery: { saves: 0.5, least: 0.03, guards: 0.5, recovers: 0.01 } },
  medium: { pace: [0.56, 0.87], start: 0.77, wait: [3.5, 9, 0.5], finish: 0.3, join: 0.45, slips: 0.35, slipFalls: 0.2, reaction: [0.22, 0.45], defence: { often: 0.7, full: 0.8, sight: 0.6, push: 0.03 }, hunt: { dares: 0.95, rest: [0.5, 1.5], edge: 0.1 }, nerve: { commits: 0.75, late: 3 }, battery: { saves: 0.75, least: 0.09, guards: 0.4, recovers: 0.016 } },
  hard: { pace: [0.9, 0.96], own: true, start: 0.95, wait: [30, 60, 0.8], finish: 0.5, join: 0.25, slips: 0.15, slipFalls: 0.15, reaction: [0.15, 0.3], defence: { often: 0.95, full: 1, sight: 1, push: 0.045 }, hunt: { dares: 1, rest: [0, 0.5], edge: 0.04 }, nerve: { commits: 0.95, late: 5 }, battery: { saves: 0.85, least: 0.12, guards: 0.25, recovers: 0.024 } },
};
