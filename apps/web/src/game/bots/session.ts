// A race against the computer in the game: the rivals on track, the lights, the standings and the result. The race itself
// is headless (@fz/sim/race/botRace). It offers main.ts the same things a multiplayer session does (multiplayer/session.ts), so
// the game loop treats both as "the race".
import type * as THREE from 'three';
import type { Car, CarState } from '@fz/sim/car';
import type { RawInput } from '@fz/sim/input';
import type { CarParams } from '@fz/sim/params';
import { BotRace } from '@fz/sim/race/botRace';
import type { TrackGround } from '@fz/sim/track/ground';
import { RaceDriver } from '@fz/sim/track/raceDriver';
import type { RacingLine } from '@fz/sim/track/racingLine';
import type { EnergyPlan } from '@fz/sim/strategy';
import type { Banners } from '../banners';
import { binds } from '../bindings';
import { slotColor } from '../car/liveries';
import { raceTime } from '../multiplayer/raceUi';
import { tr } from '../i18n';
import { viewHeight, viewWidth } from '../viewSize';
import { RIVAL_NAMES, type BotRaceConfig } from './config';
import { Grab } from './grab';
import { RivalAudio } from './rivalAudio';
import { chargeClass, Rivals } from './rivals';

const LIGHTS = 5;
const BOARD_MS = 250; // the standings are redrawn this often
const FLAG_MS = 4500; // crossing the line has the screen to itself this long, before the result
const GO_MS = 1200; // the dark lights stay up this long after the start
const TOW_FULL = 0.45; // share of the drag gone where the slipstream meter is full
const NOTE_AFTER = 400, NOTE_FOR = 1200; // ms something must last to be told, and how long it is told at least
const DOING = { defend: 'DEFENDING', tow: 'SLIPSTREAM', attack: 'ATTACKING' } as const;
const ENDS = { turn: 'Turn ahead', past: 'You are past', lost: 'Slipstream lost' } as const; // why the slipstream hold gives the steering back
const LEVEL_NAME = { easy: 'Easy', medium: 'Medium', hard: 'Hard' } as const;

export interface BotSessionOptions {
  config: BotRaceConfig;
  scene: THREE.Scene;
  hud: HTMLElement;
  banners: Banners;
  ground: TrackGround;
  line: RacingLine;
  params: CarParams;
  car: Car;
  /** Puts the player's car in the race's grid box (gridBox). */
  toGrid: () => void;
  tone: (kind: 'light' | 'go') => void;
  bus: () => { ctx: AudioContext; master: AudioNode } | null;
  onHome: () => void;
  /** What the player drives with (Controls.device). */
  device: () => string;
  event: (name: string, props: Record<string, unknown>) => void;
}

const seed = () => Math.floor(Math.random() * 2 ** 31);

export class BotSession {
  private race: BotRace;
  private readonly driver: RaceDriver;
  private readonly rivals: Rivals;
  private readonly audio: RivalAudio;
  private readonly params: CarParams;
  private readonly lights = document.createElement('div');
  private readonly col = document.createElement('div');
  private readonly tower = document.createElement('div');
  private readonly badge = document.createElement('div');
  private readonly tow = document.createElement('div');
  private readonly wind = document.createElement('div');
  private readonly note = document.createElement('div');
  private grab: Grab | null = null; // while the slipstream is held
  private towShows = '';
  private noteSince = { text: '', at: 0, until: 0 };
  private readonly finishEl = document.createElement('div');
  private readonly page = document.createElement('div');
  private running = false;
  private said = 0; // crashes already announced
  private boardAt = 0;
  private tapped = false;
  private goAt = -Infinity;
  private shown = '';
  private reported = false;
  private doneAt = 0; // when the player crossed the line
  private plan: EnergyPlan | null = null;

