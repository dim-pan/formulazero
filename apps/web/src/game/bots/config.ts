// A race against the computer, as chosen in the menu and written in the link:
// ?mode=race&map=<track>&rivals=2|4&level=easy|medium|hard&laps=N. The last choice is remembered. No DOM, so tests can import it.
import { LEVELS, RIVAL_COUNTS, type Level, type RivalCount } from '@fz/sim/race/levels';

export interface BotRaceConfig { rivals: RivalCount; level: Level; laps: number }
/** Laps on offer. */
export const BOT_LAPS = [1, 3, 5, 10] as const;
export const BOT_DEFAULT: BotRaceConfig = { rivals: 4, level: 'medium', laps: 3 };
/** The rivals' race names, by number: made up. */
export const RIVAL_NAMES = ['Echo', 'Sable', 'Juno', 'Flint'] as const;
const KEY = 'fz.bots';

const valid = (rivals: number, level: string | null, laps: number): BotRaceConfig | null => {
  const r = RIVAL_COUNTS.find((n) => n === rivals), l = LEVELS.find((x) => x === level), n = BOT_LAPS.find((x) => x === laps);
  return r && l && n ? { rivals: r, level: l, laps: n } : null;
};

/** The race a link asks for; null when it is not a race link. Anything missing or unknown takes its default. */
export function botRaceFrom(q: URLSearchParams): BotRaceConfig | null {
  if (q.get('mode') !== 'race') return null;
  const d = BOT_DEFAULT;
  return {
    rivals: RIVAL_COUNTS.find((n) => n === Number(q.get('rivals'))) ?? d.rivals,
    level: LEVELS.find((l) => l === q.get('level')) ?? d.level,
    laps: BOT_LAPS.find((n) => n === Number(q.get('laps'))) ?? d.laps,
  };
}

/** Writes the race into a link's query. */
export function botRaceTo(q: URLSearchParams, c: BotRaceConfig): void {
  q.set('mode', 'race');
  q.set('rivals', String(c.rivals));
  q.set('level', c.level);
  q.set('laps', String(c.laps));
}

export function readBotRace(saved: string | null): BotRaceConfig {
  try {
    const c = JSON.parse(saved ?? '') as Partial<BotRaceConfig> | null;
    return valid(Number(c?.rivals), c?.level ?? null, Number(c?.laps)) ?? BOT_DEFAULT;
  } catch { return BOT_DEFAULT; }
}

export const loadBotRace = (): BotRaceConfig => { try { return readBotRace(localStorage.getItem(KEY)); } catch { return BOT_DEFAULT; } };
export const saveBotRace = (c: BotRaceConfig): void => { try { localStorage.setItem(KEY, JSON.stringify(c)); } catch { /* private mode */ } };
