import { describe, expect, it } from 'vitest';
import { BOT_DEFAULT, RIVAL_NAMES, botRaceFrom, botRaceTo, readBotRace } from './config';
import { RIVAL_COUNTS } from '@fz/sim/race/levels';

describe('bot race link', () => {
  it('says the same race it was written from', () => {
    const q = new URLSearchParams('map=goldstone'), race = { rivals: 2, level: 'hard', laps: 5 } as const;
    botRaceTo(q, race);
    expect(q.toString()).toBe('map=goldstone&mode=race&rivals=2&level=hard&laps=5');
    expect(botRaceFrom(q)).toEqual(race);
  });

  it('is no race without the mode, and falls back on unknown values', () => {
    expect(botRaceFrom(new URLSearchParams('rivals=2&level=hard'))).toBeNull();
    expect(botRaceFrom(new URLSearchParams('mode=race&rivals=3&level=mad&laps=-1'))).toEqual(BOT_DEFAULT);
  });

  it('remembers a whole choice or none of it', () => {
    expect(readBotRace('{"rivals":2,"level":"easy","laps":1}')).toEqual({ rivals: 2, level: 'easy', laps: 1 });
    for (const bad of [null, '', 'null', '{"rivals":9,"level":"easy","laps":1}']) expect(readBotRace(bad)).toEqual(BOT_DEFAULT);
  });

  it('has a name for every rival', () => {
    expect(new Set(RIVAL_NAMES).size).toBeGreaterThanOrEqual(Math.max(...RIVAL_COUNTS));
  });
});