  constructor(private readonly o: BotSessionOptions) {
    this.params = structuredClone(o.params); // the rivals keep the stock car whatever the player tunes
    this.driver = new RaceDriver(o.ground, o.line, this.params);
    this.rivals = new Rivals(o.scene, this.params, o.hud, o.config.rivals);
    this.audio = new RivalAudio();
    this.lights.className = 'race-lights hidden';
    this.lights.innerHTML = '<i></i>'.repeat(LIGHTS);
    this.col.className = 'mp-col';
    this.tower.className = 'panel board race-board';
    this.badge.className = 'panel bot-badge';
    this.tow.className = 'panel tow-meter';
    this.tow.innerHTML = '<span>SLIPSTREAM</span><i><u></u></i><b></b><em></em>';
    this.tow.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse') this.tapped = true; }); // touch: the meter is the button
    this.wind.className = 'tow-wind';
    this.wind.innerHTML = '<i></i>'.repeat(10);
    this.wind.setAttribute('aria-hidden', 'true');
    this.note.className = 'race-note';
    this.finishEl.className = 'panel mp-finish hidden';
    this.page.className = 'race-page hidden';
    this.col.append(this.tower);
    o.hud.prepend(this.wind); // under the panels
    o.hud.append(this.lights, this.col, this.badge, this.tow, this.note, this.finishEl);
    document.body.append(this.page);
    // pointerup, not click: phones may not send a click while the touch controls hold other fingers.
    this.page.addEventListener('pointerup', (e) => this.pick((e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act));
    this.page.addEventListener('click', (e) => { if (!(e as PointerEvent).detail) this.pick((e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act); }); // Enter or Space
    this.race = this.fresh();
  }

  private fresh(): BotRace {
    const { config, ground, car } = this.o;
    return new BotRace({ ground, params: this.params, driver: this.driver, player: car, rivals: config.rivals, level: config.level, laps: config.laps, seed: seed(), plan: this.plan });
  }

  /** This track's energy plan, once worked out: how the rivals use their batteries here. */
  planned(plan: EnergyPlan | null): void { this.plan = plan; this.race.planned(plan); }

  private pick(act: string | undefined): void {
    if (act === 'again') this.restart();
    else if (act === 'home') this.o.onHome();
  }

  /** Back to the grid for another go, everything loaded already. */
  restart(): void {
    this.o.event('bot_race_again', { ...this.o.config });
    this.race = this.fresh();
    this.said = 0;
    this.shown = '';
    this.goAt = -Infinity;
    this.reported = false;
    this.page.classList.add('hidden');
    this.finishEl.classList.add('hidden');
    this.lights.classList.remove('go');
    this.o.toGrid();
  }

  // What main.ts asks of any race.
  get phase(): 'countdown' | 'racing' | 'results' { return this.race.held ? 'countdown' : this.race.phase === 'over' ? 'results' : 'racing'; }
  /** The result page is on screen, with its buttons. */
  get resultUp(): boolean { return !this.page.classList.contains('hidden'); }
  readonly racing = true;
  readonly watching = false;
  readonly doneRacing = false;
  readonly chargesCuts = false;
  get holdCar(): boolean { return this.race.held; }
  get gridBox(): number { return this.race.box; }
  watchState(): CarState | null { return null; }
  watchNext(_dir: 1 | -1): void { /* the player is always in it */ }
  contactCars(): null { return null; } // the race resolves its own contact (step)
  limitsBreach(): boolean { return false; } // no strikes against the computer: running wide, or along a barrier, costs time enough
  limitsStand(_cut = false): number { return 0; }
  limitsCancel(): void { /* see limitsBreach */ }
  noteGridPlacement(): void { this.race.place(); }
  /** Where the reset key puts the player: the place of their accident, never further on than they are. */
  back(): { x: number; z: number; heading: number } { return this.race.back(); }
  /** They have gone back over the line that way: that lap is not timed twice. */
  get repeats(): boolean { return this.race.repeats; }
  /** The player used the reset key: back on the road already. */
  noteRespawn(): void { if (this.race.held) this.race.place(); else this.race.recovered(); }

  /** After the flag the race drives the player's car this step (main.ts skips it). */
  takes(dt: number): boolean { return this.race.takes(dt); }
  step(dt: number, wall: number): void { this.race.step(dt, wall); }

  /** The player is after a place, or next to somebody: their car does not recharge with the foot down now (main.ts). */
  get fighting(): boolean { return this.race.fighting; }

  /** The slipstream key: be steered in line behind whoever is just ahead, down a straight, or give it up again. */
  toggleHold(raw: RawInput): void {
    const { race, o } = this;
    if (race.holding) { race.letGo(); return; }
    if (race.hold()) { this.grab = new Grab(raw.steer); o.banners.hide('hold'); o.event('bot_race_hold', {}); }
    else if (!race.held && race.player.finished === null) o.banners.show({ id: 'hold', ms: 2500, ...(race.turning ? { title: 'Only on straights', detail: 'You steer through the turns yourself' } : { title: 'No slipstream to hold', detail: 'Get close behind a rival first' }) });
  }

  /** How the player's car is steered this step while the slipstream is held; null when they steer it themselves. */
  follow(dt: number, raw: RawInput): ReturnType<BotRace['follow']> {
    const { race } = this;
    if (this.tapped) { this.tapped = false; this.toggleHold(raw); }
    if (!race.holding) return null;
    const device = this.o.device();
    if (this.grab?.taken(raw.steer, device === 'touch' || device === 'phone')) { race.letGo(); return null; }
    const cmd = race.follow(dt);
    const why = race.ending;
    if (why) this.o.banners.show({ id: 'hold', tone: 'warn', title: ENDS[why], detail: 'Take over the steering', ms: 2500 });
    return cmd;
  }

  /** Once a frame, before the physics. `running`: not paused, nor behind a menu or the loading screen. */
  clock(dt: number, running: boolean): void {
    this.running = running;
    if (!running) return;
    const what = this.race.tick(dt);
    if (what) this.o.tone(what);
    if (what === 'go') this.goAt = performance.now();
  }

  /** Once a frame, after the physics. `lead`: seconds the drawn moment is past the last physics step. */
  update(_car: CarState, _s: number, _lap: number, camera: THREE.Camera, _wrongWay: boolean, now: number, _stateAt: number, lead = 0): void {
    const { race } = this;
    this.rivals.update(race.racers.slice(1), lead + race.behind, camera, viewWidth(), viewHeight(), (r) => (r.finished === null ? this.race.power(r) : null));
    this.audio.update(this.o.bus(), race.racers.slice(1), camera, this.o.car.state.vel, !this.running || document.hidden);
    this.drawLights(now);
    this.drawTow();
    this.drawNote(now);
    this.announce();
    if (now >= this.boardAt) { this.boardAt = now + BOARD_MS; this.drawBoard(); this.drawResult(now); }
    this.drawCharges(); // after the board: it is drawn anew with empty bars
  }

  minimapCars(): { slot: number; name: string; x: number; z: number; color: string }[] {
    return this.race.racers.slice(1).map((r) => ({ slot: r.id, name: RIVAL_NAMES[r.id - 1], x: r.car.state.pos.x, z: r.car.state.pos.z, color: slotColor(r.id) }));
  }

  /** The batteries in the standings. */
  private drawCharges(): void {
    for (const el of this.tower.querySelectorAll<HTMLElement>('.charge')) {
      const p = this.race.power(this.race.racers[Number(el.dataset.id)]), c = p.charge.toFixed(2), k = chargeClass(p);
      if (el.dataset.c === c + k) continue;
      el.dataset.c = c + k;
      el.className = k;
      el.style.setProperty('--c', c);
    }
  }

  private name(id: number): string { return id ? RIVAL_NAMES[id - 1] : tr('You'); }

  private drawLights(now: number): void {
    const on = this.race.held || now - this.goAt < GO_MS;
    this.lights.classList.toggle('hidden', !on);
    this.lights.classList.toggle('go', !this.race.held);
    if (on) [...this.lights.children].forEach((l, i) => l.classList.toggle('on', i < this.race.lights));
  }

  /** The slipstream: how much of it the player is in, and the speed it has won them. Up only while there is one the key can hold, on a straight: it must
   *  never show one that the key then says is not there. */
  private drawTow(): void {
    const p = this.race.player, holding = this.race.holding, can = !holding && this.race.canHold;
    const on = !this.race.held && p.finished === null && (holding || this.race.inTow);
    this.tow.classList.toggle('on', on);
    this.tow.classList.toggle('held', holding);
    this.tow.classList.toggle('can', can);
    const full = on && this.running ? Math.min(1, p.tow / TOW_FULL) : 0;
    this.wind.classList.toggle('on', full > 0.02); // off, it stands still: an animation nobody sees still costs frames
    this.wind.style.opacity = String(Math.round(full * 20) / 20);
    if (!on) return;
    this.tow.style.setProperty('--tow', full.toFixed(2));
    const gain = `+${Math.round(p.gain * 3.6)} km/h`, b = this.tow.querySelector('b')!;
    if (b.textContent !== gain) b.textContent = gain;
    const device = this.o.device(), shows = `${holding ? 'held' : can ? 'can' : ''} ${device}`;
    if (shows === this.towShows) return;
    this.towShows = shows;
    const keys = (l: string[]) => l.map((k) => `<kbd>${k.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</kbd>`).join(''), touch = device === 'touch' || device === 'phone', pad = device === 'gamepad' || device === 'wheel';
    const key = pad ? binds.padLabels('slipstream') : binds.keyLabels('slipstream').slice(0, 1);
    const out = pad || touch ? [] : [...binds.keyLabels('steerLeft').slice(0, 1), ...binds.keyLabels('steerRight').slice(0, 1)];
    this.tow.querySelector('span')!.textContent = holding ? 'HOLDING' : 'SLIPSTREAM';
    this.tow.querySelector('em')!.innerHTML = holding ? `${keys(out)}<s>${out.length ? 'Take over' : 'Steer to take over'}</s>` : !can || (!touch && !key.length) ? '' : touch ? '<s>Tap to hold</s>' : `${keys(key)}<s>Hold</s>`;
  }

  /** One line on what the rivals next to the player are up to. */
  private drawNote(now: number): void {
    const { race } = this, you = race.player, was = this.noteSince;
    let text = '';
    if (!race.held && you.finished === null) {
      const near = race.racers.slice(1).map((r) => ({ r, gap: race.gap(r, you) })).sort((a, b) => Math.abs(a.gap) - Math.abs(b.gap));
      const blocks = near.find((x) => x.gap > 0 && x.gap < 1.2 && race.doing(x.r) === 'defend'), follows = near.find((x) => x.gap < 0 && x.r.towBy === 0 && x.r.tow > 0.1);
      const strikes = near.find((x) => x.gap < 0.15 && x.gap > -0.5 && race.doing(x.r) === 'attack');
      if (strikes) text = `${this.name(strikes.r.id)} is going for the pass`;
      else if (blocks) text = `${this.name(blocks.r.id)} is defending the inside`;
      else if (follows) text = `${this.name(follows.r.id)} is in your slipstream`;
    }
    if (text !== was.text && now > was.until) this.noteSince = { text, at: now, until: 0 };
    const cur = this.noteSince, show = !!cur.text && now - cur.at > NOTE_AFTER;
    if (show && !cur.until) { cur.until = now + NOTE_FOR; this.note.textContent = tr(cur.text); }
    this.note.classList.toggle('on', show);
  }

  /** A rival has spun: say so. */
  private announce(): void {
    const { crashes } = this.race;
    for (; this.said < crashes.length; this.said++) {
      const { id } = crashes[this.said];
      this.o.banners.show({ id: `spin${id}`, tone: 'warn', title: `${this.name(id)} has spun`, ms: 2500 });
    }
  }

  private drawBoard(): void {
    const { race, o } = this, order = race.standings(), me = order.find((s) => s.id === 0)!, you = race.player, laps = o.config.laps;
    const lap = Math.min(laps, Math.max(0, ...order.map((s) => s.laps)) + 1);
    const mood = (id: number) => { const d = id ? race.doing(race.racers[id]) : null; return d ? `<em class="mood ${d}" title="${DOING[d]}"></em>` : ''; };
    const html = `<div class="board-head"><span class="board-title">RACE<i class="board-live" title="Live"></i></span><span>LAP ${race.held ? '-' : lap}/${laps}</span></div>
      <ol class="board-list">${order.map((s) => `
      <li class="${s.id ? '' : 'me'}${s.down ? ' out' : ''}" style="--car:${slotColor(s.id)}"><b>${s.place}</b><i class="dot"></i>
        <span class="nm"${s.id ? ' data-no-i18n' : ''}>${this.name(s.id)}</span>${mood(s.id)}<i class="charge" data-id="${s.id}"></i><span>${s.down ? 'SPIN' : race.held ? '' : s.gap === null ? (s.finished === null ? 'LEADER' : raceTime(s.finished * 1000)) : `+${s.gap.toFixed(1)}`}</span></li>`).join('')}</ol>`;
    // Always in view: the player's place, and who is just ahead and just behind.
    const near = (s: (typeof order)[number] | undefined, sign: 1 | -1) => s && !race.held ? `<span><i style="background:${slotColor(s.id)}"></i>${sign > 0 ? '+' : '-'}${Math.abs(race.gap(race.racers[s.id], you)).toFixed(1)}</span>` : '<span>--</span>';
    const badge = `${near(order[me.place - 2], 1)}<b>P${me.place}<em>/${order.length}</em></b>${near(order[me.place], -1)}`;
    if (html + badge === this.shown) return;
    this.shown = html + badge;
    this.tower.innerHTML = html;
    this.badge.innerHTML = badge;
  }

  private drawResult(now: number): void {
    const { race, o } = this, you = race.player;
    if (you.finished === null) this.doneAt = now;
    const over = race.phase === 'over' && (you.finished === null || now - this.doneAt > FLAG_MS);
    this.finishEl.classList.toggle('hidden', you.finished === null || over);
    this.badge.classList.toggle('hidden', you.finished !== null);
    if (you.finished === null) return;
    const place = race.standings().findIndex((s) => s.id === 0) + 1, best = Math.min(...you.laps);
    if (!over) {
      const html = `<small>Race complete</small><b class="mp-finish-pos">P${place}<em> of ${race.racers.length}</em></b>
        <div class="mp-finish-times"><span>Time <b>${raceTime(you.finished * 1000)}</b></span><span>Best lap <b>${raceTime(best * 1000)}</b></span></div>`;
      if (this.finishEl.dataset.at !== String(place)) { this.finishEl.dataset.at = String(place); this.finishEl.innerHTML = html; }
      return;
    }
    if (this.reported) return;
    this.reported = true;
    delete this.finishEl.dataset.at;
    const res = race.results(), mine = res.find((r) => r.id === 0)!;
    o.event('bot_race_finished', { ...o.config, place: mine.place, time_ms: Math.round(mine.time * 1000) });
    this.page.innerHTML = `<div class="race-card" role="dialog" aria-label="Race result">
        <h2>${mine.place === 1 ? 'You win!' : `You finished P${mine.place}`}</h2>
        <div class="race-sub">${LEVEL_NAME[o.config.level]} &middot; ${o.config.laps === 1 ? '1 lap' : `${o.config.laps} laps`}</div>
        <table class="race-results"><thead><tr><th></th><th>Driver</th><th>Time</th><th>Best lap</th></tr></thead><tbody>
        ${res.map((r) => `<tr class="${r.id ? '' : 'you'}" style="--car:${slotColor(r.id)}"><td>${r.place}</td><td><i></i><span${r.id ? ' data-no-i18n' : ''}>${this.name(r.id)}</span></td>
          <td>${r.place === 1 ? raceTime(r.time * 1000) : `+${(r.time - res[0].time).toFixed(3)}`}</td><td>${raceTime(r.best === null ? null : r.best * 1000)}</td></tr>`).join('')}</tbody></table>
        <div class="race-actions"><button class="home-cta" type="button" data-act="again">Race again</button><button class="home-cta ghost" type="button" data-act="home">Change race</button></div>
      </div>`;
    this.page.classList.remove('hidden');
    this.page.querySelector<HTMLElement>('[data-act=again]')?.focus();
  }
}

export type { BotRaceConfig };
